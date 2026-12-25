//! Local configuration history and native provider selection. Only metadata
//! and masked previews cross IPC. The restore password stays in the OS vault.
use super::*;
use chrono::Utc;

pub(crate) const TOOLS: [Tool; 3] = [Tool::ClaudeCode, Tool::CodexCli, Tool::WorkBuddy];

#[derive(Serialize, Deserialize, Clone)]
struct Snapshot {
    id: Uuid,
    tool: Tool,
    created: String,
    reason: String,
    route: String,
    model: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct FileCopy {
    meta: Snapshot,
    path: PathBuf,
    content: Option<Vec<u8>>,
}
#[derive(Serialize, Deserialize)]
struct Provider {
    id: Uuid,
    tool: Tool,
    name: String,
    url: String,
    model: String,
}

fn load_list<T: serde::de::DeserializeOwned>(folder: &Path, file: &str) -> Result<Vec<T>, String> {
    match contents(&folder.join(file))? {
        None => Ok(vec![]),
        Some(raw) => serde_json::from_slice(&raw).map_err(|_| "本机记录无法读取".to_owned()),
    }
}
fn write_json<T: Serialize>(p: &Path, v: &T) -> Result<(), String> {
    private_write(p, &serde_json::to_vec(v).map_err(|_| "无法保存本机记录")?)
}
fn active_path(folder: &Path, t: Tool) -> PathBuf {
    folder.join(format!("{}-route.json", t.name()))
}
fn route(folder: &Path, t: Tool, content: Option<&[u8]>) -> Result<String, String> {
    let Some(bytes) = contents(&active_path(folder, t))? else {
        return Ok("official".into());
    };
    let record: Value = serde_json::from_slice(&bytes).map_err(|_| "本机线路记录无法读取")?;
    if content.is_some_and(|v| record["digest"] == digest(v)) {
        return Ok(record["route"].as_str().unwrap_or("official").to_owned());
    }
    Ok("official".into())
}
fn current_model(t: Tool, raw: &[u8]) -> Option<String> {
    match t {
        Tool::ClaudeCode => serde_json::from_slice::<Value>(raw).ok()?["model"]
            .as_str()
            .map(str::to_owned),
        Tool::CodexCli => std::str::from_utf8(raw)
            .ok()?
            .parse::<DocumentMut>()
            .ok()?
            .get("model")?
            .as_str()
            .map(str::to_owned),
        Tool::WorkBuddy => serde_json::from_slice::<Value>(raw).ok()?["models"]
            .as_array()?
            .iter()
            .find(|m| {
                m["apiKey"]
                    .as_str()
                    .is_some_and(|k| super::super::contains_key(k.as_bytes()))
            })?["id"]
            .as_str()
            .map(str::to_owned),
    }
}

fn snapshots(f: &Path) -> Result<Vec<Snapshot>, String> {
    load_list(f, "snapshots.json")
}
fn providers(f: &Path) -> Result<Vec<Provider>, String> {
    load_list(f, "providers.json")
}
fn copy_path(f: &Path, id: Uuid) -> PathBuf {
    f.join("history").join(format!("{id}.sealed"))
}
fn encrypt<T: Serialize>(data: &T, pass: &str) -> Result<Vec<u8>, String> {
    let json = serde_json::to_vec(data).map_err(|_| "无法保存快照")?;
    sync_crypto::encrypt(&json, pass).map_err(|_| "无法加密快照".to_owned())
}
fn decrypt<T: serde::de::DeserializeOwned>(file: &Path, pass: &str) -> Result<T, String> {
    let data = fs::read(file).map_err(|_| "本机快照不存在")?;
    let plain = sync_crypto::decrypt(&data, pass).map_err(|_| "无法解密快照")?;
    serde_json::from_slice(&plain).map_err(|_| "快照数据不完整".to_owned())
}

// A managed snapshot never stores a replayable device key. Restoring it uses
// the current binding or requests a new binding using the normal contract.
pub(super) fn archive(
    folder: &Path,
    t: Tool,
    path: &Path,
    old: Option<&[u8]>,
    managed: Option<&Journal>,
    reason: &str,
    pass: &str,
) -> Result<(), String> {
    let (route, model, content) = if let Some(j) = managed {
        (
            "onebridge".to_owned(),
            old.and_then(|v| current_model(t, v)),
            j.original.clone(),
        )
    } else {
        (route(folder, t, old)?, None, old.map(Vec::from))
    };
    if content.as_deref().is_some_and(super::super::contains_key) {
        return Err("请先处理已有的设备配置".into());
    }
    let mut list = snapshots(folder)?;
    let meta = Snapshot {
        id: Uuid::new_v4(),
        tool: t,
        created: Utc::now().to_rfc3339(),
        reason: reason.to_owned(),
        route,
        model,
    };
    let record = FileCopy {
        meta: meta.clone(),
        path: path.into(),
        content,
    };
    private_write(&copy_path(folder, meta.id), &encrypt(&record, pass)?)?;
    list.insert(0, meta);
    write_json(&folder.join("snapshots.json"), &list)
}

pub(crate) fn before_restore(t: Tool, j: &Journal, pass: &str) -> Result<(), String> {
    if j.path != t.path() {
        return Err("本机配置位置已变更，请先核对路径".into());
    }
    let raw = contents(&j.path)?;
    if raw.as_deref().map(digest).as_ref() == Some(&j.installed) {
        archive(
            &root(),
            t,
            &j.path,
            raw.as_deref(),
            Some(j),
            "disconnect",
            pass,
        )?;
    }
    Ok(())
}

pub(crate) fn details() -> Result<Value, String> {
    let f = root();
    let mut state = json!({"providers":providers(&f)?,"snapshots":snapshots(&f)?});
    for t in TOOLS {
        let raw = contents(&t.path());
        let path = t.path();
        let short = path
            .strip_prefix(crate::config::get_home_dir())
            .ok()
            .map(|p| format!("~/{}", p.to_string_lossy().replace('\\', "/")));
        let mut tool = json!({"short_path":short});
        if let Ok(raw) = raw {
            if journal_path(&f, t).is_file() {
                let pass = password()?;
                if let Some(j) = read(&f, t, &pass)? {
                    tool["route"] = json!("onebridge");
                    tool["binding"] = json!(j.binding);
                    tool["model"] = json!(raw.as_deref().and_then(|v| current_model(t, v)));
                    if let Ok(k) = actual_key(&j, t) {
                        tool["masked"] =
                            json!(format!("{}••••••••{}", &k[..10], &k[k.len() - 4..]));
                    } else {
                        tool["conflict"] = json!(true);
                    }
                }
            } else {
                tool["route"] = json!(route(&f, t, raw.as_deref())?);
            }
        } else {
            tool["conflict"] = json!(true);
        }
        state[t.name()] = tool;
    }
    if let Ok(Some(i)) = contents(&f.join("installation")) {
        if let Ok(id) = Uuid::try_parse_ascii(&i) {
            state["installation"] = json!(id)
        }
    }
    Ok(state)
}

pub(crate) fn preview(t: Tool, origin: &str, model: &str) -> Result<Value, String> {
    // Construct a complete, shareable projection of the fields we manage.
    // Never render unrelated credentials from the user's file or export a usable token.
    let text = masked_projection(t, None, origin, model)?;
    Ok(json!({"text":text,"exists":t.path().is_file()}))
}

// The checks a takeover would fail on locally, run before the gateway issues a
// key that would only have to be revoked.
pub(crate) fn preflight(t: Tool, origin: &str, model: &str) -> Result<(), String> {
    masked_projection(t, contents(&t.path())?.as_deref(), origin, model).map(|_| ())
}

// Callers must select only newly managed fields before returning any projection
// with original content. An existing file can contain unrelated secrets.
pub(super) fn masked_projection(
    t: Tool,
    original: Option<&[u8]>,
    origin: &str,
    model: &str,
) -> Result<String, String> {
    let key = format!("ob_device_{}", "0".repeat(64));
    let template = patched(t, original, origin, &key, model)?;
    Ok(String::from_utf8(template)
        .map_err(|_| "配置编码异常")?
        .replace(&key, "<ONEBRIDGE_DEVICE_KEY>"))
}

pub(crate) fn reveal(t: Tool) -> Result<Value, String> {
    let path = t.path();
    let target = path
        .ancestors()
        .find(|p| p.exists())
        .ok_or("未找到配置目录")?;
    tauri_plugin_opener::reveal_item_in_dir(target).map_err(|_| "无法打开配置文件位置")?;
    Ok(Value::Null)
}

fn check_same(p: &Path, old: &Option<Vec<u8>>) -> Result<(), String> {
    if contents(p)? != *old {
        return Err("config_modified".into());
    }
    Ok(())
}

pub(crate) fn prepare_replace(
    t: Tool,
    expected: &str,
    model: &str,
    origin: &str,
    pass: &str,
) -> Result<Journal, String> {
    let f = root();
    let j = read(&f, t, pass)?.ok_or("请先接通此工具")?;
    if j.path != t.path() || j.binding != expected {
        return Err("设备绑定已变化，请刷新后重试".into());
    }
    let key = actual_key(&j, t)?;
    patched(t, j.original.as_deref(), origin, &key, model)?;
    let current = contents(&j.path)?;
    if current.as_deref().map(digest).as_ref() != Some(&j.installed) {
        return Err("config_modified".into());
    }
    archive(&f, t, &j.path, current.as_deref(), Some(&j), "update", pass)?;
    Ok(j)
}

pub(crate) fn replace(
    t: Tool,
    mut j: Journal,
    next: BoundProvider<'_>,
    pass: &str,
) -> Result<(), String> {
    let old = contents(&j.path)?;
    if old.as_deref().map(digest).as_ref() != Some(&j.installed) {
        return Err("config_modified".into());
    }
    let data = patched(t, j.original.as_deref(), next.origin, next.key, next.model)?;
    let f = root();
    let previous = j.clone();
    j.installed = digest(&data);
    j.binding = next.binding_id.into();
    save(&f, t, &j, pass)?;
    if let Err(e) = check_same(&j.path, &old).and_then(|()| private_write(&j.path, &data)) {
        save(&f, t, &previous, pass)?;
        return Err(e);
    }
    Ok(())
}

pub(crate) fn add_provider(
    t: Tool,
    name: String,
    url: String,
    key: String,
    model: String,
) -> Result<Value, String> {
    let name = name.trim();
    let model = model.trim();
    let url = url.trim().trim_end_matches('/');
    let parsed = url::Url::parse(url).map_err(|_| "请输入完整的 HTTPS 地址")?;
    if parsed.scheme() != "https"
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("请使用不含登录信息和查询参数的 HTTPS 地址".into());
    }
    if name.is_empty()
        || name.len() > 128
        || model.is_empty()
        || model.len() > 180
        || key.trim().is_empty()
        || key.len() > 4096
        || [name, model, url].iter().any(|s| {
            s.chars().any(char::is_control)
                || s.contains(key.trim())
                || super::super::contains_key(s.as_bytes())
        })
        || key.chars().any(char::is_control)
        || super::super::contains_key(key.as_bytes())
    {
        return Err("请核对名称、模型和自备 Key".into());
    }
    let f = root();
    let mut all = providers(&f)?;
    let id = Uuid::new_v4();
    let slot = format!("provider-{id}");
    vault::put(&slot, key.trim())?;
    all.push(Provider {
        id,
        tool: t,
        name: name.to_owned(),
        url: url.into(),
        model: model.to_owned(),
    });
    if let Err(e) = write_json(&f.join("providers.json"), &all) {
        vault::remove(&slot)?;
        return Err(e);
    }
    Ok(json!({"id":id}))
}

fn external_config(
    t: Tool,
    base: Option<&[u8]>,
    provider: &Provider,
    key: &str,
) -> Result<Vec<u8>, String> {
    let placeholder = format!("ob_device_{}", "0".repeat(64));
    let origin = if t == Tool::ClaudeCode {
        &provider.url
    } else {
        provider.url.strip_suffix("/v1").unwrap_or(&provider.url)
    };
    let bytes = patched(t, base, origin, &placeholder, &provider.model)?;
    if t == Tool::CodexCli {
        let mut doc = std::str::from_utf8(&bytes)
            .map_err(|_| "配置格式无效")?
            .parse::<DocumentMut>()
            .map_err(|_| "配置格式无效")?;
        let mut entry = doc["model_providers"]
            .as_table_mut()
            .and_then(|v| v.remove("onebridge"))
            .ok_or("线路配置无效")?;
        entry["base_url"] = value(&provider.url);
        entry["name"] = value(&provider.name);
        entry["experimental_bearer_token"] = value(key);
        let slug = format!("custom_{}", provider.id.simple());
        doc["model_providers"][&slug] = entry;
        doc["model_provider"] = value(&slug);
        return Ok(doc.to_string().into_bytes());
    }
    let mut doc: Value = serde_json::from_slice(&bytes).map_err(|_| "配置格式无效")?;
    if t == Tool::ClaudeCode {
        doc["env"]["ANTHROPIC_AUTH_TOKEN"] = json!(key);
    } else {
        let rows = doc["models"].as_array_mut().ok_or("配置格式无效")?;
        let row = rows.last_mut().ok_or("配置格式无效")?;
        row["apiKey"] = json!(key);
        row["url"] = json!(format!(
            "{}/chat/completions",
            provider.url.trim_end_matches("/chat/completions")
        ));
        row["name"] = json!(provider.name)
    }
    serde_json::to_vec_pretty(&doc).map_err(|_| "配置格式无效".into())
}

fn write_or_clear(p: &Path, data: Option<&[u8]>) -> Result<(), String> {
    match data {
        Some(raw) => private_write(p, raw),
        None if p.is_file() => fs::remove_file(p).map_err(|_| "无法恢复本机配置".into()),
        None => Ok(()),
    }
}
fn save_route(
    f: &Path,
    t: Tool,
    p: &Path,
    old: Option<Vec<u8>>,
    data: Option<&[u8]>,
    route: &str,
    pass: &str,
) -> Result<Value, String> {
    // A file kept after a revoke-only disconnect still names its dead key.
    // The copy taken before overwriting it leaves the key out.
    let kept = old.as_deref().map(super::super::redact);
    archive(f, t, p, kept.as_deref(), None, "switch", pass)?;
    check_same(p, &old)?;
    write_or_clear(p, data)?;
    if let Err(e) = write_json(
        &active_path(f, t),
        &json!({"route":route,"digest":data.map(digest)}),
    ) {
        write_or_clear(p, old.as_deref())?;
        return Err(e);
    }
    Ok(Value::Null)
}
pub(crate) fn switch(t: Tool, id: &str) -> Result<Value, String> {
    let f = root();
    if journal_path(&f, t).exists() {
        return Err("请先断开此工具".into());
    }
    let p = t.path();
    let old = contents(&p)?;
    // Another route is built on top of this file, so a key left in it would
    // travel along. A snapshot replaces the whole file instead.
    if old.as_deref().is_some_and(super::super::contains_key) {
        return Err("device_key_present".into());
    }
    let pass = password()?;
    let base_file = f.join(format!("{}-original.sealed", t.name()));
    let base = if route(&f, t, old.as_deref())? == "official" {
        if id == "official" {
            return Ok(Value::Null);
        }
        private_write(&base_file, &encrypt(&old, &pass)?)?;
        old.clone()
    } else {
        decrypt(&base_file, &pass)?
    };
    let bytes = if id == "official" {
        base
    } else {
        let entry = providers(&f)?
            .into_iter()
            .find(|v| v.tool == t && v.id.to_string() == id)
            .ok_or("未找到此线路")?;
        let key = vault::read(&format!("provider-{}", entry.id))?.ok_or("请重新添加自备 Key")?;
        Some(external_config(t, base.as_deref(), &entry, &key)?)
    };
    save_route(&f, t, &p, old, bytes.as_deref(), id, &pass)
}
pub(crate) fn restore_snapshot(t: Tool, id: Uuid) -> Result<Value, String> {
    let f = root();
    let p = t.path();
    if journal_path(&f, t).exists() {
        return Err("请先断开此工具".into());
    }
    let pass = password()?;
    let copy: FileCopy = decrypt(&copy_path(&f, id), &pass)?;
    if copy.meta.id != id || copy.meta.tool != t || copy.path != p {
        return Err("快照与本机当前路径不符".into());
    }
    let current = contents(&p)?;
    let route = if copy.meta.route == "onebridge" {
        "official"
    } else {
        &copy.meta.route
    };
    save_route(&f, t, &p, current, copy.content.as_deref(), route, &pass)?;
    Ok(json!({"model":copy.meta.model}))
}

// Codex shares a single TOML document for its transport and MCP. Rebase only
// the MCP section after an explicit native sync. A change elsewhere must still
// trigger the journal's conflict check, even during the sync.
fn with_mcp(
    original: Option<&[u8]>,
    before: &[u8],
    after: &[u8],
) -> Result<Option<Vec<u8>>, String> {
    fn parse(data: &[u8]) -> Result<DocumentMut, String> {
        std::str::from_utf8(data)
            .ok()
            .and_then(|text| text.parse().ok())
            .ok_or_else(|| "本机配置格式无效".to_owned())
    }
    let mut old = parse(before)?;
    let mut next = parse(after)?;
    old.remove("mcp_servers");
    let servers = next.remove("mcp_servers");
    if old.to_string() != next.to_string()
        || super::super::contains_key(
            servers
                .as_ref()
                .map(ToString::to_string)
                .unwrap_or_default()
                .as_bytes(),
        )
    {
        return Err("配置同时被修改，请核对本机文件".into());
    }
    let mut base = parse(original.unwrap_or_default())?;
    base.remove("mcp_servers");
    if let Some(v) = servers {
        base.insert("mcp_servers", v);
    }
    if base.is_empty() && original.is_none() {
        return Ok(None);
    }
    Ok(Some(base.to_string().into_bytes()))
}

pub(crate) enum CodexSync {
    Native,
    Managed(Journal, Vec<u8>, String),
    Custom(String, Vec<u8>, String),
}
impl CodexSync {
    pub(crate) fn prepare() -> Result<Self, String> {
        let t = Tool::CodexCli;
        let f = root();
        let target = t.path();
        if target != crate::codex_config::get_codex_config_dir().join("config.toml") {
            return Err("配置目录不一致，请先检查本机路径".into());
        }
        let bytes = contents(&target)?;
        if journal_path(&f, t).exists() {
            let pass = password()?;
            let j = read(&f, t, &pass)?.ok_or("未找到本机恢复记录")?;
            let data = bytes.ok_or("未找到本机配置")?;
            if target != j.path || digest(&data) != j.installed {
                return Err("本机配置已发生变化".into());
            }
            return Ok(Self::Managed(j, data, pass));
        }
        let id = route(&f, t, bytes.as_deref())?;
        if id != "official" {
            return Ok(Self::Custom(
                id,
                bytes.ok_or("未找到本机配置")?,
                password()?,
            ));
        }
        Ok(Self::Native)
    }
    pub(crate) fn commit(self) -> Result<(), String> {
        let t = Tool::CodexCli;
        let f = root();
        let path = t.path();
        match self {
            Self::Native => Ok(()),
            Self::Managed(mut j, bytes, pass) => {
                let after = contents(&path)?.ok_or("配置文件不存在")?;
                if bytes == after {
                    return Ok(());
                }
                j.original = with_mcp(j.original.as_deref(), &bytes, &after)?;
                j.installed = digest(&after);
                save(&f, t, &j, &pass)
            }
            Self::Custom(id, bytes, pass) => {
                let after = contents(&path)?.ok_or("配置文件不存在")?;
                if bytes == after {
                    return Ok(());
                }
                let file = f.join(format!("{}-original.sealed", t.name()));
                let original: Option<Vec<u8>> = decrypt(&file, &pass)?;
                let base = with_mcp(original.as_deref(), &bytes, &after)?;
                private_write(&file, &encrypt(&base, &pass)?)?;
                write_json(
                    &active_path(&f, t),
                    &json!({"route":id,"digest":digest(&after)}),
                )
            }
        }
    }
}

pub(crate) fn device_name() -> String {
    #[cfg(unix)]
    let name = std::process::Command::new("/bin/hostname")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned());
    #[cfg(not(unix))]
    let name = std::env::var("COMPUTERNAME").ok();
    name.filter(|s| !s.is_empty())
        .unwrap_or_else(|| std::env::consts::OS.to_owned())
}

pub(crate) fn environment() -> Value {
    json!({"claude_code":super::diagnostics::on_path("claude"),"codex_cli":super::diagnostics::on_path("codex"),"workbuddy":super::diagnostics::on_path("workbuddy")})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn managed_preview_never_exports_a_device_key() {
        for t in TOOLS {
            let result = preview(t, "https://api.onebridge.site", "test-model").unwrap();
            let text = result["text"].as_str().unwrap();
            assert!(!super::super::super::contains_key(text.as_bytes()));
            assert!(
                text.contains("<ONEBRIDGE_DEVICE_KEY>")
                    && text.contains("https://api.onebridge.site")
            );
            if t == Tool::CodexCli {
                assert!(text.parse::<DocumentMut>().is_ok())
            } else {
                assert!(serde_json::from_str::<Value>(text).is_ok())
            }
        }
    }
    #[test]
    fn native_routes_preserve_user_fields_and_reject_credential_urls() {
        for t in TOOLS {
            let mut p = Provider {
                id: Uuid::new_v4(),
                tool: t,
                name: "fixture".to_owned(),
                url: "https://team.invalid/v1".to_owned(),
                model: "test-model".to_owned(),
            };
            let base = if t == Tool::CodexCli {
                b"# keep this\n".to_vec()
            } else {
                br#"{"note":"keep this"}"#.to_vec()
            };
            let test_value = "test-value";
            let new = external_config(t, Some(&base), &p, test_value).unwrap();
            assert!(!super::super::super::contains_key(&new));
            let rendered = String::from_utf8(new).unwrap();
            for field in [
                test_value,
                "keep this",
                "https://team.invalid/v1",
                "test-model",
            ] {
                assert!(rendered.contains(field))
            }
            for invalid in [
                "http://no.invalid",
                "https://user@bad.invalid",
                "https://bad.invalid/?key=secret",
            ] {
                p.url = invalid.into();
                assert!(add_provider(
                    t,
                    p.name.clone(),
                    p.url.clone(),
                    test_value.into(),
                    p.model.clone()
                )
                .is_err())
            }
        }
    }
    #[test]
    fn mcp_survives_disconnect_but_does_not_bypass_file_conflict_checks() {
        let tool = Tool::CodexCli;
        let original = b"# keep\nmodel = 'old'\n";
        let key = format!("ob_device_{}", "0".repeat(64));
        let installed = patched(tool, Some(original), "https://test.invalid", &key, "one").unwrap();
        let mut live = installed.clone();
        live.extend_from_slice(b"\n[mcp_servers.local]\ncommand='test'\n");
        let rebased = with_mcp(Some(original), &installed, &live)
            .unwrap()
            .unwrap();
        let text = std::str::from_utf8(&rebased).unwrap();
        assert!(!text.contains(&key));
        assert!(text.contains("# keep"));
        let doc = text.parse::<DocumentMut>().unwrap();
        assert_eq!(doc["model"].as_str(), Some("old"));
        assert_eq!(
            doc["mcp_servers"]["local"]["command"].as_str(),
            Some("test")
        );
        assert!(with_mcp(None, &live, &installed).unwrap().is_none());
        let other = std::str::from_utf8(&live)
            .unwrap()
            .replace("test.invalid", "unexpected.invalid");
        assert!(with_mcp(Some(original), &installed, other.as_bytes()).is_err());
    }
    #[test]
    fn history_decodes_exact_bytes_and_keeps_device_keys_out_of_backups() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = dir.join("settings.json");
        let tool = Tool::ClaudeCode;
        let original = br#"{"env":{"KEEP":"private-note"}}"#;
        let pass = "only a test";
        let key = format!("ob_device_{}", "0".repeat(64));
        let installed = patched(
            tool,
            Some(original),
            "https://test.invalid",
            &key,
            "test-model",
        )
        .unwrap();
        let journal = Journal {
            binding: "id".into(),
            path: path.clone(),
            original: Some(original.to_vec()),
            installed: digest(&installed),
        };
        archive(
            dir,
            tool,
            &path,
            Some(&installed),
            Some(&journal),
            "disconnect",
            pass,
        )
        .unwrap();
        let meta = snapshots(dir).unwrap().remove(0);
        assert_eq!(meta.model.as_deref(), Some("test-model"));
        let copy = copy_path(dir, meta.id);
        let sealed = fs::read(&copy).unwrap();
        assert!(!String::from_utf8_lossy(&sealed).contains("private-note"));
        assert!(decrypt::<FileCopy>(&copy, "different").is_err());
        let restored: FileCopy = decrypt(&copy, pass).unwrap();
        assert_eq!(restored.content.as_deref(), Some(original.as_slice()));
        assert_eq!(restored.meta.route, "onebridge");
        assert!(archive(dir, tool, &path, Some(&installed), None, "switch", pass).is_err());
    }
    #[test]
    fn local_conflicts_are_named_before_a_key_is_issued() {
        let key = format!("ob_device_{}", "0".repeat(64));
        let held = format!(r#"{{"env":{{"ANTHROPIC_AUTH_TOKEN":"{key}"}}}}"#);
        for (t, file, code) in [
            (
                Tool::ClaudeCode,
                r#"{"apiKeyHelper":"~/bin/key.sh"}"#,
                "claude_api_key_helper",
            ),
            (Tool::ClaudeCode, held.as_str(), "device_key_present"),
            (Tool::CodexCli, "profile = 'work'\n", "codex_active_profile"),
            (
                Tool::CodexCli,
                "[model_providers.onebridge]\nname = 'mine'\n",
                "codex_provider_exists",
            ),
            (
                Tool::WorkBuddy,
                r#"{"models":[{"id":"test-model"}]}"#,
                "workbuddy_model_exists",
            ),
        ] {
            let refused = masked_projection(
                t,
                Some(file.as_bytes()),
                "https://test.invalid",
                "test-model",
            );
            assert_eq!(refused.unwrap_err(), code);
        }
    }
    #[test]
    fn a_snapshot_replaces_a_file_that_kept_a_revoked_key() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = dir.join("settings.json");
        let pass = "only a test";
        let key = format!("ob_device_{}", "0".repeat(64));
        let kept = format!(r#"{{"env":{{"ANTHROPIC_AUTH_TOKEN":"{key}","MINE":"edit"}}}}"#);
        fs::write(&path, &kept).unwrap();
        let before = br#"{"env":{"KEEP":"yes"}}"#;
        save_route(
            dir,
            Tool::ClaudeCode,
            &path,
            Some(kept.into_bytes()),
            Some(before),
            "official",
            pass,
        )
        .unwrap();
        assert_eq!(fs::read(&path).unwrap(), before);
        let meta = snapshots(dir).unwrap().remove(0);
        let copy: FileCopy = decrypt(&copy_path(dir, meta.id), pass).unwrap();
        let saved = copy.content.unwrap();
        assert!(!super::super::super::contains_key(&saved));
        assert!(String::from_utf8(saved).unwrap().contains("MINE"));
    }
}
