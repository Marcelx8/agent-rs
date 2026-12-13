//! The connections panel: can this computer reach each provider, is the
//! local model up, is the main session's tools server listening.

use crate::{local, CoreState};
use serde::Serialize;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reach {
    pub name: String,
    pub host: String,
    pub ok: bool,
    /// Time to open a TCP connection, in milliseconds.
    pub ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connections {
    /// At least one provider answered.
    pub online: bool,
    pub hosts: Vec<Reach>,
    pub proxy: Option<String>,
    pub local: local::LocalInfo,
    /// The address the main session's tools server listens on.
    pub tools_server: Option<String>,
    pub checked_at: u64,
}

const HOSTS: [(&str, &str); 3] = [
    ("Claude", "api.anthropic.com"),
    ("OpenAI (Codex)", "api.openai.com"),
    ("Google (Gemini)", "generativelanguage.googleapis.com"),
];

pub fn reach(name: &str, host: &str, port: u16, timeout: Duration) -> Reach {
    let started = Instant::now();
    let fail = |e: String| Reach {
        name: name.into(),
        host: host.into(),
        ok: false,
        ms: None,
        error: Some(e),
    };
    let addrs: Vec<_> = match (host, port).to_socket_addrs() {
        Ok(a) => a.collect(),
        Err(_) => return fail("Can't look up the address (DNS).".into()),
    };
    let Some(addr) = addrs.first() else {
        return fail("Can't look up the address (DNS).".into());
    };
    match TcpStream::connect_timeout(addr, timeout) {
        Ok(_) => Reach {
            name: name.into(),
            host: host.into(),
            ok: true,
            ms: Some(started.elapsed().as_millis() as u64),
            error: None,
        },
        Err(e) if e.kind() == std::io::ErrorKind::TimedOut => fail("No answer in time.".into()),
        Err(e) => fail(e.to_string()),
    }
}

#[tauri::command]
pub async fn connections(core: CoreState<'_>) -> Result<Connections, String> {
    let url = local::base_url(&core);
    let tools_server = core
        .mcp
        .lock()
        .unwrap()
        .as_ref()
        .map(|m| format!("127.0.0.1:{}", m.port));
    let hosts = tauri::async_runtime::spawn_blocking(|| {
        let handles: Vec<_> = HOSTS
            .iter()
            .map(|(n, h)| std::thread::spawn(move || reach(n, h, 443, Duration::from_secs(4))))
            .collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| e.to_string())?;
    let local = local::probe(&url).await;
    let proxy = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY"]
        .iter()
        .find_map(|k| std::env::var(k).ok())
        .filter(|v| !v.is_empty())
        .map(|v| {
            // Never show a password that's in the proxy address.
            match v.split_once('@') {
                Some((_, host)) => host.to_string(),
                None => v,
            }
        });
    Ok(Connections {
        online: hosts.iter().any(|h| h.ok),
        hosts,
        proxy,
        local,
        tools_server,
        checked_at: agent_store::now_ms(),
    })
}
