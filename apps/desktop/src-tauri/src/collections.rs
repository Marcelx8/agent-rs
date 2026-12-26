//! Collections: creations put together by topic, like Games or Websites. One
//! creation can sit in several. The list is a plain file in the app's data
//! folder; the creations themselves stay where they are.

use std::path::{Path, PathBuf};

use agent_store::{now_ms, write_private};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::studio::{kind_of, millis, name_of, Kind, Picked};
use crate::{Core, CoreState};

const START: [&str; 4] = ["Games", "Apps", "Websites", "Other"];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub task_id: String,
    pub path: String,
    /// Where it was on disk, to open it after its session is gone.
    pub full: PathBuf,
    pub added: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Collection {
    pub name: String,
    pub items: Vec<Item>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct File {
    collections: Vec<Collection>,
}

/// One creation as the page shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownItem {
    pub task_id: Option<String>,
    pub path: String,
    pub name: String,
    pub kind: Kind,
    pub size: u64,
    pub modified: u64,
    /// The session that made it, while there is one.
    pub from: Option<String>,
    pub gone: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShownCollection {
    pub name: String,
    pub items: Vec<ShownItem>,
}

fn path(dir: &Path) -> PathBuf {
    dir.join("collections.json")
}

fn read(dir: &Path) -> Vec<Collection> {
    let start = || {
        START
            .map(|n| Collection {
                name: n.into(),
                items: Vec::new(),
            })
            .to_vec()
    };
    match std::fs::read(path(dir)) {
        Err(_) => start(),
        Ok(b) => serde_json::from_slice::<File>(&b).map_or_else(
            |_| {
                // Keep a file that can't be read, instead of writing over it.
                let _ = std::fs::rename(path(dir), dir.join("collections.broken.json"));
                start()
            },
            |f| f.collections,
        ),
    }
}

fn write(dir: &Path, all: &[Collection]) -> Result<(), String> {
    let f = File {
        collections: all.to_vec(),
    };
    let part = dir.join("collections.json.part");
    write_private(&part, &serde_json::to_vec_pretty(&f).unwrap())
        .and_then(|_| std::fs::rename(&part, path(dir)))
        .map_err(|e| format!("Couldn't save your collections: {e}"))
}

/// "games " and "Games" are one collection.
fn at(all: &[Collection], name: &str) -> Option<usize> {
    let n = name.trim().to_lowercase();
    all.iter().position(|c| c.name.to_lowercase() == n)
}

fn tidy(name: &str) -> Result<String, String> {
    let n: String = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if n.is_empty() {
        return Err("Give the collection a name.".into());
    }
    Ok(n.chars().take(40).collect())
}

/// Puts a creation in a collection, making the collection when it's new.
fn put(all: &mut Vec<Collection>, name: &str, item: Item) -> Result<String, String> {
    let i = match at(all, name) {
        Some(i) => i,
        None => {
            all.push(Collection {
                name: tidy(name)?,
                items: Vec::new(),
            });
            all.len() - 1
        }
    };
    let c = &mut all[i];
    if !c.items.iter().any(|x| x.full == item.full) {
        c.items.insert(0, item);
    }
    Ok(c.name.clone())
}

fn dir(core: &Core) -> PathBuf {
    core.store.lock().unwrap().dir().to_path_buf()
}

/// One change at a time: two presses must not read the same old list.
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn change<T>(
    core: &Core,
    f: impl FnOnce(&mut Vec<Collection>) -> Result<T, String>,
) -> Result<T, String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = dir(core);
    let mut all = read(&dir);
    let out = f(&mut all)?;
    write(&dir, &all)?;
    Ok(out)
}

#[tauri::command]
pub fn collections(core: CoreState<'_>, picked: State<'_, Picked>) -> Vec<ShownCollection> {
    let all = read(&dir(&core));
    let show = |i: Item| {
        let from = core.task(&i.task_id).ok().map(|t| t.name);
        let on_disk = std::fs::metadata(&i.full).ok().filter(|m| m.is_file());
        // Its session was deleted, but the file you kept is still yours.
        let (task_id, path) = if from.is_some() {
            (Some(i.task_id), i.path)
        } else {
            (None, picked.number(&i.full).to_string())
        };
        ShownItem {
            task_id,
            path,
            name: name_of(&i.full),
            kind: kind_of(&i.full),
            size: on_disk.as_ref().map_or(0, |m| m.len()),
            modified: on_disk.as_ref().map_or(0, millis),
            from,
            gone: on_disk.is_none(),
        }
    };
    all.into_iter()
        .map(|c| ShownCollection {
            name: c.name,
            items: c.items.into_iter().map(show).collect(),
        })
        .collect()
}

/// Put a session's file in a collection, or take it out.
pub fn file_under(
    app: &AppHandle,
    core: &Core,
    task_id: &str,
    path: &str,
    name: &str,
) -> Result<String, String> {
    let cwd = core.task(task_id)?.cwd;
    let (shown, kind) = crate::studio::check(&cwd, path)?;
    if matches!(kind, Kind::Code | Kind::Other) {
        return Err("Only things you can look at, play or run go in a collection.".into());
    }
    let full = cwd.join(&shown).canonicalize().map_err(|e| e.to_string())?;
    let item = Item {
        task_id: task_id.into(),
        path: shown,
        full,
        added: now_ms(),
    };
    let into = change(core, |all| put(all, name, item))?;
    let _ = app.emit("collections", ());
    Ok(into)
}

#[tauri::command]
pub fn collection_put(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    path: String,
    name: String,
) -> Result<String, String> {
    file_under(&app, &core, &task_id, &path, &name)
}

/// Take one creation out. Its file stays.
#[tauri::command]
pub fn collection_take(
    app: AppHandle,
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    name: String,
    task_id: Option<String>,
    path: String,
) -> Result<(), String> {
    change(&core, |all| {
        let i = at(all, &name).ok_or("That collection isn't there any more.")?;
        all[i].items.retain(|x| match &task_id {
            Some(t) => !(x.task_id == *t && x.path == path),
            None => picked.number(&x.full).to_string() != path,
        });
        Ok(())
    })?;
    let _ = app.emit("collections", ());
    Ok(())
}

/// Make, rename (`to`), or remove (`to` empty) a collection.
#[tauri::command]
pub fn collection_name(
    app: AppHandle,
    core: CoreState<'_>,
    name: String,
    to: Option<String>,
) -> Result<(), String> {
    change(&core, |all| rename(all, &name, to.as_deref()))?;
    let _ = app.emit("collections", ());
    Ok(())
}

fn rename(all: &mut Vec<Collection>, name: &str, to: Option<&str>) -> Result<(), String> {
    match (at(all, name), to) {
        (Some(i), Some("")) => {
            all.remove(i);
        }
        (Some(i), Some(to)) => {
            let to = tidy(to)?;
            if at(all, &to).is_some_and(|j| j != i) {
                return Err(format!("There's already a collection called {to}."));
            }
            all[i].name = to;
        }
        (Some(_), None) => return Err("There's already a collection with that name.".into()),
        (None, None) => all.push(Collection {
            name: tidy(name)?,
            items: Vec::new(),
        }),
        (None, Some(_)) => return Err("That collection isn't there any more.".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(p: &str) -> Item {
        Item {
            task_id: "t".into(),
            path: p.into(),
            full: p.into(),
            added: 1,
        }
    }

    #[test]
    fn starts_with_four_and_one_thing_can_be_in_several() {
        let d = tempfile::tempdir().unwrap();
        let mut all = read(d.path());
        assert_eq!(
            all.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
            START
        );
        assert_eq!(put(&mut all, " games ", item("run.html")).unwrap(), "Games");
        put(&mut all, "Christmas", item("run.html")).unwrap();
        put(&mut all, "Games", item("run.html")).unwrap();
        assert_eq!(all[0].items.len(), 1);
        assert_eq!(all[4].name, "Christmas");
        write(d.path(), &all).unwrap();
        assert_eq!(read(d.path()), all);
    }

    #[test]
    fn renames_and_removes_but_never_two_of_a_name() {
        let mut all = read(Path::new("/nowhere"));
        rename(&mut all, "Other", Some("3D")).unwrap();
        assert!(rename(&mut all, "3D", Some("Games")).is_err());
        assert!(rename(&mut all, "apps", None).is_err());
        rename(&mut all, "Apps", Some("")).unwrap();
        assert_eq!(all.len(), 3);
        assert!(put(&mut all, "  ", item("a.png")).is_err());
    }

    #[test]
    fn a_broken_list_is_kept_aside() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(path(d.path()), "{ half").unwrap();
        assert_eq!(read(d.path()).len(), 4);
        assert!(d.path().join("collections.broken.json").exists());
    }
}
