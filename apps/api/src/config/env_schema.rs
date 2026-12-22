//! API configuration parsed from environment variables. See `docs/env.md`.

use habits_core::{Environment, LogLevel};
use habits_database::{DbConfig, Env, EnvError, EnvParser};
use habits_middleware::origin;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AppConfig {
    pub environment: Environment,
    pub host: String,
    pub port: u16,
    pub log_level: LogLevel,
    pub auto_migrate: bool,
    pub web_root: Option<String>,
    /// Exact origins browsers may call the API from, besides localhost in `local`.
    pub cors_allowed_origins: Vec<String>,
    pub taskies_links_enabled: bool,
    pub db: DbConfig,
}

impl AppConfig {
    pub fn parse(env: &Env) -> Result<Self, EnvError> {
        let mut parser = EnvParser::new(env);
        let environment = parser.parse::<Environment>("ENVIRONMENT");
        let host = parser
            .optional("HOST")
            .unwrap_or_else(|| "127.0.0.1".to_owned());
        let port = parser.parse_or::<u16>("PORT", 3000);
        let log_level = parser.parse_or("LOG_LEVEL", LogLevel::Info);
        let auto_migrate = parser.parse_or("AUTO_MIGRATE", true);
        let cors_entries = parser
            .optional("CORS_ALLOWED_ORIGINS")
            .map(|value| comma_list(&value))
            .unwrap_or_default();
        let cors_allowed_origins: Vec<String> = cors_entries
            .iter()
            .filter_map(|entry| origin(entry))
            .collect();

        let taskies_links_enabled = parser.parse_or("TASKIES_LINKS_ENABLED", false);
        let web_root = parser.optional("WEB_ROOT");
        if port == 0 {
            parser.reject("PORT");
        }
        // One bad entry refuses the whole list, so a typo never narrows or widens it unnoticed.
        if cors_allowed_origins.len() != cors_entries.len() {
            parser.reject("CORS_ALLOWED_ORIGINS");
        }
        parser.finish("api.config.env.invalid")?;

        Ok(Self {
            environment,
            host,
            port,
            log_level,
            auto_migrate,
            web_root,
            cors_allowed_origins,
            taskies_links_enabled,
            db: DbConfig::parse(env)?,
        })
    }
}

fn comma_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DB: [(&str, &str); 5] = [
        ("DB_HOST", "localhost"),
        ("DB_PORT", "5432"),
        ("DB_NAME", "habits"),
        ("DB_USER", "postgres"),
        ("DB_PASSWORD", "postgres"),
    ];

    fn env(extra: &[(&str, &str)]) -> Env {
        DB.iter()
            .chain(extra)
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect()
    }

    #[test]
    fn applies_defaults() {
        let config = AppConfig::parse(&env(&[("ENVIRONMENT", "local")])).expect("valid");
        assert_eq!(config.host, "127.0.0.1");
        assert_eq!(config.port, 3000);
        assert_eq!(config.log_level, LogLevel::Info);
        assert!(config.auto_migrate);
        assert!(config.cors_allowed_origins.is_empty());
        assert!(!config.taskies_links_enabled);
    }

    #[test]
    fn parses_auto_migrate() {
        let parse = |value| {
            AppConfig::parse(&env(&[
                ("ENVIRONMENT", "production"),
                ("AUTO_MIGRATE", value),
            ]))
        };
        assert!(parse("true").expect("enabled").auto_migrate);
        assert!(!parse("false").expect("manual mode").auto_migrate);
        assert_eq!(
            parse("never").expect_err("invalid").fields,
            ["AUTO_MIGRATE"]
        );
    }

    #[test]
    fn reports_invalid_values() {
        let error = AppConfig::parse(&env(&[
            ("ENVIRONMENT", "qa"),
            ("PORT", "http"),
            ("LOG_LEVEL", "loud"),
            ("TASKIES_LINKS_ENABLED", "yes"),
        ]))
        .expect_err("invalid");
        assert_eq!(
            error.fields,
            vec!["ENVIRONMENT", "PORT", "LOG_LEVEL", "TASKIES_LINKS_ENABLED"]
        );
    }

    #[test]
    fn malformed_cors_origins_stop_startup() {
        for entry in [
            "*",
            "app.example.com",
            "https://*.example.com",
            "https://app.example.com/",
            "https://app.example.com,http://app.example.com",
        ] {
            let error = AppConfig::parse(&env(&[
                ("ENVIRONMENT", "production"),
                ("CORS_ALLOWED_ORIGINS", entry),
            ]))
            .expect_err(entry);
            assert_eq!(error.fields, vec!["CORS_ALLOWED_ORIGINS"], "{entry}");
        }
    }

    #[test]
    fn splits_cors_origins() {
        let config = AppConfig::parse(&env(&[
            ("ENVIRONMENT", "local"),
            (
                "CORS_ALLOWED_ORIGINS",
                "https://app.example.com, https://tasks.example.org,",
            ),
        ]))
        .expect("valid");
        assert_eq!(
            config.cors_allowed_origins,
            vec!["https://app.example.com", "https://tasks.example.org"]
        );
    }
}
