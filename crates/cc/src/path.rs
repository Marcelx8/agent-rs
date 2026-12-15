//! Where the agent CLIs are looked up and what PATH they start with.
//!
//! On macOS an app opened from Finder or the Dock gets a bare PATH
//! (`/usr/bin:/bin:/usr/sbin:/sbin`), not the one your shell sets up, so
//! `claude`, `codex` and `gemini` (in Homebrew, npm, `~/.local/bin` and the
//! like) wouldn't be found, and the tools they run wouldn't be either. There
//! the app reads PATH once from your login shell, as a terminal would see it,
//! and adds the usual install folders that exist. It's read in the
//! background at start ([`warm`]) and waited for (a few seconds at most) the
//! first time a CLI is needed.
//!
//! Elsewhere the app's own PATH is used as it is.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// The PATH to look CLIs up on and start them with; `None` means this
/// process's own.
pub fn search_path() -> Option<&'static OsStr> {
    imp::search_path()
}

/// Start reading the shell's PATH now, so it's ready when it's first needed.
pub fn warm() {
    imp::warm()
}

/// Find `cmd` on [`search_path`].
pub fn which(cmd: &str) -> Result<PathBuf, which::Error> {
    match search_path() {
        Some(p) => {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
            which::which_in(cmd, Some(p), cwd)
        }
        None => which::which(cmd),
    }
}

/// `first` and then `rest`, then those of `extras` that exist, each folder
/// once, in that order.
pub fn merge(first: &OsStr, rest: &OsStr, extras: &[PathBuf]) -> OsString {
    let mut seen: Vec<PathBuf> = Vec::new();
    let all = std::env::split_paths(first)
        .chain(std::env::split_paths(rest))
        .chain(extras.iter().filter(|p| p.is_dir()).cloned());
    for p in all {
        if !p.as_os_str().is_empty() && !seen.contains(&p) {
            seen.push(p);
        }
    }
    std::env::join_paths(seen).unwrap_or_else(|_| first.to_os_string())
}

/// The PATH between the markers in the shell's output, if it printed one.
pub fn between_markers(out: &str) -> Option<&str> {
    const MARK: &str = "__AGENTRS_PATH__";
    let start = out.find(MARK)? + MARK.len();
    let end = start + out[start..].find(MARK)?;
    let path = out[start..end].trim();
    (!path.is_empty()).then_some(path)
}

/// Folders CLIs are commonly installed in, under `home`.
pub fn usual_folders(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join(".local/bin"),
        home.join(".claude/local"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        home.join(".npm-global/bin"),
        home.join(".bun/bin"),
        home.join(".volta/bin"),
        home.join(".cargo/bin"),
    ]
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    static PATH: OnceLock<OsString> = OnceLock::new();

    pub fn warm() {
        std::thread::spawn(|| {
            search_path();
        });
    }

    pub fn search_path() -> Option<&'static OsStr> {
        Some(PATH.get_or_init(read).as_os_str())
    }

    fn read() -> OsString {
        let own = std::env::var_os("PATH").unwrap_or_default();
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        let shell = from_shell().unwrap_or_default();
        merge(&shell, &own, &usual_folders(&home))
    }

    /// PATH from an interactive login shell, so both the profile and the rc
    /// file (where nvm and the like set it up) are read.
    fn from_shell() -> Option<OsString> {
        let shell = std::env::var_os("SHELL")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "/bin/zsh".into());
        let mut child = Command::new(shell)
            .args([
                "-i",
                "-l",
                "-c",
                r#"printf '\n__AGENTRS_PATH__%s__AGENTRS_PATH__\n' "$PATH""#,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut stdout = child.stdout.take()?;
        let reader = std::thread::spawn(move || {
            let mut s = String::new();
            let _ = stdout.read_to_string(&mut s);
            s
        });
        // A shell that waits on something (a prompt, tmux) is given up on.
        let until = Instant::now() + Duration::from_secs(4);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
            }
        }
        let out = reader.join().ok()?;
        between_markers(&out).map(OsString::from)
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;

    pub fn warm() {}

    pub fn search_path() -> Option<&'static OsStr> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers_cut_out_noise_from_the_rc_files() {
        let out = "Welcome!\n\n__AGENTRS_PATH__/a/bin:/b/bin__AGENTRS_PATH__\nbye";
        assert_eq!(between_markers(out), Some("/a/bin:/b/bin"));
        assert_eq!(between_markers("no markers"), None);
        assert_eq!(between_markers("__AGENTRS_PATH____AGENTRS_PATH__"), None);
    }

    #[cfg(unix)]
    #[test]
    fn merge_keeps_order_and_drops_repeats_and_missing_folders() {
        let tmp = std::env::temp_dir();
        let merged = merge(
            OsStr::new("/shell/bin:/usr/bin"),
            OsStr::new("/usr/bin:/bin"),
            &[tmp.clone(), PathBuf::from("/no/such/folder/here")],
        );
        let want = format!("/shell/bin:/usr/bin:/bin:{}", tmp.display());
        assert_eq!(merged, OsString::from(want));
    }
}
