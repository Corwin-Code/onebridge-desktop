//! Read-only recognition of pre-OneBridge files. Never generate legacy identifiers,
//! accept arbitrary provider IDs, or change an authenticated backup's original bytes.

/// The SHA-256 fingerprint limits compatibility to the exact historical namespace.
/// It is a file-format discriminator, not a secret or an authentication check.
pub(crate) fn is_namespace(name: &str) -> bool {
    const ID: [u8; 32] = [
        155, 145, 49, 176, 249, 35, 78, 167, 222, 94, 21, 213, 92, 17, 53, 49, 211, 154, 55, 195,
        7, 232, 107, 209, 110, 27, 36, 186, 120, 3, 23, 245,
    ];
    name.len() == 8
        && ring::digest::digest(&ring::digest::SHA256, name.to_ascii_lowercase().as_bytes())
            .as_ref()
            == ID
}

pub(crate) fn is_field(key: &str, suffix: &str) -> bool {
    key.strip_suffix(suffix).is_some_and(|name| {
        name.bytes().enumerate().all(|(i, b)| {
            if i == 2 {
                b.is_ascii_uppercase()
            } else {
                b.is_ascii_lowercase()
            }
        }) && is_namespace(name)
    })
}

pub(crate) fn envelope_body(value: &str) -> Option<&str> {
    let (namespace, body) = value.split_once('-')?;
    (namespace == "onebridge" || is_namespace(namespace)).then_some(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_namespaces_stay_user_owned() {
        assert!(!is_namespace("onebridge"));
        assert!(!is_field("myCustomProviderId", "ProviderId"));
        assert_eq!(envelope_body("example-compaction-v1:data"), None);
        assert_eq!(
            envelope_body("onebridge-compaction-v1:data"),
            Some("compaction-v1:data")
        );
    }
}
