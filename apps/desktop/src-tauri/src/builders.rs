//! Builders: ways to make something in 3D, for the picker in the Studio.
//!
//! The app comes with three. A builder of the user's own is a small file with
//! a name, a starting character or scene, and the rules they always want
//! followed. It lives in the data folder, or in a project's
//! `.agentrs/builders/` to share it. It only ever fills in the message box or
//! makes a new file: nothing in one runs, and nothing is sent by itself.

use crate::comfy::plain_name;
use crate::methods::{data_dir, slug, Source};
use crate::studio::slashes;
use crate::{Core, CoreState};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const MAX_START: usize = 256 * 1024;
const MAX_RULES: usize = 4000;

/// What it makes, which is also how its files end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Makes {
    #[default]
    Character,
    Scene,
}

impl Makes {
    fn ending(self) -> &'static str {
        match self {
            Makes::Character => "character.json",
            Makes::Scene => "scene.json",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Builder {
    pub id: String,
    pub name: String,
    /// What it's for, in a sentence.
    pub about: String,
    pub makes: Makes,
    /// The file to start from, as text. Empty starts from nothing.
    pub start: String,
    /// What it always has to follow, in the user's own words.
    pub rules: String,
    pub source: Source,
}

impl Builder {
    fn check(mut self) -> Result<Builder, String> {
        self.name = crate::mcp::clip(&self.name.split_whitespace().collect::<Vec<_>>().join(" "), 60);
        self.about = crate::mcp::clip(self.about.trim(), 200);
        self.rules = self.rules.trim().to_string();
        self.id = slug(if self.id.trim().is_empty() { &self.name } else { &self.id });
        if self.name.is_empty() {
            return Err("Give the builder a name.".into());
        }
        if self.id.is_empty() {
            return Err("The name needs a letter or a number in it.".into());
        }
        if self.rules.chars().count() > MAX_RULES {
            return Err(format!("The rules can be up to {MAX_RULES} letters long."));
        }
        if !self.start.trim().is_empty() {
            whole(&self.start)?;
        }
        Ok(self)
    }
}

/// A file the Studio could open: one block, not too large.
fn whole(text: &str) -> Result<(), String> {
    if text.len() > MAX_START {
        return Err("That starting file is too large.".into());
    }
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(v) if v.is_object() => Ok(()),
        _ => Err("The starting file has a mistake in it. Open it in the Studio first.".into()),
    }
}

fn dir_of(core: &Core, project: Option<&Path>) -> PathBuf {
    match project {
        Some(f) => f.join(".agentrs").join("builders"),
        None => data_dir(core).join("builders"),
    }
}

fn read(dir: &Path, source: Source) -> Vec<Builder> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<Builder> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter(|p| p.metadata().is_ok_and(|m| m.is_file() && m.len() < 2 * MAX_START as u64))
        .take(100)
        .filter_map(|p| {
            let b: Builder = serde_json::from_slice(&std::fs::read(&p).ok()?).ok()?;
            let mut b = b.check().ok()?;
            // The file name is the id, so a copied file can't shadow another.
            b.id = slug(&p.file_stem()?.to_string_lossy());
            b.source = source;
            (!b.id.is_empty()).then_some(b)
        })
        .collect();
    out.sort_by_key(|b| b.name.to_lowercase());
    out
}

fn put(dir: &Path, b: Builder, was: Option<&str>) -> Result<Builder, String> {
    let b = b.check()?;
    let full = dir.join(format!("{}.json", b.id));
    if was != Some(b.id.as_str()) && full.exists() {
        return Err(format!("There's already a builder called \"{}\". Pick another name.", b.name));
    }
    let body = serde_json::to_string_pretty(&b).map_err(|e| e.to_string())? + "\n";
    let part = full.with_extension("part");
    std::fs::create_dir_all(dir)
        .and_then(|_| std::fs::write(&part, body))
        .and_then(|_| std::fs::rename(&part, &full))
        .map_err(|e| format!("Couldn't save the builder: {e}"))?;
    if let Some(w) = was.map(slug).filter(|w| !w.is_empty() && *w != b.id) {
        remove(dir, &w)?;
    }
    Ok(b)
}

fn remove(dir: &Path, id: &str) -> Result<(), String> {
    let id = slug(id);
    if id.is_empty() {
        return Err("Which builder?".into());
    }
    match std::fs::remove_file(dir.join(format!("{id}.json"))) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete it: {e}")),
        _ => Ok(()),
    }
}

fn project_of(core: &Core, source: Source, task_id: &str) -> Result<Option<PathBuf>, String> {
    match source {
        Source::Project => Ok(Some(core.task(task_id)?.cwd)),
        Source::Mine => Ok(None),
        Source::Builtin => Err("The ones that come with the app stay.".into()),
    }
}

/// The user's own builders, then the ones in this session's project.
#[tauri::command]
pub fn builders_list(core: CoreState<'_>, task_id: String) -> Result<Vec<Builder>, String> {
    let mut out = read(&dir_of(&core, None), Source::Mine);
    out.extend(read(&dir_of(&core, Some(&core.task(&task_id)?.cwd)), Source::Project));
    Ok(out)
}

/// `was` is the id it had before, when it's being changed.
#[tauri::command]
pub fn builder_save(core: CoreState<'_>, task_id: String, builder: Builder, was: Option<String>) -> Result<Builder, String> {
    let project = project_of(&core, builder.source, &task_id)?;
    put(&dir_of(&core, project.as_deref()), builder, was.as_deref())
}

#[tauri::command]
pub fn builder_delete(core: CoreState<'_>, task_id: String, id: String, source: Source) -> Result<(), String> {
    let project = project_of(&core, source, &task_id)?;
    remove(&dir_of(&core, project.as_deref()), &id)
}

/// A new character or scene in the session's folder. Never over another file.
#[tauri::command]
pub fn studio_new(core: CoreState<'_>, task_id: String, name: String, makes: Makes, text: String) -> Result<String, String> {
    let root = core.task(&task_id)?.cwd.canonicalize().map_err(|e| format!("Couldn't open the folder: {e}"))?;
    let full = fresh(&root, &name, makes, &text)?;
    Ok(slashes(full.strip_prefix(&root).unwrap_or(&full)))
}

fn fresh(root: &Path, name: &str, makes: Makes, text: &str) -> Result<PathBuf, String> {
    whole(text)?;
    let ending = makes.ending();
    crate::make::beside(&root.join(format!("{}.{ending}", plain_name(name, "new"))), ending, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ship(name: &str) -> Builder {
        Builder { name: name.into(), makes: Makes::Scene, start: r#"{"scene": 1, "parts": []}"#.into(), rules: "Two colors.".into(), source: Source::Mine, ..Default::default() }
    }

    #[test]
    fn a_builder_is_kept_renamed_and_deleted() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("builders");
        assert!(read(&dir, Source::Mine).is_empty());
        let b = put(&dir, ship("Paper  ships"), None).unwrap();
        assert_eq!((b.id.as_str(), b.name.as_str()), ("paper-ships", "Paper ships"));
        assert!(put(&dir, ship("Paper ships"), None).unwrap_err().contains("already"));
        // Under a new name it's the same one, moved.
        let moved = Builder { id: String::new(), name: "Boats".into(), ..b.clone() };
        put(&dir, moved, Some("paper-ships")).unwrap();
        let all = read(&dir, Source::Project);
        assert_eq!(all.iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), ["boats"]);
        assert_eq!((all[0].source, all[0].makes, all[0].rules.as_str()), (Source::Project, Makes::Scene, "Two colors."));
        remove(&dir, "../boats").unwrap();
        assert!(read(&dir, Source::Mine).is_empty());
    }

    #[test]
    fn one_that_couldnt_work_is_refused() {
        assert!(ship("  ").check().is_err());
        assert!(ship("!!").check().is_err());
        assert!(Builder { start: "{ half".into(), ..ship("a") }.check().is_err());
        assert!(Builder { start: "[]".into(), ..ship("a") }.check().is_err());
        assert!(Builder { rules: "x".repeat(MAX_RULES + 1), ..ship("a") }.check().is_err());
        assert!(Builder { start: String::new(), ..ship("a") }.check().is_ok());
    }

    #[test]
    fn a_new_file_never_goes_over_another_or_out_of_the_folder() {
        let d = tempfile::tempdir().unwrap();
        let one = fresh(d.path(), "../Sky ship", Makes::Character, "{}").unwrap();
        let two = fresh(d.path(), "../Sky ship", Makes::Character, r#"{"a": 1}"#).unwrap();
        assert_eq!(one.parent().unwrap(), d.path());
        assert!(one.to_string_lossy().ends_with("Sky ship.character.json"));
        assert!(two.to_string_lossy().ends_with("Sky ship 2.character.json"));
        assert_eq!(std::fs::read_to_string(&one).unwrap(), "{}");
        assert!(fresh(d.path(), "x", Makes::Scene, "no").is_err());
    }
}
