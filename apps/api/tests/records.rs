//! Exercise the mounted guard, HTTP contracts and Postgres adapters together.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, WWW_AUTHENTICATE};
use habits_api::{AppConfig, AppDependencies, create_app};
use habits_database::config::{connect_options, pool_options};
use habits_database::{DbPool, Env};
use habits_middleware::{REQUEST_ID_HEADER, RsAuth};
use rsauth::testing::{FakeOpaque, Fakes};
use rsauth::vault::{Header, Keys, OsRandom, RecoveryKey, new_id};
use rsauth::{AuthConfig, ClientInfo, SessionToken, Signups};
use serde_json::{Value, json};
use tower::ServiceExt;

const SETUP: &str = "test-only-setup-token";
const HABITS: &str = "/api/v1/habits";
const HABIT: &str = "/api/v1/habits/walk";
const SUMMARY: &str = "/api/v1/habits/walk/summary";
const EVENTS: &str = "/api/v1/habits/walk/completions";
const EVENT: &str = "/api/v1/habits/walk/completions/first";
const SYNC: &str = "/api/v1/sync";
const DECRYPT: &str = "/api/v1/sync/decrypt";
const VAULT: &str = "/api/auth/vault";
const LABEL: &str = "habits/record/v1";

struct Client {
    app: Router,
    db: DbPool,
    token: Option<SessionToken>,
    markers: Vec<&'static str>,
}

async fn register(auth: &RsAuth, name: &str, setup: Option<&str>) -> SessionToken {
    let opaque = auth.opaque().expect("password provider");
    let registration = opaque
        .register_start(name, &FakeOpaque::request())
        .await
        .expect("registration");
    opaque
        .register_finish(
            registration.token.expose(),
            name,
            setup,
            &FakeOpaque::upload("test passphrase"),
            &ClientInfo::default(),
        )
        .await
        .expect("test account")
        .token
}

async fn clients() -> (Client, Client) {
    clients_with_links(false).await
}

async fn clients_with_links(enabled: bool) -> (Client, Client) {
    let mut config = AppConfig::parse(&Env::load()).expect("API environment");
    config.taskies_links_enabled = enabled;
    // One session owns all fixture objects. LIKE copies checks and keys, never
    // account data or references to auth.users. Even a reconnect excludes public.
    let db = pool_options(&config.db)
        .max_connections(1)
        .connect_with(connect_options(&config.db).options([("search_path", "pg_temp")]))
        .await
        .expect("test database");
    sqlx::raw_sql(
        "CREATE TEMP SEQUENCE habit_changes;
         CREATE TEMP TABLE habits (LIKE public.habits INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING INDEXES);
         CREATE TEMP TABLE completions (
             LIKE public.completions INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING INDEXES,
             FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id) ON DELETE CASCADE
         );
         ALTER TABLE pg_temp.habits ALTER seq SET DEFAULT nextval('pg_temp.habit_changes');
         ALTER TABLE pg_temp.completions ALTER seq SET DEFAULT nextval('pg_temp.habit_changes');",
    )
    .execute(&db)
    .await
    .expect("temporary tables using the migrated schema");

    let settings = AuthConfig::builder()
        .public_url("https://habits.example")
        .registration(Signups::Open)
        .setup_token(SETUP)
        .opaque_setup(Fakes::SETUP)
        .vault(true)
        .build()
        .expect("test settings");
    // The provider falls back to its own digest, which checks the proofs of a real vault client.
    let mut ports = Fakes::new().ports();
    ports.digest = None;
    let auth = RsAuth::builder()
        .ports(ports)
        .config(settings)
        .build()
        .await
        .expect("test provider");
    let admin = register(&auth, "admin_test", Some(SETUP)).await;
    let user = register(&auth, "user_test", None).await;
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
    (client(admin), client(user))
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

    /// Turns encryption on with a recovery key as the only slot.
    async fn create_vault(&self) -> Keys {
        let keys = Keys::generate(&mut OsRandom);
        let recovery = RecoveryKey::generate(&mut OsRandom);
        let slot = keys
            .recovery(
                &mut OsRandom,
                &new_id(&mut OsRandom),
                "Recovery Key",
                &recovery,
            )
            .expect("recovery slot");
        let vault = keys.create(vec![slot], 1).expect("vault");
        let body = serde_json::to_value(vault).expect("vault body");
        self.post(VAULT, &body, 201).await;
        keys
    }

    async fn vault(&self) -> Header {
        let body = self.get(VAULT, 200).await;
        serde_json::from_value(body["data"].clone()).expect("vault header")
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

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn accounts_own_their_records() {
    let (other, owner) = clients().await;
    let walk = habit("Walk");
    let first = event("first");
    assert_eq!(owner.post(HABITS, &walk, 201).await["data"], walk);
    assert_eq!(owner.post(EVENTS, &first, 201).await["data"], first);

    // Even the setup administrator has no access to another user's records.
    assert_eq!(other.get(HABITS, 200).await, json!({"items":[], "total":0}));
    assert_eq!(other.sync(json!({})).await["pull"], json!([]));
    for path in [HABIT, EVENTS] {
        assert_eq!(other.get(path, 404).await["code"], "ENTITY_NOT_FOUND");
    }
    other.send("PUT", HABIT, walk.to_string(), 404).await;
    other.post(EVENTS, &first, 404).await;
    for path in [EVENT, HABIT] {
        other.send("DELETE", path, Body::empty(), 404).await;
    }

    let separate = habit("Another walk");
    other.post(HABITS, &separate, 201).await;
    assert_eq!(other.get(EVENTS, 200).await["total"], 0);
    other.send("DELETE", EVENT, Body::empty(), 404).await;
    let mut later = event("first");
    later["day"] = json!("2024-03-01");
    other.post(EVENTS, &later, 201).await;

    assert_eq!(owner.get(HABIT, 200).await["data"], walk);
    let updated = habit("Long walk");
    assert_eq!(
        owner.send("PUT", HABIT, updated.to_string(), 200).await["data"],
        updated
    );
    assert_eq!(
        owner.get(HABITS, 200).await,
        json!({"items":[updated], "total":1})
    );
    assert_eq!(
        owner.get(EVENTS, 200).await,
        json!({"items":[first], "total":1})
    );
    let before = owner.sync(json!({})).await;
    assert_eq!(before["pull"].as_array().expect("changes").len(), 2);
    assert_eq!(before["pull"][1]["data"], updated);
    owner.send("DELETE", HABIT, Body::empty(), 204).await;
    owner.get(HABIT, 404).await;
    owner.get(EVENTS, 404).await;
    let deleted = owner.sync(json!({"cursor":before["cursor"]})).await;
    let changes = deleted["pull"].as_array().expect("tombstones");
    assert_eq!(changes.len(), 2);
    assert_eq!(changes[0]["kind"], "completions");
    assert_eq!(changes[1]["kind"], "habits");
    assert!(
        changes
            .iter()
            .all(|change| change.get("data") == Some(&Value::Null))
    );
    assert_eq!(other.get(HABIT, 200).await["data"], separate);
    assert_eq!(other.get(EVENTS, 200).await["items"], json!([later]));
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn habit_summary_excludes_other_accounts_and_undone_events() {
    let (owner, other) = clients().await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    assert_eq!(
        owner.get(SUMMARY, 200).await,
        json!({"data":{"totalCompletions":0,"lastCompletion":null}})
    );
    other.get(SUMMARY, 404).await;
    other.post(HABITS, &habit("Another walk"), 201).await;
    let mut unrelated = event("other");
    unrelated["day"] = json!("2024-03-02");
    other.post(EVENTS, &unrelated, 201).await;

    let mut latest = event("first");
    latest["day"] = json!("2024-03-01");
    owner.post(EVENTS, &latest, 201).await;
    owner.post(EVENTS, &event("second"), 201).await;
    assert_eq!(
        owner.get(SUMMARY, 200).await,
        json!({"data":{"totalCompletions":2,"lastCompletion":"2024-03-01"}})
    );
    owner.send("DELETE", EVENT, Body::empty(), 204).await;
    assert_eq!(
        owner.get(SUMMARY, 200).await,
        json!({"data":{"totalCompletions":1,"lastCompletion":"2024-02-29"}})
    );
    owner.send("DELETE", HABIT, Body::empty(), 204).await;
    owner.get(SUMMARY, 404).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn habit_summary_calculates_the_next_occurrence_from_live_owned_events() {
    let (owner, other) = clients().await;
    let summary = format!("{SUMMARY}?on=2024-02-29");
    owner.get(&format!("{SUMMARY}?on=2023-02-29"), 400).await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    other.get(&summary, 404).await;
    other.post(HABITS, &habit("Another walk"), 201).await;
    other.post(EVENTS, &event("other"), 201).await;

    owner.post(EVENTS, &event("first"), 201).await;
    assert_eq!(
        owner.get(&summary, 200).await,
        json!({"data":{"totalCompletions":1,"lastCompletion":"2024-02-29","nextOccurrence":"2024-02-29"}})
    );
    owner.post(EVENTS, &event("second"), 201).await;
    assert_eq!(
        owner.get(&summary, 200).await["data"]["nextOccurrence"],
        "2024-03-01"
    );
    owner.send("DELETE", EVENT, Body::empty(), 204).await;
    assert_eq!(
        owner.get(&summary, 200).await["data"]["nextOccurrence"],
        "2024-02-29"
    );

    let mut archived = habit("Walk");
    archived["archived"] = json!(true);
    owner.send("PUT", HABIT, archived.to_string(), 200).await;
    assert_eq!(
        owner.get(&summary, 200).await,
        json!({"data":{"totalCompletions":1,"lastCompletion":"2024-02-29","nextOccurrence":null}})
    );
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn completion_replay_is_idempotent() {
    let (owner, _) = clients().await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    let first = event("first");
    owner.post(EVENTS, &first, 201).await;
    let initial = owner.sync(json!({})).await;
    assert_eq!(owner.post(EVENTS, &first, 201).await["data"], first);
    let mut changed = first.clone();
    changed["day"] = json!("2024-03-01");
    assert_eq!(
        owner.post(EVENTS, &changed, 422).await["code"],
        "DUPLICATE_ID"
    );
    assert_eq!(owner.sync(json!({})).await, initial);

    let second = event("second");
    owner.post(EVENTS, &second, 201).await;
    assert_eq!(
        owner
            .get("/api/v1/habits/walk/completions?limit=1&offset=1", 200)
            .await,
        json!({"items":[second], "total":2})
    );
    owner.send("DELETE", EVENT, Body::empty(), 204).await;
    assert_eq!(
        owner.post(EVENTS, &first, 422).await["code"],
        "DUPLICATE_ID"
    );
    assert_eq!(
        owner.get(EVENTS, 200).await,
        json!({"items":[second], "total":1})
    );
    let delta = owner.sync(json!({"cursor":initial["cursor"]})).await;
    assert_eq!(delta["pull"][0]["data"], second);
    assert_eq!(delta["pull"][1]["id"], "first");
    assert_eq!(delta["pull"][1].get("data"), Some(&Value::Null));
    assert_eq!(delta["cursor"], delta["pull"][1]["seq"]);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn record_limit_counts_tombstones_and_keeps_updates_and_deletes() {
    let (owner, other) = clients().await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    let (owner_id,): (String,) =
        sqlx::query_as("SELECT owner_id::text FROM habits WHERE id='walk'")
            .fetch_one(&owner.db)
            .await
            .expect("fixture owner");
    sqlx::query(
        "INSERT INTO completions(owner_id,id,updated_at)
         SELECT $1::uuid, 'deleted-' || n::text, 1 FROM generate_series(1,49998) n",
    )
    .bind(owner_id)
    .execute(&owner.db)
    .await
    .expect("one available record slot");
    let new =
        |id| json!({"kind":"completions","id":id,"data":event(id),"base":null,"updatedAt":10});
    let (a, b) = tokio::join!(
        owner.sync(json!({"push":[new("first")]})),
        owner.sync(json!({"push":[new("second")]})),
    );
    let (saved, denied) = if a["accepted"] == json!([]) {
        (b, a)
    } else {
        (a, b)
    };
    assert_eq!(saved["accepted"].as_array().expect("accepted").len(), 1);
    assert_eq!(denied["accepted"], json!([]));
    assert_eq!(
        denied["rejected"][0]["message"],
        "This account has reached its record limit."
    );

    assert_eq!(
        owner.post(EVENTS, &event("third"), 422).await["code"],
        "RECORD_LIMIT"
    );
    let updated = habit("Walk uphill");
    owner.send("PUT", HABIT, updated.to_string(), 200).await;
    assert_eq!(owner.get(HABIT, 200).await["data"], updated);

    let id = &saved["accepted"][0]["id"];
    let delete = json!({"kind":"completions","id":id,"data":null,
        "base":saved["accepted"][0]["seq"],"updatedAt":11});
    let mixed = owner.sync(json!({"push":[new("fourth"),delete]})).await;
    assert_eq!(mixed["accepted"][0]["id"], *id);
    assert_eq!(mixed["rejected"][0]["id"], "fourth");
    assert_eq!(owner.get(EVENTS, 200).await["total"], 0);
    other.post(HABITS, &habit("Other account"), 201).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn moving_a_scheduled_completion_to_its_encrypted_id_at_the_record_limit() {
    let (owner, _) = clients().await;
    let walk = habit("Walk");
    owner.post(HABITS, &walk, 201).await;
    let plain = format!("occurrence-{}", "a".repeat(64));
    let created = owner
        .sync(json!({"push":[{
            "kind":"completions","id":plain,"data":event(&plain),"base":null,"updatedAt":10
        }]}))
        .await;
    sqlx::query(
        "INSERT INTO completions(owner_id,id,updated_at)
         SELECT h.owner_id, 'deleted-' || n::text, 1 FROM habits h
         CROSS JOIN generate_series(1,49998) n WHERE h.id='walk'",
    )
    .execute(&owner.db)
    .await
    .expect("full account");
    let keys = owner.create_vault().await;
    let keyed = "keyed-slot";
    let encrypted = seal(&keys, "completions", keyed, &event(keyed));
    let stale = json!({"kind":"completions","id":plain,"base":1,"updatedAt":11,"data":null});
    let blocked = owner.sync(json!({"push":[encrypted.clone(),stale]})).await;
    assert_eq!(blocked["accepted"], json!([]));
    let erase = json!({"kind":"completions","id":plain,
        "base":created["accepted"][0]["seq"],"updatedAt":11,"data":null});
    let moved = owner.sync(json!({"push":[encrypted,erase.clone()]})).await;
    assert_eq!(moved["accepted"].as_array().expect("accepted").len(), 2);
    assert_eq!(moved["rejected"], json!([]));
    let replay = owner
        .sync(json!({"push":[
            seal(&keys, "completions", "extra-slot", &event("extra-slot")), erase
        ]}))
        .await;
    assert_eq!(replay["accepted"][0]["id"], plain);
    assert_eq!(replay["rejected"][0]["id"], "extra-slot");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM completions")
        .fetch_one(&owner.db)
        .await
        .expect("stored rows");
    assert_eq!(count, 49999);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn sync_resolves_stale_writes() {
    let (owner, other) = clients().await;
    let mut walk = habit("Walk");
    walk["links"] = json!([]);
    let create = json!({"kind":"habits", "id":"walk", "data":walk, "updatedAt":100, "base":null});
    let initial = owner.sync(json!({"push":[create]})).await;
    let base = initial["cursor"].as_i64().expect("cursor");
    assert!(base > 0);
    assert_eq!(
        initial,
        json!({
            "cursor":base, "accepted":[{"kind":"habits", "id":"walk", "seq":base}],
            "rejected":[], "pull":[], "more":false
        })
    );
    let first = event("first");
    let completion = json!({"kind":"completions", "id":"first", "data":first, "updatedAt":110});
    let orphan = other.sync(json!({"push":[completion]})).await;
    assert_eq!(orphan["rejected"][0]["reason"], "invalid");
    assert_eq!(orphan["pull"], json!([]));

    // A matching base accepts an edit despite clock skew.
    let mut edited = habit("Walk uphill");
    edited["links"] = json!([]);
    let edit = json!({"kind":"habits","id":"walk","data":edited,"updatedAt":90,"base":base});
    let saved = owner
        .sync(json!({"push":[edit,completion], "cursor":base}))
        .await;
    let seq = saved["accepted"][0]["seq"].as_i64().expect("new sequence");
    assert!(seq > base);
    assert_eq!(saved["accepted"][1]["seq"], saved["cursor"]);
    assert_eq!(saved["pull"], json!([]));
    assert_eq!(owner.get(HABIT, 200).await["data"], edited);
    assert_eq!(owner.get(EVENTS, 200).await["items"], json!([first]));

    let mut stale = json!({"kind":"habits", "id":"walk", "data":null, "base":base, "updatedAt":90});
    let conflict = owner.sync(json!({"cursor":base, "push":[stale]})).await;
    assert_eq!(
        conflict["rejected"],
        json!([{
            "id":"walk", "kind":"habits", "reason":"conflict",
            "current":{"seq":seq,"data":edited,"updatedAt":90}
        }])
    );
    assert_eq!(conflict["pull"][0]["data"], edited);
    assert_eq!(conflict["pull"][1]["data"], first);
    assert_eq!(conflict["cursor"], saved["cursor"]);

    stale["updatedAt"] = json!(91);
    let removed = owner
        .sync(json!({"cursor":saved["cursor"],"push":[stale]}))
        .await;
    assert_eq!(removed["accepted"][0]["id"], "walk");
    assert_eq!(removed["pull"][0]["kind"], "completions");
    assert_eq!(removed["pull"][0].get("data"), Some(&Value::Null));
    assert_eq!(removed["cursor"], removed["accepted"][0]["seq"]);
    let caught_up = owner.sync(json!({"cursor":removed["cursor"]})).await;
    assert_eq!(caught_up["pull"], json!([]));
    assert_eq!(caught_up["cursor"], removed["cursor"]);
    owner.get(HABIT, 404).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn requests_require_authentication() {
    let (mut client, _) = clients().await;
    client
        .send("POST", "/api/auth/logout", Body::empty(), 204)
        .await;
    client.post(SYNC, &json!({}), 401).await;
    client.token = None;
    for (method, path) in [
        ("GET", HABITS),
        ("POST", HABITS),
        ("GET", HABIT),
        ("PUT", HABIT),
        ("DELETE", HABIT),
        ("POST", EVENTS),
        ("GET", EVENTS),
        ("DELETE", EVENT),
        ("POST", SYNC),
    ] {
        let response = client.send(method, path, Body::empty(), 401).await;
        assert_eq!(response["code"], "UNAUTHORIZED");
    }
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn rejects_invalid_requests() {
    let (owner, _) = clients().await;
    for path in [HABITS, EVENTS, SYNC] {
        assert_eq!(
            owner.send("POST", path, "{", 400).await["code"],
            "VALIDATION_ERROR"
        );
    }
    let oversized = " ".repeat(2 * 1024 * 1024 + 1);
    assert_eq!(
        owner.send("POST", SYNC, oversized, 413).await["code"],
        "PAYLOAD_TOO_LARGE"
    );
    let delete = json!({"kind":"habits","id":"walk","data":null,"updatedAt":1});
    let batch = json!({"push":vec![delete;501]});
    assert_eq!(
        owner.post(SYNC, &batch, 413).await["code"],
        "TOO_MANY_CHANGES"
    );
    assert_eq!(
        owner.post(SYNC, &json!({"cursor":-1}), 400).await["field"],
        "cursor"
    );
    owner.get("/api/v1/habits?limit=101", 400).await;
    let mut invalid = habit("Walk");
    invalid["links"][0]["server"] = json!("file:///tmp/taskies");
    assert_eq!(owner.post(HABITS, &invalid, 400).await["field"], "links");
    let mut spoofed = habit("Walk");
    spoofed["ownerId"] = json!("someone");
    owner.post(HABITS, &spoofed, 400).await;
    let mut wrong = event("first");
    wrong["habitId"] = json!("different");
    assert_eq!(owner.post(EVENTS, &wrong, 400).await["field"], "habitId");
    assert_eq!(owner.sync(json!({})).await["pull"], json!([]));

    let valid = habit("Walk");
    let partial = owner
        .sync(json!({"push":[
            {"kind":"habits","id":"bad","data":invalid,"updatedAt":1},
            {"kind":"habits","id":"walk","data":valid,"updatedAt":1},
            {"kind":"unknown","id":"unknown","data":null,"updatedAt":1},
            {"kind":"habits","id":"big","data":{"id":"big","name":"x".repeat(32768)},"updatedAt":1}
        ]}))
        .await;
    assert_eq!(partial["accepted"][0]["id"], "walk");
    let rejected = partial["rejected"].as_array().expect("rejected changes");
    assert_eq!(rejected.len(), 3);
    for (change, field) in rejected.iter().zip(["data.id", "kind", "data"]) {
        assert_eq!(change["reason"], "invalid");
        assert!(change["message"].as_str().expect("reason").contains(field));
    }
    assert_eq!(
        owner.get(HABITS, 200).await,
        json!({"items":[valid], "total":1})
    );
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn cursor_preserves_unseen_changes() {
    let (owner, _) = clients().await;
    let deleted = |index| json!({"kind":"completions", "id":format!("event-{index}"), "data":null, "updatedAt":10});
    let mut cursor = json!(0);
    for start in [0, 500] {
        let push: Vec<_> = (start..start + 500).map(deleted).collect();
        let response = owner.sync(json!({"cursor":cursor, "push":push})).await;
        assert_eq!(
            response["accepted"].as_array().expect("accepted").len(),
            500
        );
        cursor = response["cursor"].clone();
    }
    owner.post(HABITS, &habit("Walk"), 201).await;

    // A second device pushes while more than one page behind. Advancing
    // straight to its own accepted sequence would skip the intervening habit.
    let page = owner.sync(json!({"push":[deleted(1000)]})).await;
    assert_eq!(page["more"], true);
    assert_eq!(page["pull"].as_array().expect("first page").len(), 1000);
    assert_eq!(page["cursor"], cursor);
    let next = owner.sync(json!({"cursor":page["cursor"]})).await;
    assert_eq!(next["pull"][0]["id"], "walk");
    assert_eq!(next["more"], false);
    assert_eq!(next["cursor"], page["accepted"][0]["seq"]);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn sync_checks_the_winning_parent_before_the_event() {
    let (owner, _) = clients().await;
    let event = json!({"kind":"completions","id":"first","data":event("first"),"updatedAt":50});
    let create = json!({"kind":"habits","id":"walk","data":habit("Walk"),"updatedAt":50});
    let saved = owner.sync(json!({"push":[event,create]})).await;
    assert_eq!(saved["rejected"], json!([]));
    assert_eq!(saved["accepted"][0]["id"], "first");
    assert_eq!(owner.get(EVENTS, 200).await["total"], 1);
    let tombstone = json!({"kind":"habits","id":"walk","data":null,"updatedAt":100,"base":saved["accepted"][1]["seq"]});
    let removed = owner.sync(json!({"push":[event,tombstone]})).await;
    assert_eq!(removed["accepted"].as_array().unwrap().len(), 1);
    assert_eq!(removed["accepted"][0]["id"], "walk");
    owner.get(EVENTS, 404).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn two_devices_replaying_one_occurrence_share_one_event() {
    let (owner, _) = clients().await;
    let mut walk = habit("Walk");
    walk["schedules"][0]["perDay"] = json!(1);
    owner.post(HABITS, &walk, 201).await;
    let initial = owner.sync(json!({})).await;
    assert_eq!(initial["pull"][0]["data"], walk);

    // Both devices saw the same schedule before either one recorded this date.
    let first = event("t1-2024-02-29");
    let request = json!({"cursor":initial["cursor"],"push":[{
        "kind":"completions","id":first["id"],"data":first,"base":null,"updatedAt":100
    }]});
    let saved = owner.sync(request.clone()).await;
    let seq = saved["accepted"][0]["seq"]
        .as_i64()
        .expect("accepted event");
    assert_eq!(saved["cursor"], seq);
    assert_eq!(saved["pull"], json!([]));

    let replay = owner.sync(request).await;
    assert_eq!(replay["accepted"], json!([]));
    assert_eq!(replay["rejected"][0]["reason"], "conflict");
    assert_eq!(
        replay["rejected"][0]["current"],
        json!({"seq":seq,"data":first,"updatedAt":100})
    );
    assert_eq!(
        replay["pull"],
        json!([{
            "kind":"completions","id":first["id"],"data":first,"seq":seq,"updatedAt":100
        }])
    );
    assert_eq!(
        owner.get(EVENTS, 200).await,
        json!({"items":[first],"total":1})
    );

    // A completion recorded directly in Habits travels back on the next pull.
    let mut next = event("second");
    next["day"] = json!("2024-03-01");
    next["recordedAt"] = json!("2024-03-01T16:30:00Z");
    owner.post(EVENTS, &next, 201).await;
    let delta = owner.sync(json!({"cursor":replay["cursor"]})).await;
    assert_eq!(delta["pull"].as_array().expect("records").len(), 1);
    assert_eq!(delta["pull"][0]["data"], next);
    let caught_up = owner.sync(json!({"cursor":delta["cursor"]})).await;
    assert_eq!(caught_up["pull"], json!([]));
    assert_eq!(owner.get(HABIT, 200).await["data"], walk);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn taskies_requires_consent_and_a_session() {
    let (mut owner, _) = clients().await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    owner.markers = vec!["1"];
    owner.post(SYNC, &json!({}), 403).await;
    owner.markers.clear();
    assert_eq!(owner.sync(json!({})).await["pull"][0]["id"], "walk");

    let (mut linked, other) = clients_with_links(true).await;
    other.post(HABITS, &habit("Walk"), 201).await;
    for markers in [vec!["0"], vec!["1", "1"], vec!["1, 1"]] {
        linked.markers = markers;
        linked.post(SYNC, &json!({}), 400).await;
    }
    linked.markers = vec!["1"];
    assert_eq!(linked.sync(json!({})).await["pull"], json!([]));
    linked.token = None;
    linked.post(SYNC, &json!({}), 401).await;
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn stale_devices_cannot_change_links() {
    let (mut owner, _) = clients_with_links(true).await;
    let mut walk = habit("Walk");
    walk["links"] = json!([]);
    let mut edit = json!({"kind":"habits","id":"walk","data":walk,"updatedAt":10});
    let initial = owner.sync(json!({"push":[edit]})).await;
    owner.markers = vec!["1"];
    edit["updatedAt"] = json!(20);
    let stale = owner.sync(json!({"push":[edit]})).await;
    assert_eq!(stale["rejected"][0]["current"]["data"], walk);

    let mut link = json!({"kind":"habits","id":"walk","data":habit("Walk"),"updatedAt":15,"base":initial["cursor"]});
    let linked = owner.sync(json!({"push":[link]})).await;
    assert_eq!(linked["accepted"][0]["id"], "walk");
    owner.markers.clear();
    edit["base"] = initial["cursor"].clone();
    let stale = owner.sync(json!({"push":[edit]})).await;
    assert_eq!(stale["rejected"][0]["current"]["data"], habit("Walk"));
    edit["base"] = linked["cursor"].clone();
    let unlinked = owner.sync(json!({"push":[edit]})).await;
    assert_eq!(unlinked["accepted"][0]["id"], "walk");
    link["updatedAt"] = json!(30);
    let stale = owner.sync(json!({"push":[link]})).await;
    assert_eq!(stale["rejected"][0]["current"]["data"], walk);
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn scheduled_undo_and_readd_require_the_latest_revision() {
    let (mut owner, _) = clients_with_links(true).await;
    owner.post(HABITS, &habit("Walk"), 201).await;
    let id = format!("occurrence-{}", "a".repeat(64));
    let mut log = json!({"kind":"completions","id":id,"data":event(&id),"updatedAt":10,"base":1});
    let missing = owner.sync(json!({"push":[log]})).await;
    assert_eq!(missing["rejected"][0]["reason"], "invalid");
    log["base"] = Value::Null;
    owner.markers = vec!["1"];
    let saved = owner.sync(json!({"push":[log]})).await;
    let seq = &saved["accepted"][0]["seq"];
    assert!(seq.is_number());
    owner.markers.clear();
    log["updatedAt"] = json!(20);
    let duplicate = owner.sync(json!({"push":[log]})).await;
    assert_eq!(&duplicate["rejected"][0]["current"]["seq"], seq);

    let undo = json!({"kind":"completions","id":id,"data":null,"base":seq,"updatedAt":5});
    let removed = owner.sync(json!({"push":[undo]})).await;
    let tombstone = &removed["accepted"][0]["seq"];
    assert!(tombstone.is_number());
    let replay = owner.sync(json!({"push":[log]})).await;
    assert_eq!(
        replay["rejected"][0]["current"],
        json!({"seq":tombstone,"data":null,"updatedAt":5})
    );
    log["base"] = tombstone.clone();
    let restored = owner.sync(json!({"push":[log]})).await;
    assert_eq!(restored["accepted"][0]["id"], id);
    let mut stale = undo;
    stale["updatedAt"] = json!(30);
    let replay = owner.sync(json!({"push":[stale]})).await;
    assert_eq!(replay["rejected"][0]["current"]["data"], event(&id));
    assert_eq!(owner.get(EVENTS, 200).await["items"], json!([event(&id)]));
}

fn seal(keys: &Keys, kind: &str, id: &str, data: &Value) -> Value {
    let envelope = keys
        .seal_value(&mut OsRandom, LABEL, kind, id, data)
        .expect("envelope");
    json!({"kind":kind,"id":id,"data":envelope,"updatedAt":10})
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn an_encrypted_account_takes_only_records_under_its_key() {
    let (mut owner, other) = clients_with_links(true).await;
    let walk = habit("Walk");
    let plain = json!({"kind":"habits","id":"walk","data":walk,"updatedAt":10});
    let stranger = Keys::generate(&mut OsRandom);
    let refused = owner
        .post(
            SYNC,
            &json!({"push":[seal(&stranger, "habits", "walk", &walk)]}),
            409,
        )
        .await;
    assert_eq!(refused["code"], "ENCRYPTION_OFF");

    let keys = owner.create_vault().await;
    for (change, code) in [
        (plain.clone(), "ENCRYPTION_REQUIRED"),
        (
            seal(&stranger, "habits", "walk", &walk),
            "ENCRYPTION_KEY_REPLACED",
        ),
    ] {
        let sealed = seal(&keys, "habits", "run", &walk);
        let refused = owner
            .post(SYNC, &json!({"push":[sealed, change]}), 409)
            .await;
        assert_eq!(refused["code"], code);
    }
    for (method, path, body) in [
        ("GET", HABITS, Value::Null),
        ("POST", HABITS, walk.clone()),
        ("GET", HABIT, Value::Null),
        ("PUT", HABIT, walk.clone()),
        ("DELETE", HABIT, Value::Null),
        ("GET", SUMMARY, Value::Null),
        ("GET", EVENTS, Value::Null),
        ("POST", EVENTS, event("first")),
        ("DELETE", EVENT, Value::Null),
    ] {
        let refused = owner.send(method, path, body.to_string(), 409).await;
        assert_eq!(refused["code"], "ENCRYPTION_REQUIRED", "{method} {path}");
    }
    owner.markers = vec!["1"];
    let refused = owner.post(SYNC, &json!({}), 409).await;
    assert_eq!(refused["code"], "ENCRYPTION_REQUIRED");
    owner.markers.clear();
    assert_eq!(owner.sync(json!({})).await["pull"], json!([]));

    let mut leaky = seal(&keys, "habits", "walk", &walk);
    leaky["data"]["name"] = json!("Walk");
    let derived = seal(&keys, "completions", "occurrence-a", &event("occurrence-a"));
    let sealed = seal(&keys, "habits", "run", &walk);
    let result = owner.sync(json!({"push":[leaky, derived, sealed]})).await;
    assert_eq!(result["rejected"].as_array().expect("rejected").len(), 2);
    assert_eq!(result["accepted"][0]["id"], "run");

    // A change based on an older revision cannot win by its time alone.
    let mut late = seal(&keys, "habits", "run", &walk);
    late["updatedAt"] = json!(99);
    let conflict = owner.sync(json!({"push":[late]})).await;
    assert_eq!(conflict["rejected"][0]["reason"], "conflict");
    assert_eq!(
        conflict["rejected"][0]["current"]["data"],
        sealed_data(&result, &conflict)
    );

    // Encryption is a choice of each account.
    assert_eq!(
        other.sync(json!({"push":[plain]})).await["accepted"][0]["id"],
        "walk"
    );
}

/// The stored envelope as the pull of `conflict` shows it.
fn sealed_data(accepted: &Value, conflict: &Value) -> Value {
    assert_eq!(conflict["pull"][0]["seq"], accepted["accepted"][0]["seq"]);
    conflict["pull"][0]["data"].clone()
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn a_dump_of_an_encrypted_account_holds_no_content() {
    let (owner, _) = clients().await;
    let walk = habit("Secret Walk");
    let old = format!("occurrence-{}", "a".repeat(64));
    let gone = format!("occurrence-{}", "b".repeat(64));
    owner.post(HABITS, &walk, 201).await;
    for id in [&old, &gone] {
        owner.post(EVENTS, &event(id), 201).await;
    }
    owner
        .send("DELETE", &format!("{EVENTS}/{gone}"), Body::empty(), 204)
        .await;
    let before = owner.sync(json!({})).await;
    let revision = |id: &str| {
        let records = before["pull"].as_array().expect("records");
        records
            .iter()
            .find(|record| record["id"] == id)
            .expect("stored record")["seq"]
            .clone()
    };

    let keys = owner.create_vault().await;
    let mut sealed = seal(&keys, "habits", "walk", &walk);
    sealed["base"] = revision("walk");
    let erase = |id: &str| json!({"kind":"completions","id":id,"data":null,"updatedAt":10,"base":revision(id)});
    let push = json!([
        sealed,
        seal(&keys, "completions", "slot-a", &event("slot-a")),
        erase(&old),
        erase(&gone)
    ]);
    let saved = owner
        .sync(json!({"cursor":before["cursor"],"push":push}))
        .await;
    assert_eq!(saved["accepted"].as_array().expect("accepted").len(), 4);
    assert_eq!(saved["rejected"], json!([]));

    let dump: Vec<String> = sqlx::query_scalar(
        "SELECT to_jsonb(h)::text FROM habits h UNION ALL SELECT to_jsonb(c)::text FROM completions c",
    )
    .fetch_all(&owner.db)
    .await
    .expect("dump");
    assert_eq!(dump.len(), 2);
    let dump = dump.join("\n");
    for content in [
        "Secret",
        "Health",
        "FREQ",
        "2024",
        "tasks.example",
        "occurrence",
        "habitId",
    ] {
        assert!(!dump.contains(content), "{content} in {dump}");
    }
    assert!(dump.contains("\"habit_id\": null"));

    // A second device opens everything. A record served under another id or kind does not open.
    let pull = owner.sync(json!({})).await["pull"].clone();
    let envelope = serde_json::from_value(pull[0]["data"].clone()).expect("envelope");
    let opened: Value = keys
        .open_value(LABEL, "habits", "walk", &envelope)
        .expect("open");
    assert_eq!(opened, walk);
    for (kind, id) in [("habits", "run"), ("completions", "walk")] {
        assert!(
            keys.open_value::<Value>(LABEL, kind, id, &envelope)
                .is_err()
        );
    }
}

#[tokio::test]
#[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
async fn records_return_to_plaintext_before_encryption_ends() {
    let (owner, _) = clients().await;
    let walk = habit("Walk");
    let plain = |seq: &Value| json!({"push":[{"kind":"habits","id":"walk","data":walk,"updatedAt":5,"base":seq}]});
    let early = owner.post(DECRYPT, &plain(&Value::Null), 409).await;
    assert_eq!(early["code"], "ENCRYPTION_OFF");

    let keys = owner.create_vault().await;
    let sealed = seal(&keys, "habits", "walk", &walk);
    let saved = owner.sync(json!({"push":[sealed]})).await;
    let base = &saved["accepted"][0]["seq"];
    for change in [
        sealed,
        json!({"kind":"habits","id":"walk","data":null,"updatedAt":5}),
    ] {
        owner.post(DECRYPT, &json!({"push":[change]}), 400).await;
    }
    let stale = owner.post(DECRYPT, &plain(&Value::Null), 200).await;
    assert_eq!(stale["rejected"][0]["reason"], "conflict");
    owner.post(SYNC, &plain(base), 409).await;
    let written = owner.post(DECRYPT, &plain(base), 200).await;
    assert_eq!(written["accepted"][0]["id"], "walk");

    let header = owner.vault().await;
    let disable = keys.disable(&header, Some(1)).expect("proof");
    let body = serde_json::to_value(disable).expect("disable body");
    owner.post("/api/auth/vault/disable", &body, 204).await;
    assert_eq!(owner.get(HABIT, 200).await["data"], walk);
}
