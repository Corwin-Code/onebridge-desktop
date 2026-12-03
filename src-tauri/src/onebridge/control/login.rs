use super::{store_session, vault, Api, CHALLENGE, SERIAL};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::Method;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

const REDIRECT: &str = "onebridge://auth/callback";
const AUTHORIZE: &str = "/api/v1/client/auth/oauth/authorize?ticket=";
const SLOT: &str = "oauth-pending";
static RESULT: Mutex<Option<Result<Value, String>>> = Mutex::const_new(None);

#[derive(Serialize, Deserialize)]
struct Pending {
    provider: String,
    state: String,
    verifier: String,
    invitation: Option<String>,
    expires: u64,
}
fn now() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| "系统时间无效".into())
}
fn random() -> Result<String, String> {
    let mut raw = [0u8; 32];
    SystemRandom::new()
        .fill(&mut raw)
        .map_err(|_| "无法初始化登录")?;
    Ok(URL_SAFE_NO_PAD.encode(raw))
}
fn nonce(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}
pub(super) async fn methods() -> Result<Value, String> {
    match Api::new()?
        .send(Method::GET, "/api/v1/client/auth/methods", None, None, None)
        .await
    {
        Ok(v) if v["auth_contract_version"] == env!("ONEBRIDGE_AUTH_CONTRACT_VERSION") => Ok(v),
        Ok(_) => Err("不兼容的登录契约".into()),
        Err(e) if e.status == 404 => {
            Ok(json!({"password":true,"email_code":false,"oauth_providers":[]}))
        }
        Err(e) => Err(e.reason),
    }
}
pub(super) async fn finish(reply: Value) -> Result<Value, String> {
    vault::remove(SLOT)?;
    let mut second = CHALLENGE.lock().await;
    if reply["requires_2fa"] == true {
        *second = Some(
            reply["temp_token"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("缺少两步验证会话")?
                .to_owned(),
        );
        return Ok(json!({"challenge":true}));
    }
    store_session(&reply)?;
    *second = None;
    Ok(json!({"challenge":false}))
}
pub(super) async fn start(
    app: &AppHandle,
    provider: String,
    invitation: Option<String>,
) -> Result<Value, String> {
    if provider != "github" && provider != "google" {
        return Err("登录方式无效".into());
    }
    let api = Api::new()?;
    let mut pending = Pending {
        provider,
        state: random()?,
        verifier: random()?,
        invitation,
        expires: 0,
    };
    let body = json!({"provider":pending.provider,"state":pending.state,"code_challenge":challenge(&pending.verifier),"code_challenge_method":"S256","redirect_uri":REDIRECT});
    let reply = api
        .send(
            Method::POST,
            "/api/v1/client/auth/oauth/start",
            Some(&body),
            None,
            None,
        )
        .await
        .map_err(|e| e.reason)?;
    let path = reply["authorize_path"].as_str().ok_or("网关授权地址无效")?;
    if !path.strip_prefix(AUTHORIZE).is_some_and(nonce) {
        return Err("网关授权地址无效".into());
    }
    let ttl = reply["expires_in"]
        .as_u64()
        .filter(|&n| n > 0 && n <= 300)
        .ok_or("登录有效期无效")?;
    pending.expires = now()? + ttl + 60;
    vault::put(
        SLOT,
        &serde_json::to_string(&pending).map_err(|_| "登录状态无效")?,
    )?;
    *RESULT.lock().await = None;
    if crate::host_open::open_url(app, &format!("{}{}", api.base, path)).is_err() {
        vault::remove(SLOT)?;
        return Err("无法打开系统默认浏览器".into());
    }
    Ok(Value::Null)
}
enum Outcome {
    Code(String),
    Cancel,
}
fn callback(raw: &str) -> Option<(String, Outcome)> {
    let query = raw.strip_prefix(&format!("{REDIRECT}?"))?;
    if raw.contains('#') {
        return None;
    }
    let mut state = None;
    let mut outcome = None;
    for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
        match k.as_ref() {
            "state" if state.is_none() && nonce(&v) => state = Some(v.into_owned()),
            "code" if outcome.is_none() && nonce(&v) => {
                outcome = Some(Outcome::Code(v.into_owned()))
            }
            "error" if outcome.is_none() && v == "access_denied" => outcome = Some(Outcome::Cancel),
            _ => return None,
        }
    }
    Some((state?, outcome?))
}
async fn exchange(raw: &str) -> Result<Option<Value>, String> {
    let Some((state, outcome)) = callback(raw) else {
        return Ok(None);
    };
    let Some(saved) = vault::read(SLOT)? else {
        return Ok(None);
    };
    let pending: Pending = serde_json::from_str(&saved).map_err(|_| "登录状态无效")?;
    if state != pending.state {
        return Ok(None);
    }
    vault::remove(SLOT)?;
    if now()? > pending.expires {
        return Err("登录已过期，请重试".into());
    }
    let Outcome::Code(code) = outcome else {
        return Err("已取消浏览器登录".into());
    };
    let mut body = json!({"provider":pending.provider,"redirect_uri":REDIRECT,"state":state,"code":code,"code_verifier":pending.verifier});
    if let Some(invitation) = pending.invitation.filter(|s| !s.is_empty()) {
        body["invitation_code"] = json!(invitation)
    }
    let reply = Api::new()?
        .send(
            Method::POST,
            "/api/v1/client/auth/oauth/exchange",
            Some(&body),
            None,
            None,
        )
        .await
        .map_err(|e| e.reason)?;
    finish(reply).await.map(Some)
}
// Handle the reserved authority before any generic import or logging of errors.
pub(crate) fn handle_link(app: &AppHandle, raw: &str) -> bool {
    let reserved = url::Url::parse(raw)
        .ok()
        .is_some_and(|u| u.scheme() == "onebridge" && u.host_str() == Some("auth"));
    if !reserved {
        return false;
    }
    let raw = raw.to_owned();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = SERIAL.lock().await;
        let status = match exchange(&raw).await {
            Ok(Some(v)) => Ok(v),
            Ok(None) => return,
            Err(e) => Err(e),
        };
        *RESULT.lock().await = Some(status);
        let _ = app.emit("onebridge-auth-changed", ());
    });
    true
}
pub(super) async fn result() -> Result<Value, String> {
    RESULT.lock().await.clone().unwrap_or(Ok(Value::Null))
}
pub(super) async fn clear() -> Result<(), String> {
    *RESULT.lock().await = None;
    vault::remove(SLOT)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_pkce_and_callback_shape() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let state = "s".repeat(43);
        let code = "c".repeat(43);
        let valid = format!("{REDIRECT}?code={code}&state={state}");
        assert!(matches!(callback(&valid),Some((s,Outcome::Code(c))) if s==state && c==code));
        assert!(matches!(
            callback(&format!("{REDIRECT}?error=access_denied&state={state}")),
            Some((_, Outcome::Cancel))
        ));
        for raw in [
            valid.replace("/callback?", "/other?"),
            format!("{valid}#x"),
            format!("{valid}&state={state}"),
            format!("{valid}&refresh_token=fixture"),
            format!("{valid}&error=access_denied"),
            valid.replace("auth/callback", "user@auth/callback"),
            valid.replace("auth/callback", "auth:99/callback"),
        ] {
            assert!(callback(&raw).is_none());
        }
        assert!(nonce(&random().unwrap()));
    }
}
