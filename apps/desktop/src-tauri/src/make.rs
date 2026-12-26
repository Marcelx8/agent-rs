//! What the Studio writes: a beat, a scene or a workflow you changed in it,
//! and the files made from one (.wav, .mid, .glb, .png), put beside it.
//!
//! Only the Studio's own three kinds can be written over, only while they
//! exist, and never when a session changed the file after it was opened.
//! An export never replaces a file.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use crate::studio::{describe, find, kind_of, millis, name_of, Creation, Kind, Picked};
use crate::CoreState;

const MAX_TEXT: usize = 8 * 1024 * 1024;
const EXPORTS: [&str; 5] = ["wav", "mid", "glb", "png", "json"];

/// The answer the page waits for: it then opens the file again.
pub const CHANGED: &str = "A session changed this file too. It's open again as it is now.";

#[derive(Debug, Serialize)]
pub struct Saved {
    /// Milliseconds since 1970, and the size: what `studio_stat` now says.
    pub at: (u64, u64),
}

/// Save what was changed in the Studio. `seen` is when the file last changed
/// as far as the page knows.
#[tauri::command]
pub fn studio_save(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
    text: String,
    seen: u64,
) -> Result<Saved, String> {
    let (_, full, _) = find(&core, &picked, task_id.as_deref(), &path)?;
    save(&full, &text, seen)
}

fn save(full: &Path, text: &str, seen: u64) -> Result<Saved, String> {
    if !matches!(kind_of(full), Kind::Beat | Kind::Scene | Kind::Flow) {
        return Err("The Studio only saves beats, scenes and workflows.".into());
    }
    if text.len() > MAX_TEXT {
        return Err("That's too large to save as one file.".into());
    }
    serde_json::from_str::<serde_json::Value>(text)
        .map_err(|_| "That isn't a whole file, so it wasn't saved.".to_string())?;
    let stat = || {
        std::fs::metadata(full)
            .map(|m| (millis(&m), m.len()))
            .map_err(|_| format!("{} isn't there any more.", name_of(full)))
    };
    if stat()?.0 != seen {
        return Err(CHANGED.into());
    }
    // Written beside it first, so a full disk or a crash leaves the old one whole.
    let part = full.with_file_name(format!(".{}.saving", name_of(full)));
    let put = std::fs::write(&part, text).and_then(|_| std::fs::rename(&part, full));
    if let Err(e) = put {
        let _ = std::fs::remove_file(&part);
        return Err(format!("Couldn't save {}: {e}", name_of(full)));
    }
    Ok(Saved { at: stat()? })
}

/// Put a file made from the open one beside it. The bytes are the request's
/// body, since a song as a list of numbers would take many times its size.
#[tauri::command]
pub fn studio_export(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    request: Request<'_>,
) -> Result<Creation, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Nothing to write.".into());
    };
    let head = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(unescape)
    };
    let path = head("x-path").ok_or("Which file is this from?")?;
    let task = head("x-task").filter(|t| !t.is_empty());
    let ending = head("x-ending").unwrap_or_default();
    let (root, full, _) = find(&core, &picked, task.as_deref(), &path)?;
    let made = export(&full, &ending, bytes)?;
    let shown = match &task {
        Some(_) => made
            .strip_prefix(&root)
            .unwrap_or(&made)
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/"),
        None => picked.number(&made).to_string(),
    };
    describe(task.as_deref(), shown, &made)
}

/// `night.beat.json` and "wav" make `night.wav`, or `night 2.wav` when
/// another file has that name.
fn export(from: &Path, ending: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if !EXPORTS.contains(&ending) {
        return Err("The Studio can't write that kind of file.".into());
    }
    beside(from, ending, bytes)
}

/// The same for any ending: the caller says which are fine.
pub(crate) fn beside(from: &Path, ending: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let name = name_of(from);
    let stem = [".beat.json", ".scene.json", ".comfy.json"]
        .iter()
        .find_map(|e| {
            let at = name.len().checked_sub(e.len())?;
            (name.is_char_boundary(at) && name[at..].eq_ignore_ascii_case(e)).then(|| &name[..at])
        })
        .or_else(|| name.rsplit_once('.').map(|(s, _)| s))
        .filter(|s| !s.is_empty())
        .unwrap_or("export");
    for n in 1..1000 {
        let to = from.with_file_name(match n {
            1 => format!("{stem}.{ending}"),
            _ => format!("{stem} {n}.{ending}"),
        });
        // Made only if nothing has the name, in one step.
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&to)
        {
            Ok(mut f) => {
                use std::io::Write;
                return f.write_all(bytes).map(|_| to.clone()).map_err(|e| {
                    let _ = std::fs::remove_file(&to);
                    format!("Couldn't write {}: {e}", name_of(&to))
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Couldn't write {}: {e}", name_of(&to))),
        }
    }
    Err("There are too many files with that name.".into())
}

/// Headers hold plain letters only, so the page sends names as %xx.
fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| b.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(c) => {
                out.push(c);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn when(p: &Path) -> u64 {
        millis(&std::fs::metadata(p).unwrap())
    }

    #[test]
    fn saves_only_what_it_knows_and_only_the_studios_own_files() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("night.beat.json");
        std::fs::write(&f, "{}").unwrap();
        let saved = save(&f, r#"{"bpm": 90}"#, when(&f)).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), r#"{"bpm": 90}"#);
        assert_eq!(saved.at, (when(&f), 11));
        // A session wrote to it since.
        assert_eq!(save(&f, "{}", when(&f) - 5).unwrap_err(), CHANGED);
        // Half a file never lands.
        assert!(save(&f, r#"{"bpm": "#, when(&f)).is_err());
        assert_eq!(std::fs::read_to_string(&f).unwrap(), r#"{"bpm": 90}"#);
        for other in ["page.html", "package.json", ".env"] {
            let p = d.path().join(other);
            std::fs::write(&p, "keep").unwrap();
            assert!(save(&p, "{}", when(&p)).is_err(), "{other}");
            assert_eq!(std::fs::read_to_string(&p).unwrap(), "keep");
        }
        // Gone means gone: saving doesn't bring it back.
        let gone = d.path().join("gone.scene.json");
        assert!(save(&gone, "{}", 0).is_err());
        assert!(!gone.exists());
        let left: Vec<_> = std::fs::read_dir(d.path())
            .unwrap()
            .filter(|e| name_of(&e.as_ref().unwrap().path()).ends_with(".saving"))
            .collect();
        assert!(left.is_empty());
    }

    #[test]
    fn an_export_sits_beside_its_file_and_replaces_nothing() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("Night Drive.beat.json");
        let a = export(&f, "wav", b"one").unwrap();
        let b = export(&f, "wav", b"two").unwrap();
        assert_eq!(name_of(&a), "Night Drive.wav");
        assert_eq!(name_of(&b), "Night Drive 2.wav");
        assert_eq!(std::fs::read(&a).unwrap(), b"one");
        for bad in ["exe", "ps1", "", "../x", "html"] {
            assert!(export(&f, bad, b"x").is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_names_sent_in_a_header() {
        assert_eq!(
            unescape("my%20song%2Fr%C3%A9.beat.json"),
            "my song/ré.beat.json"
        );
        assert_eq!(unescape("50%"), "50%");
    }
}
