use std::env;
use std::time::Duration;

use habits_core::BoxError;
use habits_database::operations::{migrate, readonly};
use habits_database::{DbPool, Env, ReadonlyConfig};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, PgConnection};

const FIXTURE_URL: &str = "HABITS_READONLY_TEST_DATABASE_URL";
const SECOND_DATABASE: &str = "HABITS_READONLY_TEST_SECOND_DATABASE";
const PREFIX: &str = "habits_readonly_test_";
const DENIED: &str = "42501";
const BAD_PASSWORD: &str = "28P01";

/// Use a fresh cluster with exactly two fixture databases and password authentication for
/// TCP connections. Revoke PUBLIC CONNECT on postgres and template1 before running this test.
/// The cluster is disposable because the test and grant routine alter roles and privileges.
#[tokio::test]
#[ignore = "requires an isolated cluster; set HABITS_READONLY_TEST_DATABASE_URL and HABITS_READONLY_TEST_SECOND_DATABASE"]
async fn readonly_databases_are_isolated() -> Result<(), BoxError> {
    let url = env::var_os(FIXTURE_URL).ok_or("HABITS_READONLY_TEST_DATABASE_URL is required")?;
    let second =
        env::var_os(SECOND_DATABASE).ok_or("HABITS_READONLY_TEST_SECOND_DATABASE is required")?;
    let options: PgConnectOptions = url
        .into_string()
        .map_err(|_| "invalid fixture URL encoding")?
        .parse::<PgConnectOptions>()?
        .disable_statement_logging();
    let first = options.get_database().ok_or("missing fixture database")?;
    let second = second
        .into_string()
        .map_err(|_| "invalid second fixture database encoding")?;
    assert_ne!(first, second);
    for database in [first, second.as_str()] {
        assert!(database.starts_with(PREFIX));
        assert!(
            database
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
        );
    }

    let primary = pool(&options).await?;
    let databases: Vec<String> = sqlx::query_scalar(
        "SELECT datname::text FROM pg_database WHERE datname NOT IN ('postgres', 'template0', 'template1')",
    )
    .fetch_all(&primary)
    .await?;
    assert_eq!(databases.len(), 2);
    assert!(databases.iter().any(|name| name == first));
    assert!(databases.contains(&second));

    let secondary = pool(&options.clone().database(&second)).await?;
    migrate::prepare(&primary, true).await?;
    migrate::prepare(&secondary, true).await?;
    let first_role = ReadonlyConfig::parse(
        &Env::from([("DB_READONLY_PASSWORD", "fixture-first'password")]),
        first,
    )?
    .expect("first fixture password enables readonly");
    let second_role = ReadonlyConfig::parse(
        &Env::from([("DB_READONLY_PASSWORD", "fixture-second-password")]),
        &second,
    )?
    .expect("second fixture password enables readonly");
    assert_eq!(first_role.username, format!("{first}_readonly"));
    assert_eq!(second_role.username, format!("{second}_readonly"));

    assert!(matches!(
        readonly::grant(&secondary, &second, &second_role).await,
        Err(readonly::GrantError::CrossDatabase)
    ));
    // Only the first fixture needs its ACL established before attempting to grant the second.
    sqlx::query(AssertSqlSafe(format!(
        "REVOKE CONNECT ON DATABASE \"{first}\" FROM PUBLIC"
    )))
    .execute(&primary)
    .await?;
    rollback_failed_grant(&secondary, &second, &second_role).await?;
    readonly::grant(&secondary, &second, &second_role).await?;
    readonly::grant(&primary, first, &first_role).await?;

    assert_readonly(&options, first, &first_role).await?;
    assert_readonly(&options, &second, &second_role).await?;
    assert_state(login(&options, first, &second_role).await, DENIED);
    assert_state(login(&options, &second, &first_role).await, DENIED);
    assert_state(login(&options, "postgres", &first_role).await, DENIED);

    let rotated = ReadonlyConfig {
        username: first_role.username.clone(),
        password: "fixture-rotated-password".into(),
    };
    assert!(matches!(
        readonly::grant(&secondary, &second, &rotated).await,
        Err(readonly::GrantError::RoleInUse)
    ));
    assert_state(login(&options, first, &rotated).await, BAD_PASSWORD);
    assert_readonly(&options, first, &first_role).await?;

    sqlx::query(AssertSqlSafe(format!(
        "GRANT CONNECT ON DATABASE \"{second}\" TO \"{}\"",
        first_role.username
    )))
    .execute(&secondary)
    .await?;
    assert!(matches!(
        readonly::grant(&primary, first, &rotated).await,
        Err(readonly::GrantError::CrossDatabase)
    ));
    assert_state(login(&options, first, &rotated).await, BAD_PASSWORD);
    sqlx::query(AssertSqlSafe(format!(
        "REVOKE CONNECT ON DATABASE \"{second}\" FROM \"{}\"",
        first_role.username
    )))
    .execute(&secondary)
    .await?;

    readonly::grant(&primary, first, &rotated).await?;
    assert_state(login(&options, first, &first_role).await, BAD_PASSWORD);
    assert_readonly(&options, first, &rotated).await?;
    assert_readonly(&options, &second, &second_role).await?;
    assert_state(login(&options, &second, &rotated).await, DENIED);
    Ok(())
}

async fn pool(options: &PgConnectOptions) -> Result<DbPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options.clone())
        .await
}

async fn login(
    options: &PgConnectOptions,
    database: &str,
    role: &ReadonlyConfig,
) -> Result<PgConnection, sqlx::Error> {
    PgConnection::connect_with(
        &options
            .clone()
            .database(database)
            .username(&role.username)
            .password(&role.password),
    )
    .await
}

async fn assert_readonly(
    options: &PgConnectOptions,
    database: &str,
    role: &ReadonlyConfig,
) -> Result<(), sqlx::Error> {
    let mut connection = login(options, database, role).await?;
    sqlx::query(
        "SELECT seq, updated_at FROM public.habits
         UNION ALL SELECT seq, updated_at FROM public.completions",
    )
    .execute(&mut connection)
    .await?;
    assert_state(
        sqlx::query("SELECT data FROM public.habits")
            .execute(&mut connection)
            .await,
        DENIED,
    );
    assert_state(
        sqlx::query("SELECT data FROM public.completions")
            .execute(&mut connection)
            .await,
        DENIED,
    );
    sqlx::query("SET default_transaction_read_only = off")
        .execute(&mut connection)
        .await?;
    assert_state(
        sqlx::query("UPDATE public.habits SET updated_at = 0")
            .execute(&mut connection)
            .await,
        DENIED,
    );
    connection.close().await
}

async fn rollback_failed_grant(
    pool: &DbPool,
    database: &str,
    role: &ReadonlyConfig,
) -> Result<(), BoxError> {
    let original_acl: Option<String> = sqlx::query_scalar(
        "SELECT datacl::text FROM pg_database WHERE datname = current_database()",
    )
    .fetch_one(pool)
    .await?;

    // Fail an object grant after the transaction has created the login and reached schema DDL.
    sqlx::raw_sql(
        "CREATE FUNCTION public.fixture_reject_grant() RETURNS event_trigger LANGUAGE plpgsql
             AS $$ BEGIN
                 RAISE EXCEPTION 'fixture grant rejected' USING ERRCODE = 'P0001';
             END $$;
         CREATE EVENT TRIGGER fixture_reject_grant ON ddl_command_end
             WHEN TAG IN ('GRANT') EXECUTE FUNCTION public.fixture_reject_grant();",
    )
    .execute(pool)
    .await?;
    let result = readonly::grant(pool, database, role).await;
    sqlx::raw_sql(
        "DROP EVENT TRIGGER fixture_reject_grant; DROP FUNCTION public.fixture_reject_grant();",
    )
    .execute(pool)
    .await?;
    match result {
        Err(readonly::GrantError::Query(error)) => assert_state::<()>(Err(error), "P0001"),
        _ => panic!("expected the fixture event trigger to reject the grant"),
    }

    let role_exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = $1)")
            .bind(&role.username)
            .fetch_one(pool)
            .await?;
    assert!(!role_exists);
    let acl: Option<String> = sqlx::query_scalar(
        "SELECT datacl::text FROM pg_database WHERE datname = current_database()",
    )
    .fetch_one(pool)
    .await?;
    assert_eq!(acl, original_acl);
    Ok(())
}

fn assert_state<T>(result: Result<T, sqlx::Error>, code: &str) {
    let Err(error) = result else {
        panic!("expected PostgreSQL error {code}");
    };
    let state = error.as_database_error().and_then(|error| error.code());
    assert_eq!(state.as_deref(), Some(code));
}
