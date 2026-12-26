//! A page that works without the internet: a copy with everything it loads
//! from the web, and from the files beside it, inside one HTML file.
//!
//! One file, and not a folder of downloads, because browsers refuse module
//! scripts from other files when a page is opened from disk: this copy works
//! in the Studio, with a double-click, and on someone else's computer.
//!
//! The same idea as SingleFile and monolith, with what a page made by a
//! session needs on top: its ES modules. Every module becomes a `data:`
//! address in the page's import map, and imports inside modules are renamed
//! to the names in that map, since a `data:` module has no folder to look in.
//!
//! The page itself is never changed. What can't be packed (an address put
//! together while the page runs, another site in a frame) is reported.

use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::Duration;

use base64::Engine;
use reqwest::Url;
use serde::Serialize;
use tauri::State;

use crate::design::{attr, near};
use crate::studio::{describe, find, name_of, slashes, Creation, Picked};
use crate::{CoreState, APP};

/// The most one file from the web may be, and all of them together.
const ONE: usize = 40 << 20;
const ALL: usize = 150 << 20;
const MOST: usize = 600;
/// Downloads at the same time.
const AT_ONCE: usize = 8;
const MARK: &str = "<!-- Works offline. Made from ";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Packed {
    pub file: Creation,
    /// Files from the web that are inside now.
    pub got: usize,
    /// What the page may still ask the web for.
    pub left: Vec<String>,
}

#[tauri::command]
pub async fn studio_offline(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
) -> Result<Packed, String> {
    let (root, full, shown) = find(&core, &picked, task_id.as_deref(), &path)?;
    let local_only = core.settings().local_only;
    let (html, got, left) = pack(&root, &full, local_only, false).await?;
    let to = put(&full, &html)?;
    let shown = match &task_id {
        Some(_) => match shown.rsplit_once('/') {
            Some((dir, _)) => format!("{dir}/{}", name_of(&to)),
            None => name_of(&to),
        },
        None => picked.number(&to).to_string(),
    };
    Ok(Packed {
        file: describe(task_id.as_deref(), shown, &to)?,
        got,
        left,
    })
}

/// `game.html` becomes `game.offline.html`, made anew each time. A file of
/// that name that isn't one of these is left alone.
fn put(from: &Path, html: &str) -> Result<PathBuf, String> {
    let name = name_of(from);
    let stem = name.rsplit_once('.').map_or(name.as_str(), |(s, _)| s);
    let ours = |p: &Path| {
        use std::io::Read;
        let mut start = vec![0; MARK.len()];
        std::fs::File::open(p)
            .and_then(|mut f| f.read_exact(&mut start))
            .is_ok_and(|_| start == MARK.as_bytes())
    };
    for n in 1..100 {
        let to = from.with_file_name(match n {
            1 => format!("{stem}.offline.html"),
            _ => format!("{stem}.offline {n}.html"),
        });
        if to.exists() && !ours(&to) {
            continue;
        }
        let part = to.with_file_name(format!(".{}.saving", name_of(&to)));
        let text = format!("{MARK}{} -->\n{html}", name.replace("--", "- "));
        if let Err(e) = std::fs::write(&part, text).and_then(|_| std::fs::rename(&part, &to)) {
            let _ = std::fs::remove_file(&part);
            return Err(format!("Couldn't write {}: {e}", name_of(&to)));
        }
        return Ok(to);
    }
    Err("There are too many files with that name.".into())
}

/// The page as one file, how many files came from the web, and what's left.
/// `home` lets tests fetch from this computer.
async fn pack(
    root: &Path,
    page: &Path,
    local_only: bool,
    home: bool,
) -> Result<(String, usize, Vec<String>), String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let full = page.canonicalize().map_err(|e| e.to_string())?;
    let rel = full
        .strip_prefix(&root)
        .map_err(|_| "That file is outside the session's folder.".to_string())?
        .to_path_buf();
    let html = std::fs::read(&full).map_err(|e| format!("Couldn't read the page: {e}"))?;
    let html = String::from_utf8_lossy(&html).into_owned();
    if html.starts_with(MARK) {
        return Err("This is already the copy that works offline.".into());
    }
    let mut p = Packer {
        client: client(home)?,
        home,
        local_only,
        root,
        cache: HashMap::new(),
        map: Vec::new(),
        modules: Vec::new(),
        ids: HashMap::new(),
        total: 0,
        left: Vec::new(),
    };
    let out = p.page(&html, &At::File(rel)).await?;
    if local_only && !p.cache.is_empty() {
        return Err(format!("{APP} is set to stay on this computer, so it can't fetch what this page loads from the web. You can change that in Settings."));
    }
    let got = p.cache.values().filter(|g| g.is_ok()).count();
    Ok((out, got, p.left))
}

fn client(home: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .connect_timeout(Duration::from_secs(12))
        // Font services send an old format to a browser they don't know.
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")
        .redirect(reqwest::redirect::Policy::custom(move |a| {
            let ok = home || (a.url().scheme() == "https" && !near(a.url()));
            if a.previous().len() > 6 || !ok {
                a.error("not followed")
            } else {
                a.follow()
            }
        }))
        .build()
        .map_err(|e| e.to_string())
}

/// Where something is, and what its own links are relative to.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum At {
    Web(Url),
    /// Relative to the session's folder.
    File(PathBuf),
}

#[derive(Debug, Clone)]
struct Got {
    at: At,
    mime: String,
    bytes: Vec<u8>,
}

struct Module {
    /// What it's called in the import map.
    name: String,
    text: String,
}

struct Packer {
    client: reqwest::Client,
    home: bool,
    local_only: bool,
    root: PathBuf,
    cache: HashMap<Url, Result<Got, String>>,
    /// The page's own import map.
    map: Vec<(String, String)>,
    modules: Vec<Module>,
    ids: HashMap<At, usize>,
    total: usize,
    left: Vec<String>,
}

impl Packer {
    fn leave(&mut self, what: String) {
        if !self.left.contains(&what) && self.left.len() < 40 {
            self.left.push(what);
        }
    }

    /// What an address in a page, a style or a script points at. None for
    /// what's already inside (`data:`), a place in the page, or no address.
    fn resolve(&self, link: &str, base: &At) -> Option<At> {
        let link = link.trim();
        if link.is_empty() || link.starts_with('#') {
            return None;
        }
        let web = |u: Url| {
            let ok = self.home || (u.scheme() == "https" && !near(&u));
            ok.then_some(At::Web(u))
        };
        if let Some(rest) = link.strip_prefix("//") {
            return Url::parse(&format!("https://{rest}")).ok().and_then(web);
        }
        // A scheme, but not a Windows path or a name with a colon further on.
        let scheme = link.split(['/', '?', '#']).next().unwrap_or("");
        if scheme.contains(':') {
            return Url::parse(link)
                .ok()
                .filter(|u| matches!(u.scheme(), "http" | "https"))
                .and_then(web);
        }
        match base {
            At::Web(u) => u.join(link).ok().and_then(web),
            At::File(rel) => {
                let clean = link.split(['?', '#']).next().unwrap_or("");
                // From the top of a site: only a server knows where that is.
                if clean.is_empty() || clean.starts_with('/') {
                    return None;
                }
                let mut out: Vec<String> = rel
                    .parent()
                    .map(|p| {
                        p.components()
                            .map(|c| c.as_os_str().to_string_lossy().into_owned())
                            .collect()
                    })
                    .unwrap_or_default();
                for part in crate::preview::decode(clean).split('/') {
                    match part {
                        "" | "." => {}
                        ".." => {
                            out.pop()?;
                        }
                        p => out.push(p.to_string()),
                    }
                }
                Some(At::File(out.iter().collect()))
            }
        }
    }

    /// Fetch several at once, so the rest of the work finds them ready.
    async fn ahead(&mut self, all: Vec<At>) {
        let mut todo: VecDeque<Url> = VecDeque::new();
        for at in all {
            if let At::Web(u) = at {
                if !self.cache.contains_key(&u) && !todo.contains(&u) {
                    todo.push_back(u);
                }
            }
        }
        let mut going = Vec::new();
        while !todo.is_empty() || !going.is_empty() {
            while going.len() < AT_ONCE {
                let Some(u) = todo.pop_front() else { break };
                if self.local_only || self.cache.len() + going.len() >= MOST || self.total > ALL {
                    self.cache.insert(u, Err("left out".into()));
                    continue;
                }
                let c = self.client.clone();
                let ask = u.clone();
                going.push((u, tauri::async_runtime::spawn(fetch(c, ask))));
            }
            if going.is_empty() {
                break;
            }
            let (u, job) = going.remove(0);
            let got = job.await.unwrap_or_else(|e| Err(e.to_string()));
            if let Ok(g) = &got {
                self.total += g.bytes.len();
            }
            self.cache.insert(u, got);
        }
    }

    /// The bytes of something, from the web or from the folder.
    async fn get(&mut self, at: &At) -> Option<Got> {
        match at {
            At::Web(u) => {
                self.ahead(vec![at.clone()]).await;
                match self.cache.get(u) {
                    Some(Ok(g)) => Some(g.clone()),
                    _ => {
                        self.leave(plain(u));
                        None
                    }
                }
            }
            At::File(rel) => {
                let full = crate::preview::inside(&self.root, &slashes(rel))?;
                let m = std::fs::metadata(&full).ok()?;
                if !m.is_file() || m.len() > ONE as u64 || self.total + m.len() as usize > ALL {
                    return None;
                }
                let bytes = std::fs::read(&full).ok()?;
                self.total += bytes.len();
                Some(Got {
                    at: at.clone(),
                    mime: mime_of(&slashes(rel)).unwrap_or("application/octet-stream").into(),
                    bytes,
                })
            }
        }
    }

    /// A picture, a font, a sound: its `data:` address.
    async fn asset(&mut self, link: &str, base: &At) -> Option<String> {
        let at = self.resolve(link, base)?;
        let g = self.get(&at).await?;
        let mime = match g.mime.split(';').next().unwrap_or("").trim() {
            "" | "application/octet-stream" | "text/plain" => {
                let path = match &g.at {
                    At::Web(u) => u.path().to_string(),
                    At::File(p) => slashes(p),
                };
                mime_of(&path).unwrap_or("application/octet-stream").into()
            }
            m => m.to_string(),
        };
        // A picture inside a page, so what's after # (a part of an SVG) stays.
        let part = link.find('#').map_or("", |i| &link[i..]);
        Some(format!("{}{part}", data(&mime, &g.bytes)))
    }

    /// The styles, with every address in them packed.
    fn css<'a>(
        &'a mut self,
        text: String,
        base: At,
        deep: usize,
    ) -> Pin<Box<dyn Future<Output = String> + Send + 'a>> {
        Box::pin(async move {
            let links = css_links(&text);
            let all = links
                .iter()
                .filter_map(|l| self.resolve(&l.link, &base))
                .collect();
            self.ahead(all).await;
            let mut edits = Vec::new();
            for l in links {
                let new = if l.import {
                    if deep > 5 {
                        continue;
                    }
                    let Some(at) = self.resolve(&l.link, &base) else {
                        continue;
                    };
                    match self.get(&at).await {
                        Some(g) => {
                            let inner = String::from_utf8_lossy(&g.bytes).into_owned();
                            let inner = self.css(inner, g.at, deep + 1).await;
                            Some(data("text/css", inner.as_bytes()))
                        }
                        None => absolute(&at),
                    }
                } else {
                    match self.asset(&l.link, &base).await {
                        Some(d) => Some(d),
                        // From a style that moves into the page, a link of its
                        // own would point at the wrong place.
                        None => self.resolve(&l.link, &base).as_ref().and_then(absolute),
                    }
                };
                if let Some(new) = new {
                    edits.push((l.at, if l.bare { format!("\"{new}\"") } else { new }));
                }
            }
            apply(&text, edits)
        })
    }

    /// What a bare name in an import stands for, by the page's import map.
    fn mapped(&self, name: &str, page: &At) -> Option<At> {
        let to = self
            .map
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
            .or_else(|| {
                self.map
                    .iter()
                    .filter(|(k, _)| k.ends_with('/') && name.starts_with(k.as_str()))
                    .max_by_key(|(k, _)| k.len())
                    .map(|(k, v)| format!("{v}{}", &name[k.len()..]))
            })?;
        self.resolve(&to, page)
    }

    /// Where an import leads.
    fn import(&self, spec: &str, base: &At, page: &At) -> Option<At> {
        let path = spec.starts_with("./") || spec.starts_with("../") || spec.starts_with('/');
        if path || spec.contains("://") {
            // An import map can rename whole addresses too.
            return self
                .mapped(spec, page)
                .or_else(|| self.resolve(spec, base));
        }
        self.mapped(spec, page)
    }

    /// Pack a module and all it imports. Gives its name in the import map.
    async fn module(&mut self, first: At, page: &At) -> Option<String> {
        let mut todo = VecDeque::new();
        let start = self.enter(first, None, &mut todo).await?;
        self.finish(todo, page).await;
        Some(self.modules[start].name.clone())
    }

    /// Give a module its name, once, and queue it to be read.
    async fn enter(
        &mut self,
        at: At,
        name: Option<&str>,
        todo: &mut VecDeque<(usize, Got)>,
    ) -> Option<usize> {
        if let Some(id) = self.ids.get(&at) {
            return Some(*id);
        }
        let g = self.get(&at).await?;
        // The same file under a second address, after a redirect, is one
        // module: loaded twice, two copies of a library don't know each other.
        let id = match self.ids.get(&g.at) {
            Some(id) => *id,
            None => {
                let id = self.modules.len();
                let file = match &g.at {
                    At::Web(u) => u.path().to_string(),
                    At::File(p) => slashes(p),
                };
                let file = file.trim_end_matches('/').rsplit('/').next().unwrap_or("");
                self.modules.push(Module {
                    name: match name {
                        Some(n) if !self.modules.iter().any(|m| m.name == n) => n.to_string(),
                        _ => format!("offline-{id}/{file}"),
                    },
                    text: String::new(),
                });
                self.ids.insert(g.at.clone(), id);
                todo.push_back((id, g));
                id
            }
        };
        self.ids.insert(at, id);
        Some(id)
    }

    /// A script with its imports renamed and, in the page's own scripts, the
    /// pictures, models and sounds it names packed.
    async fn script(
        &mut self,
        text: String,
        base: &At,
        page: &At,
        own: bool,
        todo: &mut VecDeque<(usize, Got)>,
    ) -> String {
        let words = strings(&text);
        let bare = |s: &str| !s.contains("://") && !s.starts_with(['.', '/']);
        let ahead: Vec<At> = words
            .iter()
            .filter_map(|w| match w.role {
                Role::Import => self.import(&w.text, base, page),
                Role::Beside => self.resolve(&w.text, base),
                Role::Plain if own && is_asset(&w.text) => self.resolve(&w.text, page),
                _ => None,
            })
            .collect();
        self.ahead(ahead).await;
        let mut edits = Vec::new();
        for w in words {
            match w.role {
                Role::Import => {
                    let Some(at) = self.import(&w.text, base, page) else {
                        continue;
                    };
                    let name = Some(w.text.as_str()).filter(|s| bare(s));
                    let new = match self.enter(at.clone(), name, todo).await {
                        Some(id) => self.modules[id].name.clone(),
                        None => match absolute(&at) {
                            Some(u) => u,
                            None => continue,
                        },
                    };
                    if new != w.text {
                        edits.push((w.at, quoted(&new)));
                    }
                }
                Role::Beside => {
                    if let Some(d) = self.asset(&w.text, base).await {
                        edits.push((w.at, quoted(&d)));
                    }
                }
                Role::Plain if own => {
                    // A page's fetches and loaders look beside the page, not
                    // beside the script.
                    if is_asset(&w.text) {
                        if let Some(d) = self.asset(&w.text, page).await {
                            edits.push((w.at, quoted(&d)));
                            continue;
                        }
                    }
                    if let Some(host) = asks_web(&w.text) {
                        self.leave(host);
                    }
                }
                Role::Plain => {}
            }
        }
        apply(&text, edits)
    }

    /// Everything an inline module script leads to.
    async fn inline_module(&mut self, text: String, page: &At) -> String {
        let mut todo = VecDeque::new();
        let out = self.script(text, page, page, true, &mut todo).await;
        self.finish(todo, page).await;
        out
    }

    /// Read the modules still waiting, and the ones they lead to.
    async fn finish(&mut self, mut todo: VecDeque<(usize, Got)>, page: &At) {
        while let Some((id, g)) = todo.pop_front() {
            let own = matches!(g.at, At::File(_));
            let text = String::from_utf8_lossy(&g.bytes).into_owned();
            let text = self.script(text, &g.at, page, own, &mut todo).await;
            self.modules[id].text = text;
        }
    }

    async fn page(&mut self, html: &str, page: &At) -> Result<String, String> {
        let tags = tags(html);
        for t in tags.iter().filter(|t| is_map(html, t)) {
            let inner = &html[t.inner.clone().unwrap()];
            let map: serde_json::Value = serde_json::from_str(inner)
                .map_err(|_| "The page's import map isn't valid, so its scripts can't load.")?;
            for (k, v) in map["imports"].as_object().into_iter().flatten() {
                if let Some(v) = v.as_str() {
                    self.map.push((k.clone(), v.to_string()));
                }
            }
        }
        // What the page loads first, all at once.
        let mut first = Vec::new();
        for t in &tags {
            let tag = &html[t.at.clone()];
            for a in ["src", "href", "poster"] {
                if t.name != "a" && t.name != "iframe" && !hint(t, tag) {
                    first.extend(
                        value(tag, a).and_then(|v| self.resolve(&v, page)),
                    );
                }
            }
        }
        self.ahead(first).await;

        let mut edits: Vec<(Range<usize>, String)> = Vec::new();
        let mut map_at = None;
        for t in &tags {
            let tag = html[t.at.clone()].to_string();
            let inner = t.inner.clone().map(|r| html[r].to_string());
            match t.name.as_str() {
                _ if is_map(html, t) => {
                    let whole = t.at.start..close_of(html, t);
                    map_at.get_or_insert(whole.start);
                    edits.push((whole, String::new()));
                }
                "script" => {
                    let kind = value(&tag, "type").unwrap_or_default().to_ascii_lowercase();
                    let module = kind == "module";
                    let classic = kind.is_empty() || kind.contains("javascript");
                    if !module && !classic {
                        continue;
                    }
                    let src = value(&tag, "src");
                    let Some(src) = src else {
                        let Some(text) = inner else { continue };
                        let new = self.inline_module(text.clone(), page).await;
                        if new != text {
                            edits.push((t.inner.clone().unwrap(), new));
                        }
                        continue;
                    };
                    let Some(at) = self.resolve(&src, page) else {
                        continue;
                    };
                    let bare = without(&tag, &["src", "integrity", "crossorigin"]);
                    if module {
                        if let Some(name) = self.module(at, page).await {
                            edits.push((t.at.clone(), bare));
                            edits.push((
                                t.inner.clone().unwrap_or(t.at.end..t.at.end),
                                format!("import {};", quoted(&name)),
                            ));
                        }
                        continue;
                    }
                    let Some(g) = self.get(&at).await else {
                        continue;
                    };
                    let own = matches!(g.at, At::File(_));
                    let text = String::from_utf8_lossy(&g.bytes).into_owned();
                    let mut todo = VecDeque::new();
                    let text = self.script(text, &g.at, page, own, &mut todo).await;
                    self.finish(todo, page).await;
                    // As an address, so it still loads when and in the order
                    // the page says (defer, async).
                    let new = with(&bare, "src", &data("text/javascript", text.as_bytes()));
                    edits.push((t.at.clone(), new));
                }
                "style" => {
                    let Some(text) = inner else { continue };
                    let new = self.css(text.clone(), page.clone(), 0).await;
                    if new != text {
                        edits.push((t.inner.clone().unwrap(), new));
                    }
                }
                "link" => {
                    if hint(t, &tag) {
                        edits.push((t.at.clone(), String::new()));
                        continue;
                    }
                    let Some(href) = value(&tag, "href") else {
                        continue;
                    };
                    let rel = value(&tag, "rel").unwrap_or_default().to_ascii_lowercase();
                    let bare = without(&tag, &["href", "integrity", "crossorigin"]);
                    if rel.split_whitespace().any(|r| r == "stylesheet") {
                        let Some(at) = self.resolve(&href, page) else {
                            continue;
                        };
                        if let Some(g) = self.get(&at).await {
                            let text = String::from_utf8_lossy(&g.bytes).into_owned();
                            let text = self.css(text, g.at, 0).await;
                            let d = data("text/css", text.as_bytes());
                            edits.push((t.at.clone(), with(&bare, "href", &d)));
                        }
                    } else if rel.contains("icon") {
                        if let Some(d) = self.asset(&href, page).await {
                            edits.push((t.at.clone(), with(&bare, "href", &d)));
                        }
                    }
                }
                "iframe" => {
                    if let Some(At::Web(u)) =
                        value(&tag, "src").and_then(|s| self.resolve(&s, page))
                    {
                        self.leave(plain(&u));
                    }
                }
                "a" | "form" | "base" | "meta" => {}
                name => {
                    let mut new = tag.clone();
                    let svg = matches!(name, "image" | "use" | "feimage");
                    for a in ["src", "poster", "href", "xlink:href"] {
                        if a.ends_with("href") && !svg {
                            continue;
                        }
                        let Some(v) = value(&new, a) else { continue };
                        if let Some(d) = self.asset(&v, page).await {
                            new = with(&without(&new, &[a, "crossorigin"]), a, &d);
                        }
                    }
                    if let Some(set) = value(&new, "srcset") {
                        let mut out = Vec::new();
                        for one in set.split(", ").map(str::trim).filter(|s| !s.is_empty()) {
                            let (link, size) = one.split_once(' ').unwrap_or((one, ""));
                            let link = match self.asset(link, page).await {
                                Some(d) => d,
                                None => link.to_string(),
                            };
                            out.push(format!("{link} {size}").trim().to_string());
                        }
                        new = with(&without(&new, &["srcset"]), "srcset", &out.join(", "));
                    }
                    if let Some(style) = value(&new, "style").filter(|s| s.contains("url(")) {
                        let packed = self.css(style.clone(), page.clone(), 0).await;
                        if packed != style {
                            new = with(&without(&new, &["style"]), "style", &packed);
                        }
                    }
                    if new != tag {
                        edits.push((t.at.clone(), new));
                    }
                }
            }
        }
        // Names nothing imports by itself, but a script may build one.
        let mut imports = serde_json::Map::new();
        for (k, v) in &self.map {
            let to = self.resolve(v, page).as_ref().and_then(absolute);
            imports.insert(k.clone(), to.unwrap_or_else(|| v.clone()).into());
        }
        for m in &self.modules {
            let d = data("text/javascript", m.text.as_bytes());
            imports.insert(m.name.clone(), d.into());
        }
        if !imports.is_empty() {
            let map = serde_json::json!({ "imports": imports });
            // Before the first module, or it's too late.
            let at = map_at
                .or_else(|| {
                    tags.iter()
                        .find(|t| t.name == "script")
                        .map(|t| t.at.start)
                })
                .unwrap_or(0);
            edits.insert(0, (at..at, format!("<script type=\"importmap\">{map}</script>\n")));
        }
        Ok(apply(html, edits))
    }
}

async fn fetch(c: reqwest::Client, u: Url) -> Result<Got, String> {
    let mut r = c.get(u).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(r.status().to_string());
    }
    let mime = r
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let at = At::Web(r.url().clone());
    let mut bytes = Vec::new();
    while let Some(part) = r.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&part);
        if bytes.len() > ONE {
            return Err("too large".into());
        }
    }
    Ok(Got { at, mime, bytes })
}

/// An address without what may be private in it.
fn plain(u: &Url) -> String {
    format!("{}{}", u.host_str().unwrap_or(""), u.path())
        .trim_end_matches('/')
        .to_string()
}

fn absolute(at: &At) -> Option<String> {
    match at {
        At::Web(u) => Some(u.to_string()),
        At::File(_) => None,
    }
}

fn data(mime: &str, bytes: &[u8]) -> String {
    let b = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b}")
}

fn quoted(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// Put changes into a text, whatever order they were found in.
fn apply(text: &str, mut edits: Vec<(Range<usize>, String)>) -> String {
    edits.sort_by_key(|(r, _)| (r.start, r.end));
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (r, new) in edits {
        if r.start < at {
            continue;
        }
        out.push_str(&text[at..r.start]);
        out.push_str(&new);
        at = r.end;
    }
    out.push_str(&text[at..]);
    out
}

const KINDS: [(&str, &str); 34] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("ico", "image/x-icon"),
    ("bmp", "image/bmp"),
    ("hdr", "application/octet-stream"),
    ("exr", "application/octet-stream"),
    ("ktx2", "image/ktx2"),
    ("glb", "model/gltf-binary"),
    ("obj", "text/plain"),
    ("stl", "model/stl"),
    ("fbx", "application/octet-stream"),
    ("ply", "application/octet-stream"),
    ("mp3", "audio/mpeg"),
    ("wav", "audio/wav"),
    ("ogg", "audio/ogg"),
    ("oga", "audio/ogg"),
    ("m4a", "audio/mp4"),
    ("flac", "audio/flac"),
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("woff", "font/woff"),
    ("woff2", "font/woff2"),
    ("ttf", "font/ttf"),
    ("otf", "font/otf"),
    ("wasm", "application/wasm"),
    ("json", "application/json"),
    ("js", "text/javascript"),
    ("mjs", "text/javascript"),
    ("css", "text/css"),
];

fn mime_of(path: &str) -> Option<&'static str> {
    let ext = path.rsplit('/').next()?.rsplit_once('.')?.1;
    KINDS
        .iter()
        .find(|(e, _)| e.eq_ignore_ascii_case(ext))
        .map(|(_, m)| *m)
}

/// Does this text in a script look like the address of a picture, a model, a
/// sound or a table of data?
fn is_asset(s: &str) -> bool {
    let path = s.split(['?', '#']).next().unwrap_or("");
    s.len() < 600
        && !s.starts_with("data:")
        && !s.contains(|c: char| c.is_whitespace() || "<>{}*|\\".contains(c))
        && !path.ends_with('/')
        && !path.rsplit('/').next().unwrap_or("").starts_with('.')
        && mime_of(path).is_some_and(|m| !matches!(m, "text/javascript" | "text/css"))
}

/// An address on the web in the page's own script that wasn't packed: a
/// folder it adds names to, a server it talks to. Names that only look like
/// addresses are left out.
fn asks_web(s: &str) -> Option<String> {
    if !(s.starts_with("https://") || s.starts_with("wss://")) || s.contains(char::is_whitespace) {
        return None;
    }
    let u = Url::parse(s).ok()?;
    let host = u.host_str()?;
    let names = ["w3.org", "schema.org", "example.com"];
    if names
        .iter()
        .any(|n| host == *n || host.ends_with(&format!(".{n}")))
    {
        return None;
    }
    Some(plain(&u))
}

// ---- HTML ----

struct Tag {
    /// Lower case.
    name: String,
    /// From `<` to `>`.
    at: Range<usize>,
    /// What's in a script or a style.
    inner: Option<Range<usize>>,
}

/// Every opening tag of a page. Comments and the text of scripts are skipped.
fn tags(html: &str) -> Vec<Tag> {
    let b = html.as_bytes();
    let low = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(n) = html[i..].find('<') {
        let start = i + n;
        if html[start..].starts_with("<!--") {
            i = html[start + 4..]
                .find("-->")
                .map_or(html.len(), |e| start + 4 + e + 3);
            continue;
        }
        if !b.get(start + 1).is_some_and(u8::is_ascii_alphabetic) {
            i = start + 1;
            continue;
        }
        let mut end = start + 1;
        while b
            .get(end)
            .is_some_and(|c| !c.is_ascii_whitespace() && !matches!(c, b'>' | b'/'))
        {
            end += 1;
        }
        let name = low[start + 1..end].to_string();
        // A > inside quotes doesn't end the tag.
        let mut quote = 0;
        while let Some(c) = b.get(end) {
            match *c {
                q @ (b'"' | b'\'') if quote == 0 => quote = q,
                q if q == quote => quote = 0,
                b'>' if quote == 0 => break,
                _ => {}
            }
            end += 1;
        }
        let end = (end + 1).min(html.len());
        i = end;
        let mut inner = None;
        if matches!(name.as_str(), "script" | "style" | "textarea" | "title") {
            let stop = low[end..]
                .find(&format!("</{name}"))
                .map_or(html.len(), |e| end + e);
            inner = Some(end..stop);
            i = stop;
        }
        out.push(Tag {
            name,
            at: start..end,
            inner,
        });
    }
    out
}

fn is_map(html: &str, t: &Tag) -> bool {
    t.name == "script"
        && value(&html[t.at.clone()], "type").is_some_and(|k| k.eq_ignore_ascii_case("importmap"))
}

/// Where a script ends, closing tag included.
fn close_of(html: &str, t: &Tag) -> usize {
    let from = t.inner.as_ref().map_or(t.at.end, |r| r.end);
    html[from..].find('>').map_or(html.len(), |e| from + e + 1)
}

/// Links that only tell the browser to hurry. Offline there's nowhere to.
fn hint(t: &Tag, tag: &str) -> bool {
    t.name == "link"
        && value(tag, "rel").is_some_and(|r| {
            let r = r.to_ascii_lowercase();
            r.split_whitespace().any(|r| {
                matches!(
                    r,
                    "preconnect" | "dns-prefetch" | "preload" | "modulepreload" | "prefetch"
                )
            }) && !r.contains("stylesheet")
        })
}

fn value(tag: &str, name: &str) -> Option<String> {
    attr(tag, name).map(|v| {
        v.replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&amp;", "&")
    })
}

/// The tag without these attributes.
fn without(tag: &str, names: &[&str]) -> String {
    let b = tag.as_bytes();
    let mut out = String::new();
    let mut i = tag
        .find(|c: char| c.is_whitespace() || c == '>')
        .unwrap_or(tag.len());
    out.push_str(&tag[..i]);
    while i < b.len() {
        let from = i;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let start = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'>') {
            i += 1;
        }
        let name = tag[start..i].to_ascii_lowercase();
        let mut j = i;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        if b.get(j) == Some(&b'=') {
            j += 1;
            while j < b.len() && b[j].is_ascii_whitespace() {
                j += 1;
            }
            match b.get(j) {
                Some(q @ (b'"' | b'\'')) => {
                    j += 1;
                    while j < b.len() && b[j] != *q {
                        j += 1;
                    }
                    j = (j + 1).min(b.len());
                }
                _ => {
                    while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'>' {
                        j += 1;
                    }
                }
            }
            i = j;
        }
        if start == i {
            // The end of the tag.
            out.push_str(&tag[from..]);
            break;
        }
        if !names.contains(&name.as_str()) {
            out.push_str(&tag[from..i]);
        }
    }
    out
}

/// The tag with one attribute more.
fn with(tag: &str, name: &str, value: &str) -> String {
    let at = tag
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(tag.len());
    let value = value.replace('&', "&amp;").replace('"', "&quot;");
    format!("{} {name}=\"{value}\"{}", &tag[..at], &tag[at..])
}

// ---- CSS ----

struct Link {
    link: String,
    /// What to replace: the address alone, inside its quotes if it has any.
    at: Range<usize>,
    /// `url(a.png)`, with no quotes around it.
    bare: bool,
    import: bool,
}

/// The addresses in a stylesheet: `url(…)` and `@import`.
fn css_links(css: &str) -> Vec<Link> {
    let b = css.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    let mut import = false;
    while i < b.len() {
        let rest = &b[i..];
        let is = |w: &str| {
            rest.len() >= w.len() && rest[..w.len()].eq_ignore_ascii_case(w.as_bytes())
        };
        if is("/*") {
            i = css[i + 2..].find("*/").map_or(b.len(), |e| i + 2 + e + 2);
        } else if is("@import") {
            import = true;
            i += 7;
        } else if is("url(") {
            i += 4;
            while b.get(i).is_some_and(u8::is_ascii_whitespace) {
                i += 1;
            }
            let quote = b.get(i).copied().filter(|q| matches!(q, b'"' | b'\''));
            let start = i + usize::from(quote.is_some());
            let end = match quote {
                Some(q) => css[start..].find(q as char),
                None => css[start..].find(')'),
            }
            .map_or(b.len(), |e| start + e);
            let end = if quote.is_none() {
                start + css[start..end].trim_end().len()
            } else {
                end
            };
            out.push(Link {
                link: css[start..end].to_string(),
                at: start..end,
                bare: quote.is_none(),
                import,
            });
            import = false;
            i = end + usize::from(quote.is_some());
        } else if matches!(b[i], b'"' | b'\'') {
            let q = b[i];
            let start = i + 1;
            let mut end = start;
            while end < b.len() && b[end] != q && b[end] != b'\n' {
                end += if b[end] == b'\\' { 2 } else { 1 };
            }
            let end = end.min(b.len());
            if import {
                out.push(Link {
                    link: css[start..end].to_string(),
                    at: start..end,
                    bare: false,
                    import: true,
                });
                import = false;
            }
            i = end + 1;
        } else {
            import &= b[i] != b';';
            i += 1;
        }
    }
    out
}

// ---- JavaScript ----

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    /// `import … from "x"`, `export … from "x"`, `import "x"`, `import("x")`
    Import,
    /// `new URL("x", import.meta.url)`: beside the module.
    Beside,
    Plain,
}

struct Text {
    text: String,
    /// With its quotes.
    at: Range<usize>,
    role: Role,
}

/// The strings in a script and what they're for. It reads JavaScript just
/// far enough not to be fooled by comments, templates and regular
/// expressions, like es-module-lexer.
fn strings(js: &str) -> Vec<Text> {
    let b = js.as_bytes();
    let mut out: Vec<Text> = Vec::new();
    // The last things before here, newest first: a word, or one sign.
    let (mut prev, mut before, mut third): (&str, &str, &str) = ("", "", "");
    // `import("a/" + name)` isn't an import of "a/".
    let whole = |i: usize| js[i..].trim_start().starts_with([')', ',']);
    // For each open bracket: a `(` after `if` or `while`; a `{` of `${`.
    let mut round: Vec<bool> = Vec::new();
    let mut curly: Vec<bool> = Vec::new();
    let mut after_head = false;
    let mut i = 0;
    let word = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$') || c >= 0x80;
    // The rest of a template, up to its end or the next `${`.
    let template = |mut i: usize| -> (usize, bool) {
        while i < b.len() {
            match b[i] {
                b'\\' => i += 2,
                b'`' => return (i + 1, false),
                b'$' if b.get(i + 1) == Some(&b'{') => return (i + 2, true),
                _ => i += 1,
            }
        }
        (b.len(), false)
    };
    while i < b.len() {
        let c = b[i];
        if c.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let start = i;
        let mut heading = false;
        match c {
            b'/' if b.get(i + 1) == Some(&b'/') => {
                i = js[i..].find('\n').map_or(b.len(), |e| i + e);
                continue;
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                i = js[i + 2..].find("*/").map_or(b.len(), |e| i + 2 + e + 2);
                continue;
            }
            b'/' => {
                let value = prev
                    .bytes()
                    .next()
                    .is_some_and(|p| word(p) || matches!(p, b')' | b']' | b'"' | b'\'' | b'`'))
                    && !matches!(
                        prev,
                        "return" | "typeof" | "case" | "in" | "of" | "do" | "else" | "void"
                            | "delete" | "throw" | "new" | "await" | "yield"
                    )
                    && !(prev == ")" && after_head);
                i += 1;
                if !value {
                    let mut set = false;
                    let mut j = i;
                    while j < b.len() && b[j] != b'\n' {
                        match b[j] {
                            b'\\' => j += 1,
                            b'[' => set = true,
                            b']' => set = false,
                            b'/' if !set => break,
                            _ => {}
                        }
                        j += 1;
                    }
                    // Without an end on this line it was a division after all.
                    if b.get(j) == Some(&b'/') {
                        i = j + 1;
                    }
                }
            }
            b'"' | b'\'' => {
                i += 1;
                while i < b.len() && b[i] != c && b[i] != b'\n' {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                i = i.min(b.len());
                if b.get(i) == Some(&c) {
                    let raw = &js[start + 1..i];
                    i += 1;
                    let call = prev == "(";
                    let beside = || {
                        let rest: String = js[i..]
                            .chars()
                            .filter(|c| !c.is_whitespace())
                            .take(17)
                            .collect();
                        rest.starts_with(",import.meta.url")
                    };
                    let role = if matches!(prev, "from" | "import") && before != "."
                        || call && before == "import" && third != "." && whole(i)
                    {
                        Role::Import
                    } else if call && before == "URL" && beside() {
                        Role::Beside
                    } else {
                        Role::Plain
                    };
                    if !raw.contains('\\') && !raw.is_empty() {
                        out.push(Text {
                            text: raw.to_string(),
                            at: start..i,
                            role,
                        });
                    }
                }
            }
            b'`' => {
                let (end, open) = template(i + 1);
                i = end;
                if open {
                    curly.push(true);
                    (third, before, prev) = (before, prev, "{");
                    continue;
                }
                let raw = &js[start + 1..(end - 1).max(start + 1)];
                if !raw.is_empty() && raw.len() < 600 && !raw.contains(['\\', '\n']) {
                    let role = if prev == "(" && before == "import" && third != "." && whole(end) {
                        Role::Import
                    } else {
                        Role::Plain
                    };
                    out.push(Text {
                        text: raw.to_string(),
                        at: start..end,
                        role,
                    });
                }
            }
            b'(' => {
                round.push(matches!(prev, "if" | "while" | "for" | "with"));
                i += 1;
            }
            b')' => {
                heading = round.pop().unwrap_or(false);
                i += 1;
            }
            b'{' => {
                curly.push(false);
                i += 1;
            }
            b'}' => {
                i += 1;
                if curly.pop() == Some(true) {
                    // Back in the template it was in.
                    let (end, open) = template(i);
                    i = end;
                    if open {
                        curly.push(true);
                        (third, before, prev) = (before, prev, "{");
                    } else {
                        (third, before, prev) = (before, prev, "`");
                    }
                    continue;
                }
            }
            _ if word(c) => {
                while i < b.len() && word(b[i]) {
                    i += 1;
                }
            }
            _ => i += 1,
        }
        after_head = heading;
        third = before;
        before = prev;
        prev = &js[start..i.max(start + 1).min(b.len())];
        // A string counts by its quote: only what kind of thing it was matters.
        if matches!(c, b'"' | b'\'' | b'`' | b'/') {
            prev = if c == b'/' && i == start + 1 { "/" } else { "\"" };
        }
    }
    let mut seen = HashSet::new();
    out.retain(|t| seen.insert(t.at.start));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(js: &str) -> Vec<(String, Role)> {
        strings(js).into_iter().map(|t| (t.text, t.role)).collect()
    }
    fn imports(js: &str) -> Vec<String> {
        found(js)
            .into_iter()
            .filter(|(_, r)| *r == Role::Import)
            .map(|(t, _)| t)
            .collect()
    }

    #[test]
    fn finds_imports_and_nothing_else() {
        assert_eq!(
            imports(
                r#"// import x from "no"
                /* from "no" */
                import * as THREE from "three";
                import{a as b}from"./a.js";export*from'/v1/b.mjs';import"side";
                const c = await import("./c.js"), d = import(`./d.js`), e = import(`./${d}.js`);
                const t = `from "no" ${f({ g: "h" })} import "no"`;
                Array.from("no"); x.import("no"); import("no" + g); const s = "import 'no'";"#
            ),
            ["three", "./a.js", "/v1/b.mjs", "side", "./c.js", "./d.js"]
        );
        // Divisions and regular expressions, with quotes in them.
        assert_eq!(
            imports(r#"a=b/c;d=(e)/2;if(f)/["']/.test(g);h=[1]/2;i=/[/"]\/'/g;}/'/.x;import"z""#),
            ["z"]
        );
        assert_eq!(
            found(r#"new Worker(new URL("w.js", import.meta.url)); new URL("a", b)"#),
            [("w.js".into(), Role::Beside), ("a".into(), Role::Plain)]
        );
        // Letters outside ASCII don't trip it.
        imports("const é = 'ü\\ö'; `ß${ø}…`; // ñ");
    }

    #[test]
    fn reads_tags_and_changes_them() {
        let html = r#"<!-- <script src="no.js"> --><p title="a > b"><IMG src='a.png' data-src="b"><script>if (a < b) "<img>"</script>"#;
        let t = tags(html);
        let names: Vec<_> = t.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["p", "img", "script"]);
        assert_eq!(&html[t[2].inner.clone().unwrap()], r#"if (a < b) "<img>""#);
        let tag = r#"<script defer src = "x?a=1&amp;b" integrity=abc crossorigin>"#;
        assert_eq!(value(tag, "src").unwrap(), "x?a=1&b");
        assert_eq!(
            without(tag, &["src", "integrity", "crossorigin"]),
            "<script defer>"
        );
        assert_eq!(with(r#"<img alt="a"/>"#, "src", "b\"&"), r#"<img src="b&quot;&amp;" alt="a"/>"#);
        assert_eq!(with("<br>", "x", "1"), r#"<br x="1">"#);
    }

    #[test]
    fn finds_links_in_styles() {
        let l = css_links(
            r#"/* url(no) */ @import url("a.css"); @import 'b.css' screen; a{content:"url(no)";background:url( c.png ),url('d.png')}"#,
        );
        let l: Vec<_> = l
            .iter()
            .map(|l| (l.link.as_str(), l.import, l.bare))
            .collect();
        assert_eq!(
            l,
            [
                ("a.css", true, false),
                ("b.css", true, false),
                ("c.png", false, true),
                ("d.png", false, false)
            ]
        );
    }

    #[test]
    fn tells_what_may_still_ask_the_web() {
        assert_eq!(asks_web("https://api.x.dev/v1?key=secret").unwrap(), "api.x.dev/v1");
        assert!(asks_web("http://www.w3.org/2000/svg").is_none());
        assert!(asks_web("https://www.w3.org/1999/xlink").is_none());
        assert!(asks_web("https://a b").is_none());
        assert!(is_asset("img/a.PNG?v=2") && is_asset("https://x.dev/m.glb"));
        assert!(!is_asset("a sentence.png") && !is_asset("main.js") && !is_asset(".json"));
    }

    /// A small web to fetch from. `/lib` moves on to `/lib@1/index.js`.
    fn web() -> String {
        let s = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let home = format!("http://{}", s.server_addr());
        std::thread::spawn(move || {
            for r in s.incoming_requests() {
                let (kind, body) = match r.url() {
                    "/lib" => {
                        let to = tiny_http::Header::from_bytes("Location", "/lib@1/index.js").unwrap();
                        let _ = r.respond(tiny_http::Response::empty(302).with_header(to));
                        continue;
                    }
                    "/lib@1/index.js" => (
                        "text/javascript",
                        "import './part.js';import{x}from'/lib@1/deep/x.js';export const lib=x;",
                    ),
                    "/lib@1/part.js" => ("text/javascript", "import {lib} from './index.js';"),
                    "/lib@1/deep/x.js" => ("text/javascript", "export const x=1;"),
                    "/lib@1/more/extra.js" => {
                        ("text/javascript", "import {lib} from 'lib';export const y=lib;")
                    }
                    "/plain.js" => ("text/javascript", "window.plain='from \"no\"'"),
                    "/fonts?family=A&b=1" => (
                        "text/css",
                        "@font-face{font-family:A;src:url(/a.woff2) format('woff2')}",
                    ),
                    "/a.woff2" => ("font/woff2", "FONT"),
                    "/t/sky.jpg" => ("image/jpeg", "SKY"),
                    _ => {
                        let _ = r.respond(tiny_http::Response::empty(404));
                        continue;
                    }
                };
                let h = tiny_http::Header::from_bytes("Content-Type", kind).unwrap();
                let _ = r.respond(tiny_http::Response::from_string(body).with_header(h));
            }
        });
        home
    }

    fn unpack(html: &str) -> serde_json::Map<String, serde_json::Value> {
        let t = tags(html);
        let m = t.iter().find(|t| is_map(html, t)).expect("an import map");
        let v: serde_json::Value = serde_json::from_str(&html[m.inner.clone().unwrap()]).unwrap();
        v["imports"].as_object().unwrap().clone()
    }
    fn text(data: &serde_json::Value) -> String {
        let b = data.as_str().unwrap().split_once("base64,").unwrap().1;
        String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b).unwrap()).unwrap()
    }

    #[test]
    fn packs_a_page_with_all_it_loads() {
        #[cfg(not(windows))]
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let w = web();
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("g");
        std::fs::create_dir_all(at.join("img")).unwrap();
        std::fs::write(at.join("img/hero.png"), "HERO").unwrap();
        std::fs::write(at.join("main.js"), "import {lib} from 'lib';import {y} from 'lib/extra.js';import './near.js';load('img/hero.png');const u='https://api.x.dev/scores';").unwrap();
        std::fs::write(at.join("near.js"), "export {}").unwrap();
        std::fs::write(at.join("s.css"), "b{background:url(img/hero.png)}").unwrap();
        std::fs::write(dir.path().join(".env"), "KEY").unwrap();
        let page = at.join("game.html");
        let html = format!(
            r#"<!doctype html><head>
<link rel="preconnect" href="{w}"><link rel="stylesheet" href="{w}/fonts?family=A&amp;b=1"><link rel="stylesheet" href="s.css">
<script type="importmap">{{"imports":{{"lib":"{w}/lib","lib/":"{w}/lib@1/more/"}}}}</script>
<script defer src="{w}/plain.js" integrity="sha" crossorigin></script></head>
<body style="background:url('img/hero.png')"><img src="img/hero.png" srcset="img/hero.png 1x, gone.png 2x"><img src="../.env"><a href="{w}/lib">a</a>
<script type="module" src="main.js"></script>
<script type="module">import {{lib}} from "{w}/lib";tex("{w}/t/sky.jpg");tex("{w}/none.jpg")</script></body>"#
        );
        std::fs::write(&page, &html).unwrap();
        let (out, got, left) =
            tauri::async_runtime::block_on(pack(dir.path(), &page, false, true)).unwrap();
        // The redirect's two names are one module.
        assert_eq!(got, 9, "{left:?}");
        assert_eq!(left.len(), 2, "{left:?}");
        assert!(left.contains(&"api.x.dev/scores".to_string()));
        assert!(left.iter().any(|l| l.ends_with("/none.jpg")));
        let map = unpack(&out);
        let lib = text(&map["lib"]);
        assert!(!lib.contains("./part.js") && !lib.contains("/lib@1/deep"), "{lib}");
        // The circle back to the library uses its one name.
        let part = map.iter().find(|(k, _)| k.ends_with("part.js")).unwrap().1;
        assert_eq!(text(part), r#"import {lib} from "lib";"#);
        assert!(text(&map["lib/extra.js"]).contains("from 'lib'"));
        let main = text(map.iter().find(|(k, _)| k.ends_with("main.js")).unwrap().1);
        assert!(main.contains("data:image/png;base64,SEVSTw=="), "{main}");
        assert!(out.contains("import {lib} from \"lib\";"));
        assert!(out.contains("data:image/jpeg;base64,U0tZ"));
        assert!(!out.contains("preconnect") && !out.contains("integrity"));
        assert!(out.contains("gone.png 2x") && out.contains(r#"src="../.env""#));
        assert!(!out.contains(&data("application/octet-stream", b"KEY")));
        assert_eq!(out.matches("importmap").count(), 1);
        // The styles, with the font inside.
        let t = tags(&out);
        let css: Vec<String> = t
            .iter()
            .filter(|t| t.name == "link")
            .map(|t| text(&value(&out[t.at.clone()], "href").unwrap().into()))
            .collect();
        assert!(css[0].contains(r#"url("data:font/woff2;base64,Rk9OVA==")"#), "{css:?}");
        assert!(css[1].contains("data:image/png"));
        // On this computer only: nothing is fetched and it says so.
        let no = tauri::async_runtime::block_on(pack(dir.path(), &page, true, true));
        assert!(no.unwrap_err().contains("stay on this computer"));
    }

    #[test]
    fn writes_its_own_copy_only() {
        let dir = tempfile::tempdir().unwrap();
        let page = dir.path().join("a.html");
        std::fs::write(&page, "x").unwrap();
        let one = put(&page, "1").unwrap();
        assert_eq!(name_of(&one), "a.offline.html");
        assert_eq!(put(&page, "2").unwrap(), one);
        assert!(std::fs::read_to_string(&one).unwrap().ends_with("\n2"));
        std::fs::write(&one, "mine").unwrap();
        assert_eq!(name_of(&put(&page, "3").unwrap()), "a.offline 2.html");
        assert_eq!(std::fs::read_to_string(&one).unwrap(), "mine");
    }
}
