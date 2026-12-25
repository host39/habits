//! Creates a database-specific reporting login with SELECT on registered columns.

use sqlx::{AssertSqlSafe, PgConnection};

use crate::operations::describe::SCHEMA_TABLES;
use crate::types::{DbPool, ReadonlyConfig};

const STATEMENT_TIMEOUT: &str = "30s";

#[derive(Debug, thiserror::Error)]
pub enum GrantError {
    #[error("database.readonly.invalid-identifier")]
    InvalidIdentifier,
    #[error("database.readonly.unknown-omitted-column")]
    UnknownOmittedColumn,
    #[error("database.readonly.no-selectable-columns")]
    NoSelectableColumns,
    #[error("database.readonly.database-mismatch")]
    DatabaseMismatch,
    #[error("database.readonly.cluster-administrator-required")]
    AdministratorRequired,
    #[error("database.readonly.role-already-in-use")]
    RoleInUse,
    #[error("database.readonly.connect-grants-not-applied")]
    ConnectGrants,
    #[error("database.readonly.other-database-connectable")]
    CrossDatabase,
    #[error("database.readonly.query.failed")]
    Query(#[from] sqlx::Error),
}

/// `GRANT SELECT` for one table, limited to the columns that are not omitted.
fn select_grant(
    role: &str,
    table: &str,
    all_columns: &[String],
    omitted_columns: &[&str],
) -> Result<String, GrantError> {
    let quoted_table = quote(table)?;
    if omitted_columns.is_empty() {
        return Ok(format!(
            "GRANT SELECT ON TABLE public.{quoted_table} TO {role};"
        ));
    }

    if omitted_columns
        .iter()
        .any(|omitted| !all_columns.iter().any(|column| column == omitted))
    {
        return Err(GrantError::UnknownOmittedColumn);
    }

    let selectable = all_columns
        .iter()
        .filter(|column| !omitted_columns.contains(&column.as_str()))
        .map(|column| quote(column))
        .collect::<Result<Vec<_>, _>>()?;
    if selectable.is_empty() {
        return Err(GrantError::NoSelectableColumns);
    }

    Ok(format!(
        "GRANT SELECT ({}) ON public.{quoted_table} TO {role};",
        selectable.join(", ")
    ))
}

fn grants(database: &str, role: &str) -> String {
    format!(
        "REVOKE CONNECT ON DATABASE {database} FROM PUBLIC;
         GRANT CONNECT ON DATABASE {database} TO CURRENT_USER, {role};
         GRANT USAGE ON SCHEMA public TO {role};
         REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM {role};
         GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO {role};
         ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO {role};
         ALTER ROLE {role} SET default_transaction_read_only = on;
         ALTER ROLE {role} SET statement_timeout = '{STATEMENT_TIMEOUT}';
         REVOKE ALL ON FUNCTION pg_catalog.pg_sleep(double precision) FROM PUBLIC, {role};
         REVOKE ALL ON FUNCTION pg_catalog.pg_terminate_backend(integer, bigint) FROM PUBLIC, {role};"
    )
}

async fn check_role(
    db: &mut PgConnection,
    username: &str,
    marker: &str,
) -> Result<bool, GrantError> {
    let owned: Option<bool> = sqlx::query_scalar(
        "SELECT coalesce(shobj_description(r.oid, 'pg_authid') = $2, false)
             AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
                                        OR r.rolbypassrls OR r.rolreplication)
             AND r.rolname <> current_user
             AND NOT EXISTS (SELECT FROM pg_auth_members m
                             WHERE r.oid IN (m.roleid, m.member))
             AND NOT EXISTS (
                 SELECT FROM pg_shdepend x
                 WHERE x.refclassid='pg_authid'::regclass AND x.refobjid=r.oid
                   AND (x.deptype='o' OR x.dbid NOT IN (0,
                       (SELECT oid FROM pg_database WHERE datname=current_database())))
             )
         FROM pg_roles r WHERE r.rolname=$1",
    )
    .bind(username)
    .bind(marker)
    .fetch_optional(db)
    .await?;
    match owned {
        Some(false) => Err(GrantError::RoleInUse),
        existing => Ok(existing.is_some()),
    }
}

async fn check_isolated(db: &mut PgConnection, username: &str) -> Result<(), GrantError> {
    // PUBLIC privileges are included in has_database_privilege. Check explicit grants too,
    // including on databases which are currently closed to connections.
    let other: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT FROM pg_database d, pg_roles r
             WHERE r.rolname=$1 AND d.datname <> current_database()
               AND (
                 (d.datallowconn AND has_database_privilege(r.oid,d.oid,'CONNECT'))
                 OR EXISTS (SELECT FROM aclexplode(d.datacl) a WHERE a.grantee=r.oid)
               )
         )",
    )
    .bind(username)
    .fetch_one(db)
    .await?;
    if other {
        return Err(GrantError::CrossDatabase);
    }
    Ok(())
}

// Utility commands may report a warning when a grant was not applied. Check the actual ACL.
async fn check_connect(db: &mut PgConnection, username: &str) -> Result<(), GrantError> {
    let explicit: bool = sqlx::query_scalar(
        "SELECT has_database_privilege(r.oid,d.oid,'CONNECT')
             AND has_database_privilege(current_user,d.oid,'CONNECT')
             AND NOT EXISTS (
                 SELECT FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a
                 WHERE a.grantee=0 AND a.privilege_type='CONNECT'
             )
         FROM pg_database d, pg_roles r
         WHERE d.datname=current_database() AND r.rolname=$1",
    )
    .bind(username)
    .fetch_one(db)
    .await?;
    if !explicit {
        return Err(GrantError::ConnectGrants);
    }
    Ok(())
}

/// Grants only this database. An unsafe role or another database's ACL aborts the transaction.
pub async fn grant(
    pool: &DbPool,
    database: &str,
    config: &ReadonlyConfig,
) -> Result<(), GrantError> {
    let quoted_database = quote(database)?;
    let role = role_name(&config.username)?;
    let mut tx = pool.begin().await?;
    let (active, oid, user, admin): (String, String, String, bool) = sqlx::query_as(
        "SELECT d.datname::text, d.oid::text, r.rolname::text, r.rolsuper
         FROM pg_database d, pg_roles r
         WHERE d.datname=current_database() AND r.rolname=current_user",
    )
    .fetch_one(&mut *tx)
    .await?;
    if active != database {
        return Err(GrantError::DatabaseMismatch);
    }
    if !admin {
        return Err(GrantError::AdministratorRequired);
    }
    if user == config.username {
        return Err(GrantError::RoleInUse);
    }
    let marker = format!("habits.readonly.{oid}");
    if !check_role(&mut tx, &config.username, &marker).await? {
        // The format string contains only a validated role identifier and a database OID.
        let create = format!(
            "CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
             COMMENT ON ROLE {role} IS '{marker}';"
        );
        sqlx::raw_sql(AssertSqlSafe(create))
            .execute(&mut *tx)
            .await?;
    }
    check_isolated(&mut tx, &config.username).await?;
    sqlx::raw_sql(AssertSqlSafe(grants(&quoted_database, &role)))
        .execute(&mut *tx)
        .await?;
    check_connect(&mut tx, &config.username).await?;
    grant_tables(&mut tx, &role).await?;
    // PostgreSQL utility statements do not accept bind parameters. Let the server quote them.
    let password: String = sqlx::query_scalar("SELECT quote_literal($1::text)")
        .bind(&config.password)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query(AssertSqlSafe(format!(
        "ALTER ROLE {role} PASSWORD {password}"
    )))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn grant_tables(db: &mut PgConnection, role: &str) -> Result<(), GrantError> {
    for table in SCHEMA_TABLES {
        let omitted: Vec<_> = table
            .omitted_columns
            .iter()
            .map(|column| column.name)
            .collect();
        let columns = if omitted.is_empty() {
            Vec::new()
        } else {
            sqlx::query_scalar(
                "SELECT column_name::text FROM information_schema.columns
                 WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
            )
            .bind(table.name)
            .fetch_all(&mut *db)
            .await?
        };
        let statement = select_grant(role, table.name, &columns, &omitted)?;
        sqlx::raw_sql(AssertSqlSafe(statement))
            .execute(&mut *db)
            .await?;
    }
    Ok(())
}

pub(crate) fn role_name(name: &str) -> Result<String, GrantError> {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("pg_")
        || matches!(
            lower.as_str(),
            "readonly" | "public" | "current_user" | "session_user" | "current_role" | "none"
        )
    {
        return Err(GrantError::InvalidIdentifier);
    }
    quote(name)
}

fn quote(identifier: &str) -> Result<String, GrantError> {
    let mut chars = identifier.chars();
    let valid_start = chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_');
    if identifier.len() <= 63
        && valid_start
        && chars.all(|rest| rest.is_ascii_alphanumeric() || rest == '_')
    {
        Ok(format!("\"{identifier}\""))
    } else {
        Err(GrantError::InvalidIdentifier)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(columns: &[&str]) -> Vec<String> {
        columns.iter().map(|column| (*column).to_owned()).collect()
    }

    #[test]
    fn rejects_shared_and_reserved_role_names() {
        for name in [
            "readonly",
            "pg_monitor",
            "PUBLIC",
            "current_user",
            "bad-name",
        ] {
            assert!(role_name(name).is_err());
        }
        assert!(role_name(&"a".repeat(64)).is_err());
        assert_eq!(role_name("habits_readonly").unwrap(), "\"habits_readonly\"");
    }

    #[test]
    fn restricts_connection_and_select_grants() {
        let sql = grants("habits", "habits_readonly");
        assert!(sql.contains("REVOKE CONNECT ON DATABASE habits FROM PUBLIC"));
        assert!(sql.contains("GRANT CONNECT ON DATABASE habits TO CURRENT_USER, habits_readonly"));
        assert!(sql.contains("REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM habits_readonly"));
        assert!(sql.contains("default_transaction_read_only = on"));
        assert!(sql.contains("statement_timeout = '30s'"));
    }

    #[test]
    fn grants_only_non_omitted_columns() {
        let statement =
            select_grant("reporter", "users", &names(&["id", "token"]), &["token"]).expect("valid");
        assert_eq!(
            statement,
            "GRANT SELECT (\"id\") ON public.\"users\" TO reporter;"
        );
    }

    #[test]
    fn grants_full_table_when_nothing_is_omitted() {
        let statement = select_grant("reporter", "teams", &names(&["id"]), &[]).expect("valid");
        assert_eq!(
            statement,
            "GRANT SELECT ON TABLE public.\"teams\" TO reporter;"
        );
    }

    #[test]
    fn rejects_unknown_omitted_columns() {
        let error =
            select_grant("reporter", "users", &names(&["id"]), &["token"]).expect_err("invalid");
        assert_eq!(
            error.to_string(),
            "database.readonly.unknown-omitted-column"
        );
    }

    #[test]
    fn rejects_omitting_every_column() {
        let error =
            select_grant("reporter", "users", &names(&["token"]), &["token"]).expect_err("invalid");
        assert_eq!(error.to_string(), "database.readonly.no-selectable-columns");
    }

    #[test]
    fn rejects_invalid_identifiers() {
        let error =
            select_grant("reporter", "bad-name", &names(&["id"]), &["id"]).expect_err("invalid");
        assert_eq!(error.to_string(), "database.readonly.invalid-identifier");
    }
}
