//! Dev servers on this computer, for the Studio's Site tab: which of the
//! usual ports answers with a page, and what it's called.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use serde::Serialize;

/// Next, Vite, Astro, Angular, Storybook, Remix, SvelteKit, Expo, Django,
/// Flask, Rails, Laravel, Hugo, Jekyll, Gatsby, Parcel, Remotion, Jupyter.
const PORTS: [u16; 30] = [
    3000, 3001, 3002, 3003, 4000, 4173, 4200, 4321, 4322, 5000, 5173, 5174, 5175, 5176, 5177, 5178,
    5500, 6006, 7000, 7860, 8000, 8001, 8080, 8081, 8188, 8501, 8787, 8888, 9000, 1313,
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    pub port: u16,
    pub url: String,
    pub title: String,
    /// The site refuses to be shown inside another page.
    pub refuses: bool,
}

/// Ask the usual ports, and `also` (one the user typed), all at once.
#[tauri::command]
pub async fn sites(also: Option<u16>) -> Vec<Site> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut ports: Vec<u16> = PORTS.to_vec();
        ports.extend(also.filter(|p| !PORTS.contains(p)));
        let asked: Vec<_> = ports
            .into_iter()
            .map(|p| std::thread::spawn(move || ask(p)))
            .collect();
        asked
            .into_iter()
            .filter_map(|t| t.join().ok().flatten())
            .collect()
    })
    .await
    .unwrap_or_default()
}

fn ask(port: u16) -> Option<Site> {
    // Node listens on ::1 only when it's told "localhost" on Windows.
    let wait = Duration::from_millis(250);
    let mut s = [
        SocketAddr::from(([127, 0, 0, 1], port)),
        SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port)),
    ]
    .iter()
    .find_map(|a| TcpStream::connect_timeout(a, wait).ok())?;
    let read = Duration::from_millis(2500);
    s.set_read_timeout(Some(read)).ok()?;
    s.set_write_timeout(Some(wait)).ok()?;
    s.write_all(
        format!("GET / HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n")
            .as_bytes(),
    )
    .ok()?;
    let mut got = Vec::new();
    let mut buf = [0u8; 8192];
    while got.len() < 64_000 {
        match s.read(&mut buf) {
            Ok(n) if n > 0 => got.extend_from_slice(&buf[..n]),
            _ => break,
        }
        if got.windows(8).any(|w| w.eq_ignore_ascii_case(b"</title>")) {
            break;
        }
    }
    site(port, &String::from_utf8_lossy(&got))
}

/// What a server's answer says. None when it isn't a web page: a database's
/// port, or an API that answers in JSON.
fn site(port: u16, answer: &str) -> Option<Site> {
    if !answer.starts_with("HTTP/") {
        return None;
    }
    let (head, body) = answer.split_once("\r\n\r\n").unwrap_or((answer, ""));
    let header = |name: &str| {
        head.lines().skip(1).find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case(name)
                .then(|| v.trim().to_ascii_lowercase())
        })
    };
    let kind = header("content-type").unwrap_or_default();
    let moved = header("location").is_some();
    if !kind.contains("text/html") && !moved {
        return None;
    }
    let refuses = header("x-frame-options").is_some()
        || header("content-security-policy").is_some_and(|c| c.contains("frame-ancestors"));
    let lower = body.to_ascii_lowercase();
    let title = lower
        .find("<title")
        .and_then(|a| lower[a..].find('>').map(|b| a + b + 1))
        .and_then(|a| lower[a..].find("</title>").map(|b| body[a..a + b].trim()))
        .unwrap_or_default()
        .chars()
        .take(80)
        .collect::<String>()
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&quot;", "\"");
    Some(Site {
        port,
        url: format!("http://localhost:{port}"),
        title,
        refuses,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_is_a_site_and_an_api_is_not() {
        let s = site(
            3000,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html><head><TITLE lang=en>Ed &amp; Co</TITLE>",
        )
        .unwrap();
        assert_eq!((s.title.as_str(), s.refuses), ("Ed & Co", false));
        assert!(site(
            1,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}"
        )
        .is_none());
        assert!(site(1, "-ERR unknown command").is_none());
        assert!(
            site(
                1,
                "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\nX-Frame-Options: DENY\r\n\r\n"
            )
            .unwrap()
            .refuses
        );
        assert!(site(1, "HTTP/1.1 307 Temporary\r\nLocation: /en\r\n\r\n").is_some());
    }

    #[test]
    fn a_running_server_is_found() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut b = [0u8; 1024];
            let _ = c.read(&mut b);
            let _ = c.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<title>Mine</title>",
            );
        });
        assert_eq!(ask(port).unwrap().title, "Mine");
    }
}
