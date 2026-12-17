pub(crate) mod control;
mod managed;
pub(crate) mod shell;
mod vault;

use crate::error::AppError;
use regex::bytes::Regex;
use rusqlite::Connection;
use std::{borrow::Cow, sync::OnceLock};

fn matcher() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"ob_device_[0-9a-f]{64}").expect("device key pattern"))
}
pub(crate) fn contains_key(bytes: &[u8]) -> bool {
    matcher().is_match(bytes)
}
pub(crate) fn redact(bytes: &[u8]) -> Cow<'_, [u8]> {
    matcher().replace_all(bytes, &b"[OneBridge device key removed]"[..])
}

fn column_predicates(conn: &Connection, prefix: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let mut tables = conn.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )?;
    let names = tables
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let quote = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
    let mut result = Vec::new();
    for name in names {
        let mut cols=conn.prepare("SELECT name FROM pragma_table_info(?1) WHERE upper(type) NOT IN ('INTEGER','REAL','NUMERIC','BOOLEAN')")?;
        let fields = cols
            .query_map([&name], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if !fields.is_empty() {
            let cond = fields
                .iter()
                .map(|f| format!("instr(CAST({prefix}{} AS TEXT),'ob_device_')>0", quote(f)))
                .collect::<Vec<_>>()
                .join(" OR ");
            result.push((name, cond))
        }
    }
    Ok(result)
}
pub(crate) fn protect_database(conn: &Connection) -> Result<(), AppError> {
    let fail = |e: rusqlite::Error| AppError::Database(e.to_string());
    for (name, cond) in column_predicates(conn, "NEW.").map_err(fail)? {
        let table = name.replace('"', "\"\"");
        for operation in ["INSERT", "UPDATE"] {
            conn.execute_batch(&format!("CREATE TEMP TRIGGER IF NOT EXISTS \"ob_guard_{operation}_{table}\" BEFORE {operation} ON main.\"{table}\" WHEN {cond} BEGIN SELECT RAISE(ABORT,'managed device credentials cannot be stored'); END")).map_err(fail)?;
        }
    }
    Ok(())
}
pub(crate) fn validate_database(conn: &Connection) -> Result<(), AppError> {
    let fail = |e: rusqlite::Error| AppError::Database(e.to_string());
    for (name, cond) in column_predicates(conn, "").map_err(fail)? {
        let sql = format!(
            "SELECT EXISTS(SELECT 1 FROM \"{}\" WHERE {cond})",
            name.replace('"', "\"\"")
        );
        if conn
            .query_row(&sql, [], |r| r.get::<_, bool>(0))
            .map_err(fail)?
        {
            return Err(AppError::Config("备份含有托管设备 Key".into()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn managed_credentials_stay_out_of_persistent_outputs() {
        let db = crate::database::Database::memory().unwrap();
        let key = format!("ob_device_{}", "b".repeat(64));
        assert!(db.set_setting("candidate", &key).is_err());
        db.set_setting("candidate", "binding-id-only").unwrap();
        assert!(!contains_key(db.export_sql_string().unwrap().as_bytes()));
        assert!(!contains_key(
            db.export_sql_string_for_sync().unwrap().as_bytes()
        ));
        assert!(!contains_key(&redact(
            format!("Authorization: Bearer {key}").as_bytes()
        )));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wallet.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE providers(config TEXT);")
            .unwrap();
        protect_database(&conn).unwrap();
        assert!(conn
            .execute("INSERT INTO providers VALUES(?1)", [&key])
            .is_err());
        conn.execute("INSERT INTO providers VALUES('binding id')", [])
            .unwrap();
        assert!(conn
            .execute("UPDATE providers SET config=?1", [&key])
            .is_err());
        let mut backup = Connection::open(dir.path().join("backup.db")).unwrap();
        rusqlite::backup::Backup::new(&conn, &mut backup)
            .unwrap()
            .run_to_completion(16, std::time::Duration::from_millis(1), None)
            .unwrap();
        for f in std::fs::read_dir(dir.path()).unwrap() {
            assert!(!contains_key(&std::fs::read(f.unwrap().path()).unwrap()));
        }
    }
}
