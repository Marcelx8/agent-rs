//! The folder ComfyUI is in, when you've said where: starting it for you,
//! saying where a model file goes, and listing models while it's off.
//!
//! Only ever read, apart from the Start button, which runs ComfyUI's own
//! Python the way its own .bat does. Nothing is written in there.

use std::collections::BTreeMap;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

/// What ComfyUI itself lists as a model.
const MODELS: [&str; 8] = ["ckpt", "pt", "pt2", "bin", "pth", "safetensors", "pkl", "sft"];
const MAX_FILES: usize = 5000;
const MAX_DEEP: usize = 6;
/// The portable one's way to start, when it has no .bat to read.
const PORTABLE: &str = "--windows-standalone-build";

/// The one started from here, for as long as the app is open.
static STARTED: Mutex<Option<Child>> = Mutex::new(None);

#[derive(Debug, Clone, PartialEq)]
pub struct Home {
    /// Where it starts from: the portable folder, or ComfyUI's own.
    pub root: PathBuf,
    /// The folder with main.py in it.
    pub comfy: PathBuf,
    pub python: Option<PathBuf>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeLook {
    pub folder: String,
    /// Why it can't be used now, to show as it is.
    pub problem: Option<String>,
    /// The same folder, on a drive that has another letter today.
    pub moved: Option<String>,
    pub can_start: bool,
    /// Started from here, and still on its way or up.
    pub started: bool,
    /// Started from here, and gone again.
    pub ended: bool,
}

fn typed(folder: &str) -> PathBuf {
    PathBuf::from(folder.trim().trim_matches('"').trim())
}

/// "F:" of a path that begins with a drive letter.
fn drive(p: &str) -> Option<&str> {
    let b = p.as_bytes();
    (b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/')).then(|| &p[..2])
}

/// Either the portable folder or the ComfyUI folder inside it will do.
pub fn home(folder: &str) -> Result<Home, String> {
    let at = typed(folder);
    if !at.is_absolute() {
        return Err("Give the whole path to the ComfyUI folder.".into());
    }
    if !at.is_dir() {
        let text = at.to_string_lossy();
        return Err(match drive(&text).filter(|d| !Path::new(&format!("{d}\\")).exists()) {
            Some(d) => format!("Drive {d} isn't there. Plug it in, or choose the folder again if it has another letter now."),
            None => format!("There's no folder {text} any more."),
        });
    }
    let comfy = [at.clone(), at.join("ComfyUI")].into_iter().find(|d| d.join("main.py").is_file() && d.join("comfy").is_dir());
    let comfy = comfy.ok_or("ComfyUI isn't in that folder. Choose the one that holds main.py, or the portable folder around it.")?;
    let around = comfy.parent().filter(|p| p.join("python_embeded").is_dir());
    let root = around.unwrap_or(&comfy).to_path_buf();
    let python = [
        root.join("python_embeded/python.exe"),
        comfy.join(".venv/Scripts/python.exe"),
        comfy.join("venv/Scripts/python.exe"),
        comfy.join(".venv/bin/python"),
        comfy.join("venv/bin/python"),
    ];
    Ok(Home { python: python.into_iter().find(|p| p.is_file()), root, comfy })
}

/// The same folder under another drive letter.
fn moved(folder: &str) -> Option<String> {
    let at = typed(folder).to_string_lossy().into_owned();
    let was = drive(&at)?;
    ('D'..='Z').map(|l| format!("{l}{}", &at[1..])).find(|p| !p[..2].eq_ignore_ascii_case(was) && home(p).is_ok())
}

pub fn look(folder: &str) -> Option<HomeLook> {
    if folder.trim().is_empty() {
        return None;
    }
    let mut out = HomeLook { folder: folder.trim().into(), ..Default::default() };
    match home(folder) {
        Ok(h) => out.can_start = h.python.is_some(),
        Err(e) => {
            out.problem = Some(e);
            out.moved = moved(folder);
        }
    }
    if let Some(child) = STARTED.lock().unwrap().as_mut() {
        out.started = matches!(child.try_wait(), Ok(None));
        out.ended = !out.started;
    }
    Some(out)
}

// Where models are

/// Each kind's folders, the one new files belong in first.
fn folders(home: &Home) -> BTreeMap<String, Vec<PathBuf>> {
    let models = home.comfy.join("models");
    let mut out: BTreeMap<String, Vec<PathBuf>> = BTreeMap::new();
    for kind in std::fs::read_dir(&models).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
        out.insert(kind.file_name().to_string_lossy().into_owned(), vec![kind.path()]);
    }
    for (new, old) in [("text_encoders", "clip"), ("diffusion_models", "unet")] {
        let all = out.entry(new.into()).or_insert_with(|| vec![models.join(new)]);
        all.push(models.join(old));
    }
    let more = std::fs::read_to_string(home.comfy.join("extra_model_paths.yaml")).unwrap_or_default();
    // Backwards for the ones that go first, so they end up in your order.
    let more = extra(&more, &home.comfy);
    let (firsts, lasts): (Vec<_>, Vec<_>) = more.into_iter().partition(|m| m.2);
    for (kind, dir, first) in firsts.into_iter().rev().chain(lasts) {
        // The names it had before.
        let kind = match kind.as_str() {
            "clip" => "text_encoders".into(),
            "unet" => "diffusion_models".into(),
            _ => kind,
        };
        let all = out.entry(kind.clone()).or_insert_with(|| vec![models.join(kind)]);
        if first {
            all.insert(0, dir);
        } else {
            all.push(dir);
        }
    }
    out
}

/// The part of YAML that extra_model_paths.yaml uses: sections of `key: value`,
/// and `key: |` with a path on each line under it.
fn extra(text: &str, beside: &Path) -> Vec<(String, PathBuf, bool)> {
    struct Section {
        base: Option<String>,
        first: bool,
        dirs: Vec<(String, String)>,
    }
    let mut all: Vec<Section> = Vec::new();
    // The key whose lines follow, and how far in it stood.
    let mut block: Option<(String, usize)> = None;
    for line in text.trim_start_matches('\u{feff}').lines() {
        let t = line.trim();
        let deep = line.len() - line.trim_start().len();
        if t.is_empty() {
            continue;
        }
        if let Some((key, at)) = &block {
            if deep > *at {
                if let Some(s) = all.last_mut() {
                    s.dirs.push((key.clone(), t.into()));
                }
                continue;
            }
            block = None;
        }
        if t.starts_with('#') {
            continue;
        }
        let Some((key, value)) = t.split_once(':') else { continue };
        let value = value.split(" #").next().unwrap_or("").trim();
        if deep == 0 {
            all.push(Section { base: None, first: false, dirs: Vec::new() });
            continue;
        }
        let Some(s) = all.last_mut() else { continue };
        let value = value.trim_matches(|c| c == '"' || c == '\'');
        match (key.trim(), value) {
            (k, "|" | "|-" | "|+") => block = Some((k.into(), deep)),
            ("base_path", v) => s.base = Some(v.into()),
            ("is_default", v) => s.first = v.eq_ignore_ascii_case("true"),
            (_, "") => {}
            (k, v) => s.dirs.push((k.into(), v.into())),
        }
    }
    all.into_iter()
        .flat_map(|s| {
            let base = s.base.map_or(beside.to_path_buf(), |b| beside.join(expand(&b)));
            s.dirs.into_iter().map(move |(k, d)| (k, tidy(&base.join(d)), s.first))
        })
        .collect()
}

/// Without the `..` in the middle, so it reads as Explorer shows it.
fn tidy(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in p.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir if matches!(out.components().next_back(), Some(Component::Normal(_))) => {
                out.pop();
            }
            _ => out.push(part),
        }
    }
    out
}

/// `~`, and `%NAME%` as Windows writes it.
fn expand(p: &str) -> String {
    let mut out = String::new();
    let mut rest = p;
    if let Some(after) = p.strip_prefix('~') {
        if let Some(h) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            out.push_str(&h.to_string_lossy());
            rest = after;
        }
    }
    while let Some((before, name, after)) = rest.split_once('%').and_then(|(b, r)| r.split_once('%').map(|(n, a)| (b, n, a))) {
        out.push_str(before);
        out.push_str(&std::env::var(name).unwrap_or_else(|_| format!("%{name}%")));
        rest = after;
    }
    out + rest
}

/// Where a new file of this kind belongs. The name can come from a workflow
/// someone else made, so it's only ever a plain folder name.
pub fn goes_in(home: &Home, kind: &str) -> Option<PathBuf> {
    let plain = !kind.is_empty() && kind.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
    plain.then(|| folders(home).remove(kind).and_then(|d| d.into_iter().next()).unwrap_or_else(|| home.comfy.join("models").join(kind)))
}

/// What's in these folders, named as ComfyUI names them.
pub fn models(home: &Home, kinds: &[&str]) -> BTreeMap<String, Vec<String>> {
    kinds.iter().map(|k| (k.to_string(), files(home, k).into_iter().map(|(name, _)| name).collect())).collect()
}

/// The files of one kind: the name ComfyUI gives each, and where it is.
pub fn files(home: &Home, kind: &str) -> Vec<(String, PathBuf)> {
    let mut names = Vec::new();
    for dir in folders(home).remove(kind).unwrap_or_default() {
        walk(&dir, &dir, 0, &mut names);
    }
    // The first folder that has it wins, as in ComfyUI.
    names.sort_by_key(|(n, _): &(String, _)| n.to_lowercase());
    names.dedup_by(|b, a| a.0 == b.0);
    names
}

fn walk(from: &Path, dir: &Path, deep: usize, out: &mut Vec<(String, PathBuf)>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if out.len() >= MAX_FILES {
            return;
        }
        if p.is_dir() {
            if deep < MAX_DEEP && !e.file_name().to_string_lossy().starts_with('.') {
                walk(from, &p, deep + 1, out);
            }
        } else if p.extension().and_then(|x| x.to_str()).is_some_and(|x| MODELS.contains(&x.to_lowercase().as_str())) {
            if let Ok(rel) = p.strip_prefix(from) {
                out.push((rel.to_string_lossy().into_owned(), p.clone()));
            }
        }
    }
}

// Starting it

/// The options in the .bat you start it with, so yours count here too.
fn options(bat: &str) -> Option<Vec<String>> {
    let line = bat.lines().find(|l| l.contains("main.py") && !l.trim_start().to_lowercase().starts_with("rem"))?;
    let after = line.split_once("main.py")?.1.trim_start_matches('"');
    // Up to anything that only means something to the command prompt.
    let plain = |w: &&str| w.chars().all(|c| c.is_ascii_alphanumeric() || "-_.,:=/\\".contains(c));
    Some(after.split_whitespace().take_while(plain).map(String::from).collect())
}

fn command(home: &Home, python: &Path, port: u16) -> Command {
    let mut c = Command::new(python);
    let portable = home.root != home.comfy;
    let main = home.comfy.strip_prefix(&home.root).unwrap_or(Path::new("")).join("main.py");
    if portable {
        c.arg("-s");
    }
    c.arg(main).current_dir(&home.root);
    let bat = std::fs::read_to_string(home.root.join("run_nvidia_gpu.bat")).ok().and_then(|b| options(&b));
    c.args(bat.unwrap_or_else(|| if portable { vec![PORTABLE.into()] } else { Vec::new() }));
    // Where the app looks for it, and without a browser window: it's shown here.
    c.args(["--port", &port.to_string(), "--disable-auto-launch"]);
    c
}

/// Start it in a window of its own, unless something is there already.
pub fn start(folder: &str, url: &str) -> Result<(), String> {
    let home = home(folder)?;
    let python = home.python.clone().ok_or("There's no Python in that folder that I know how to start. Start ComfyUI the way you always do.")?;
    let at = url.strip_prefix("http://").unwrap_or(url);
    let port = at.rsplit(':').next().and_then(|p| p.parse().ok()).unwrap_or(8188);
    let taken = at.to_socket_addrs().into_iter().flatten().any(|a| TcpStream::connect_timeout(&a, Duration::from_millis(400)).is_ok());
    if taken {
        return Err(format!("Something already answers at {url}, so I didn't start a second one."));
    }
    let mut started = STARTED.lock().unwrap();
    if started.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) {
        return Err("It's already starting.".into());
    }
    let mut c = command(&home, &python, port);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Its own window, as when you start it yourself: it says what it's doing.
        const CREATE_NEW_CONSOLE: u32 = 0x10;
        c.creation_flags(CREATE_NEW_CONSOLE);
    }
    #[cfg(not(windows))]
    c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    *started = Some(c.spawn().map_err(|e| format!("Couldn't start ComfyUI: {e}"))?);
    Ok(())
}

/// Only the one started from here.
pub fn quit() -> Result<(), String> {
    let mut started = STARTED.lock().unwrap();
    let Some(mut c) = started.take() else {
        return Err("ComfyUI wasn't started from here. Close its own window.".into());
    };
    let _ = c.kill();
    let _ = c.wait();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, files: &[&str]) {
        for f in files {
            let p = root.join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "").unwrap();
        }
    }

    #[test]
    fn takes_the_portable_folder_or_the_one_inside_it() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), &["python_embeded/python.exe", "ComfyUI/main.py", "ComfyUI/comfy/x.py"]);
        let around = home(&format!("\"{}\"", d.path().display())).unwrap();
        assert_eq!(around, home(&d.path().join("ComfyUI").to_string_lossy()).unwrap());
        assert_eq!(around.root, d.path());
        assert!(around.python.is_some());
        assert!(home(&d.path().join("python_embeded").to_string_lossy()).unwrap_err().contains("main.py"));
        assert!(home(&d.path().join("gone").to_string_lossy()).unwrap_err().contains("no folder"));
        assert!(home("ComfyUI").is_err());
        assert_eq!(drive("F:\\x"), Some("F:"));
        assert_eq!(drive("/mnt/f"), None);
    }

    #[test]
    fn lists_your_models_and_says_where_a_new_one_goes() {
        let d = tempfile::tempdir().unwrap();
        let c = d.path().join("ComfyUI");
        put(&c, &["main.py", "comfy/x", "models/checkpoints/put_checkpoints_here", "models/checkpoints/b.safetensors", "models/loras/mine/a.safetensors", "models/unet/z.sft"]);
        put(d.path(), &["shared/lora/s.safetensors", "shared/ckpt/A.ckpt"]);
        std::fs::write(
            c.join("extra_model_paths.yaml"),
            "# mine\nshared:\n    base_path: ../shared/\n    is_default: true\n    checkpoints: ckpt # old ones\n    loras: |\n        lora\n        other\n#off:\n#    loras: nowhere\nnext:\n    vae: 'v'\n",
        )
        .unwrap();
        let h = home(&c.to_string_lossy()).unwrap();
        let m = models(&h, &["checkpoints", "loras", "diffusion_models"]);
        assert_eq!(m["checkpoints"], ["A.ckpt", "b.safetensors"]);
        assert_eq!(m["loras"], [Path::new("mine").join("a.safetensors").to_string_lossy().into_owned(), "s.safetensors".into()]);
        assert_eq!(m["diffusion_models"], ["z.sft"]);
        // The default one first, else ComfyUI's own.
        assert_eq!(goes_in(&h, "loras").unwrap(), d.path().join("shared/lora"));
        assert_eq!(goes_in(&h, "vae").unwrap(), c.join("models/vae"));
        assert_eq!(goes_in(&h, "text_encoders").unwrap(), c.join("models/text_encoders"));
        assert_eq!(goes_in(&h, "..\\..\\Startup"), None);
    }

    #[test]
    fn a_second_copy_beside_it_shares_the_models() {
        let d = tempfile::tempdir().unwrap();
        for copy in ["old/portable", "new/portable"] {
            put(&d.path().join(copy), &["python_embeded/python.exe", "ComfyUI/main.py", "ComfyUI/comfy/x"]);
        }
        put(d.path(), &["old/portable/ComfyUI/models/loras/mine.safetensors", "new/portable/ComfyUI/models/loras/fresh.safetensors"]);
        let new = d.path().join("new/portable");
        std::fs::write(new.join("ComfyUI/extra_model_paths.yaml"), "old_copy:\n  base_path: ../../../old/portable/ComfyUI/models/\n  loras: loras\n").unwrap();
        let (old, new) = (home(&d.path().join("old/portable").to_string_lossy()).unwrap(), home(&new.to_string_lossy()).unwrap());
        assert_eq!(models(&old, &["loras"])["loras"], ["mine.safetensors"]);
        assert_eq!(models(&new, &["loras"])["loras"], ["fresh.safetensors", "mine.safetensors"]);
        // A path to show has no dots in it, and a new file goes to the copy that's chosen.
        assert_eq!(files(&new, "loras")[1].1, d.path().join("old/portable/ComfyUI/models/loras/mine.safetensors"));
        assert_eq!(goes_in(&new, "loras").unwrap(), d.path().join("new/portable/ComfyUI/models/loras"));
    }

    #[test]
    fn starts_it_as_your_bat_does_but_where_the_app_looks() {
        let bat = "@echo off\r\n.\\python_embeded\\python.exe -s ComfyUI\\main.py --windows-standalone-build --lowvram > log.txt\r\npause";
        assert_eq!(options(bat).unwrap(), ["--windows-standalone-build", "--lowvram"]);
        assert_eq!(options("rem main.py --cpu\npause"), None);
        let h = Home { root: "/p".into(), comfy: "/p/ComfyUI".into(), python: None };
        let c = command(&h, Path::new("/p/python"), 8190);
        let args: Vec<_> = c.get_args().map(|a| a.to_string_lossy().replace('\\', "/")).collect();
        assert_eq!(args, ["-s", "ComfyUI/main.py", PORTABLE, "--port", "8190", "--disable-auto-launch"]);
    }

    #[test]
    fn never_a_second_one() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), &["main.py", "comfy/x", ".venv/bin/python"]);
        let there = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}", there.local_addr().unwrap().port());
        assert!(start(&d.path().to_string_lossy(), &url).unwrap_err().contains("already answers"));
    }
}
