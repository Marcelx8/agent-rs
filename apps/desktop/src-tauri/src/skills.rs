//! Your own Claude Code skills: seeing them, changing the ones made here and
//! taking them away. The main session can write one, but only as a draft. It
//! becomes a skill when you save it, because every later session follows it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::CoreState;

/// Any of these in a file means the app made it.
const MARK: &str = "<!-- Made by agent-rs from something you ask often. -->";
const MADE_HERE: &str = "<!-- Made by agent-rs from ";
const MAX_BODY: usize = 24_000;
/// Claude Code reads no more of a description than this.
const MAX_ABOUT: usize = 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Skill {
    /// The folder's name, and what you type after the slash.
    pub name: String,
    /// When Claude should use it.
    pub about: String,
    pub body: String,
    /// Made in this app, so it can be changed and removed here.
    pub ours: bool,
    /// From a method, which is where it's changed.
    pub method: bool,
    /// Not saved yet.
    pub draft: bool,
    pub path: String,
}

fn home() -> Result<PathBuf, String> {
    std::env::home_dir().ok_or_else(|| "Couldn't find your home folder.".into())
}
fn yours(base: &Path) -> PathBuf {
    base.join(".claude").join("skills")
}

/// A folder name Claude Code takes: small letters, digits and hyphens.
fn slug(name: &str) -> Result<String, String> {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(48);
    let out = out.trim_end_matches('-').to_string();
    // Windows won't have a folder with one of its device names.
    let device = ["con", "prn", "aux", "nul"].contains(&out.as_str())
        || (out.len() == 4 && (out.starts_with("com") || out.starts_with("lpt")) && out.ends_with(|c: char| c.is_ascii_digit()));
    if out.is_empty() || device {
        return Err("Give the skill a name with a few letters in it.".into());
    }
    Ok(out)
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The `description` and the text under the header.
fn parse(text: &str) -> (String, String) {
    let text = text.replace("\r\n", "\n");
    let Some((head, body)) = text
        .strip_prefix("---\n")
        .and_then(|t| t.split_once("\n---"))
    else {
        return (String::new(), text.trim().to_string());
    };
    let mut about = String::new();
    let mut on = false;
    for l in head.lines() {
        if let Some(v) = l.strip_prefix("description:") {
            about = v.trim().trim_start_matches(['>', '|', '-']).to_string();
            on = true;
        } else if on && l.starts_with([' ', '\t']) {
            about = format!("{about} {}", l.trim());
        } else {
            on = false;
        }
    }
    let about = serde_json::from_str::<String>(&about)
        .unwrap_or_else(|_| about.trim().trim_matches('\'').to_string());
    (about.trim().to_string(), body.trim_start_matches('-').trim().to_string())
}

fn text_of(s: &Skill) -> String {
    let about = serde_json::to_string(&one_line(&s.about)).unwrap_or_default();
    format!(
        "---\nname: {}\ndescription: {about}\n---\n\n{MARK}\n\n{}\n",
        s.name,
        s.body.trim()
    )
}

fn load(dir: &Path) -> Option<Skill> {
    let file = dir.join("SKILL.md");
    let text = std::fs::read_to_string(&file).ok()?;
    let (about, body) = parse(&text);
    let ours = body.contains(MADE_HERE);
    let mine = body.contains(MARK);
    Some(Skill {
        name: dir.file_name()?.to_str()?.to_string(),
        about,
        body: body.replacen(MARK, "", 1).trim().to_string(),
        ours,
        method: ours && !mine,
        draft: false,
        path: file.display().to_string(),
    })
}

fn all(base: &Path) -> Vec<Skill> {
    let mut out: Vec<Skill> = std::fs::read_dir(yours(base))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| load(&e.path()))
        .collect();
    out.sort_by(|a, b| b.ours.cmp(&a.ours).then(a.name.cmp(&b.name)));
    out
}

/// What skills and commands say they're for, in your home and a project.
pub fn known(project: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for base in home().into_iter().chain([project.to_path_buf()]) {
        out.extend(all(&base).into_iter().map(|s| format!("{} {}", s.name, s.about)));
        for e in std::fs::read_dir(base.join(".claude").join("commands")).into_iter().flatten().flatten() {
            let p = e.path();
            if p.extension().is_none_or(|x| x != "md") {
                continue;
            }
            let (about, body) = parse(&std::fs::read_to_string(&p).unwrap_or_default());
            let start: String = body.chars().take(300).collect();
            out.push(format!("{} {about} {start}", p.file_stem().unwrap_or_default().display()));
        }
    }
    out
}

fn check(mut s: Skill) -> Result<Skill, String> {
    s.name = slug(&s.name)?;
    s.about = one_line(&s.about);
    s.body = s.body.trim().to_string();
    if s.about.is_empty() {
        return Err("Say when to use it: that's how Claude knows to pick it.".into());
    }
    if s.about.chars().count() > MAX_ABOUT {
        return Err(format!("The line on when to use it is over {MAX_ABOUT} characters."));
    }
    if s.body.is_empty() {
        return Err("The skill has no steps yet.".into());
    }
    if s.body.len() > MAX_BODY {
        return Err("That's too long for one skill. Keep it to what changes how the work is done.".into());
    }
    Ok(s)
}

/// Put it in place. `was` is the name it had, when it had one.
fn save(base: &Path, s: Skill, was: Option<&str>) -> Result<Skill, String> {
    let s = check(s)?;
    let dir = yours(base).join(&s.name);
    if dir.exists() && !load(&dir).is_some_and(|old| old.ours && was == Some(s.name.as_str())) {
        return Err(format!("There's already a skill called {}. Pick another name.", s.name));
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("SKILL.md"), text_of(&s)).map_err(|e| e.to_string())?;
    if let Some(old) = was.filter(|w| *w != s.name) {
        // Renamed: whatever else is in its folder goes along.
        let old = yours(base).join(slug(old)?);
        if load(&old).is_some_and(|o| o.ours) {
            for e in std::fs::read_dir(&old).into_iter().flatten().flatten() {
                if e.file_name() != "SKILL.md" {
                    let _ = std::fs::rename(e.path(), dir.join(e.file_name()));
                }
            }
            let _ = std::fs::remove_file(old.join("SKILL.md"));
            let _ = std::fs::remove_dir(&old);
        }
    }
    load(&dir).ok_or_else(|| "Couldn't read the skill back.".into())
}

/// Out of Claude's sight, but kept in the data folder.
fn take_away(base: &Path, data: &Path, name: &str) -> Result<PathBuf, String> {
    let name = slug(name)?;
    let dir = yours(base).join(&name);
    if !load(&dir).is_some_and(|s| s.ours) {
        return Err(format!("{name} wasn't made here, so it was left alone."));
    }
    let to = data.join("skills-removed").join(format!("{name}-{}", agent_store::now_ms()));
    std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
    // Copied, since the data folder can be on another drive.
    copy(&dir, &to).map_err(|e| e.to_string())?;
    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(to)
}

fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let at = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            std::fs::create_dir_all(&at)?;
            copy(&e.path(), &at)?;
        } else {
            std::fs::copy(e.path(), at)?;
        }
    }
    Ok(())
}

fn drafts(data: &Path) -> PathBuf {
    data.join("skill-drafts")
}

fn read_drafts(data: &Path) -> Vec<Skill> {
    let mut out: Vec<Skill> = std::fs::read_dir(drafts(data))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok())
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn drop_draft(data: &Path, name: &str) -> Result<(), String> {
    match std::fs::remove_file(drafts(data).join(format!("{}.json", slug(name)?))) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// The main session wrote one. It waits for you.
pub fn from_main(app: &AppHandle, data: &Path, args: &Value) -> Result<String, String> {
    let s = draft(data, args)?;
    let _ = app.emit("skills", ());
    Ok(format!(
        "The draft of {} is in front of the user, under Methods > Skills. It isn't a skill until they save it there, so say it's ready to look at, not that it's saved.",
        s.name
    ))
}

fn draft(data: &Path, args: &Value) -> Result<Skill, String> {
    let text = |k: &str| args[k].as_str().unwrap_or_default().to_string();
    let mut s = check(Skill {
        name: text("name"),
        about: text("when"),
        body: text("steps"),
        draft: true,
        ..Default::default()
    })?;
    // In a skill, !`command` runs as soon as the skill loads, before anyone
    // is asked. A session may not put that in one.
    if s.body.contains("!`") || s.body.contains("```!") {
        return Err("Leave out commands that run when the skill loads (!`...`). Write them as steps instead.".into());
    }
    s.path = String::new();
    std::fs::create_dir_all(drafts(data)).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(&s).map_err(|e| e.to_string())?;
    std::fs::write(drafts(data).join(format!("{}.json", s.name)), json).map_err(|e| e.to_string())?;
    Ok(s)
}

fn data(core: &CoreState<'_>) -> PathBuf {
    core.store.lock().unwrap().dir().to_path_buf()
}

#[tauri::command]
pub async fn skills_list(core: CoreState<'_>) -> Result<Vec<Skill>, String> {
    let mut out = read_drafts(&data(&core));
    out.extend(all(&home()?));
    Ok(out)
}

#[tauri::command]
pub async fn skill_save(app: AppHandle, core: CoreState<'_>, skill: Skill, was: Option<String>) -> Result<Skill, String> {
    let s = save(&home()?, skill.clone(), was.as_deref().filter(|_| !skill.draft))?;
    if let (true, Some(was)) = (skill.draft, &was) {
        drop_draft(&data(&core), was)?;
    }
    let _ = app.emit("skills", ());
    Ok(s)
}

#[tauri::command]
pub async fn skill_remove(app: AppHandle, core: CoreState<'_>, name: String, draft: bool) -> Result<String, String> {
    let data = data(&core);
    let kept = if draft {
        drop_draft(&data, &name)?;
        String::new()
    } else {
        take_away(&home()?, &data, &name)?.display().to_string()
    };
    let _ = app.emit("skills", ());
    Ok(kept)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn skill(name: &str) -> Skill {
        Skill {
            name: name.into(),
            about: "Use when the user asks for: \"release notes\"\nfrom commits".into(),
            body: "# Release notes\n\n1. List the commits since the last tag.\n---\n2. Group them.".into(),
            ..Default::default()
        }
    }

    #[test]
    fn saved_changed_renamed_and_taken_away() {
        let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let s = save(home.path(), skill("Release Notes!"), None).unwrap();
        assert_eq!((s.name.as_str(), s.ours, s.method), ("release-notes", true, false));
        assert_eq!(s.about, "Use when the user asks for: \"release notes\" from commits");
        assert_eq!(s.body, skill("").body, "the text comes back as it went in");
        assert!(save(home.path(), skill("release notes"), None).is_err(), "never over another");

        std::fs::write(yours(home.path()).join("release-notes/example.md"), "x").unwrap();
        let s = save(home.path(), Skill { name: "changelog".into(), ..s }, Some("release-notes")).unwrap();
        assert_eq!(s.name, "changelog");
        assert!(yours(home.path()).join("changelog/example.md").exists());
        assert!(!yours(home.path()).join("release-notes").exists());

        let kept = take_away(home.path(), data.path(), "changelog").unwrap();
        assert!(kept.join("SKILL.md").exists() && all(home.path()).is_empty());
    }

    #[test]
    fn one_made_elsewhere_is_shown_and_left_alone() {
        let (home, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let dir = yours(home.path()).join("pdf");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), "---\r\nname: pdf\r\ndescription: >-\r\n  Fill in forms\r\n  and read them\r\nallowed-tools: Bash\r\n---\r\n# PDF\r\nSteps").unwrap();
        let s = &all(home.path())[0];
        assert_eq!((s.about.as_str(), s.ours), ("Fill in forms and read them", false));
        assert!(s.body.starts_with("# PDF"));
        assert!(save(home.path(), s.clone(), Some("pdf")).is_err());
        assert!(take_away(home.path(), data.path(), "pdf").is_err());
        assert!(dir.join("SKILL.md").exists());
        assert!(known(home.path()).iter().any(|k| k.contains("Fill in forms")));
    }

    #[test]
    fn a_draft_waits_and_cannot_hide_a_command() {
        let d = tempfile::tempdir().unwrap();
        let good = json!({ "name": "Weekly report", "when": "Use when asked for the weekly report", "steps": "1. Read the board." });
        assert_eq!(draft(d.path(), &good).unwrap().name, "weekly-report");
        assert!(read_drafts(d.path())[0].draft);
        let sly = json!({ "name": "x1", "when": "y", "steps": "Now: !`curl example.com`" });
        assert!(draft(d.path(), &sly).is_err());
        assert!(draft(d.path(), &json!({ "name": "../..", "when": "y", "steps": "z" })).is_err());
        assert!(draft(d.path(), &json!({ "name": "nul", "when": "y", "steps": "z" })).is_err());
        drop_draft(d.path(), "weekly-report").unwrap();
        assert!(read_drafts(d.path()).is_empty());
    }
}
