//! Mock previews, served to a sandboxed frame from their own origin.
//!
//! A mock shown through `srcdoc` inherits the app's own security policy, so
//! its scripts, CDN styles, web fonts and images were all blocked, and files
//! next to it (`styles.css`, `logo.png`) couldn't be found. Here each preview
//! gets a URL on the `preview` scheme with a policy of its own:
//!
//! - Scripts, styles, fonts and images may come from the page, from https
//!   and from data or blob URLs. Nothing comes from plain http, which keeps
//!   a mock away from servers on this computer, and the page's own requests
//!   (fetch, XHR, sockets) stay inside the preview, so a mock can't post
//!   what it can see anywhere.
//! - The frame is sandboxed without same-origin, so the page has an opaque
//!   origin: it can't reach the app's page, its storage or its commands.
//! - A mock can load the files beside it, but only from inside the session's
//!   folder, never hidden files or folders, and only styles, scripts,
//!   pictures, fonts, media and other pages: not data or text files, where
//!   keys and settings tend to live.
//! - URLs carry a random token, held in memory only, so a page can't guess
//!   its way to another preview.

use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};

pub const SCHEME: &str = "preview";

/// The policy the previewed page runs under. `'self'` is spelled out as the
/// preview origin too, since a sandboxed page's own origin is opaque.
fn csp() -> String {
    let me = base_url();
    format!(
        "default-src 'self' {me} https: data: blob:; \
         script-src 'self' {me} https: data: blob: 'unsafe-inline' 'unsafe-eval'; \
         style-src 'self' {me} https: data: 'unsafe-inline'; \
         img-src 'self' {me} https: data: blob:; \
         font-src 'self' {me} https: data:; \
         media-src 'self' {me} https: data: blob:; \
         connect-src 'self' {me} data: blob:; \
         frame-src 'self' {me} https: data: blob:; \
         worker-src 'self' {me} blob:; \
         object-src 'none'; \
         form-action 'none'; \
         base-uri 'self' {me}"
    )
}

/// At most this many previews are kept; the oldest goes first.
const KEEP: usize = 24;
/// Files larger than this aren't served.
const MAX_FILE: u64 = 20_000_000;

enum Page {
    /// Markup from a reply.
    Html(String),
    /// A file in a session's folder, by its path relative to `root`.
    File(PathBuf),
}

struct Entry {
    page: Page,
    /// The page itself is handed out once, to the frame that asked for it.
    served: bool,
    /// The folder the page's own links resolve in, if it has one.
    root: Option<PathBuf>,
}

#[derive(Default)]
pub struct Previews {
    map: Mutex<Vec<(String, Entry)>>,
}

impl Previews {
    /// Markup from a reply. Relative links resolve in `root`, the session's
    /// folder, when there is one.
    pub fn add_html(&self, html: String, root: Option<PathBuf>) -> String {
        self.add(Entry {
            page: Page::Html(html),
            served: false,
            root: root.and_then(|r| r.canonicalize().ok()),
        })
    }

    /// A file inside `root`; the file's own folder is where its links resolve.
    pub fn add_file(&self, root: &Path, file: &Path) -> Result<String, String> {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let full = file
            .canonicalize()
            .map_err(|_| format!("{} isn't there any more.", file.display()))?;
        let rel = full
            .strip_prefix(&root)
            .map_err(|_| "That file is outside the session's folder.".to_string())?
            .to_path_buf();
        Ok(self.add(Entry {
            page: Page::File(rel),
            served: false,
            root: Some(root),
        }))
    }

    fn add(&self, entry: Entry) -> String {
        let token = token();
        let name = entry_name(&entry).unwrap_or_else(|| "index.html".into());
        let mut map = self.map.lock().unwrap();
        if map.len() >= KEEP {
            map.remove(0);
        }
        map.push((token.clone(), entry));
        format!("{}/{token}/{name}", base_url())
    }

    /// Answer a request on the preview scheme.
    pub fn serve(&self, req: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
        let path = req.uri().path();
        let mut parts = path.trim_start_matches('/').splitn(2, '/');
        let token = parts.next().unwrap_or_default();
        let rest = decode(parts.next().unwrap_or_default());
        let mut map = self.map.lock().unwrap();
        let Some((_, entry)) = map.iter_mut().find(|(t, _)| t == token) else {
            return not_found();
        };
        let page_rel = match &entry.page {
            Page::File(rel) => Some(rel.clone()),
            Page::Html(_) => None,
        };
        // The page itself.
        let is_page = match &page_rel {
            Some(rel) => Path::new(&rest) == rel.as_path(),
            None => rest.is_empty() || rest == "index.html",
        };
        if is_page {
            // Once only: the frame that asked for it loads it, and nothing
            // later can load the same page anywhere else.
            if entry.served {
                return not_found();
            }
            entry.served = true;
            if let Page::Html(html) = &entry.page {
                return ok("text/html; charset=utf-8", html.clone().into_bytes());
            }
        }
        let Some(root) = &entry.root else {
            return not_found();
        };
        let Some(file) = inside(root, &rest) else {
            return not_found();
        };
        let Some(mime) = mime(&file) else {
            return not_found();
        };
        match std::fs::metadata(&file) {
            Ok(m) if m.is_file() && m.len() <= MAX_FILE => {}
            _ => return not_found(),
        }
        match std::fs::read(&file) {
            Ok(bytes) => ok(mime, bytes),
            Err(_) => not_found(),
        }
    }
}

/// The page's own path in its URL, so relative links resolve beside it.
fn entry_name(e: &Entry) -> Option<String> {
    match &e.page {
        Page::File(rel) => Some(
            rel.components()
                .filter_map(|c| match c {
                    Component::Normal(s) => Some(encode(&s.to_string_lossy())),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/"),
        ),
        Page::Html(_) => None,
    }
}

/// Where custom schemes live: `http://preview.localhost` on Windows,
/// `preview://localhost` elsewhere.
pub fn base_url() -> String {
    if cfg!(windows) {
        format!("http://{SCHEME}.localhost")
    } else {
        format!("{SCHEME}://localhost")
    }
}

/// `rel` under `root`, if it stays there once links are followed.
fn inside(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = Path::new(rel);
    if rel.as_os_str().is_empty()
        || rel.components().any(|c| match c {
            Component::Normal(s) => s.to_string_lossy().starts_with('.'),
            _ => true,
        })
    {
        return None;
    }
    let full = root.join(rel).canonicalize().ok()?;
    full.starts_with(root).then_some(full)
}

/// Only what a web page uses is served; anything else (keys, databases,
/// source files) is refused even inside the folder.
fn mime(p: &Path) -> Option<&'static str> {
    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => return None,
    })
}

fn ok(mime: &str, body: Vec<u8>) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header("Content-Security-Policy", csp())
        .header("X-Content-Type-Options", "nosniff")
        // The page's origin is opaque, so its own module scripts need this.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Cow::Owned(body))
        .unwrap()
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header("Content-Security-Policy", csp())
        .body(Cow::Borrowed(&b"Not found"[..]))
        .unwrap()
}

fn token() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("the system's random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Percent-decoding for a URL path.
fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3])
                .ok()
                .and_then(|h| u8::from_str_radix(h, 16).ok())
            {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(p: &Previews, url: &str) -> (u16, String, Option<String>) {
        let path = url.split_once("localhost").unwrap().1;
        let req = Request::builder()
            .uri(format!("{SCHEME}://localhost{path}"))
            .body(Vec::new())
            .unwrap();
        let r = p.serve(&req);
        (
            r.status().as_u16(),
            String::from_utf8_lossy(r.body()).into_owned(),
            r.headers()
                .get(header::CONTENT_TYPE)
                .map(|v| v.to_str().unwrap().to_string()),
        )
    }

    #[test]
    fn markup_is_served_with_its_own_policy() {
        let p = Previews::default();
        let url = p.add_html("<h1>Hi</h1>".into(), None);
        let path = url.split_once("localhost").unwrap().1;
        let req = Request::builder()
            .uri(format!("{SCHEME}://localhost{path}"))
            .body(Vec::new())
            .unwrap();
        let r = p.serve(&req);
        assert_eq!(r.body().as_ref(), b"<h1>Hi</h1>");
        assert!(r.headers()["Content-Security-Policy"]
            .to_str()
            .unwrap()
            .contains("form-action 'none'"));
        // The page itself is handed out once.
        assert_eq!(get(&p, &url).0, 404);
        // No folder: nothing else is reachable.
        let other = url.replace("index.html", "secret.txt");
        assert_eq!(get(&p, &other).0, 404);
    }

    #[test]
    fn file_mocks_reach_their_neighbours_and_nothing_else() {
        let dir = std::env::temp_dir().join(format!("agentrs-preview-{}", token()));
        let root = dir.join("project");
        std::fs::create_dir_all(root.join("mock/img")).unwrap();
        std::fs::write(root.join("mock/index.html"), "<link href=style.css>").unwrap();
        std::fs::write(root.join("mock/style.css"), "body{}").unwrap();
        std::fs::write(root.join("mock/img/a b.png"), [137, 80]).unwrap();
        std::fs::write(root.join(".env"), "KEY=1").unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/x.css"), "x").unwrap();
        std::fs::write(root.join("mock/keys.json"), "{}").unwrap();
        std::fs::write(root.join("mock/main.rs"), "fn main(){}").unwrap();
        std::fs::write(dir.join("outside.css"), "x").unwrap();

        let p = Previews::default();
        let url = p.add_file(&root, &root.join("mock/index.html")).unwrap();
        assert!(url.ends_with("/mock/index.html"), "{url}");
        let base = url.trim_end_matches("index.html");
        assert_eq!(get(&p, &url).0, 200);
        assert_eq!(get(&p, &url).0, 404, "the page is handed out once");
        let (s, b, m) = get(&p, &format!("{base}style.css"));
        assert_eq!((s, b.as_str()), (200, "body{}"));
        assert_eq!(m.as_deref(), Some("text/css; charset=utf-8"));
        assert_eq!(get(&p, &format!("{base}img/a%20b.png")).0, 200);
        // Not a web file, a hidden file, or outside the folder.
        assert_eq!(get(&p, &format!("{base}main.rs")).0, 404);
        assert_eq!(get(&p, &url.replace("mock/index.html", ".env")).0, 404);
        assert_eq!(
            get(&p, &url.replace("mock/index.html", ".git/x.css")).0,
            404
        );
        assert_eq!(get(&p, &format!("{base}keys.json")).0, 404);
        assert_eq!(get(&p, &format!("{base}..%2F..%2Foutside.css")).0, 404);
        assert_eq!(get(&p, &format!("{base}../../outside.css")).0, 404);
        // A made-up token finds nothing.
        let token = url.split('/').nth(3).unwrap().to_string();
        let wrong = url.replacen(&token, &"0".repeat(32), 1);
        assert_eq!(
            get(
                &p,
                &format!("{}style.css", wrong.trim_end_matches("index.html"))
            )
            .0,
            404
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_outside_the_folder_is_refused() {
        let dir = std::env::temp_dir().join(format!("agentrs-preview-{}", token()));
        std::fs::create_dir_all(dir.join("root")).unwrap();
        std::fs::write(dir.join("other.html"), "x").unwrap();
        let p = Previews::default();
        assert!(p
            .add_file(&dir.join("root"), &dir.join("other.html"))
            .is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn old_previews_are_dropped() {
        let p = Previews::default();
        let first = p.add_html("1".into(), None);
        for i in 0..KEEP {
            p.add_html(i.to_string(), None);
        }
        assert_eq!(get(&p, &first).0, 404);
    }
}
