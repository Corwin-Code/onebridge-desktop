pub(crate) mod diagnostics;
pub(crate) mod workspace;
use super::vault;
use crate::services::sync_crypto;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use toml_edit::{value, DocumentMut, Item, Table};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Tool {
    ClaudeCode,
    CodexCli,
    #[serde(rename = "workbuddy")]
    WorkBuddy,
}
impl Tool {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude_code",
            Self::CodexCli => "codex_cli",
            Self::WorkBuddy => "workbuddy",
        }
    }
    pub(super) fn path(self) -> PathBuf {
        match self {
            Self::ClaudeCode => std::env::var_os("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .unwrap_or_else(crate::config::get_claude_config_dir)
                .join("settings.json"),
            Self::WorkBuddy => crate::workbuddy_config::config_path(),
            Self::CodexCli => std::env::var_os("CODEX_HOME")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .unwrap_or_else(crate::codex_config::get_codex_config_dir)
                .join("config.toml"),
        }
    }
}
pub(super) fn root() -> PathBuf {
    crate::config::get_home_dir()
        .join(".onebridge")
        .join("managed")
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn contents(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取配置".into()),
    };
    if !metadata.is_file() || metadata.len() > 2 << 20 {
        return Err("配置文件类型或大小不支持".into());
    }
    let mut data = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take((2 << 20) + 1).read_to_end(&mut data))
        .map_err(|_| "无法读取配置")?;
    if data.len() > 2 << 20 {
        return Err("配置文件过大".into());
    }
    Ok(Some(data))
}
pub(super) fn private_write(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("配置目录无效")?;
    fs::create_dir_all(parent).map_err(|_| "无法创建私有目录")?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|_| "无法创建私有文件")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|_| "无法设置私有权限")?;
    }
    #[cfg(windows)]
    {
        use std::process::Command;
        let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows 目录不可用")?)
            .join("System32");
        let who = Command::new(system.join("whoami.exe"))
            .args(["/user", "/fo", "csv", "/nh"])
            .output()
            .map_err(|_| "无法确认 Windows 所有者")?;
        let who = String::from_utf8_lossy(&who.stdout);
        let sid = who
            .trim()
            .rsplit(',')
            .next()
            .unwrap_or("")
            .trim_matches('"');
        if !sid.starts_with("S-1-") || !sid[2..].bytes().all(|b| b.is_ascii_digit() || b == b'-') {
            return Err("无法确认 Windows 用户 SID".into());
        }
        let acl = Command::new(system.join("icacls.exe"))
            .arg(tmp.path())
            .args(["/inheritance:r", "/grant:r", &format!("*{sid}:(F)")])
            .output()
            .map_err(|_| "无法限制 Windows 文件权限")?;
        if !acl.status.success() {
            return Err("无法限制 Windows 文件权限".into());
        }
    }
    tmp.write_all(data)
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|_| "写入配置失败")?;
    tmp.persist(path).map_err(|_| "替换配置失败")?;
    #[cfg(unix)]
    {
        fs::File::open(parent)
            .and_then(|d| d.sync_all())
            .map_err(|_| "保存目录失败")?;
    }
    Ok(())
}
// Conflicts the user can resolve are reported as stable codes. The webview
// owns their wording.
fn patched(
    tool: Tool,
    old: Option<&[u8]>,
    origin: &str,
    key: &str,
    model: &str,
) -> Result<Vec<u8>, String> {
    if !super::contains_key(key.as_bytes()) || key.len() != 74 {
        return Err("设备凭据格式无效".into());
    }
    if old.is_some_and(super::contains_key) {
        return Err("device_key_present".into());
    }
    match tool {
        Tool::ClaudeCode => {
            let mut obj: Value = serde_json::from_slice(old.unwrap_or(b"{}"))
                .map_err(|_| "Claude 配置 JSON 无效")?;
            let top = obj.as_object_mut().ok_or("Claude 配置应为对象")?;
            if top.contains_key("apiKeyHelper") {
                return Err("claude_api_key_helper".into());
            }
            let env = top
                .entry("env")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or("Claude env 配置无效")?;
            env.remove("ANTHROPIC_API_KEY");
            for name in [
                "ANTHROPIC_MODEL",
                "ANTHROPIC_DEFAULT_HAIKU_MODEL",
                "ANTHROPIC_DEFAULT_SONNET_MODEL",
                "ANTHROPIC_DEFAULT_OPUS_MODEL",
            ] {
                env.insert(name.into(), json!(model));
            }
            env.insert("ANTHROPIC_BASE_URL".into(), json!(origin));
            env.insert("ANTHROPIC_AUTH_TOKEN".into(), json!(key));
            top.insert("model".into(), json!(model));
            serde_json::to_vec_pretty(&obj).map_err(|_| "Claude 配置无法序列化".into())
        }
        Tool::WorkBuddy => {
            let source =
                std::str::from_utf8(old.unwrap_or(b"")).map_err(|_| "WorkBuddy 配置不是 UTF-8")?;
            let mut top = crate::workbuddy_config::parse_document(source, Path::new("models.json"))
                .map_err(|_| "WorkBuddy 配置 JSON 无效")?;
            if top.get("models").is_some_and(Value::is_null) {
                top.insert("models".into(), json!([]));
            }
            let models = top
                .entry("models")
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .ok_or("WorkBuddy models 应为数组")?;
            if models
                .iter()
                .any(|entry| entry["id"].as_str() == Some(model))
            {
                return Err("workbuddy_model_exists".into());
            }
            models.push(json!({"id":model, "name":format!("OneBridge · {model}"), "vendor":"OpenAI",
                "url":format!("{origin}/v1/chat/completions"), "apiKey":key, "supportsToolCall":true, "supportsImages":false}));
            if let Some(v) = top.get_mut("availableModels") {
                let list = v
                    .as_array_mut()
                    .ok_or("WorkBuddy availableModels 应为数组")?;
                if !list.iter().any(|e| e.as_str() == Some(model)) {
                    list.push(json!(model));
                }
            }
            serde_json::to_vec_pretty(&top).map_err(|_| "WorkBuddy 配置无法序列化".into())
        }
        Tool::CodexCli => {
            let text =
                std::str::from_utf8(old.unwrap_or(b"")).map_err(|_| "Codex 配置不是 UTF-8")?;
            let mut doc = text
                .parse::<DocumentMut>()
                .map_err(|_| "Codex 配置 TOML 无效")?;
            if doc.contains_key("profile") {
                return Err("codex_active_profile".into());
            }
            let providers = doc
                .entry("model_providers")
                .or_insert(Item::Table(Table::new()))
                .as_table_mut()
                .ok_or("model_providers 格式无效")?;
            if providers.contains_key("onebridge") {
                return Err("codex_provider_exists".into());
            }
            let mut p = Table::new();
            p["name"] = value("OneBridge");
            p["wire_api"] = value("responses");
            p["base_url"] = value(format!("{origin}/v1"));
            p["experimental_bearer_token"] = value(key);
            p["requires_openai_auth"] = value(false);
            p["supports_websockets"] = value(false);
            providers.insert("onebridge", Item::Table(p));
            doc["model_provider"] = value("onebridge");
            doc["model"] = value(model);
            Ok(doc.to_string().into_bytes())
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Journal {
    pub(super) binding: String,
    path: PathBuf,
    original: Option<Vec<u8>>,
    installed: String,
}
fn journal_path(folder: &Path, tool: Tool) -> PathBuf {
    folder.join(format!("{}.sealed", tool.name()))
}
fn save(folder: &Path, tool: Tool, j: &Journal, pass: &str) -> Result<(), String> {
    let bytes = serde_json::to_vec(j).map_err(|_| "无法保存恢复记录")?;
    let sealed = sync_crypto::encrypt(&bytes, pass).map_err(|_| "无法加密恢复记录")?;
    private_write(&journal_path(folder, tool), &sealed)
}
pub(super) fn read(folder: &Path, tool: Tool, pass: &str) -> Result<Option<Journal>, String> {
    let sealed = match fs::read(journal_path(folder, tool)) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取恢复记录".into()),
    };
    let bytes = sync_crypto::decrypt(&sealed, pass).map_err(|_| "无法解密恢复记录")?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| "无效的恢复记录".into())
}
pub(super) struct BoundProvider<'a> {
    pub origin: &'a str,
    pub key: &'a str,
    pub model: &'a str,
    pub binding_id: &'a str,
}

pub(super) fn install(
    folder: &Path,
    target: &Path,
    tool: Tool,
    provider: BoundProvider<'_>,
    pass: &str,
) -> Result<(), String> {
    if read(folder, tool, pass)?.is_some() {
        return Err("请先恢复此工具的已有接管".into());
    }
    let old = contents(target)?;
    let new = patched(
        tool,
        old.as_deref(),
        provider.origin,
        provider.key,
        provider.model,
    )?;
    workspace::archive(folder, tool, target, old.as_deref(), None, "connect", pass)?;
    let j = Journal {
        binding: provider.binding_id.into(),
        path: target.into(),
        original: old,
        installed: digest(&new),
    };
    if contents(target)? != j.original {
        return Err("配置刚刚发生变化，已停止接管".into());
    }
    save(folder, tool, &j, pass)?;
    if let Err(err) = private_write(target, &new) {
        if contents(target)? == j.original {
            forget(folder, tool)?;
        }
        return Err(err);
    }
    Ok(())
}
// Preserve the journal until both local restoration and remote revocation have
// succeeded. A retry after a crash recognizes the exact original bytes.
pub(super) fn actual_key(j: &Journal, tool: Tool) -> Result<String, String> {
    let raw = contents(&j.path)?.ok_or("CLI 配置不存在")?;
    if digest(&raw) != j.installed {
        return Err("config_modified".into());
    }
    let value = match tool {
        Tool::ClaudeCode => serde_json::from_slice::<Value>(&raw)
            .ok()
            .and_then(|v| v["env"]["ANTHROPIC_AUTH_TOKEN"].as_str().map(str::to_owned)),
        Tool::WorkBuddy => serde_json::from_slice::<Value>(&raw).ok().and_then(|v| {
            v["models"]
                .as_array()?
                .iter()
                .filter_map(|m| m["apiKey"].as_str())
                .find(|k| k.len() == 74 && super::contains_key(k.as_bytes()))
                .map(str::to_owned)
        }),
        Tool::CodexCli => std::str::from_utf8(&raw)
            .ok()
            .and_then(|s| s.parse::<DocumentMut>().ok())
            .and_then(|d| {
                d["model_providers"]["onebridge"]["experimental_bearer_token"]
                    .as_str()
                    .map(str::to_owned)
            }),
    };
    value
        .filter(|s| s.len() == 74 && super::contains_key(s.as_bytes()))
        .ok_or_else(|| "CLI 中没有有效设备凭据".into())
}
pub(super) fn restore(j: &Journal) -> Result<(), String> {
    let current = contents(&j.path)?;
    if current == j.original {
        return Ok(());
    }
    if current.as_deref().map(digest).as_ref() != Some(&j.installed) {
        return Err("config_modified".into());
    }
    match &j.original {
        Some(b) => private_write(&j.path, b),
        None => fs::remove_file(&j.path).map_err(|_| "恢复配置失败".into()),
    }
}
pub(super) fn forget(folder: &Path, tool: Tool) -> Result<(), String> {
    fs::remove_file(journal_path(folder, tool)).map_err(|_| "清理恢复记录失败".into())
}
pub(super) fn password() -> Result<String, String> {
    if let Some(s) = vault::read("restore-key")? {
        return Ok(s);
    };
    let s = format!("{}{}", Uuid::new_v4(), Uuid::new_v4());
    vault::put("restore-key", &s)?;
    Ok(s)
}
pub(super) fn installation() -> Result<String, String> {
    let p = root().join("installation");
    if let Some(raw) = contents(&p)? {
        let s = std::str::from_utf8(&raw).map_err(|_| "安装标识格式无效")?;
        return Uuid::parse_str(s)
            .map(|v| v.to_string())
            .map_err(|_| "安装标识格式无效".into());
    }
    let id = Uuid::new_v4().to_string();
    private_write(&p, id.as_bytes())?;
    Ok(id)
}
pub(super) fn local(tool: Tool) -> Value {
    let executable = match tool {
        Tool::ClaudeCode => "claude",
        Tool::CodexCli => "codex",
        Tool::WorkBuddy => "workbuddy",
    };
    let installed = std::env::var_os("PATH").is_some_and(|path| {
        std::env::split_paths(&path).any(|d| {
            [
                executable,
                &format!("{executable}.exe"),
                &format!("{executable}.cmd"),
            ]
            .iter()
            .any(|n| d.join(n).is_file())
        })
    });
    let path = tool.path();
    let installed = installed
        || (tool == Tool::WorkBuddy
            && (Path::new("/Applications/WorkBuddy.app").is_dir()
                || std::env::var_os("LOCALAPPDATA").is_some_and(|base| {
                    PathBuf::from(base)
                        .join("Programs/WorkBuddy/WorkBuddy.exe")
                        .is_file()
                })));
    json!({"installed":installed,"has_config":path.is_file(),"config_path":path,"managed":journal_path(&root(),tool).is_file()})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_tools_restore_exact_file_and_detect_conflict() {
        let tmp = tempfile::tempdir().unwrap();
        let key = format!("ob_device_{}", "f".repeat(64));
        let pass = "test-only";
        for (tool, original) in [
            (Tool::WorkBuddy, br#"{"models":[{"id":"previous","extra":true}],"availableModels":["previous"],"extra":true}"#.as_slice()),
            (
                Tool::ClaudeCode,
                b"{\"env\":{\"KEEP\":\"yes\",\"ANTHROPIC_API_KEY\":\"previous\"}}".as_slice(),
            ),
            (
                Tool::CodexCli,
                b"# retained\nmodel = 'previous'\n".as_slice(),
            ),
        ] {
            let path = tmp.path().join(tool.name());
            fs::write(&path, original).unwrap();
            install(
                tmp.path(),
                &path,
                tool,
                BoundProvider {
                    origin: "https://gateway.invalid",
                    key: &key,
                    model: "fixture",
                    binding_id: "binding",
                },
                pass,
            )
            .unwrap();
            let installed = fs::read(&path).unwrap();
            assert!(super::super::contains_key(&installed));
            let journal = read(tmp.path(), tool, pass).unwrap().unwrap();
            assert!(!super::super::contains_key(
                &fs::read(journal_path(tmp.path(), tool)).unwrap()
            ));
            assert_eq!(actual_key(&journal,tool).unwrap(),key);
            #[cfg(unix)] {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
            }
            if tool==Tool::WorkBuddy {
                let doc:Value=serde_json::from_slice(&installed).unwrap();
                assert_eq!(doc["models"][0]["extra"],true);
                assert_eq!(doc["models"][1]["url"],"https://gateway.invalid/v1/chat/completions");
                assert_eq!(doc["availableModels"],json!(["previous","fixture"]));
            }
            fs::write(&path, b"external change").unwrap();
            assert!(restore(&journal).is_err());
            assert_eq!(fs::read(&path).unwrap(), b"external change");
            fs::write(&path, installed).unwrap();
            restore(&journal).unwrap();
            assert_eq!(fs::read(&path).unwrap(), original);
            forget(tmp.path(), tool).unwrap();
        }
    }
}
