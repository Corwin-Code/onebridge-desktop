//! Account endpoints use a user session, never a device credential. The renderer
//! can choose an operation but cannot supply a path, method, version or URL.
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

// Use the installed product version, independent of the device protocol.
pub(super) const VERSION: &str = env!("CARGO_PKG_VERSION");
pub(super) const VERSION_PATH: &str = "/api/v1/public/desktop-version";
const DOWNLOADS: &str = "https://onebridge.site/downloads";
const PROFILE: &str = "/api/v1/client/account/profile";
const INBOX: &str = "/api/v1/client/notifications";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Operation {
    Profile {
        #[serde(default)]
        passive: bool,
    },
    Nickname {
        nickname: String,
    },
    Avatar {
        avatar: String,
    },
    Notifications {
        #[serde(default)]
        passive: bool,
    },
    Read {
        id: String,
    },
    ReadAll,
    Clear,
}

pub(super) struct Request {
    pub method: Method,
    pub path: String,
    pub body: Option<Value>,
}

impl Operation {
    pub(super) fn passive(&self) -> bool {
        matches!(
            self,
            Self::Profile { passive: true } | Self::Notifications { passive: true }
        )
    }
    pub(super) fn request(self) -> Result<Request, String> {
        let inbox = |suffix: &str| format!("{INBOX}{suffix}?desktop_version={VERSION}");
        let (method, path, body) = match self {
            Self::Profile { passive } => (
                Method::GET,
                if passive { "/api/v1/auth/me" } else { PROFILE }.into(),
                None,
            ),
            Self::Nickname { nickname } => {
                let name = nickname.trim();
                if name.is_empty() || name.encode_utf16().count() > 32 {
                    return Err("invalid_nickname".into());
                }
                (
                    Method::PATCH,
                    PROFILE.into(),
                    Some(json!({"nickname": name})),
                )
            }
            Self::Avatar { avatar } => {
                if !avatar.is_empty()
                    && (avatar.len() > 136_560
                        || !["png", "jpeg", "webp"].iter().any(|format| {
                            avatar.starts_with(&format!("data:image/{format};base64,"))
                        }))
                {
                    return Err("invalid_avatar".into());
                }
                (
                    Method::PATCH,
                    PROFILE.into(),
                    Some(json!({"avatar": (!avatar.is_empty()).then_some(avatar)})),
                )
            }
            Self::Notifications { .. } => (Method::GET, inbox(""), None),
            Self::Read { id } => {
                if id.len() > 120
                    || !id.starts_with(|c: char| c.is_ascii_alphanumeric())
                    || !id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                {
                    return Err("invalid_notification".into());
                }
                (Method::POST, inbox(&format!("/{id}/read")), None)
            }
            Self::ReadAll => (Method::POST, inbox("/read-all"), None),
            Self::Clear => (Method::DELETE, inbox(""), None),
        };
        Ok(Request { method, path, body })
    }
}

pub(super) fn version_info(data: Value) -> Result<Value, String> {
    #[derive(Deserialize)]
    struct Release {
        latest_version: String,
        download_url: String,
        highlights: Vec<String>,
    }
    let invalid = "invalid_version";
    let release: Release = serde_json::from_value(data).map_err(|_| invalid)?;
    if release.latest_version.len() > 64 || release.download_url != DOWNLOADS {
        return Err(invalid.into());
    }
    let latest = semver::Version::parse(&release.latest_version).map_err(|_| invalid)?;
    let current = semver::Version::parse(VERSION).map_err(|_| invalid)?;
    Ok(json!({
        "current_version": VERSION,
        "latest_version": release.latest_version,
        "update_available": latest.cmp_precedence(&current).is_gt(),
        "highlights": release.highlights,
        "download_url": DOWNLOADS,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passive_reads_do_not_renew_the_session() {
        let passive = Operation::Profile { passive: true };
        assert!(passive.passive());
        assert_eq!(passive.request().unwrap().path, "/api/v1/auth/me");
        let active = Operation::Profile { passive: false };
        assert!(!active.passive());
        assert_eq!(active.request().unwrap().path, PROFILE);
        assert!(Operation::Notifications { passive: true }.passive());
        assert!(!Operation::Clear.passive());
    }

    #[test]
    fn patches_are_independent_and_reset_is_explicit() {
        let name = Operation::Nickname {
            nickname: "  林晓  ".into(),
        }
        .request()
        .unwrap();
        assert_eq!((name.method, name.path.as_str()), (Method::PATCH, PROFILE));
        assert_eq!(name.body, Some(json!({"nickname":"林晓"})));
        let clear = Operation::Avatar {
            avatar: String::new(),
        }
        .request()
        .unwrap();
        assert_eq!(clear.body, Some(json!({"avatar":null})));
        assert!(Operation::Avatar {
            avatar: "https://example.invalid/".into()
        }
        .request()
        .is_err());
        assert!(Operation::Nickname {
            nickname: "𐐀".repeat(17)
        }
        .request()
        .is_err());
    }

    #[test]
    fn all_receipts_target_the_same_versioned_inbox() {
        for (op, method, suffix) in [
            (Operation::Notifications { passive: false }, Method::GET, ""),
            (Operation::Notifications { passive: true }, Method::GET, ""),
            (
                Operation::Read {
                    id: "desktop-1.1.0".into(),
                },
                Method::POST,
                "/desktop-1.1.0/read",
            ),
            (Operation::ReadAll, Method::POST, "/read-all"),
            (Operation::Clear, Method::DELETE, ""),
        ] {
            let req = op.request().unwrap();
            assert_eq!(req.method, method);
            assert_eq!(
                req.path,
                format!("{INBOX}{suffix}?desktop_version={VERSION}")
            );
            assert!(req.body.is_none());
        }
        for id in ["", "..", "../read-all", "x?x", "x#fragment", "a%2fb"] {
            assert!(Operation::Read { id: id.into() }.request().is_err());
        }
    }

    #[test]
    fn release_matches_renderer_and_installers() {
        let package: Value =
            serde_json::from_str(include_str!("../../../../package.json")).unwrap();
        let tauri: Value = serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
        assert_eq!(package["version"], VERSION);
        assert_eq!(tauri["version"], VERSION);
        assert_eq!(tauri["bundle"]["windows"]["wix"]["version"], VERSION);
    }

    #[test]
    fn releases_are_informational_and_pinned_to_the_official_site() {
        let check = |v: &str, url: &str| {
            version_info(json!({"latest_version":v,"download_url":url,"highlights":[]}))
        };
        let same = check("1.0.0", DOWNLOADS).unwrap();
        assert_eq!(same["current_version"], "1.0.0");
        assert_eq!(same["update_available"], false);
        assert_eq!(
            check(&format!("{VERSION}+local"), DOWNLOADS).unwrap()["update_available"],
            false
        );
        assert_eq!(check("1.1.0", DOWNLOADS).unwrap()["update_available"], true);
        assert!(check("unavailable", DOWNLOADS).is_err());
        assert!(check(VERSION, "https://onebridge.site/downloads?next=other").is_err());
    }
}
