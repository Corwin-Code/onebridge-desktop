use super::Api;
use reqwest::{header, StatusCode};
use serde_json::{json, Value};
use std::time::Duration;

const PATH: &str = "/api/v1/public/models";
const UNAVAILABLE: &str = "价目暂时无法加载，请稍后刷新";

pub(super) async fn read(api: &Api, etag: Option<&str>) -> Result<Value, String> {
    let mut request = api
        .http
        .get(format!("{}{PATH}", api.base))
        .header(header::CACHE_CONTROL, "no-cache");
    if let Some(tag) = etag {
        request = request.header(header::IF_NONE_MATCH, tag);
    }
    let mut res = request.send().await.map_err(|_| UNAVAILABLE)?;
    if res.status() == StatusCode::NOT_MODIFIED && etag.is_some() {
        return Ok(json!({"unchanged":true}));
    }
    if res.status() != StatusCode::OK {
        return Err(UNAVAILABLE.into());
    }
    let tag = res
        .headers()
        .get(header::ETAG)
        .and_then(|t| t.to_str().ok())
        .ok_or(UNAVAILABLE)?
        .to_owned();
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| UNAVAILABLE)? {
        if body.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err(UNAVAILABLE.into());
        }
        body.extend_from_slice(&chunk);
    }
    let doc: Value = serde_json::from_slice(&body).map_err(|_| UNAVAILABLE)?;
    let data = &doc["data"];
    if doc["code"] != 0
        || data["currency"] != "CNY"
        || data["per_tokens"] != 1_000_000
        || !data["catalog_version"].is_u64()
        || !data["items"].is_array()
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(json!({"etag":tag,"catalog":data}))
}

// The event body is never a price source. Read complete SSE lines across
// arbitrary transport boundaries. A healthy renewal returns the same revision.
pub(super) async fn watch(api: &Api, version: u64) -> Result<Value, String> {
    let mut res = api
        .http
        .get(format!("{}{PATH}/events", api.base))
        .header(header::ACCEPT, "text/event-stream")
        .timeout(Duration::from_secs(660))
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    if res.status() != StatusCode::OK
        || !res
            .headers()
            .get(header::CONTENT_TYPE)
            .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"))
    {
        return Err(UNAVAILABLE.into());
    }
    let mut line = Vec::new();
    let start = std::time::Instant::now();
    loop {
        // Renew a healthy stream before its hard deadline, without an error backoff.
        if start.elapsed() >= Duration::from_secs(600) {
            return Ok(json!(version));
        }
        let chunk = tokio::time::timeout(Duration::from_secs(100), res.chunk())
            .await
            .map_err(|_| UNAVAILABLE)?
            .map_err(|_| UNAVAILABLE)?
            .ok_or(UNAVAILABLE)?;
        for b in chunk {
            if b == b'\n' {
                let raw = std::str::from_utf8(&line).map_err(|_| UNAVAILABLE)?;
                if let Some(event) = raw.strip_prefix("data:") {
                    let next = event.trim().parse::<u64>().map_err(|_| UNAVAILABLE)?;
                    if next != version {
                        return Ok(json!(next));
                    }
                }
                line.clear();
            } else if line.len() < 256 {
                line.push(b)
            } else {
                return Err(UNAVAILABLE.into());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn anonymous_conditional_read_and_publication_event() {
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api {
            base: format!("http://{}", socket.local_addr().unwrap()),
            http: reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
        };
        let mock = std::thread::spawn(move || {
            for i in 0..3 {
                let (mut conn, _) = socket.accept().unwrap();
                let mut bytes = [0; 4096];
                let mut n = 0;
                while !bytes[..n].windows(4).any(|s| s == b"\r\n\r\n") {
                    let size = conn.read(&mut bytes[n..]).unwrap();
                    assert!(size > 0);
                    n += size;
                }
                let req = String::from_utf8_lossy(&bytes[..n]).to_lowercase();
                assert!(!req.contains("authorization:") && !req.contains("cookie:"));
                if i == 2 {
                    assert!(req.starts_with("get /api/v1/public/models/events "));
                    conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: 7\n\n: ping\n\nda").unwrap();
                    conn.write_all(b"ta: 8\n\n").unwrap();
                } else {
                    assert!(req.starts_with("get /api/v1/public/models "));
                    assert!(req.contains("cache-control: no-cache"));
                    if i == 0 {
                        conn.write_all(b"HTTP/1.1 200 OK\r\nETag: \"a\"\r\nConnection: close\r\n\r\n{\"code\":0,\"data\":{\"currency\":\"CNY\",\"per_tokens\":1000000,\"catalog_version\":7,\"items\":[]}}").unwrap();
                    } else {
                        assert!(req.contains("if-none-match: \"a\""));
                        conn.write_all(b"HTTP/1.1 304 Not Modified\r\nETag: \"a\"\r\nConnection: close\r\n\r\n").unwrap();
                    }
                }
            }
        });
        let data = read(&api, None).await.unwrap();
        assert_eq!(data["catalog"]["catalog_version"], 7);
        assert_eq!(
            read(&api, data["etag"].as_str()).await.unwrap()["unchanged"],
            true
        );
        assert_eq!(watch(&api, 7).await.unwrap(), 8);
        mock.join().unwrap();
    }
}
