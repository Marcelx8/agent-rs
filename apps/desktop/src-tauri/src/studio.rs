//! The Studio: what sessions make, opened beside the chat. Pages, 3D models,
//! video, sound, pictures, tables and text, straight from a session's folder,
//! plus any file the user picks themselves.
//!
//! The app's page never gets file access. It asks for a file by session and
//! path, and gets a URL on the preview scheme (see `preview.rs`): only for a
//! file inside that session's folder that isn't hidden, or one the user chose
//! in the file dialog this run.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::preview::Previews;
use crate::CoreState;

/// Files the user picked in the dialog, by the id the page knows them by.
#[derive(Default)]
pub struct Picked(Mutex<Vec<PathBuf>>);

impl Picked {
    /// The number the page asks for this file by from now on.
    pub fn number(&self, file: &Path) -> usize {
        let mut list = self.0.lock().unwrap();
        list.iter().position(|p| p == file).unwrap_or_else(|| {
            list.push(file.to_path_buf());
            list.len() - 1
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Beat,
    Scene,
    Character,
    Flow,
    Page,
    Model,
    Video,
    Audio,
    Image,
    Table,
    Data,
    Doc,
    Code,
    Other,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Beat => "a beat",
            Kind::Scene => "a 3D scene",
            Kind::Character => "a 3D character",
            Kind::Flow => "a workflow",
            Kind::Page => "a page",
            Kind::Model => "a 3D model",
            Kind::Video => "a video",
            Kind::Audio => "sound",
            Kind::Image => "a picture",
            Kind::Table => "a table",
            Kind::Data => "data",
            Kind::Doc => "a document",
            Kind::Code => "code",
            Kind::Other => "a file",
        }
    }
}

pub fn kind_of(p: &Path) -> Kind {
    // Files the Studio can change too are JSON with a second ending.
    let name = name_of(p).to_ascii_lowercase();
    for (end, kind) in [
        (".beat.json", Kind::Beat),
        (".scene.json", Kind::Scene),
        (".character.json", Kind::Character),
        (".comfy.json", Kind::Flow),
    ] {
        if name.ends_with(end) {
            return kind;
        }
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => Kind::Page,
        "glb" | "gltf" | "fbx" | "obj" | "stl" | "ply" | "3mf" => Kind::Model,
        "mp4" | "m4v" | "webm" | "mov" | "mkv" | "ogv" => Kind::Video,
        "mp3" | "wav" | "ogg" | "oga" | "opus" | "flac" | "m4a" | "aac" => Kind::Audio,
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg" | "bmp" | "ico" => Kind::Image,
        "csv" | "tsv" => Kind::Table,
        "json" | "jsonl" | "ndjson" | "geojson" => Kind::Data,
        "md" | "markdown" | "mdx" => Kind::Doc,
        "txt" | "log" | "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "css" | "scss"
        | "py" | "java" | "kt" | "go" | "c" | "h" | "cpp" | "hpp" | "cs" | "rb" | "php"
        | "swift" | "sql" | "sh" | "ps1" | "toml" | "yaml" | "yml" | "xml" | "ini" | "glsl"
        | "wgsl" | "hlsl" | "vue" | "svelte" | "astro" | "gd" | "srt" | "vtt" => Kind::Code,
        _ => Kind::Other,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Creation {
    pub task_id: Option<String>,
    /// Relative to the session's folder, with forward slashes. For a picked
    /// file, its number in the list of picked files.
    pub path: String,
    pub name: String,
    pub kind: Kind,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    #[serde(flatten)]
    pub file: Creation,
    pub url: String,
    /// Where it is on disk, to tell the session about a picked file.
    pub full: String,
}

pub(crate) fn describe(
    task_id: Option<&str>,
    path: String,
    full: &Path,
) -> Result<Creation, String> {
    let m = std::fs::metadata(full).map_err(|_| gone(full))?;
    if !m.is_file() {
        return Err("That's a folder, not a file.".into());
    }
    Ok(Creation {
        task_id: task_id.map(str::to_string),
        name: name_of(full),
        kind: kind_of(full),
        size: m.len(),
        modified: millis(&m),
        path,
    })
}

fn gone(p: &Path) -> String {
    format!("{} isn't there any more.", name_of(p))
}

pub(crate) fn name_of(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub(crate) fn millis(m: &std::fs::Metadata) -> u64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn slashes(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// A file of a session: its folder, its path in it, and the full path. Hidden
/// files and folders stay out, since that's where keys and settings live.
pub(crate) fn in_folder(cwd: &Path, path: &str) -> Result<(PathBuf, PathBuf), String> {
    // An answer may write `./page.html`, "page.html" or a Windows path.
    let path = path.trim().trim_matches(['`', '"', '\'']);
    let p = Path::new(path);
    let p = if p.is_absolute() {
        p.to_path_buf()
    } else {
        cwd.join(p)
    };
    let (root, rel) = Previews::within(cwd, &p)?;
    let hidden = rel.components().any(|c| match c {
        Component::Normal(s) => s.to_string_lossy().starts_with('.'),
        _ => true,
    });
    if hidden {
        return Err("Hidden files don't open here.".into());
    }
    Ok((root, rel))
}

/// The folder and path behind what the page asked for.
pub(crate) fn find(
    core: &CoreState<'_>,
    picked: &Picked,
    task_id: Option<&str>,
    path: &str,
) -> Result<(PathBuf, PathBuf, String), String> {
    match task_id {
        Some(id) => {
            let (root, rel) = in_folder(&core.task(id)?.cwd, path)?;
            let shown = slashes(&rel);
            Ok((root.clone(), root.join(rel), shown))
        }
        None => {
            let list = picked.0.lock().unwrap();
            let file = path
                .parse::<usize>()
                .ok()
                .and_then(|n| list.get(n))
                .cloned()
                .ok_or(concat!("Pick that file again: ", env!("APP_NAME"), " has restarted since."))?;
            let root = file.parent().ok_or("That file has no folder.")?;
            Ok((root.to_path_buf(), file.clone(), path.to_string()))
        }
    }
}

/// Open a file for the Studio's viewers.
#[tauri::command]
pub fn studio_open(
    core: CoreState<'_>,
    previews: State<'_, Previews>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
) -> Result<Opened, String> {
    let (root, full, shown) = find(&core, &picked, task_id.as_deref(), &path)?;
    let file = describe(task_id.as_deref(), shown, &full)?;
    let url = if file.kind == Kind::Page {
        previews.add_file(&root, &full)?
    } else {
        previews.add_media(&root, &full)?
    };
    Ok(Opened {
        file,
        url,
        full: crate::plain_path(&full),
    })
}

/// The app is done with an address `studio_open` gave.
#[tauri::command]
pub fn studio_done(previews: State<'_, Previews>, url: String) {
    previews.done(&url);
}

/// When a file last changed and how big it is, to show it again when a
/// session has worked on it. Asked about once a second while it's open.
#[tauri::command]
pub fn studio_stat(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
) -> Result<(u64, u64), String> {
    let (root, full, _) = find(&core, &picked, task_id.as_deref(), &path)?;
    let m = std::fs::metadata(&full).map_err(|_| gone(&full))?;
    // A page changes with the styles and scripts beside it too.
    let beside = if kind_of(&full) == Kind::Page {
        newest_beside(&root, &full)
    } else {
        0
    };
    Ok((millis(&m).max(beside), m.len()))
}

/// The newest change among a page's own files: its folder and one below.
fn newest_beside(root: &Path, page: &Path) -> u64 {
    let Some(dir) = page.parent() else { return 0 };
    let web = |p: &Path| {
        matches!(
            p.extension().and_then(|e| e.to_str()),
            Some("css" | "js" | "mjs" | "svg" | "png" | "jpg" | "webp" | "json")
        )
    };
    let mut newest = 0;
    let mut left = 300;
    let mut look = |d: &Path, deeper: &mut Vec<PathBuf>| {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            if left == 0 {
                return;
            }
            left -= 1;
            let Ok(m) = e.metadata() else { continue };
            let p = e.path();
            if m.is_dir() && !skip(&name_of(&p)) {
                deeper.push(p);
            } else if m.is_file() && web(&p) {
                newest = newest.max(millis(&m));
            }
        }
    };
    let mut below = Vec::new();
    look(dir, &mut below);
    // A page at the top of a project: its folder's subfolders are the project.
    if dir != root || below.len() < 8 {
        for d in below {
            look(&d, &mut Vec::new());
        }
    }
    newest
}

/// Folders that hold other people's code or a build's leftovers.
pub(crate) fn skip(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name,
            "node_modules"
                | "target"
                | "__pycache__"
                | "venv"
                | "vendor"
                | "bower_components"
                | "Library"
                | "obj"
                | "coverage"
                | "site-packages"
        )
}

/// Settings and lock files that nobody made to look at.
fn plumbing(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "package.json"
        || n.ends_with("-lock.json")
        || n.starts_with("tsconfig")
        || n.starts_with("jsconfig")
        || n.ends_with(".config.json")
        || n.ends_with(".min.json")
        || matches!(
            n.as_str(),
            "components.json"
                | "manifest.json"
                | "vercel.json"
                | "turbo.json"
                | "nx.json"
                | "composer.json"
                | "deno.json"
                | "biome.json"
                | "renovate.json"
                | "lerna.json"
                | "favicon.ico"
                | "license.md"
        )
}

/// Everything in a folder worth looking at, newest first.
fn walk(task_id: &str, cwd: &Path, until: Instant) -> Vec<Creation> {
    let Ok(root) = cwd.canonicalize() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut dirs = vec![(root.clone(), 0)];
    let mut seen = 0;
    while let Some((dir, depth)) = dirs.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            seen += 1;
            if seen > 40_000 || (seen % 256 == 0 && Instant::now() > until) {
                return out;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            // Not through links, which can lead out of the folder or round in circles.
            let Ok(t) = e.file_type() else { continue };
            if t.is_dir() {
                if depth < 8 && !skip(&name) {
                    dirs.push((e.path(), depth + 1));
                }
                continue;
            }
            if !t.is_file() || name.starts_with('.') || plumbing(&name) {
                continue;
            }
            let path = e.path();
            let kind = kind_of(&path);
            if matches!(kind, Kind::Code | Kind::Other) {
                continue;
            }
            let (Ok(m), Ok(rel)) = (e.metadata(), path.strip_prefix(&root)) else {
                continue;
            };
            out.push(Creation {
                task_id: Some(task_id.to_string()),
                path: slashes(rel),
                name,
                kind,
                size: m.len(),
                modified: millis(&m),
            });
        }
    }
    out
}

/// Several sessions often work in one folder. Its files are listed once, under
/// the session used last: a row that's there twice stays on screen when the
/// list is filtered.
fn each_folder_once(sessions: impl Iterator<Item = (String, PathBuf)>) -> Vec<(String, PathBuf)> {
    let mut seen = HashSet::new();
    sessions
        .filter(|(_, cwd)| seen.insert(cwd.clone()))
        .take(12)
        .collect()
}

/// What a session's folder holds that's worth looking at. For the main
/// session: every session's, so the newest work is in one place.
#[tauri::command]
pub async fn studio_list(core: CoreState<'_>, task_id: String) -> Result<Vec<Creation>, String> {
    let t = core.task(&task_id)?;
    let folders: Vec<(String, PathBuf)> = if t.role.as_deref() == Some("main") {
        let all = core.store.lock().unwrap().tasks();
        // A run's copies of a project hold what the project has: once is enough.
        let copies = crate::methods::own::place(&core);
        each_folder_once(
            all.into_iter()
                .filter(|t| !t.archived && !t.cwd.starts_with(&copies))
                .map(|t| (t.id, t.cwd)),
        )
    } else {
        vec![(t.id, t.cwd)]
    };
    tauri::async_runtime::spawn_blocking(move || {
        let until = Instant::now() + Duration::from_millis(2500);
        let mut out: Vec<Creation> = folders
            .iter()
            .flat_map(|(id, cwd)| walk(id, cwd, until))
            .collect();
        out.sort_by_key(|c| std::cmp::Reverse(c.modified));
        out.truncate(600);
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// The file dialog. Returns the picked file, ready to open.
#[tauri::command]
pub async fn studio_pick(
    app: AppHandle,
    picked: State<'_, Picked>,
) -> Result<Option<Creation>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Open in the Studio")
        .add_filter(
            "Pages, 3D, video, sound, pictures and tables",
            &[
                "html", "htm", "glb", "gltf", "fbx", "obj", "stl", "ply", "3mf", "mp4", "m4v",
                "webm", "mov", "mp3", "wav", "ogg", "opus", "flac", "m4a", "aac", "png", "jpg",
                "jpeg", "gif", "webp", "avif", "svg", "bmp", "csv", "tsv", "json", "jsonl", "md",
                "txt",
            ],
        )
        .add_filter("Every file", &["*"])
        .pick_file(move |f| {
            let _ = tx.send(f);
        });
    let Some(file) = rx.await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let file = file
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    describe(None, picked.number(&file).to_string(), &file).map(Some)
}

/// Show the file in its folder, or open it in its own app. Only kinds that
/// are looked at, never something that would run.
#[tauri::command]
pub fn studio_outside(
    app: AppHandle,
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
    folder: bool,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let (_, full, _) = find(&core, &picked, task_id.as_deref(), &path)?;
    let plain = crate::plain_path(&full);
    if folder {
        return app
            .opener()
            .reveal_item_in_dir(&plain)
            .map_err(|e| format!("Couldn't show the folder: {e}"));
    }
    if matches!(kind_of(&full), Kind::Code | Kind::Other) {
        return Err("Files of this kind don't open from here. Use Show in folder.".into());
    }
    app.opener()
        .open_path(&plain, None::<&str>)
        .map_err(|e| format!("Couldn't open it: {e}"))
}

/// The path a session named, checked, for the tool that opens it in the app.
pub fn check(cwd: &Path, path: &str) -> Result<(String, Kind), String> {
    let (root, rel) = in_folder(cwd, path)?;
    let full = root.join(&rel);
    if !full.is_file() {
        return Err(gone(&full));
    }
    Ok((slashes(&rel), kind_of(&full)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("agentrs-studio-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn put(root: &Path, rel: &str) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, "x").unwrap();
    }

    #[test]
    fn sessions_in_one_folder_share_its_files() {
        let s = |id: &str, cwd: &str| (id.to_string(), PathBuf::from(cwd));
        let got = each_folder_once([s("b", "/shop"), s("a", "/shop"), s("c", "/game")].into_iter());
        assert_eq!(got, [s("b", "/shop"), s("c", "/game")]);
    }

    #[test]
    fn the_list_holds_work_and_leaves_plumbing_out() {
        let d = folder("list");
        for f in [
            "index.html",
            "art/ship.glb",
            "art/theme.mp3",
            "data/sales.csv",
            "data/facts.json",
            "README.md",
            "package.json",
            "package-lock.json",
            "src/main.ts",
            "node_modules/x/demo.html",
            ".git/logo.png",
            "target/doc/index.html",
        ] {
            put(&d, f);
        }
        let mut got: Vec<_> = walk("t", &d, Instant::now() + Duration::from_secs(5))
            .into_iter()
            .map(|c| c.path)
            .collect();
        got.sort();
        assert_eq!(
            got,
            [
                "README.md",
                "art/ship.glb",
                "art/theme.mp3",
                "data/facts.json",
                "data/sales.csv",
                "index.html"
            ]
        );
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_named_file_stays_in_the_folder_and_out_of_hidden_ones() {
        let d = folder("named");
        put(&d, "a/page.html");
        put(&d, ".env");
        put(&d, "notes.txt");
        assert_eq!(
            check(&d, "`./a/page.html`").unwrap(),
            ("a/page.html".into(), Kind::Page)
        );
        let full = d.join("a/page.html");
        assert_eq!(check(&d, full.to_str().unwrap()).unwrap().0, "a/page.html");
        assert!(check(&d, ".env").unwrap_err().contains("Hidden"));
        assert!(check(&d.join("a"), "../notes.txt")
            .unwrap_err()
            .contains("outside"));
        assert!(check(&d, "a").is_err());
        assert!(check(&d, "nope.html").unwrap_err().contains("isn't there"));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_page_counts_as_changed_with_its_styles() {
        let d = folder("beside");
        put(&d, "site/index.html");
        put(&d, "site/css/look.css");
        put(&d, "site/notes.txt");
        let later = std::time::SystemTime::now() + Duration::from_secs(60);
        for f in ["site/css/look.css", "site/notes.txt"] {
            std::fs::File::options()
                .write(true)
                .open(d.join(f))
                .unwrap()
                .set_modified(later + Duration::from_secs(if f.ends_with("txt") { 60 } else { 0 }))
                .unwrap();
        }
        let got = newest_beside(&d, &d.join("site/index.html"));
        let want = millis(&std::fs::metadata(d.join("site/css/look.css")).unwrap());
        assert_eq!(got, want);
        std::fs::remove_dir_all(&d).unwrap();
    }
}
