//! Exercise encrypted sync and vault lifecycle against real PostgreSQL and HTTP routing.

use std::collections::HashMap;
use std::process::{Command, Output};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, WWW_AUTHENTICATE};
use habits_api::{AppConfig, AppDependencies, create_app};
use habits_core::DomainError;
use habits_core::records::{Push, RecordRepository, VaultVersion};
use habits_database::operations::migrate;
use habits_database::repositories::records::PostgresRecords;
use habits_database::{DbPool, Env};
use habits_middleware::{REQUEST_ID_HEADER, RsAuth, auth_config};
use rsauth::opaque::{Login, Registration};
use rsauth::vault::{DeviceKey, Envelope, Identity, Keys, Memory, OsRandom, RecoveryKey, new_id};
use rsauth::{ClientInfo, SessionToken, UserId};
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;
use tokio::sync::Mutex;
use tower::ServiceExt;

const SETUP: &str = "test-only-setup-token";
const SYNC: &str = "/api/v1/sync";
const VAULT: &str = "/api/auth/vault";
const LABEL: &str = "habits/record/v1";
const PASSWORD: &str = "a disposable test account password";
const ENCRYPTION_KEY: &str = "AUTH_ENCRYPTION_KEY";
const PREVIOUS_KEY: &str = "AUTH_ENCRYPTION_KEY_PREVIOUS";
static BOOTSTRAP: Mutex<()> = Mutex::const_new(());

struct Client {
    app: Router,
    db: DbPool,
    token: Option<SessionToken>,
    markers: Vec<&'static str>,
}

async fn register(auth: &RsAuth, setup: Option<&str>) -> SessionToken {
    let name = format!(
        "fixture_{}",
        &UserId::generate().as_uuid().simple().to_string()[..22]
    );
    let opaque = auth.opaque().expect("password provider");
    let (client, body) = Registration::start(PASSWORD, auth.config().password_min_length())
        .expect("registration start");
    let registration = opaque
        .register_start(&name, &body)
        .await
        .expect("registration");
    let finished = client
        .finish(PASSWORD, &registration.response)
        .expect("registration finish");
    opaque
        .register_finish(
            registration.token.expose(),
            &name,
            setup,
            &finished.upload,
            &ClientInfo::default(),
        )
        .await
        .expect("test account")
        .token
}

async fn clients() -> (Client, Client) {
    let env = Env::load();
    let config = AppConfig::parse(&env).expect("API environment");
    let db = habits_database::create_pool(&config.db);
    let mut settings = env.as_ref().clone();
    settings.insert("AUTH_ACCESS_TOKENS".into(), "true".into());
    settings.insert("AUTH_REGISTRATION".into(), "open".into());
    settings.insert("AUTH_SETUP_TOKEN".into(), SETUP.into());
    let auth = {
        let _setup = BOOTSTRAP.lock().await;
        migrate::prepare(&db, true).await.expect("migrations");
        let auth = RsAuth::builder()
            .pool(db.clone())
            .config(auth_config(&settings).expect("test auth config"))
            .build()
            .await
            .expect("test provider");
        let has_admin: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM auth.users WHERE role='administrator')",
        )
        .fetch_one(&db)
        .await
        .expect("setup state");
        if !has_admin {
            register(&auth, Some(SETUP)).await;
        }
        auth
    };
    let one = register(&auth, None).await;
    let two = register(&auth, None).await;
    let app = create_app(AppDependencies {
        config,
        db: db.clone(),
        auth,
    });
    let client = |token| Client {
        app: app.clone(),
        db: db.clone(),
        token: Some(token),
        markers: Vec::new(),
    };
    (client(one), client(two))
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn saturated_pool_answers_before_the_request_deadline() {
    let (client, _) = clients().await;
    let mut held = Vec::new();
    for _ in 0..client.db.options().get_max_connections() {
        held.push(client.db.acquire().await.expect("hold pool connection"));
    }
    tokio::time::timeout(Duration::from_secs(6), async {
        let (account, records, _) = tokio::join!(
            client.get("/api/auth/setup", 503),
            client.get("/api/v1/habits", 503),
            client.get("/health", 200),
        );
        assert_eq!(account["code"], "SERVICE_UNAVAILABLE");
        assert_eq!(records["code"], "SERVICE_UNAVAILABLE");
    })
    .await
    .expect("saturated pool must respond within six seconds");
    assert!(client.db.options().get_acquire_timeout() <= Duration::from_secs(5));
    for connection in &mut held {
        let timeout: String = sqlx::query_scalar("SHOW statement_timeout")
            .fetch_one(&mut **connection)
            .await
            .expect("application statement timeout");
        assert_eq!(timeout, "20s");
    }
    drop(held);
    client.get("/api/auth/setup", 200).await;
}

#[tokio::test]
#[ignore = "requires Postgres; the reseal command needs a disposable database"]
async fn reseal_command_preserves_sign_in_and_server_vault_after_removing_the_old_key() {
    let env = Env::load();
    let config = AppConfig::parse(&env).expect("API environment");
    let admin = habits_database::create_pool(&config.db);
    // The command operates on every account, so give it a database used only by this test.
    let database = format!("habits_reseal_{}", UserId::generate().as_uuid().simple());
    sqlx::query(AssertSqlSafe(format!("CREATE DATABASE {database}")))
        .execute(&admin)
        .await
        .expect("disposable database");
    let mut settings = env.as_ref().clone();
    settings.insert("DB_NAME".into(), database.clone());
    settings.insert("AUTH_SETUP_TOKEN".into(), SETUP.into());
    settings.remove(PREVIOUS_KEY);
    let result = tokio::spawn(check_reseal(settings)).await;
    sqlx::query(AssertSqlSafe(format!(
        "DROP DATABASE {database} WITH (FORCE)"
    )))
    .execute(&admin)
    .await
    .expect("drop disposable database");
    result.expect("reseal scenario");
}

async fn check_reseal(mut settings: HashMap<String, String>) {
    let old = rsauth::base64url::encode(&[53; 32]);
    let new = rsauth::base64url::encode(&[91; 32]);
    settings.insert(ENCRYPTION_KEY.into(), old.clone());
    let env = settings.clone().into_iter().collect();
    let config = AppConfig::parse(&env).expect("API environment");
    let db = habits_database::create_pool(&config.db);
    migrate::prepare(&db, true).await.expect("migrations");
    let build = |settings: &HashMap<String, String>| {
        RsAuth::builder()
            .pool(db.clone())
            .config(auth_config(settings).expect("test auth config"))
            .build()
    };
    let auth = build(&settings).await.expect("provider with old key");
    let owner = Client {
        token: Some(register(&auth, Some(SETUP)).await),
        db: db.clone(),
        app: create_app(AppDependencies {
            config: config.clone(),
            db: db.clone(),
            auth,
        }),
        markers: Vec::new(),
    };
    let account = owner.get("/api/auth/me", 200).await["data"].clone();
    let keys = owner.create_vault(true).await;

    settings.insert(ENCRYPTION_KEY.into(), new);
    let unable = run_reseal(&settings);
    assert!(!unable.status.success());
    assert!(String::from_utf8_lossy(&unable.stdout).contains("unreadable=2 remaining=2"));

    settings.insert(PREVIOUS_KEY.into(), old);
    let command = run_reseal(&settings);
    assert!(
        command.status.success(),
        "reseal failed: {}",
        String::from_utf8_lossy(&command.stderr)
    );
    assert!(String::from_utf8_lossy(&command.stdout).contains("remaining=0"));

    settings.remove(PREVIOUS_KEY);
    let auth = build(&settings).await.expect("provider with new key only");
    let opaque = auth.opaque().expect("password provider");
    let info = ClientInfo::default();
    let (login, request) = Login::start(PASSWORD).expect("login start");
    let challenge = opaque
        .login_start(
            account["username"].as_str().expect("username"),
            &request,
            &info,
        )
        .await
        .expect("login challenge");
    let login = login
        .finish(PASSWORD, &challenge.response)
        .expect("login finish");
    let proof = rsauth::bind_to_server(
        auth.config().public_url(),
        &rsauth::base64url::encode(&login.session_key),
    )
    .expect("bind sign-in to the test server");
    let signed = opaque
        .login_finish(challenge.token.expose(), &login.finalization, &proof, &info)
        .await
        .expect("sign in with new key only")
        .session()
        .expect("session");
    let owner = Client {
        token: Some(signed.token),
        db: db.clone(),
        app: create_app(AppDependencies { config, db, auth }),
        markers: Vec::new(),
    };
    let profile = owner.get("/api/auth/me", 200).await;
    assert_eq!(profile["data"]["id"], account["id"]);
    assert_eq!(profile["data"]["displayName"], account["displayName"]);
    let device = DeviceKey::generate(&mut OsRandom);
    let response = owner
        .post(
            "/api/auth/vault/open",
            &json!({"deviceKey":device.public()}),
            200,
        )
        .await;
    let header =
        serde_json::from_value(owner.get(VAULT, 200).await["data"].clone()).expect("vault header");
    let opened = device
        .open(
            &Memory::new(),
            &header,
            account["id"].as_str().expect("account id"),
            response["data"]["sealed"].as_str().expect("sealed key"),
        )
        .expect("open resealed vault");
    assert!(
        *opened.export() == *keys.export(),
        "vault returned a different key"
    );
}

fn run_reseal(settings: &HashMap<String, String>) -> Output {
    Command::new(env!("CARGO_BIN_EXE_server"))
        .arg("reseal")
        .env_clear()
        .envs(settings)
        .output()
        .expect("start reseal command")
}

impl Client {
    async fn send(&self, method: &str, path: &str, body: impl Into<Body>, status: u16) -> Value {
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header(CONTENT_TYPE, "application/json");
        for marker in &self.markers {
            request = request.header("X-Taskies-Link", *marker);
        }
        if let Some(token) = &self.token {
            request = request.header(AUTHORIZATION, format!("Bearer {}", token.expose()));
        }
        let response = self
            .app
            .clone()
            .oneshot(request.body(body.into()).expect("request"))
            .await
            .expect("router");
        let (parts, body) = response.into_parts();
        let bytes = to_bytes(body, 2 * 1024 * 1024)
            .await
            .expect("response body");
        assert_eq!(
            parts.status,
            status,
            "{method} {path}: {}",
            String::from_utf8_lossy(&bytes)
        );
        if status == 204 {
            assert!(bytes.is_empty());
            return Value::Null;
        }
        let result: Value = serde_json::from_slice(&bytes).expect("JSON response");
        if status == 401 {
            assert_eq!(parts.headers[WWW_AUTHENTICATE], "Bearer");
        }
        if status >= 400 {
            assert!(result["error"].is_string());
            assert_eq!(
                result["requestId"],
                parts.headers[REQUEST_ID_HEADER]
                    .to_str()
                    .expect("request ID")
            );
        }
        result
    }

    async fn post(&self, path: &str, data: &Value, status: u16) -> Value {
        self.send("POST", path, data.to_string(), status).await
    }

    async fn get(&self, path: &str, status: u16) -> Value {
        self.send("GET", path, Body::empty(), status).await
    }

    async fn account(&self) -> String {
        self.get("/api/auth/me", 200).await["data"]["id"]
            .as_str()
            .expect("account")
            .to_owned()
    }

    async fn create_vault(&self, server: bool) -> Keys {
        let keys = Keys::generate(&mut OsRandom);
        let account = self.account().await;
        let identity = Identity::generate(&mut OsRandom, &account).expect("identity");
        let body = self.get("/api/auth/vault/server", 200).await;
        let public = body["data"]["publicKey"].as_str().expect("server key");
        let slot = keys
            .recovery(
                &mut OsRandom,
                &new_id(&mut OsRandom),
                "Recovery Key",
                &RecoveryKey::generate(&mut OsRandom),
            )
            .expect("recovery slot");
        let vault = keys
            .create(
                &mut OsRandom,
                &identity,
                if server { vec![] } else { vec![slot] },
                server.then_some(public),
                1,
            )
            .expect("vault");
        self.post(VAULT, &json!(vault), 201).await;
        keys
    }

    async fn sync(&self, request: Value) -> Value {
        self.post(SYNC, &request, 200).await
    }
}

fn habit(name: &str) -> Value {
    json!({
        "id": "walk", "name": name, "group": "Health", "archived": false,
        "schedules": [{
            "starts": "2024-02-29", "cadence": "daily", "days": [],
            "target": 1, "perDay": 2, "rule": "FREQ=DAILY"
        }],
        "links": [
            {"app":"taskies", "server":"https://tasks.example.test", "id":"t1"},
            {"app":"milestones", "server":"https://example.test/goals", "id":"g2"}
        ]
    })
}

fn event(id: &str) -> Value {
    json!({
        "id": id, "habitId": "walk", "day": "2024-02-29",
        "recordedAt": "2024-03-01T02:15:00Z"
    })
}

fn seal(keys: &Keys, kind: &str, id: &str, data: &Value) -> Value {
    let envelope = keys
        .seal_value(&mut OsRandom, LABEL, kind, id, data)
        .expect("envelope");
    json!({"kind":kind,"id":id,"data":envelope,"updatedAt":10})
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn repository_refuses_a_stale_vault_epoch_without_writing() {
    let (owner, _) = clients().await;
    let keys = owner.create_vault(true).await;
    let account = owner
        .account()
        .await
        .parse::<uuid::Uuid>()
        .expect("account id");
    let (kid, epoch): (String, i64) =
        sqlx::query_as("SELECT kid, epoch FROM auth.vaults WHERE user_id = $1")
            .bind(account)
            .fetch_one(&owner.db)
            .await
            .expect("stored vault");
    let push = Push {
        kind: "habits".into(),
        id: "walk".into(),
        data: seal(&keys, "habits", "walk", &habit("Walk"))["data"].take(),
        updated_at: 10,
        base: None,
    };

    // Call the repository directly so the admission check cannot reject the request first.
    let records = PostgresRecords::new(owner.db.clone());
    let stale = VaultVersion {
        kid: kid.clone(),
        epoch: epoch - 1,
    };
    let result = records.sync(account, 0, vec![push.clone()], stale).await;
    assert!(
        matches!(result, Err(DomainError::Conflict { code, .. }) if code == "ENCRYPTION_KEY_REPLACED")
    );
    let stored: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM habits WHERE owner_id = $1)")
            .bind(account)
            .fetch_one(&owner.db)
            .await
            .expect("stored habits");
    assert!(!stored);

    let current = records
        .sync(account, 0, vec![push], VaultVersion { kid, epoch })
        .await
        .expect("same push with current epoch");
    assert_eq!(current.accepted.len(), 1);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn sync_requires_vault_and_refuses_plaintext_another_key_and_extra_fields() {
    let (mut owner, other) = clients().await;
    let walk = habit("Walk");
    let stranger = Keys::generate(&mut OsRandom);
    assert_eq!(
        owner.post(SYNC, &json!({}), 409).await["code"],
        "ENCRYPTION_NOT_SET_UP"
    );
    let keys = owner.create_vault(true).await;
    let valid = seal(&keys, "habits", "walk", &walk);
    for (change, code) in [
        (
            json!({"kind":"habits","id":"walk","data":walk,"updatedAt":10}),
            "ENCRYPTION_REQUIRED",
        ),
        (
            seal(&stranger, "habits", "walk", &walk),
            "ENCRYPTION_KEY_REPLACED",
        ),
    ] {
        let result = owner.post(SYNC, &json!({"push":[valid,change]}), 409).await;
        assert_eq!(result["code"], code);
    }
    assert_eq!(owner.sync(json!({})).await["pull"], json!([]));
    let mut leaky = valid.clone();
    leaky["data"]["name"] = json!("Walk");
    let derived = seal(&keys, "completions", "occurrence-a", &event("occurrence-a"));
    let result = owner.sync(json!({"push":[leaky,derived,valid]})).await;
    assert_eq!(result["rejected"].as_array().expect("rejections").len(), 2);
    assert_eq!(result["accepted"][0]["id"], "walk");
    owner.markers = vec!["1"];
    assert_eq!(owner.sync(json!({})).await["pull"][0]["id"], "walk");
    other.create_vault(false).await;
    assert_eq!(other.sync(json!({})).await["pull"], json!([]));
    for path in ["/api/v1/habits/walk/completions", "/api/v1/links/taskies"] {
        owner.get(path, 404).await;
    }
    owner.post("/api/v1/sync/decrypt", &json!({}), 404).await;
    owner.token = None;
    owner.post(SYNC, &json!({}), 401).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn milestones_reads_only_live_completions_from_its_signed_in_habits_account() {
    let (mut owner, other) = clients().await;
    let owner_keys = owner.create_vault(true).await;
    let other_keys = other.create_vault(false).await;
    let walk = seal(&owner_keys, "habits", "walk", &habit("Walking"));
    let mut archived = habit("Stretching");
    archived["id"] = json!("stretch");
    archived["archived"] = json!(true);
    let stretch = seal(&owner_keys, "habits", "stretch", &archived);
    let first = seal(&owner_keys, "completions", "first", &event("first"));
    let second = seal(&owner_keys, "completions", "second", &event("second"));
    let saved = owner
        .sync(json!({"push":[walk,stretch,first,second]}))
        .await;
    assert_eq!(saved["accepted"].as_array().expect("changes").len(), 4);

    let picker = "/api/v1/habits?limit=100&offset=0";
    let summary = "/api/v1/habits/walk/summary?on=2024-02-29";
    let (choices, progress) = tokio::join!(owner.get(picker, 200), owner.get(summary, 200));
    assert_eq!(
        choices,
        json!({
            "items":[
                {"id":"stretch","name":"Stretching","archived":true},
                {"id":"walk","name":"Walking","archived":false}
            ],"total":2
        })
    );
    assert_eq!(
        owner.get("/api/v1/habits?limit=1&offset=1", 200).await,
        json!({"items":[{"id":"walk","name":"Walking","archived":false}],"total":2})
    );
    assert_eq!(
        progress["data"],
        json!({
            "totalCompletions":2,"lastCompletion":"2024-02-29","nextOccurrence":"2024-03-01"
        })
    );
    let base = saved["accepted"]
        .as_array()
        .expect("changes")
        .iter()
        .find(|change| change["id"] == "second")
        .expect("second completion")["seq"]
        .clone();
    owner.sync(json!({"push":[{"kind":"completions","id":"second","data":null,"updatedAt":20,"base":base}]})).await;
    assert_eq!(owner.get(summary, 200).await["data"]["totalCompletions"], 1);
    assert_eq!(
        owner.get("/api/v1/habits/walk/summary", 200).await["data"],
        json!({
            "totalCompletions":1,"lastCompletion":"2024-02-29"
        })
    );
    owner
        .get("/api/v1/habits/missing/summary?on=2024-02-29", 404)
        .await;
    assert_eq!(
        owner
            .get("/api/v1/habits/stretch/summary?on=2024-02-29", 200)
            .await["data"],
        json!({"totalCompletions":0,"lastCompletion":null,"nextOccurrence":null})
    );

    let private = seal(&other_keys, "habits", "walk", &habit("Private walking"));
    assert_eq!(
        other.sync(json!({"push":[private]})).await["accepted"][0]["id"],
        "walk"
    );
    assert_eq!(other.get(picker, 403).await["code"], "VAULT_CLOSED");
    assert_eq!(other.get(summary, 403).await["code"], "VAULT_CLOSED");
    assert_eq!(owner.get(picker, 200).await["items"][1]["name"], "Walking");
    owner.token = None;
    owner.get(picker, 401).await;
    owner.get(summary, 401).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn cursor_and_revisions_preserve_unseen_changes_and_tombstones() {
    let (owner, _) = clients().await;
    let keys = owner.create_vault(true).await;
    let walk = seal(&keys, "habits", "walk", &habit("Walk"));
    let first = owner.sync(json!({"push":[walk]})).await;
    let revision = first["accepted"][0]["seq"].clone();
    let mut stale = walk.clone();
    stale["updatedAt"] = json!(1000);
    let conflict = owner.sync(json!({"push":[stale]})).await;
    assert_eq!(conflict["rejected"][0]["current"]["seq"], revision);
    let checkin = seal(&keys, "completions", "first", &event("first"));
    let second = owner
        .sync(json!({"cursor":first["cursor"],"push":[checkin]}))
        .await;
    let undo = json!({"kind":"completions","id":"first","data":null,"updatedAt":20,"base":second["accepted"][0]["seq"]});
    let removed = owner.sync(json!({"push":[undo]})).await;
    assert!(removed["accepted"][0]["seq"].is_number());
    assert_eq!(removed["pull"][0]["id"], "walk");
    let replay = owner.sync(json!({"push":[checkin]})).await;
    assert_eq!(replay["rejected"][0]["reason"], "conflict");
    assert!(replay["rejected"][0]["current"]["data"].is_null());
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn database_has_only_sealed_data_and_start_over_deletes_account_records() {
    let (owner, other) = clients().await;
    let keys = owner.create_vault(false).await;
    let other_keys = other.create_vault(true).await;
    let other_id = other.account().await;
    let walk = habit("QA Private Walk Marker");
    let h = seal(&keys, "habits", "walk", &walk);
    let c = seal(&keys, "completions", "first", &event("first"));
    let result = owner.sync(json!({"push":[h,c]})).await;
    assert_eq!(result["accepted"].as_array().expect("accepted").len(), 2);
    other
        .sync(json!({"push":[seal(&other_keys,"habits","walk",&walk)]}))
        .await;
    let account = owner.account().await;
    let dump: Vec<String> = sqlx::query_scalar(
        "SELECT to_jsonb(h)::text FROM habits h WHERE h.owner_id=$1::uuid
         UNION ALL SELECT to_jsonb(c)::text FROM completions c WHERE c.owner_id=$1::uuid",
    )
    .bind(&account)
    .fetch_all(&owner.db)
    .await
    .expect("fixture dump");
    assert_eq!(dump.len(), 2);
    for secret in [
        "QA Private Walk Marker",
        "FREQ=DAILY",
        "2024-02-29",
        "habitId",
        "tasks.example.test",
    ] {
        assert!(!dump.iter().any(|row| row.contains(secret)));
    }
    let envelope: Envelope = serde_json::from_value(h["data"].clone()).expect("envelope");
    assert_eq!(
        keys.open_value::<Value>(LABEL, "habits", "walk", &envelope)
            .expect("open"),
        walk
    );
    assert!(
        keys.open_value::<Value>(LABEL, "completions", "walk", &envelope)
            .is_err()
    );
    let device = DeviceKey::generate(&mut OsRandom);
    owner
        .post(
            "/api/auth/vault/open",
            &json!({"deviceKey":device.public()}),
            409,
        )
        .await;
    let opened = other
        .post(
            "/api/auth/vault/open",
            &json!({"deviceKey":device.public()}),
            200,
        )
        .await;
    let header = other.get(VAULT, 200).await;
    let header = serde_json::from_value(header["data"].clone()).expect("header");
    let handed = device
        .open(
            &Memory::new(),
            &header,
            &other_id,
            opened["data"]["sealed"].as_str().expect("sealed key"),
        )
        .expect("device handover");
    assert_eq!(handed.kid(), other_keys.kid());
    owner
        .post(
            "/api/auth/vault/start-over",
            &json!({"kid":keys.kid().to_string()}),
            204,
        )
        .await;
    let remaining: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (SELECT owner_id FROM habits UNION ALL SELECT owner_id FROM completions) r WHERE owner_id=$1::uuid",
    ).bind(account).fetch_one(&owner.db).await.expect("start-over cascade");
    assert_eq!(remaining, 0);
    assert_eq!(other.sync(json!({})).await["pull"][0]["id"], "walk");
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn record_limit_counts_tombstones_and_allows_existing_changes() {
    let (owner, _) = clients().await;
    let keys = owner.create_vault(true).await;
    let id = owner.account().await;
    let walk = seal(&keys, "habits", "walk", &habit("Walk"));
    let result = owner.sync(json!({"push":[walk]})).await;
    sqlx::query(
        "INSERT INTO completions(owner_id,id,data,updated_at)
         SELECT $1::uuid,'event-'||n,NULL,1 FROM generate_series(1,49999) AS n",
    )
    .bind(id)
    .execute(&owner.db)
    .await
    .expect("disposable limit fixture");
    let refused = owner
        .sync(json!({"push":[seal(&keys,"completions","new",&event("new"))]}))
        .await;
    assert_eq!(refused["rejected"][0]["reason"], "invalid");
    assert_eq!(refused["more"], true);
    let delete = json!({"kind":"habits","id":"walk","data":null,"updatedAt":20,"base":result["accepted"][0]["seq"]});
    assert_eq!(
        owner.sync(json!({"push":[delete]})).await["accepted"][0]["id"],
        "walk"
    );
}

#[tokio::test]
#[ignore = "requires Postgres; measures a disposable account near its record limit"]
async fn hosted_job_can_open_a_large_account_within_its_deadline() {
    let _ = habits_logger::init(habits_logger::LoggerOptions {
        environment: habits_core::Environment::Local,
        level: habits_core::LogLevel::Info,
    });
    let (owner, _) = clients().await;
    let keys = owner.create_vault(true).await;
    let account = owner.account().await;
    let id = "walk";
    let walk = seal(&keys, "habits", id, &habit("Large account benchmark"));
    assert_eq!(
        owner.sync(json!({"push":[walk]})).await["accepted"][0]["id"],
        id
    );
    for start in (0..49_999).step_by(500) {
        let events: Vec<_> = (start..(start + 500).min(49_999))
            .map(|index| {
                let id = format!("fixture-event-{index}");
                let mut value = event(&id);
                value["day"] = json!(format!(
                    "{:04}-{:02}-{:02}",
                    1901 + index / 336,
                    index / 28 % 12 + 1,
                    index % 28 + 1
                ));
                let data = keys
                    .seal_value(&mut OsRandom, LABEL, "completions", &id, &value)
                    .expect("sealed fixture");
                json!({"id":id,"data":data})
            })
            .collect();
        sqlx::query(
            "INSERT INTO completions(owner_id,id,data,updated_at)
             SELECT $1::uuid,id,data,1 FROM jsonb_to_recordset($2) AS i(id text,data jsonb)",
        )
        .bind(&account)
        .bind(json!(events))
        .execute(&owner.db)
        .await
        .expect("benchmark fixture");
    }
    let token = owner
        .post(
            "/api/auth/tokens",
            &json!({"name":"benchmark","scopes":["read"],"expiresInDays":1}),
            201,
        )
        .await;
    let connector = Client {
        token: Some(SessionToken::new(
            token["data"]["token"].as_str().expect("token").to_owned(),
        )),
        ..owner
    };
    let started = std::time::Instant::now();
    let result = connector
        .post(
            "/api/v1/mcp",
            &json!({
                "jsonrpc":"2.0","id":1,"method":"tools/call",
                "params":{"name":"habit_summary","arguments":{"id":id,"day":"2026-01-01"}}
            }),
            200,
        )
        .await;
    let elapsed = started.elapsed();
    let output: Value = serde_json::from_str(
        result["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or_else(|| panic!("tool failed after {elapsed:?}: {}", result["error"])),
    )
    .expect("summary");
    assert_eq!(output["totalCompletions"], 49_999);
    let peak = std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status
                .lines()
                .find(|line| line.starts_with("VmHWM:"))
                .map(str::to_owned)
        });
    assert!(
        elapsed.as_millis() < 5_000,
        "elapsed {elapsed:?}; process memory {peak:?}",
    );
    tracing::info!(
        elapsed_ms = elapsed.as_millis(),
        ?peak,
        "tests.tools.large-account"
    );
}
