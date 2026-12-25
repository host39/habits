use habits_core::records::Records;
use std::sync::Arc;

use habits_database::{DbPool, repositories::records::PostgresRecords};
use habits_middleware::RsAuth;
use tokio::sync::Mutex;

use crate::config::AppConfig;

/// Shared state handed to every handler via `State<AppState>`.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub db: DbPool,
    pub records: Records,
    pub postgres_records: Arc<PostgresRecords>,
    pub auth: RsAuth,
    pub tool_slot: Arc<Mutex<()>>,
}
