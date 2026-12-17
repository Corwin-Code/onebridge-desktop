//! All inspection stays local. Shell files are treated as text, never sourced.
//! Only allowlisted field names and a projected configuration cross the IPC boundary.
use super::*;
use std::collections::BTreeSet;

const WATCH: &[&str] = &[
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_MODEL",
    "OPENAI_BASE_URL",
    "OPENAI_API_KEY",
    "OPENAI_API_BASE",
    "CODEX_HOME",
    "CLAUDE_CONFIG_DIR",
    "WORKBUDDY_CONFIG_DIR",
    "CODEBUDDY_CONFIG_DIR",
];
fn assignment(line: &str) -> Option<&'static str> {
    let s = line.trim_start();
    let s = s
        .strip_prefix("export ")
        .or_else(|| s.strip_prefix("export\t"))
        .unwrap_or(s)
        .trim_start();
    let (key, value) = s.split_once('=')?;
    if matches!(value.trim(), "" | "''" | "\"\"") {
        return None;
    }
    WATCH.iter().copied().find(|w| *w == key.trim())
}
fn scan(home: &Path) -> Vec<Value> {
    let mut rows = Vec::new();
    for name in [
        ".zshenv",
        ".zprofile",
        ".zshrc",
        ".bash_profile",
        ".bashrc",
        ".profile",
    ] {
        let path = home.join(name);
        let Ok(meta) = path.symlink_metadata() else {
            continue;
        };
        if !meta.is_file() || meta.len() > 512 * 1024 {
            continue;
        }
        if let Ok(text) = fs::read_to_string(&path) {
            let fields = text.lines().filter_map(assignment).collect::<BTreeSet<_>>();
            for field in fields {
                rows.push(json!({"name":field,"source":name}))
            }
        }
    }
    rows
}

pub(crate) fn on_path(cmd: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|s| {
        std::env::split_paths(&s)
            .filter(|p| p.is_absolute())
            .any(|dir| {
                #[cfg(windows)]
                let extensions = [".exe", ".cmd", ".bat", ".com"];
                #[cfg(not(windows))]
                let extensions = [""];
                extensions.iter().any(|ext| {
                    let Ok(meta) = dir.join(format!("{cmd}{ext}")).metadata() else {
                        return false;
                    };
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        if meta.permissions().mode() & 0o111 == 0 {
                            return false;
                        }
                    }
                    meta.is_file()
                })
            })
    })
}
pub(crate) fn doctor() -> Value {
    let mut issues = scan(&crate::config::get_home_dir());
    for &name in WATCH {
        if std::env::var_os(name).is_some_and(|s| !s.is_empty()) {
            issues.push(json!({"name":name,"source":"env"}));
        }
    }
    json!({"issues":issues,"path":workspace::environment()})
}

fn field(rows: &mut Vec<Value>, name: &str, old: Option<&str>, new: Option<&str>) {
    if old != new {
        // Never reflect raw pre-existing model names, URLs, keys or helper commands.
        // The new values come solely from the sanitized projection below.
        rows.push(json!({"name":name,"old":old.map(|_|"••••"),"new":new}));
    }
}
fn projection(
    t: Tool,
    original: Option<&[u8]>,
    origin: &str,
    model: &str,
) -> Result<Value, String> {
    if model.is_empty()
        || model.len() > 160
        || !model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./:".contains(&b))
        || crate::onebridge::contains_key(model.as_bytes())
    {
        return Err("模型名称不可用".into());
    }
    let mut changes = vec![];
    // Use the same conflict checks and patch algorithm as takeover. Nothing is written.
    let after = workspace::masked_projection(t, original, origin, model)?.into_bytes();
    match t {
        Tool::ClaudeCode => {
            let old: Value =
                serde_json::from_slice(original.unwrap_or(b"{}")).map_err(|_| "配置无效")?;
            let next: Value = serde_json::from_slice(&after).map_err(|_| "配置无效")?;
            for name in [
                "ANTHROPIC_BASE_URL",
                "ANTHROPIC_MODEL",
                "ANTHROPIC_DEFAULT_HAIKU_MODEL",
                "ANTHROPIC_DEFAULT_SONNET_MODEL",
                "ANTHROPIC_DEFAULT_OPUS_MODEL",
                "ANTHROPIC_AUTH_TOKEN",
                "ANTHROPIC_API_KEY",
            ] {
                field(
                    &mut changes,
                    &format!("env.{name}"),
                    old["env"][name].as_str(),
                    next["env"][name].as_str(),
                );
            }
            field(&mut changes, "model", old["model"].as_str(), Some(model));
        }
        Tool::CodexCli => {
            let parse = |b: &[u8]| {
                std::str::from_utf8(b)
                    .ok()
                    .and_then(|s| s.parse::<DocumentMut>().ok())
                    .ok_or("配置无效")
            };
            let old = parse(original.unwrap_or_default())?;
            let new = parse(&after)?;
            for k in ["model", "model_provider"] {
                field(
                    &mut changes,
                    k,
                    old.get(k).and_then(Item::as_str),
                    new[k].as_str(),
                );
            }
            if let Some(table) = new["model_providers"]["onebridge"].as_table() {
                for (k, v) in table.iter() {
                    let text = v.to_string();
                    field(
                        &mut changes,
                        &format!("model_providers.onebridge.{k}"),
                        None,
                        Some(text.trim()),
                    );
                }
            }
        }
        Tool::WorkBuddy => {
            let new: Value = serde_json::from_slice(&after).map_err(|_| "配置无效")?;
            let row = new["models"]
                .as_array()
                .and_then(|v| v.last())
                .and_then(Value::as_object)
                .ok_or("配置无效")?;
            for (k, v) in row {
                field(
                    &mut changes,
                    &format!("models[+].{k}"),
                    None,
                    Some(&v.to_string()),
                );
            }
            if new.get("availableModels").is_some() {
                let old = crate::workbuddy_config::parse_document(
                    std::str::from_utf8(original.unwrap_or_default()).unwrap_or_default(),
                    Path::new("models.json"),
                )
                .map_err(|_| "配置无效")?;
                if old.get("availableModels") != new.get("availableModels") {
                    field(&mut changes, "availableModels[+]", None, Some(model));
                }
            }
        }
    }
    Ok(json!({"changes":changes}))
}

pub(crate) fn changes(t: Tool, origin: &str, model: &str) -> Result<Value, String> {
    let f = root();
    if journal_path(&f, t).is_file() {
        let j = read(&f, t, &password()?)?.ok_or("无法读取恢复记录")?;
        actual_key(&j, t)?;
        return projection(t, j.original.as_deref(), origin, model);
    }
    projection(t, contents(&t.path())?.as_deref(), origin, model)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn doctor_reports_names_and_sources_without_values_or_execution() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join(".zshrc");
        fs::write(&f,"# export OPENAI_API_KEY=secret\nexport ANTHROPIC_BASE_URL=$(exit 3)\n  OPENAI_BASE_URL='secret'\nexport ANTHROPIC_MODEL=''\nexport OTHER=secret\n").unwrap();
        let findings = scan(dir.path());
        assert_eq!(findings.len(), 2);
        assert_eq!(findings[0]["source"], ".zshrc");
        let data = json!(findings).to_string();
        assert!(!data.contains("secret") && !data.contains("exit") && !data.contains("API_KEY"));
    }
    #[test]
    fn preview_never_returns_existing_values_or_credentials() {
        for (tool, original) in [
            (
                Tool::ClaudeCode,
                r#"{"env":{"ANTHROPIC_BASE_URL":"private","ANTHROPIC_API_KEY":"private","OTHER":"private"}}"#,
            ),
            (Tool::CodexCli, "model='private'\nsecret='private'"),
            (
                Tool::WorkBuddy,
                r#"{"models":[{"id":"private","apiKey":"private"}],"availableModels":[]}"#,
            ),
        ] {
            let result = projection(
                tool,
                Some(original.as_bytes()),
                "https://api.onebridge.site",
                "model-a",
            )
            .unwrap()
            .to_string();
            assert!(!result.contains("private"));
            assert!(!crate::onebridge::contains_key(result.as_bytes()));
            assert!(result.contains("ONEBRIDGE_DEVICE_KEY") && result.contains("model-a"));
            assert!(projection(
                tool,
                None,
                "https://api.onebridge.site",
                &format!("ob_device_{}", "b".repeat(64))
            )
            .is_err());
        }
    }
}
