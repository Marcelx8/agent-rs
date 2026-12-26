//! What changed in a session's folder, from git: the files, and each file's
//! diff, for the Studio's Changes tab. Read only. Nothing here stages,
//! commits or throws away work.

use std::path::{Path, PathBuf};

use agent_cc::launch::{wsl_cd_path, Backend};
use serde::Serialize;

use crate::CoreState;

/// The longest diff that's shown for one file.
const MAX_DIFF: usize = 600_000;
/// New files over this size are listed without their text.
const MAX_NEW: u64 = 400_000;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub path: String,
    /// Where it was before it moved.
    pub from: Option<String>,
    /// added | changed | deleted | moved | new (not in git yet) | conflict
    pub what: String,
    pub added: u32,
    pub removed: u32,
    pub binary: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    /// False when the folder isn't under git (then the rest is empty).
    pub git: bool,
    pub branch: String,
    /// What the whole branch is compared with, when it isn't the main branch itself.
    pub base: Option<String>,
    pub files: Vec<Changed>,
    /// The commits on this branch only, newest first, when it has a base.
    pub commits: Vec<String>,
}

/// Runs git in a session's folder, on this computer or inside WSL.
pub(crate) struct Git {
    pub cwd: PathBuf,
    pub backend: Backend,
}

impl Git {
    pub fn run(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        let out = self.out(args, None)?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    /// What git answers, also when it says no. With `index` it works on that
    /// list of staged files instead of the user's (native only).
    pub fn out(&self, args: &[&str], index: Option<&Path>) -> Result<std::process::Output, String> {
        // A folder's own settings can name programs for git to run. Reading
        // changes needs none of them.
        let safe = [
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.quotepath=false",
            "-c",
            "color.ui=false",
            "--no-optional-locks",
        ];
        let mut cmd = match &self.backend {
            Backend::Native => {
                let mut c = std::process::Command::new("git");
                c.current_dir(&self.cwd);
                c
            }
            Backend::Wsl { distro } => {
                let mut c = std::process::Command::new("wsl.exe");
                if let Some(d) = distro.as_deref().filter(|d| !d.is_empty()) {
                    c.args(["-d", d]);
                }
                c.args(["--cd", &wsl_cd_path(&self.cwd), "--exec", "git"]);
                c
            }
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // no console window
        }
        if let Some(i) = index {
            cmd.env("GIT_INDEX_FILE", i);
        }
        cmd.args(safe)
            .args(args)
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    concat!("git isn't installed, or ", env!("APP_NAME"), " can't find it.").to_string()
                } else {
                    format!("Couldn't run git: {e}")
                }
            })
    }

    pub fn text(&self, args: &[&str]) -> Result<String, String> {
        self.run(args)
            .map(|b| String::from_utf8_lossy(&b).trim().to_string())
    }

    /// What the branch grew from: where it left the main branch.
    fn base(&self, branch: &str) -> Option<(String, String)> {
        let remote = self
            .text(&["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
            .ok();
        let tries = remote.into_iter().chain(
            ["main", "master", "origin/main", "origin/master"]
                .into_iter()
                .map(String::from),
        );
        for name in tries {
            let short = name.trim_start_matches("origin/");
            if short == branch {
                return None;
            }
            if let Ok(at) = self.text(&["merge-base", "HEAD", &name]) {
                if !at.is_empty() {
                    return Some((name, at));
                }
            }
        }
        None
    }

    /// The commit to compare the files with. An empty tree before the first commit.
    fn against(&self, whole_branch: bool) -> String {
        const EMPTY: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
        if self
            .run(&["rev-parse", "--verify", "--quiet", "HEAD"])
            .is_err()
        {
            return EMPTY.into();
        }
        if whole_branch {
            let branch = self.text(&["branch", "--show-current"]).unwrap_or_default();
            if let Some((_, at)) = self.base(&branch) {
                return at;
            }
        }
        "HEAD".into()
    }
}

fn git_for(core: &CoreState<'_>, task_id: &str) -> Result<Git, String> {
    let t = core.task(task_id)?;
    if !t.cwd.is_dir() {
        return Err("The session's folder isn't there any more.".into());
    }
    Ok(Git {
        cwd: t.cwd,
        backend: t.backend,
    })
}

/// The files that changed: since the last commit, or on the whole branch.
#[tauri::command]
pub async fn changes_list(
    core: CoreState<'_>,
    task_id: String,
    whole_branch: bool,
) -> Result<Changes, String> {
    let git = git_for(&core, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || list(&git, whole_branch))
        .await
        .map_err(|e| e.to_string())?
}

fn list(git: &Git, whole_branch: bool) -> Result<Changes, String> {
    match git.text(&["rev-parse", "--is-inside-work-tree"]) {
        Ok(s) if s == "true" => {}
        Err(e) if e.starts_with("git isn't") => return Err(e),
        _ => return Ok(Changes::default()),
    }
    let branch = git.text(&["branch", "--show-current"]).unwrap_or_default();
    let base = git.base(&branch);
    let at = git.against(whole_branch);
    let mut files = tracked(&git.run(&[
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--relative",
        "-z",
        "-M",
        "--raw",
        "--numstat",
        &at,
        "--",
    ])?);
    // Files git doesn't know yet, under the session's folder.
    let new = git.run(&["ls-files", "-z", "--others", "--exclude-standard"])?;
    for path in split0(&new) {
        let full = git.cwd.join(&path);
        let (added, binary) = match std::fs::metadata(&full) {
            Ok(m) if m.len() <= MAX_NEW => match std::fs::read(&full) {
                Ok(b) if !b.contains(&0) => {
                    (String::from_utf8_lossy(&b).lines().count() as u32, false)
                }
                _ => (0, true),
            },
            _ => (0, true),
        };
        files.push(Changed {
            path,
            what: "new".into(),
            added,
            binary,
            ..Default::default()
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let commits = match &base {
        Some((_, at)) => git
            .text(&["log", "--format=%s", "-n", "30", &format!("{at}..HEAD")])
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect(),
        None => Vec::new(),
    };
    Ok(Changes {
        git: true,
        branch,
        base: base.map(|(n, _)| n),
        files,
        commits,
    })
}

fn split0(b: &[u8]) -> Vec<String> {
    b.split(|c| *c == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect()
}

/// `git diff -z --raw --numstat`: first a `:mode mode sha sha X` record and
/// its path (two for a move), then a counts record for each file.
fn tracked(out: &[u8]) -> Vec<Changed> {
    let mut parts = split0_keep(out).into_iter();
    let mut files: Vec<Changed> = Vec::new();
    while let Some(p) = parts.next() {
        if let Some(raw) = p.strip_prefix(':') {
            let code = raw.rsplit(' ').next().unwrap_or("M");
            let Some(first) = parts.next() else { break };
            let moved = code.starts_with(['R', 'C']);
            let (path, from) = if moved {
                match parts.next() {
                    Some(to) => (to, Some(first)),
                    None => break,
                }
            } else {
                (first, None)
            };
            let what = match code.chars().next() {
                Some('A') => "added",
                Some('D') => "deleted",
                Some('R' | 'C') => "moved",
                Some('U') => "conflict",
                _ => "changed",
            };
            files.push(Changed {
                path,
                from,
                what: what.into(),
                ..Default::default()
            });
            continue;
        }
        // "12\t3\tpath", or "12\t3\t" then the old and new path for a move.
        let mut cells = p.splitn(3, '\t');
        let (Some(a), Some(r), Some(name)) = (cells.next(), cells.next(), cells.next()) else {
            continue;
        };
        let name = if name.is_empty() {
            parts.next();
            parts.next().unwrap_or_default()
        } else {
            name.to_string()
        };
        if let Some(f) = files.iter_mut().find(|f| f.path == name) {
            f.binary = a == "-";
            f.added = a.parse().unwrap_or(0);
            f.removed = r.parse().unwrap_or(0);
        }
    }
    files
}

fn split0_keep(b: &[u8]) -> Vec<String> {
    let mut v: Vec<String> = b
        .split(|c| *c == 0)
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    v.pop(); // after the last NUL
    v
}

/// One file's changes as a patch.
#[tauri::command]
pub async fn changes_diff(
    core: CoreState<'_>,
    task_id: String,
    path: String,
    from: Option<String>,
    whole_branch: bool,
) -> Result<String, String> {
    let git = git_for(&core, &task_id)?;
    tauri::async_runtime::spawn_blocking(move || diff(&git, &path, from.as_deref(), whole_branch))
        .await
        .map_err(|e| e.to_string())?
}

fn diff(git: &Git, path: &str, from: Option<&str>, whole_branch: bool) -> Result<String, String> {
    let at = git.against(whole_branch);
    // `:(literal)` keeps a name with * or [ in it from matching others.
    let spec = |p: &str| format!(":(literal){p}");
    let mut args = vec![
        "diff".to_string(),
        "--no-ext-diff".into(),
        "--no-textconv".into(),
        "--relative".into(),
        "-M".into(),
        at,
        "--".into(),
        spec(path),
    ];
    args.extend(from.map(spec));
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut out = String::from_utf8_lossy(&git.run(&args)?).into_owned();
    if out.is_empty() {
        out = new_file(git, path)?;
    }
    if out.len() > MAX_DIFF {
        let mut cut = MAX_DIFF;
        while !out.is_char_boundary(cut) {
            cut -= 1;
        }
        out.truncate(cut);
        out.push_str("\n\\ The rest is too long to show here\n");
    }
    Ok(out)
}

/// A file git doesn't know yet, as a patch that adds every line.
fn new_file(git: &Git, path: &str) -> Result<String, String> {
    // Only what git itself lists as new, so nothing else can be read this way.
    let spec = format!(":(literal){path}");
    let new = git.run(&[
        "ls-files",
        "-z",
        "--others",
        "--exclude-standard",
        "--",
        &spec,
    ])?;
    if !split0(&new).iter().any(|p| p == path) {
        return Ok(String::new());
    }
    let full = git.cwd.join(Path::new(path));
    let m = std::fs::metadata(&full).map_err(|e| e.to_string())?;
    let bytes = if m.len() <= MAX_NEW {
        std::fs::read(&full).map_err(|e| e.to_string())?
    } else {
        vec![0]
    };
    if bytes.contains(&0) {
        return Ok(format!("Binary files /dev/null and b/{path} differ\n"));
    }
    let text = String::from_utf8_lossy(&bytes);
    let n = text.lines().count();
    let mut out = format!("--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{n} @@\n");
    for l in text.lines() {
        out.push('+');
        out.push_str(l);
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(name: &str) -> Git {
        let d = std::env::temp_dir().join(format!("agentrs-changes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let g = Git {
            cwd: d,
            backend: Backend::Native,
        };
        g.run(&["init", "-q", "-b", "main"]).unwrap();
        g.run(&["config", "user.email", "t@example.com"]).unwrap();
        g.run(&["config", "user.name", "T"]).unwrap();
        g
    }

    fn put(g: &Git, rel: &str, text: &str) {
        let p = g.cwd.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    fn commit(g: &Git, m: &str) {
        g.run(&["add", "-A"]).unwrap();
        g.run(&["commit", "-qm", m]).unwrap();
    }

    #[test]
    fn changes_since_the_last_commit_and_on_the_branch() {
        let g = repo("both");
        put(&g, "a.txt", "one\ntwo\nthree\nfour\nfive\nsix\n");
        put(&g, "gone.txt", "bye\n");
        put(&g, "pic.bin", "a\0b");
        commit(&g, "start");
        g.run(&["checkout", "-qb", "work"]).unwrap();
        put(&g, "b.txt", "new on the branch\n");
        commit(&g, "add b");
        g.run(&["mv", "a.txt", "moved é.txt"]).unwrap();
        put(&g, "moved é.txt", "one\ntwo\nthree\nfour\nfive\nseven\n");
        std::fs::remove_file(g.cwd.join("gone.txt")).unwrap();
        put(&g, "pic.bin", "a\0c");
        put(&g, "deep/new.txt", "x\ny\n");
        let c = list(&g, false).unwrap();
        assert_eq!(
            (c.branch.as_str(), c.base.as_deref()),
            ("work", Some("main"))
        );
        assert_eq!(c.commits, ["add b"]);
        let row = |c: &Changes, p: &str| {
            let f = c.files.iter().find(|f| f.path == p).unwrap();
            (f.what.clone(), f.added, f.removed, f.binary)
        };
        assert_eq!(c.files.len(), 4);
        assert_eq!(row(&c, "moved é.txt"), ("moved".into(), 1, 1, false));
        assert_eq!(row(&c, "gone.txt"), ("deleted".into(), 0, 1, false));
        assert_eq!(row(&c, "deep/new.txt"), ("new".into(), 2, 0, false));
        assert!(row(&c, "pic.bin").3);
        let all = list(&g, true).unwrap();
        assert_eq!(row(&all, "b.txt"), ("added".into(), 1, 0, false));

        let d = diff(&g, "moved é.txt", Some("a.txt"), false).unwrap();
        assert!(d.contains("rename from a.txt") && d.contains("-six\n+seven"));
        let d = diff(&g, "deep/new.txt", None, false).unwrap();
        assert!(d.contains("@@ -0,0 +1,2 @@\n+x\n+y\n"));
        // Nothing outside what git lists can be read.
        assert_eq!(diff(&g, ".git/config", None, false).unwrap(), "");
        std::fs::remove_dir_all(&g.cwd).unwrap();
    }

    #[test]
    fn before_the_first_commit_and_without_git() {
        let g = repo("first");
        put(&g, "a.txt", "one\n");
        g.run(&["add", "-A"]).unwrap();
        let c = list(&g, false).unwrap();
        assert_eq!(c.files[0].what, "added");
        assert!(c.git && c.base.is_none());
        let none = Git {
            cwd: std::env::temp_dir(),
            backend: Backend::Native,
        };
        if none.text(&["rev-parse", "--is-inside-work-tree"]).is_err() {
            assert!(!list(&none, false).unwrap().git);
        }
        std::fs::remove_dir_all(&g.cwd).unwrap();
    }
}
