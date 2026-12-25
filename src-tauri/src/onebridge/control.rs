mod account;
mod catalog;
pub(crate) mod login;
use super::{
    managed::{self, workspace, Tool},
    vault,
};
use futures::StreamExt;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};
use tokio::sync::Mutex;
use uuid::Uuid;

const DEVICE_CONTRACT: &str = env!("ONEBRIDGE_CONTRACT_VERSION");

static SERIAL: Mutex<()> = Mutex::const_new(());
static CHALLENGE: Mutex<Option<String>> = Mutex::const_new(None);
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Action {
    Account {
        email: String,
        operation: account::Operation,
    },
    DesktopVersion,
    Local,
    Workspace,
    Environment,
    Doctor,
    Activity,
    Invitation,
    CopyKey {
        tool: Tool,
        expected: String,
    },
    Diff {
        tool: Tool,
        model: String,
    },
    SyncCodexMcp {
        server_id: String,
        enabled: bool,
    },
    Preview {
        tool: Tool,
        model: String,
    },
    Reveal {
        tool: Tool,
    },
    UpdateModel {
        tool: Tool,
        model: String,
        expected: String,
    },
    AddProvider {
        tool: Tool,
        name: String,
        url: String,
        key: String,
        model: String,
    },
    SwitchRoute {
        tool: Tool,
        id: String,
    },
    RestoreSnapshot {
        tool: Tool,
        id: Uuid,
    },
    Catalog {
        etag: Option<String>,
    },
    WatchCatalog {
        version: u64,
    },
    AuthMethods,
    AuthResult,
    EmailSend {
        email: String,
    },
    EmailLogin {
        email: String,
        challenge_id: String,
        code: String,
        invitation: Option<String>,
    },
    OauthStart {
        provider: String,
        invitation: Option<String>,
    },
    Login {
        email: String,
        password: String,
    },
    Verify {
        code: String,
    },
    Logout,
    Profile,
    Summary,
    Bindings,
    Trial,
    Ping {
        tool: Option<Tool>,
    },
    Revoke {
        id: String,
    },
    Takeover {
        tool: Tool,
        model: String,
        expected: Option<String>,
    },
    Restore {
        tool: Tool,
        #[serde(default)]
        keep_modified: bool,
    },
    Order {
        product: String,
        method: String,
        operation: String,
    },
    OrderStatus {
        id: String,
    },
}
pub(super) fn origin() -> Result<String, String> {
    let raw = option_env!("ONEBRIDGE_GATEWAY_ORIGIN").unwrap_or("https://api.onebridge.site");
    let u = url::Url::parse(raw).map_err(|_| "网关地址无效")?;
    if u.scheme() != "https"
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.path() != "/"
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err("网关地址无效".into());
    }
    Ok(u.origin().ascii_serialization())
}
#[derive(Serialize, Deserialize)]
struct Session {
    access: String,
    refresh: Option<String>,
}
fn session() -> Result<Session, String> {
    let slot = vault::read("session-slot")?.ok_or("请先登录")?;
    if slot != "a" && slot != "b" {
        return Err("登录状态无效".into());
    }
    Ok(Session {
        access: vault::read(&format!("access-{slot}"))?.ok_or("请先登录")?,
        refresh: vault::read(&format!("refresh-{slot}"))?,
    })
}
fn store_session(data: &Value) -> Result<(), String> {
    let access = data["access_token"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or("网关缺少会话令牌")?;
    let slot = if vault::read("session-slot")?.as_deref() == Some("a") {
        "b"
    } else {
        "a"
    };
    vault::put(&format!("access-{slot}"), access)?;
    if let Some(r) = data["refresh_token"].as_str() {
        vault::put(&format!("refresh-{slot}"), r)?
    } else {
        vault::remove(&format!("refresh-{slot}"))?
    }
    let email = data["user"]["email"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| {
            if data.get("user").is_none() {
                vault::read("account-email").ok().flatten()
            } else {
                None
            }
        })
        .unwrap_or_default();
    vault::put("account-email", &email)?;
    vault::put("session-slot", slot)?;
    let prev = if slot == "a" { "b" } else { "a" };
    vault::remove(&format!("access-{prev}"))?;
    vault::remove(&format!("refresh-{prev}"))
}
struct Api {
    base: String,
    http: Client,
}
struct ApiError {
    status: u16,
    reason: String,
    // The binding a bind conflict names.
    binding: Option<String>,
}
impl Api {
    fn new() -> Result<Self, String> {
        Ok(Self {
            base: origin()?,
            http: Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(15))
                .build()
                .map_err(|_| "无法初始化网络")?,
        })
    }
    async fn send(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        bearer: Option<&str>,
        op: Option<&str>,
    ) -> Result<Value, ApiError> {
        self.send_checked(method, path, body, bearer, op, None)
            .await
    }
    async fn send_checked(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        bearer: Option<&str>,
        op: Option<&str>,
        device: Option<&str>,
    ) -> Result<Value, ApiError> {
        if device.is_some() && path != "/api/v1/client/diagnostics/ping" {
            return Err(ApiError {
                status: 400,
                reason: "invalid diagnostic path".into(),
                binding: None,
            });
        }
        let fail = |status, reason: &str| ApiError {
            status,
            reason: reason.into(),
            binding: None,
        };
        let mut req = self
            .http
            .request(method, format!("{}{}", self.base, path))
            .header("OneBridge-Contract", DEVICE_CONTRACT);
        if let Some(key) = device {
            req = req.header("x-api-key", key)
        }
        if path == "/api/v1/client/diagnostics/ping" {
            req = req.header("session_id", Uuid::new_v4().to_string())
        }
        if let Some(t) = bearer {
            req = req.bearer_auth(t)
        };
        if let Some(k) = op {
            req = req.header("Idempotency-Key", k)
        };
        if let Some(v) = body {
            req = req.json(v)
        }
        let res = req.send().await.map_err(|_| fail(0, "网关连接失败"))?;
        let status = res.status();
        if status.as_u16() == 204 {
            return Ok(Value::Null);
        }
        let mut data = Vec::new();
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let b = chunk.map_err(|_| fail(0, "网关响应中断"))?;
            if data.len() + b.len() > 2 << 20 {
                return Err(fail(0, "网关响应过大"));
            };
            data.extend_from_slice(&b)
        }
        let v: Value =
            serde_json::from_slice(&data).map_err(|_| fail(status.as_u16(), "无效的网关响应"))?;
        if !status.is_success() || v["code"].as_i64() != Some(0) {
            let reason = v["reason"]
                .as_str()
                .filter(|s| {
                    s.len() < 72 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                })
                .unwrap_or("request_failed");
            let binding = v["metadata"]["binding_id"]
                .as_str()
                .filter(|id| Uuid::parse_str(id).is_ok())
                .map(str::to_owned);
            return Err(ApiError {
                binding,
                ..fail(status.as_u16(), reason)
            });
        };
        Ok(v["data"].clone())
    }
    async fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        op: Option<&str>,
    ) -> Result<Value, String> {
        self.call_checked(method, path, body, op, None).await
    }
    async fn call_checked(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        op: Option<&str>,
        device: Option<&str>,
    ) -> Result<Value, String> {
        self.request(method, path, body, op, device)
            .await
            .map_err(|e| e.reason)
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        op: Option<&str>,
        device: Option<&str>,
    ) -> Result<Value, ApiError> {
        let local = |reason: String| ApiError {
            status: 0,
            reason,
            binding: None,
        };
        let s = session().map_err(local)?;
        let first = self
            .send_checked(method.clone(), path, body, Some(&s.access), op, device)
            .await;
        match first {
            Err(e) if e.status == 401 && s.refresh.is_some() => {
                let fresh = self
                    .send(
                        Method::POST,
                        "/api/v1/auth/refresh",
                        Some(&json!({"refresh_token":s.refresh})),
                        None,
                        None,
                    )
                    .await?;
                store_session(&fresh).map_err(local)?;
                let access = session().map_err(local)?.access;
                self.send_checked(method, path, body, Some(&access), op, device)
                    .await
            }
            other => other,
        }
    }
}
fn validate_profile(profile: &Value) -> Result<(), String> {
    if profile["contract_version"] != DEVICE_CONTRACT
        || profile["credit_scale"] != 8
        || profile["credit_currency"] != "CNY"
    {
        return Err("网关契约或币种不兼容".into());
    }
    Ok(())
}

fn validate_takeover(profile: &Value, tool: Tool, model: &str) -> Result<(), String> {
    validate_profile(profile)?;
    if !profile["routes"].as_array().is_some_and(|routes| {
        routes
            .iter()
            .any(|route| route["model"] == model && route["tool"] == tool.name())
    }) {
        return Err("此模型已不可用，请重新选择".into());
    }
    Ok(())
}

fn valid_id(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 100
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}
fn bind_op(
    folder: &Path,
    tool: Tool,
    expected: &Option<String>,
) -> Result<(std::path::PathBuf, String), String> {
    let p = folder.join(format!(
        "{}-{}-operation",
        tool.name(),
        expected.as_deref().unwrap_or("new")
    ));
    match std::fs::read_to_string(&p) {
        Ok(s) => Ok((
            p,
            Uuid::parse_str(&s)
                .map_err(|_| "绑定操作记录无效")?
                .to_string(),
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let s = Uuid::new_v4().to_string();
            managed::private_write(&p, s.as_bytes())?;
            Ok((p, s))
        }
        Err(_) => Err("无法读取绑定操作记录".into()),
    }
}
// A request made as the signed-in user. Tests answer it from a local server
// without a stored session.
trait Signed: Sync {
    fn signed(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        op: Option<&str>,
    ) -> impl std::future::Future<Output = Result<Value, ApiError>> + Send;
}
impl Signed for Api {
    async fn signed(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        op: Option<&str>,
    ) -> Result<Value, ApiError> {
        self.request(method, path, body, op, None).await
    }
}
// Bind this installation's slot for a tool. `expected` is the binding the
// caller believes holds the slot, and the reply carries the new device key.
//
// A reply can be lost after the gateway has committed: the app quits, or the
// request times out. The operation record then replays the same key for ten
// minutes. After that it can only conflict, and so does a plain bind against
// the binding nobody on this machine holds. Either way the slot moved on
// without us, so drop the record, find the binding that holds the slot now,
// and replace that one. One retry: a second conflict is someone else at work.
async fn bind_slot(
    folder: &Path,
    tool: Tool,
    installation: &str,
    mut expected: Option<String>,
    gateway: &impl Signed,
) -> Result<(std::path::PathBuf, Value), String> {
    let mut retried = false;
    loop {
        let (record, operation) = bind_op(folder, tool, &expected)?;
        let mut body = json!({
            "installation_id": installation, "tool": tool.name(), "label": "OneBridge Desktop"
        });
        if let Some(id) = &expected {
            body["rotate"] = json!(true);
            body["expected_binding_id"] = json!(id);
        }
        let bind = "/api/v1/client/devices/bind";
        let sent = gateway.signed(Method::POST, bind, Some(&body), Some(&operation));
        let conflict = match sent.await {
            Ok(reply) => return Ok((record, reply)),
            Err(e) => e,
        };
        let moved = conflict.status == 409
            && matches!(
                conflict.reason.as_str(),
                "binding_exists" | "binding_changed" | "idempotency_conflict"
            );
        if retried || !moved {
            return Err(conflict.reason);
        }
        retried = true;
        let _ = std::fs::remove_file(record);
        // Only binding_exists names the holder. A stale operation names the
        // binding it once made, which may be long revoked.
        expected = match conflict.binding {
            Some(id) if conflict.reason == "binding_exists" => Some(id),
            _ => holder(tool, installation, gateway).await?,
        };
    }
}
// The active binding in this installation's slot, from the user's own list.
async fn holder(
    tool: Tool,
    installation: &str,
    gateway: &impl Signed,
) -> Result<Option<String>, String> {
    let mut path = "/api/v1/client/devices?limit=100".to_owned();
    // Pages are ordered, so the list ends. The bound only guards a bad reply.
    for _ in 0..64 {
        let page = gateway
            .signed(Method::GET, &path, None, None)
            .await
            .map_err(|e| e.reason)?;
        let found = page["items"].as_array().and_then(|items| {
            items.iter().find(|b| {
                b["status"] == "active"
                    && b["tool"] == tool.name()
                    && b["installation_id"] == installation
            })
        });
        if let Some(binding) = found {
            return Ok(binding["binding_id"]
                .as_str()
                .filter(|id| Uuid::parse_str(id).is_ok())
                .map(str::to_owned));
        }
        match page["next_cursor"]
            .as_str()
            .filter(|cursor| Uuid::parse_str(cursor).is_ok())
        {
            Some(cursor) => path = format!("/api/v1/client/devices?limit=100&cursor={cursor}"),
            None => return Ok(None),
        }
    }
    Err("binding_changed".into())
}
#[tauri::command]
pub(crate) async fn onebridge_action(
    app: tauri::AppHandle,
    window: tauri::Window,
    request: Action,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在主窗口操作".into());
    }
    // Public reads and the notification stream must never block login or
    // native configuration work. Neither request uses the credential vault.
    let _guard = match &request {
        Action::DesktopVersion
        | Action::Catalog { .. }
        | Action::WatchCatalog { .. }
        | Action::Environment
        | Action::Doctor => None,
        _ => Some(SERIAL.lock().await),
    };
    match request {
        Action::Catalog { etag } => catalog::read(&Api::new()?, etag.as_deref()).await,
        Action::WatchCatalog { version } => catalog::watch(&Api::new()?, version).await,
        Action::AuthMethods => login::methods().await,
        Action::AuthResult => login::result().await,
        Action::OauthStart {
            provider,
            invitation,
        } => login::start(&app, provider, invitation).await,
        Action::EmailSend { email } => Api::new()?
            .send(
                Method::POST,
                "/api/v1/client/auth/email/send",
                Some(&json!({"email":email})),
                None,
                None,
            )
            .await
            .map_err(|e| e.reason),
        Action::EmailLogin {
            email,
            challenge_id,
            code,
            invitation,
        } => {
            let mut body = json!({"email":email,"challenge_id":challenge_id,"code":code});
            if let Some(s) = invitation.filter(|s| !s.is_empty()) {
                body["invitation_code"] = json!(s)
            }
            let reply = Api::new()?
                .send(
                    Method::POST,
                    "/api/v1/client/auth/email/verify",
                    Some(&body),
                    None,
                    None,
                )
                .await
                .map_err(|e| e.reason)?;
            login::finish(reply).await
        }
        Action::SyncCodexMcp { server_id, enabled } => {
            use tauri::Manager;
            let change = workspace::CodexSync::prepare()?;
            let result =
                crate::commands::toggle_mcp_app(app.state(), server_id, "codex".into(), enabled)
                    .await;
            change.commit()?;
            result.map_err(|_| "无法同步到本机配置")?;
            Ok(Value::Null)
        }
        Action::Workspace => workspace::details(),
        Action::Doctor => tauri::async_runtime::spawn_blocking(managed::diagnostics::doctor)
            .await
            .map_err(|_| "无法读取环境".into()),
        Action::Diff { tool, model } => managed::diagnostics::changes(tool, &origin()?, &model),
        Action::Activity => {
            Api::new()?
                .call(Method::GET, "/api/v1/client/billing/activity", None, None)
                .await
        }
        Action::Invitation => {
            Api::new()?
                .call(Method::GET, "/api/v1/client/referrals/invite", None, None)
                .await
        }
        Action::CopyKey { tool, expected } => {
            // Require both a current session binding and an unchanged local file.
            // No secret crosses the webview boundary.
            let devices = Api::new()?
                .call(Method::GET, "/api/v1/client/devices", None, None)
                .await?;
            let journal =
                managed::read(&managed::root(), tool, &managed::password()?)?.ok_or("尚未接通")?;
            let installation = managed::installation()?;
            if expected != journal.binding
                || !devices["items"].as_array().is_some_and(|items| {
                    items.iter().any(|b| {
                        b["binding_id"] == expected
                            && b["status"] == "active"
                            && b["tool"] == tool.name()
                            && b["installation_id"] == installation
                    })
                })
            {
                return Err("当前账号未绑定此工具".into());
            }
            crate::commands::copy_text_to_clipboard(managed::actual_key(&journal, tool)?)
                .await
                .map_err(|_| "无法复制密钥")?;
            Ok(Value::Null)
        }
        Action::Environment => tauri::async_runtime::spawn_blocking(workspace::environment)
            .await
            .map_err(|_| "无法读取工具路径".into()),
        Action::Preview { tool, model } => workspace::preview(tool, &origin()?, &model),
        Action::Reveal { tool } => workspace::reveal(tool),
        Action::AddProvider {
            tool,
            name,
            url,
            key,
            model,
        } => workspace::add_provider(tool, name, url, key, model),
        Action::SwitchRoute { tool, id } => workspace::switch(tool, &id),
        Action::RestoreSnapshot { tool, id } => workspace::restore_snapshot(tool, id),
        Action::UpdateModel {
            tool,
            model,
            expected,
        } => {
            let api = Api::new()?;
            let profile = api
                .call(Method::GET, "/api/v1/client/profile", None, None)
                .await?;
            validate_takeover(&profile, tool, &model)?;
            let pass = managed::password()?;
            let journal = workspace::prepare_replace(tool, &expected, &model, &api.base, &pass)?;
            let key = managed::actual_key(&journal, tool)?;
            workspace::replace(
                tool,
                journal,
                managed::BoundProvider {
                    origin: &api.base,
                    model: &model,
                    key: &key,
                    binding_id: &expected,
                },
                &pass,
            )?;
            Ok(Value::Null)
        }
        Action::Local => {
            let gateway = origin().ok();
            let slot = vault::read("session-slot");
            let ready = slot.is_ok();
            let signed_in = slot.ok().flatten().is_some();
            Ok(json!({
                "configured": gateway.is_some(),
                "origin": gateway,
                "signed_in":signed_in,
                "keychain":ready,
                "device_name":workspace::device_name(),
                "email": if signed_in{vault::read("account-email")?}else{None},
                "requires_2fa": CHALLENGE.lock().await.is_some(),
                "claude_code": managed::local(Tool::ClaudeCode),
                "codex_cli": managed::local(Tool::CodexCli),
                "workbuddy": managed::local(Tool::WorkBuddy)
            }))
        }
        Action::Logout => {
            for name in [
                "session-slot",
                "account-email",
                "access-a",
                "access-b",
                "refresh-a",
                "refresh-b",
            ] {
                vault::remove(name)?;
            }
            *CHALLENGE.lock().await = None;
            login::clear().await?;
            Ok(Value::Null)
        }
        Action::Login { email, password } => {
            let reply = Api::new()?
                .send(
                    Method::POST,
                    "/api/v1/auth/login",
                    Some(&json!({"email": email, "password": password})),
                    None,
                    None,
                )
                .await
                .map_err(|error| error.reason)?;
            login::finish(reply).await
        }
        Action::Verify { code } => {
            let mut challenge = CHALLENGE.lock().await;
            let token = challenge.as_ref().ok_or("请重新登录")?;
            let reply = Api::new()?
                .send(
                    Method::POST,
                    "/api/v1/auth/login/2fa",
                    Some(&json!({"temp_token": token, "totp_code": code})),
                    None,
                    None,
                )
                .await
                .map_err(|error| error.reason)?;
            store_session(&reply)?;
            *challenge = None;
            Ok(Value::Null)
        }
        Action::Account { email, operation } => {
            // Check after acquiring SERIAL so a queued write cannot cross a login.
            if email.is_empty() || vault::read("account-email")?.as_deref() != Some(&email) {
                return Err("session_changed".into());
            }
            let passive = operation.passive();
            let req = operation.request()?;
            // A background poll must not exchange an expired token for a
            // fresh session. An explicit user action can still refresh it.
            if passive {
                let data = Api::new()?
                    .send(req.method, &req.path, None, Some(&session()?.access), None)
                    .await
                    .map_err(|e| e.reason)?;
                if req.path == "/api/v1/auth/me" {
                    return Ok(json!({"nickname":data["nickname"],"avatar":data["avatar"]}));
                }
                return Ok(data);
            }
            Api::new()?
                .call(req.method, &req.path, req.body.as_ref(), None)
                .await
        }
        Action::DesktopVersion => {
            let data = Api::new()?
                .send(Method::GET, account::VERSION_PATH, None, None, None)
                .await
                .map_err(|e| e.reason)?;
            account::version_info(data)
        }
        Action::Profile => {
            let profile = Api::new()?
                .call(Method::GET, "/api/v1/client/profile", None, None)
                .await?;
            validate_profile(&profile)?;
            Ok(profile)
        }
        Action::Summary => {
            Api::new()?
                .call(Method::GET, "/api/v1/client/billing/summary", None, None)
                .await
        }
        Action::Bindings => {
            Api::new()?
                .call(Method::GET, "/api/v1/client/devices", None, None)
                .await
        }
        Action::Trial => {
            let campaign = option_env!("ONEBRIDGE_TRIAL_CAMPAIGN_ID").unwrap_or("welcome");
            Api::new()?
                .call(
                    Method::POST,
                    "/api/v1/client/auth/trial",
                    Some(&json!({"campaign_id": campaign})),
                    Some(&Uuid::new_v4().to_string()),
                )
                .await
        }
        Action::Order {
            product,
            method,
            operation,
        } => {
            if Uuid::parse_str(&operation).is_err() {
                return Err("订单操作标识无效".into());
            }
            Api::new()?
                .call(
                    Method::POST,
                    "/api/v1/client/topups",
                    Some(&json!({"product_id": product, "method": method})),
                    Some(&operation),
                )
                .await
        }
        Action::OrderStatus { id } => {
            if !valid_id(&id) {
                return Err("订单号无效".into());
            }
            Api::new()?
                .call(
                    Method::GET,
                    &format!("/api/v1/client/topups/{id}"),
                    None,
                    None,
                )
                .await
        }
        Action::Revoke { id } => {
            if Uuid::parse_str(&id).is_err() {
                return Err("绑定 ID 无效".into());
            }
            Api::new()?
                .call(
                    Method::DELETE,
                    &format!("/api/v1/client/devices/{id}"),
                    None,
                    None,
                )
                .await
        }
        Action::Ping { tool } => {
            let (body, key) = if let Some(tool) = tool {
                let journal = managed::read(&managed::root(), tool, &managed::password()?)?
                    .ok_or("工具未接管")?;
                let key = managed::actual_key(&journal, tool)?;
                (Some(json!({"binding_id": journal.binding})), Some(key))
            } else {
                (None, None)
            };
            Api::new()?
                .call_checked(
                    Method::POST,
                    "/api/v1/client/diagnostics/ping",
                    body.as_ref(),
                    None,
                    key.as_deref(),
                )
                .await
        }
        Action::Takeover {
            tool,
            model,
            expected,
        } => {
            let api = Api::new()?;
            let folder = managed::root();
            let pass = managed::password()?;
            if expected
                .as_deref()
                .is_some_and(|id| Uuid::parse_str(id).is_err())
            {
                return Err("绑定 ID 无效".into());
            }
            let profile = api
                .call(Method::GET, "/api/v1/client/profile", None, None)
                .await?;
            validate_takeover(&profile, tool, &model)?;
            let replacing = if managed::read(&folder, tool, &pass)?.is_some() {
                let id = expected.as_deref().ok_or("请先恢复当前工具")?;
                Some(workspace::prepare_replace(
                    tool, id, &model, &api.base, &pass,
                )?)
            } else {
                workspace::preflight(tool, &api.base, &model)?;
                None
            };
            let (record, reply) =
                bind_slot(&folder, tool, &managed::installation()?, expected, &api).await?;
            let id = reply["binding_id"]
                .as_str()
                .filter(|id| Uuid::parse_str(id).is_ok())
                .ok_or("无效的设备绑定")?;
            let key = reply["device_api_key"].as_str().ok_or("缺少设备凭据")?;
            if reply["gateway_origin"]
                .as_str()
                .map(|s| s.trim_end_matches('/'))
                != Some(api.base.as_str())
            {
                return Err("网关归属不一致".into());
            }
            let provider = managed::BoundProvider {
                origin: &api.base,
                key,
                model: &model,
                binding_id: id,
            };
            if let Some(previous) = replacing {
                // Keep the idempotency record if writing the rotated key fails.
                // Retrying the operation must recover the same server binding.
                workspace::replace(tool, previous, provider, &pass)?;
            } else if let Err(error) =
                managed::install(&folder, &tool.path(), tool, provider, &pass)
            {
                if api
                    .call(
                        Method::DELETE,
                        &format!("/api/v1/client/devices/{id}"),
                        None,
                        None,
                    )
                    .await
                    .is_ok()
                {
                    let _ = std::fs::remove_file(record);
                }
                return Err(error);
            }
            std::fs::remove_file(record).map_err(|_| "接管已写入，绑定操作记录清理失败")?;
            Ok(json!({"binding_id": id}))
        }
        Action::Restore {
            tool,
            keep_modified,
        } => {
            let folder = managed::root();
            let pass = managed::password()?;
            let journal = managed::read(&folder, tool, &pass)?.ok_or("此工具没有恢复记录")?;
            // A file changed since takeover cannot be put back. With
            // keep_modified it stays as the user left it and only the key is
            // withdrawn: revoking must not depend on the local file.
            let restored = match workspace::before_restore(tool, &journal, &pass)
                .and_then(|()| managed::restore(&journal))
            {
                Ok(()) => true,
                Err(_) if keep_modified => false,
                Err(error) => return Err(error),
            };
            let revoked = match Api::new() {
                Ok(api) => api
                    .call(
                        Method::DELETE,
                        &format!("/api/v1/client/devices/{}", journal.binding),
                        None,
                        None,
                    )
                    .await
                    .is_ok(),
                Err(_) => false,
            };
            if revoked {
                managed::forget(&folder, tool)?;
            }
            Ok(json!({"restored": restored, "revoked": revoked}))
        }
    }
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use axum::{http::HeaderMap, routing::get, Json, Router};

    #[tokio::test]
    async fn profile_header_and_takeover_share_the_locked_device_contract() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = Router::new().route("/api/v1/client/profile", get(|headers: HeaderMap| async move {
            let version = headers["OneBridge-Contract"].to_str().unwrap();
            assert_eq!(version, "0.1.0-draft.4");
            Json(json!({"code":0,"data":{
                "contract_version":version,"credit_scale":8,"credit_currency":"CNY",
                "routes":[{"model":"a","tool":"claude_code"},{"model":"b","tool":"codex_cli"},{"model":"b","tool":"workbuddy"}]
            }}))
        }));
        let task = tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });
        let api = Api {
            base,
            http: Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
        };
        let profile = api
            .send(
                Method::GET,
                "/api/v1/client/profile",
                None,
                Some("fixture"),
                None,
            )
            .await
            .map_err(|e| e.reason)
            .unwrap();
        task.abort();
        validate_profile(&profile).unwrap();
        for (tool, model) in [
            (Tool::ClaudeCode, "a"),
            (Tool::CodexCli, "b"),
            (Tool::WorkBuddy, "b"),
        ] {
            validate_takeover(&profile, tool, model).unwrap();
        }
        assert!(validate_takeover(&profile, Tool::CodexCli, "a").is_err());
        for (field, value) in [
            ("contract_version", json!("0.1.0-draft.2")),
            ("credit_currency", json!("USD")),
            ("credit_scale", json!(2)),
        ] {
            let mut invalid = profile.clone();
            invalid[field] = value;
            assert!(validate_profile(&invalid).is_err());
            assert!(validate_takeover(&invalid, Tool::CodexCli, "b").is_err());
        }
    }

    use axum::{
        extract::{Query, State},
        http::StatusCode,
        routing::post,
    };
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    // A gateway whose slot for this installation's Codex is held by `slot`. A
    // bind succeeds only when it names `accepts`. The `dead` operation is past
    // its replay window and the binding it made has since been revoked.
    #[derive(Clone)]
    struct Gateway {
        installation: String,
        slot: Option<String>,
        accepts: Option<String>,
        dead: Option<String>,
        issued: String,
        binds: Arc<Mutex<Vec<(String, Value)>>>,
        lists: Arc<Mutex<Vec<Option<String>>>>,
    }
    async fn bind(
        State(g): State<Gateway>,
        headers: HeaderMap,
        Json(body): Json<Value>,
    ) -> (StatusCode, Json<Value>) {
        let operation = headers["Idempotency-Key"].to_str().unwrap().to_owned();
        g.binds
            .lock()
            .unwrap()
            .push((operation.clone(), body.clone()));
        let expected = body["expected_binding_id"].as_str();
        let conflict = |reason: &str, binding: Option<String>| {
            (
                StatusCode::CONFLICT,
                Json(json!({"code":409,"reason":reason,"metadata":{"binding_id":binding}})),
            )
        };
        if g.dead.as_deref() == Some(operation.as_str()) {
            return conflict("binding_changed", Some(Uuid::new_v4().to_string()));
        }
        if expected == g.accepts.as_deref() {
            return (
                StatusCode::OK,
                Json(json!({"code":0,"data":{"binding_id":g.issued}})),
            );
        }
        if expected.is_none() {
            return conflict("binding_exists", g.slot.clone());
        }
        conflict("binding_changed", g.slot.clone())
    }
    // Two pages. The holder is on the second, behind rows that only resemble it.
    async fn devices(
        State(g): State<Gateway>,
        Query(query): Query<HashMap<String, String>>,
    ) -> Json<Value> {
        assert_eq!(query["limit"], "100");
        let cursor = query.get("cursor").cloned();
        g.lists.lock().unwrap().push(cursor.clone());
        let row = |status: &str, tool: &str, installation: &str| json!({"binding_id":Uuid::new_v4(),"status":status,"tool":tool,"installation_id":installation});
        if cursor.is_none() {
            let other = Uuid::new_v4().to_string();
            return Json(
                json!({"code":0,"data":{"next_cursor":Uuid::new_v4(),"items":[
                    row("revoked", "codex_cli", &g.installation),
                    row("expired", "codex_cli", &g.installation),
                    row("active", "claude_code", &g.installation),
                    row("active", "codex_cli", &other),
                ]}}),
            );
        }
        let items: Vec<Value> = g
            .slot
            .iter()
            .map(|id| json!({"binding_id":id,"status":"active","tool":"codex_cli","installation_id":g.installation}))
            .collect();
        Json(json!({"code":0,"data":{"items":items}}))
    }
    struct Fixture(Api);
    impl Signed for Fixture {
        async fn signed(
            &self,
            method: Method,
            path: &str,
            body: Option<&Value>,
            op: Option<&str>,
        ) -> Result<Value, ApiError> {
            self.0.send(method, path, body, Some("fixture"), op).await
        }
    }
    async fn bind_against(
        gateway: &Gateway,
        folder: &Path,
        expected: Option<String>,
    ) -> Result<(std::path::PathBuf, Value), String> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = Fixture(Api {
            base: format!("http://{}", listener.local_addr().unwrap()),
            http: Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
        });
        let server = Router::new()
            .route("/api/v1/client/devices/bind", post(bind))
            .route("/api/v1/client/devices", get(devices))
            .with_state(gateway.clone());
        let task = tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });
        let result = bind_slot(
            folder,
            Tool::CodexCli,
            &gateway.installation,
            expected,
            &api,
        )
        .await;
        task.abort();
        result
    }
    fn gateway(slot: Option<&str>, accepts: Option<&str>, dead: Option<&str>) -> Gateway {
        Gateway {
            installation: Uuid::new_v4().to_string(),
            slot: slot.map(str::to_owned),
            accepts: accepts.map(str::to_owned),
            dead: dead.map(str::to_owned),
            issued: Uuid::new_v4().to_string(),
            binds: Arc::default(),
            lists: Arc::default(),
        }
    }

    #[test]
    fn disconnect_keeps_a_changed_file_only_when_asked() {
        let plain = json!({"action":"restore","tool":"codex_cli"});
        assert!(matches!(
            serde_json::from_value(plain).unwrap(),
            Action::Restore {
                keep_modified: false,
                ..
            }
        ));
        let keep = json!({"action":"restore","tool":"codex_cli","keep_modified":true});
        assert!(matches!(
            serde_json::from_value(keep).unwrap(),
            Action::Restore {
                keep_modified: true,
                ..
            }
        ));
    }

    #[tokio::test]
    async fn a_bind_that_lost_its_reply_replaces_the_binding_holding_the_slot() {
        let held = Uuid::new_v4().to_string();
        let local = Uuid::new_v4().to_string();
        // A first connect, then a rotation. Each time the gateway had already
        // moved the slot to a binding this machine never received. The first
        // conflict names the holder. The second has to be looked up.
        for (expected, pages) in [(None, 0), (Some(local), 2)] {
            let tmp = tempfile::tempdir().unwrap();
            let g = gateway(Some(&held), Some(&held), None);
            let stale = bind_op(tmp.path(), Tool::CodexCli, &expected).unwrap().0;
            let (record, reply) = bind_against(&g, tmp.path(), expected.clone())
                .await
                .unwrap();
            assert_eq!(reply["binding_id"], g.issued.as_str());
            let binds = g.binds.lock().unwrap();
            assert_eq!(binds.len(), 2);
            assert_eq!(
                binds[0].1["expected_binding_id"].as_str(),
                expected.as_deref()
            );
            assert_eq!(binds[1].1["expected_binding_id"], held.as_str());
            assert_eq!(binds[1].1["rotate"], true);
            assert_ne!(binds[0].0, binds[1].0);
            assert!(!stale.exists());
            assert_eq!(std::fs::read_to_string(record).unwrap(), binds[1].0);
            let lists = g.lists.lock().unwrap();
            assert_eq!(lists.len(), pages);
            assert!(lists.iter().skip(1).all(Option::is_some));
        }
    }

    #[tokio::test]
    async fn an_expired_operation_is_dropped_and_a_second_conflict_is_reported() {
        let tmp = tempfile::tempdir().unwrap();
        let (stale, operation) = bind_op(tmp.path(), Tool::CodexCli, &None).unwrap();
        // The conflict names the binding that operation once made. Nothing
        // holds the slot now, so the retry is a plain bind.
        let g = gateway(None, None, Some(&operation));
        let (record, _) = bind_against(&g, tmp.path(), None).await.unwrap();
        assert_eq!(record, stale);
        {
            let binds = g.binds.lock().unwrap();
            assert_eq!(binds.len(), 2);
            assert_eq!(binds[0].0, operation);
            assert_ne!(binds[1].0, operation);
            assert!(binds[1].1.get("rotate").is_none());
            assert!(binds[1].1.get("expected_binding_id").is_none());
            assert_eq!(std::fs::read_to_string(&record).unwrap(), binds[1].0);
            assert_eq!(g.lists.lock().unwrap().len(), 2);
        }
        // The slot keeps moving: report it instead of chasing it.
        let moving = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        let g = gateway(Some(&moving), Some(&other), None);
        let tmp = tempfile::tempdir().unwrap();
        let error = bind_against(&g, tmp.path(), None).await.unwrap_err();
        assert_eq!(error, "binding_changed");
        assert_eq!(g.binds.lock().unwrap().len(), 2);
    }
}
