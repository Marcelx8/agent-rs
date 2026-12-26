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
//!
//! A file the user opened in the Studio (a model, a video, a table) is served
//! to the app itself instead: whatever its type, as often as it's asked for,
//! and in parts, so a long video can be skipped through. It never runs.

use std::borrow::Cow;
use std::io::{Read, Seek, SeekFrom};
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
         worker-src 'self' {me} data: blob:; \
         object-src 'none'; \
         form-action 'none'; \
         base-uri 'self' {me}"
    )
}

/// At most this many previews are kept; the oldest goes first.
const KEEP: usize = 24;
/// Files larger than this aren't served to a page.
const MAX_FILE: u64 = 20_000_000;
/// The opened page itself: one that works offline has everything inside.
const MAX_PAGE: u64 = 250_000_000;
/// Nor larger than this in one piece to the app's own viewers.
const MAX_WHOLE: u64 = 600_000_000;
/// The most handed out at once to a player that asks for part of a file.
const PART: u64 = 4_000_000;

/// Helps the Studio around a page: reports what goes wrong in it and, while
/// the user is pointing, which element they picked.
const HELPER: &str = include_str!("helper.js");

enum Page {
    /// Markup from a reply.
    Html(String),
    /// A file in a session's folder, by its path relative to `root`.
    File(PathBuf),
    /// A file shown by the app's own viewers, by its path relative to `root`.
    Media(PathBuf),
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
        let (root, rel) = Self::within(root, file)?;
        Ok(self.add(Entry {
            page: Page::File(rel),
            served: false,
            root: Some(root),
        }))
    }

    /// A file for the app's own viewers: a model, a video, a table.
    pub fn add_media(&self, root: &Path, file: &Path) -> Result<String, String> {
        let (root, rel) = Self::within(root, file)?;
        Ok(self.add(Entry {
            page: Page::Media(rel),
            served: false,
            root: Some(root),
        }))
    }

    /// `file` as a real path inside `root`.
    pub fn within(root: &Path, file: &Path) -> Result<(PathBuf, PathBuf), String> {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let full = file
            .canonicalize()
            .map_err(|_| format!("{} isn't there any more.", file.display()))?;
        let rel = full
            .strip_prefix(&root)
            .map_err(|_| "That file is outside the session's folder.".to_string())?
            .to_path_buf();
        Ok((root, rel))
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

    /// Forgets an address the app is done with, so a folder of small
    /// pictures doesn't push out what's open.
    pub fn done(&self, url: &str) {
        self.map
            .lock()
            .unwrap()
            .retain(|(token, _)| !url.contains(&format!("/{token}/")));
    }

    /// Answer a request on the preview scheme.
    pub fn serve(&self, req: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
        let path = req.uri().path();
        let mut parts = path.trim_start_matches('/').splitn(2, '/');
        let token = parts.next().unwrap_or_default();
        let rest = decode(parts.next().unwrap_or_default());
        // Files are read after the lock is let go: a big model mustn't hold
        // up the other previews.
        let (root, media, is_page) = {
            let mut map = self.map.lock().unwrap();
            let Some((_, entry)) = map.iter_mut().find(|(t, _)| t == token) else {
                return not_found();
            };
            let is_page = match &entry.page {
                Page::File(rel) | Page::Media(rel) => Path::new(&rest) == rel.as_path(),
                Page::Html(_) => rest.is_empty() || rest == "index.html",
            };
            let media = matches!(entry.page, Page::Media(_));
            if is_page && !media {
                // Once only: the frame that asked for it loads it, and nothing
                // later can load the same page anywhere else.
                if entry.served {
                    return not_found();
                }
                entry.served = true;
                if let Page::Html(html) = &entry.page {
                    return ok("text/html; charset=utf-8", with_helper(html).into_bytes());
                }
            }
            let Some(root) = entry.root.clone() else {
                return not_found();
            };
            (root, media.then_some(is_page), is_page)
        };
        let Some(file) = inside(&root, &rest) else {
            return not_found();
        };
        if let Some(chosen) = media {
            return media_file(req, &file, chosen);
        }
        let Some(mime) = mime(&file) else {
            return not_found();
        };
        match std::fs::metadata(&file) {
            Ok(m) if m.is_file() && m.len() <= if is_page { MAX_PAGE } else { MAX_FILE } => {}
            _ => return not_found(),
        }
        match std::fs::read(&file) {
            Ok(bytes) if mime.starts_with("text/html") => ok(
                mime,
                match String::from_utf8(bytes) {
                    Ok(html) => with_helper(&html).into_bytes(),
                    Err(e) => e.into_bytes(),
                },
            ),
            Ok(bytes) => ok(mime, bytes),
            Err(_) => not_found(),
        }
    }
}

/// The page with the Studio's helper as its first script.
fn with_helper(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    if lower.trim_start().starts_with("<svg") || lower.trim_start().starts_with("<?xml") {
        return html.to_string();
    }
    // After <head>, or after the doctype, so the page stays in standards mode.
    let after = |tag: &str| {
        let at = lower.find(tag)?;
        // "<header" isn't "<head".
        let next = lower.as_bytes().get(at + tag.len())?;
        (*next == b'>' || next.is_ascii_whitespace())
            .then(|| lower[at..].find('>').map(|e| at + e + 1))?
    };
    let at = after("<head")
        .or_else(|| after("<html"))
        .or_else(|| after("<!doctype"))
        .unwrap_or(0);
    format!("{}<script>{HELPER}</script>{}", &html[..at], &html[at..])
}

/// A file for the app's own viewers, whole or the part that was asked for.
/// `chosen` is the file the user opened; the ones beside it (a model's
/// pictures, a page's styles) are only served if they're of a known kind.
fn media_file(req: &Request<Vec<u8>>, file: &Path, chosen: bool) -> Response<Cow<'static, [u8]>> {
    let mime = match (media_mime(file), chosen) {
        (Some(m), _) => m,
        (None, true) => "application/octet-stream",
        (None, false) => return not_found(),
    };
    let Ok(mut f) = std::fs::File::open(file) else {
        return not_found();
    };
    let len = match f.metadata() {
        Ok(m) if m.is_file() => m.len(),
        _ => return not_found(),
    };
    let asked = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    let head = |status| {
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, mime)
            // Nothing in it runs, even if a frame were pointed at it.
            .header("Content-Security-Policy", "default-src 'none'; sandbox")
            .header("X-Content-Type-Options", "nosniff")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store")
    };
    let (from, take, part) = match asked {
        None if len <= MAX_WHOLE => (0, len, false),
        None => return not_found(),
        Some(r) => match range(r, len) {
            Some((a, b)) => (a, (b - a + 1).min(PART), true),
            None => {
                return head(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                    .body(Cow::Borrowed(&b""[..]))
                    .unwrap()
            }
        },
    };
    let mut body = Vec::with_capacity(take as usize);
    if f.seek(SeekFrom::Start(from)).is_err() || f.take(take).read_to_end(&mut body).is_err() {
        return not_found();
    }
    if part {
        // The file can have got shorter since its length was read.
        let last = (from + body.len() as u64).saturating_sub(1);
        head(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {from}-{last}/{len}"))
            .body(Cow::Owned(body))
            .unwrap()
    } else {
        head(StatusCode::OK).body(Cow::Owned(body)).unwrap()
    }
}

/// "bytes=0-", "bytes=10-20" or "bytes=-500" as first and last byte.
fn range(asked: &str, len: u64) -> Option<(u64, u64)> {
    let one = asked.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = one.split_once('-')?;
    let end = len.checked_sub(1)?;
    let (from, to) = match (a.trim(), b.trim()) {
        ("", last) => (len.saturating_sub(last.parse().ok()?), end),
        (first, "") => (first.parse().ok()?, end),
        (first, last) => (first.parse().ok()?, last.parse::<u64>().ok()?.min(end)),
    };
    (from <= to).then_some((from, to))
}

/// The page's own path in its URL, so relative links resolve beside it.
fn entry_name(e: &Entry) -> Option<String> {
    match &e.page {
        Page::File(rel) | Page::Media(rel) => Some(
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
pub(crate) fn inside(root: &Path, rel: &str) -> Option<PathBuf> {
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
        // What a 3D page or game loads.
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "wasm" => "application/wasm",
        "bin" | "ktx2" | "hdr" | "exr" | "fbx" | "stl" => "application/octet-stream",
        "obj" | "mtl" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

/// The kinds the app's own viewers read, on top of what a page uses.
fn media_mime(p: &Path) -> Option<&'static str> {
    if let Some(m) = mime(p) {
        return Some(m);
    }
    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "tga" => "application/octet-stream",
        "bmp" => "image/bmp",
        "mov" => "video/quicktime",
        "m4v" => "video/mp4",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "opus" | "oga" => "audio/ogg",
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
pub(crate) fn decode(s: &str) -> String {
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
        assert!(r.body().ends_with(b"<h1>Hi</h1>"));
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

    #[test]
    fn an_address_that_is_done_with_is_gone_and_the_others_stay() {
        let p = Previews::default();
        let (a, b) = (p.add_html("a".into(), None), p.add_html("b".into(), None));
        p.done(&a);
        assert_eq!((get(&p, &a).0, get(&p, &b).0), (404, 200));
    }

    fn ask(p: &Previews, url: &str, range: Option<&str>) -> Response<Cow<'static, [u8]>> {
        let path = url.split_once("localhost").unwrap().1;
        let mut req = Request::builder().uri(format!("{SCHEME}://localhost{path}"));
        if let Some(r) = range {
            req = req.header(header::RANGE, r);
        }
        p.serve(&req.body(Vec::new()).unwrap())
    }

    #[test]
    fn media_is_served_in_parts_and_as_often_as_asked() {
        let dir = std::env::temp_dir().join(format!("agentrs-media-{}", token()));
        std::fs::create_dir_all(dir.join("tex")).unwrap();
        std::fs::write(dir.join("clip.mp4"), b"0123456789").unwrap();
        std::fs::write(dir.join("notes.xyz"), b"any").unwrap();
        std::fs::write(dir.join("tex/wood.png"), b"png").unwrap();
        std::fs::write(dir.join("secret.key"), b"no").unwrap();
        let p = Previews::default();
        let url = p.add_media(&dir, &dir.join("clip.mp4")).unwrap();
        for _ in 0..2 {
            let r = ask(&p, &url, None);
            assert_eq!((r.status().as_u16(), r.body().len()), (200, 10));
            assert!(r.headers()["Content-Security-Policy"]
                .to_str()
                .unwrap()
                .contains("sandbox"));
        }
        let r = ask(&p, &url, Some("bytes=2-4"));
        assert_eq!(r.status().as_u16(), 206);
        assert_eq!(r.body().as_ref(), b"234");
        assert_eq!(r.headers()[header::CONTENT_RANGE], "bytes 2-4/10");
        assert_eq!(ask(&p, &url, Some("bytes=-3")).body().as_ref(), b"789");
        assert_eq!(ask(&p, &url, Some("bytes=8-")).body().as_ref(), b"89");
        assert_eq!(ask(&p, &url, Some("bytes=10-")).status().as_u16(), 416);
        // A model's pictures come along; other files beside it don't.
        let beside = |name: &str| url.replace("clip.mp4", name);
        assert_eq!(ask(&p, &beside("tex/wood.png"), None).status(), 200);
        assert_eq!(ask(&p, &beside("secret.key"), None).status(), 404);
        // The file that was opened is served whatever its kind.
        let odd = p.add_media(&dir, &dir.join("notes.xyz")).unwrap();
        assert_eq!(ask(&p, &odd, None).body().as_ref(), b"any");
        assert!(p
            .add_media(&dir.join("tex"), &dir.join("clip.mp4"))
            .is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_helper_goes_first_and_keeps_the_doctype() {
        let page = with_helper("<!DOCTYPE html><html><head lang=x><title>T</title></head>");
        assert!(page.starts_with("<!DOCTYPE html><html><head lang=x><script>"));
        assert!(with_helper("<!doctype html><header>Hi</header>")
            .starts_with("<!doctype html><script>"));
        assert!(with_helper("<h1>Hi</h1>").ends_with("</script><h1>Hi</h1>"));
        assert_eq!(with_helper("<svg></svg>"), "<svg></svg>");
    }
}
