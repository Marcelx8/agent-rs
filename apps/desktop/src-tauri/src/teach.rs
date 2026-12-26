//! Teaches Claude Code sessions the Studio's own file formats. Four short
//! skills (teach/skills) are written to the data folder and passed with
//! `--plugin-dir`, so they load for the sessions this app starts and for
//! nothing else: the user's ~/.claude isn't touched. A session carries only
//! their descriptions until it needs one.

use std::path::{Path, PathBuf};

use agent_cc::Backend;

const MANIFEST: &str = r#"{ "name": "agentrs-studio", "description": "The file formats agent-rs shows in its Studio." }
"#;
const FILES: [(&str, &str); 5] = [
    (".claude-plugin/plugin.json", MANIFEST),
    ("skills/beat/SKILL.md", include_str!("../teach/skills/beat/SKILL.md")),
    ("skills/scene/SKILL.md", include_str!("../teach/skills/scene/SKILL.md")),
    ("skills/character/SKILL.md", include_str!("../teach/skills/character/SKILL.md")),
    ("skills/comfy/SKILL.md", include_str!("../teach/skills/comfy/SKILL.md")),
];

/// Put the files in place. Only what differs is written, so a session start
/// costs five small reads.
fn write(data: &Path) -> std::io::Result<PathBuf> {
    let dir = data.join("teach");
    for (name, text) in FILES {
        let path = dir.join(name);
        if std::fs::read(&path).is_ok_and(|now| now == text.as_bytes()) {
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&path, text)?;
    }
    Ok(dir)
}

/// What to add to a session's start. Never a reason for it not to start.
pub fn args(data: &Path, backend: &Backend) -> Vec<String> {
    let Ok(dir) = write(data) else {
        return Vec::new();
    };
    let path = match backend {
        Backend::Native => Some(dir.display().to_string()),
        Backend::Wsl { .. } => from_wsl(&dir.display().to_string()),
    };
    path.map_or_else(Vec::new, |p| vec!["--plugin-dir".into(), p])
}

/// Where WSL sees a Windows path: `C:\Users\me` is `/mnt/c/Users/me`.
fn from_wsl(path: &str) -> Option<String> {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let (drive, rest) = path.split_once(':')?;
    let one = drive.len() == 1 && drive.chars().all(|c| c.is_ascii_alphabetic());
    one.then(|| format!("/mnt/{}{}", drive.to_ascii_lowercase(), rest.replace('\\', "/")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_skills_are_written_once_and_passed_on() {
        let d = tempfile::tempdir().unwrap();
        let got = args(d.path(), &Backend::Native);
        assert_eq!(got[0], "--plugin-dir");
        let beat = Path::new(&got[1]).join("skills/beat/SKILL.md");
        let first = std::fs::metadata(&beat).unwrap().modified().unwrap();
        // An older or damaged copy is put right, the rest is left alone.
        let scene = Path::new(&got[1]).join("skills/scene/SKILL.md");
        std::fs::write(&scene, "old").unwrap();
        args(d.path(), &Backend::Native);
        assert_eq!(first, std::fs::metadata(&beat).unwrap().modified().unwrap());
        assert!(std::fs::read_to_string(&scene).unwrap().contains("name: scene"));
        serde_json::from_str::<serde_json::Value>(MANIFEST).unwrap();
    }

    #[test]
    fn wsl_gets_its_own_path_or_none() {
        assert_eq!(
            from_wsl(r"C:\Users\Me\AppData\agent-rs\teach").as_deref(),
            Some("/mnt/c/Users/Me/AppData/agent-rs/teach")
        );
        assert_eq!(from_wsl(r"\\server\share\teach"), None);
        assert_eq!(from_wsl("/home/me/teach"), None);
    }
}
