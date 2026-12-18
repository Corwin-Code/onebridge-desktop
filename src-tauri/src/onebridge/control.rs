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
            });
        }
        let fail = |status, reason: &str| ApiError {
            status,
            reason: reason.into(),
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
            return Err(fail(status.as_u16(), reason));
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
        let s = session()?;
        let first = self
            .send_checked(method.clone(), path, body, Some(&s.access), op, device)
            .await;
        match first {
            Ok(v) => Ok(v),
            Err(e) if e.status == 401 && s.refresh.is_some() => {
                let fresh = self
                    .send(
                        Method::POST,
                        "/api/v1/auth/refresh",
                        Some(&json!({"refresh_token":s.refresh})),
                        None,
                        None,
                    )
                    .await
                    .map_err(|e| e.reason)?;
                store_session(&fresh)?;
                self.send_checked(method, path, body, Some(&session()?.access), op, device)
                    .await
                    .map_err(|e| e.reason)
            }
            Err(e) => Err(e.reason),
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
                None
            };
            let (record, operation) = bind_op(&folder, tool, &expected)?;
            let mut body = json!({
                "installation_id": managed::installation()?, "tool": tool.name(), "label": "OneBridge Desktop"
            });
            if let Some(id) = expected {
                body["rotate"] = json!(true);
                body["expected_binding_id"] = json!(id);
            }
            let reply = api
                .call(
                    Method::POST,
                    "/api/v1/client/devices/bind",
                    Some(&body),
                    Some(&operation),
                )
                .await?;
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
        Action::Restore { tool } => {
            let folder = managed::root();
            let journal =
                managed::read(&folder, tool, &managed::password()?)?.ok_or("此工具没有恢复记录")?;
            workspace::before_restore(tool, &journal, &managed::password()?)?;
            managed::restore(&journal)?;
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
            Ok(json!({"restored": true, "revoked": revoked}))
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
}
