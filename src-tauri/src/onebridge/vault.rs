use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
#[cfg(any(windows, target_os = "macos"))]
const SERVICE: &str = "io.github.corwin-code.onebridge.session";
pub(super) fn read(slot: &str) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    let result = crate::services::skill_repo_tokens::macos::read(SERVICE, slot);
    #[cfg(windows)]
    let result = crate::services::skill_repo_tokens::wincred::read(&format!("{SERVICE}:{slot}"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let result: anyhow::Result<Option<String>> = {
        let _ = slot;
        Err(anyhow::anyhow!("unsupported"))
    };
    result
        .map_err(|_| "系统凭据库不可用".to_string())?
        .map(|v| {
            URL_SAFE_NO_PAD
                .decode(v)
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .ok_or_else(|| "凭据已损坏".into())
        })
        .transpose()
}
pub(super) fn put(slot: &str, value: &str) -> Result<(), String> {
    let data = URL_SAFE_NO_PAD.encode(value);
    #[cfg(target_os = "macos")]
    let result = crate::services::skill_repo_tokens::macos::write(SERVICE, slot, &data);
    #[cfg(windows)]
    let result = crate::services::skill_repo_tokens::wincred::write(
        &format!("{SERVICE}:{slot}"),
        slot,
        &data,
    );
    #[cfg(not(any(windows, target_os = "macos")))]
    let result: anyhow::Result<()> = {
        let _ = (slot, data);
        Err(anyhow::anyhow!("unsupported"))
    };
    result.map_err(|_| "无法写入系统凭据库".into())
}
pub(super) fn remove(slot: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = crate::services::skill_repo_tokens::macos::delete(SERVICE, slot);
    #[cfg(windows)]
    let result = crate::services::skill_repo_tokens::wincred::delete(&format!("{SERVICE}:{slot}"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let result: anyhow::Result<()> = {
        let _ = slot;
        Err(anyhow::anyhow!("unsupported"))
    };
    result.map_err(|_| "无法删除系统凭据".into())
}
