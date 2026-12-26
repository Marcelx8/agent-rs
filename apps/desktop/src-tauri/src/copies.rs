//! A copy of the project for a session of its own, so sessions that work at
//! the same time don't write over each other. Each copy is a git worktree of
//! the folder as it is right now, unsaved commits and new files included.
//! What a session changes comes back into the folder as plain changes to
//! files: the user's branch, their staged files and their history are never
//! touched.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use agent_cc::launch::Backend;
use serde::{Deserialize, Serialize};

use crate::changes::Git;

/// New files git doesn't ignore are part of a copy. Past this it's a folder
/// of data, and copying it for every session would fill the disk.
const MAX_NEW_BYTES: u64 = 500 * 1024 * 1024;
const MAX_NEW_FILES: usize = 20_000;

/// One at a time: two looks at the same folder would trip over each other.
static BUSY: Mutex<()> = Mutex::new(());

/// Where one session's copy is and how it stands to the folder.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Tree {
    /// The copy, and the place in it that matches the run's folder.
    pub dir: PathBuf,
    pub cwd: PathBuf,
    /// The last state the copy and the folder had in common.
    pub base: String,
    /// Its work is in the folder.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub brought: bool,
    /// Why its work couldn't go into the folder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trouble: Option<String>,
    /// The files with both versions in them, for the session to sort out.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub clash: Vec<String>,
    /// The session is sorting them out now.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub sorting: bool,
    /// The copy was removed by the user.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub gone: bool,
}

/// Why work didn't come back.
#[derive(Debug, PartialEq)]
pub enum No {
    /// The same places changed in the folder too.
    Clash(Vec<String>),
    Other(String),
}

impl From<String> for No {
    fn from(s: String) -> No {
        No::Other(s)
    }
}

fn git(cwd: &Path) -> Git {
    Git {
        cwd: cwd.to_path_buf(),
        backend: Backend::Native,
    }
}

/// The top of the project and where the folder is in it, like `apps/web/`.
fn top(folder: &Path) -> Result<(PathBuf, String), String> {
    let g = git(folder);
    match g.text(&["rev-parse", "--is-inside-work-tree"]) {
        Ok(s) if s == "true" => {}
        Err(e) if e.starts_with("git isn't") => return Err(e),
        _ => return Err("This folder isn't in git.".into()),
    }
    Ok((
        PathBuf::from(g.text(&["rev-parse", "--show-toplevel"])?),
        g.text(&["rev-parse", "--show-prefix"])?,
    ))
}

/// A list of staged files of our own, away from the user's.
struct Index(PathBuf);

impl Index {
    fn like(g: &Git) -> Result<Index, String> {
        static N: AtomicU64 = AtomicU64::new(0);
        let name = format!(
            "agent-rs-index-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        );
        let own = Index(std::env::temp_dir().join(name));
        let theirs = g.text(&["rev-parse", "--git-path", "index"])?;
        // Knowing which files are unchanged saves reading them all.
        let theirs = g.cwd.join(theirs);
        match std::fs::copy(&theirs, &own.0) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(own),
            Err(e) => return Err(format!("Couldn't read what git knows: {e}")),
            Ok(_) => {}
        }
        // Git looks again at files saved in the same second as its list. With
        // a newer time on the copy it would miss those.
        let time = std::fs::metadata(&theirs).and_then(|m| m.modified());
        time.and_then(|t| {
            std::fs::File::options()
                .write(true)
                .open(&own.0)?
                .set_modified(t)
        })
        .map_err(|e| format!("Couldn't read what git knows: {e}"))?;
        Ok(own)
    }
}

impl Drop for Index {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let _ = std::fs::remove_file(self.0.with_extension("lock"));
    }
}

fn text(g: &Git, args: &[&str], index: Option<&Index>) -> Result<String, String> {
    let out = g.out(args, index.map(|i| i.0.as_path()))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// A folder's files as they are now, kept as a commit nobody sees.
struct Snap {
    commit: String,
    tree: String,
    index: Index,
}

fn snap(root: &Path) -> Result<Snap, String> {
    let g = git(root);
    let index = Index::like(&g)?;
    // Git's line ending settings hold for a copy too; only its refusal to
    // take a file with the other kind is off, since nothing is committed.
    text(&g, &["-c", "core.safecrlf=false", "add", "-A"], Some(&index))?;
    let tree = text(&g, &["write-tree"], Some(&index))?;
    let head = g
        .text(&["rev-parse", "--verify", "--quiet", "HEAD"])
        .unwrap_or_default();
    let mut args = vec![
        "-c",
        concat!("user.name=", env!("APP_NAME")),
        "-c",
        "user.email=copy@localhost",
        "commit-tree",
        &tree,
        "-m",
        "The project as it was when this copy was made",
    ];
    if !head.is_empty() {
        args.extend(["-p", &head]);
    }
    let commit = g.text(&args)?;
    Ok(Snap {
        commit,
        tree,
        index,
    })
}

fn tree_of(g: &Git, commit: &str) -> Result<String, String> {
    g.text(&[
        "rev-parse",
        "--verify",
        "--quiet",
        &format!("{commit}^{{tree}}"),
    ])
    .map_err(|_| {
        "The start of this copy isn't in git any more, so its work can't be joined by itself."
            .to_string()
    })
}

/// Change a folder's files from one state to the next. Git refuses, and
/// changes nothing, when a file isn't what it was in `now`.
fn switch(root: &Path, now: &Snap, to: &str) -> Result<(), String> {
    text(
        &git(root),
        &["read-tree", "-m", "-u", &now.tree, to],
        Some(&now.index),
    )
    .map(|_| ())
}

/// Make the copy start from this commit, with its files left as they are.
fn start_from(tree: &mut Tree, commit: &str) -> Result<(), String> {
    let g = git(&tree.dir);
    // Off any branch the session made: that stays where it was.
    g.run(&["update-ref", "--no-deref", "HEAD", commit])?;
    g.run(&["read-tree", commit])?;
    let _ = g.out(&["update-index", "-q", "--refresh"], None);
    tree.base = commit.into();
    Ok(())
}

/// Say why a folder can't have copies, or nothing.
fn too_much(root: &Path) -> Result<(), String> {
    let g = git(root);
    let out = g.run(&["ls-files", "-z", "--others", "--exclude-standard"])?;
    let (mut files, mut bytes) = (0, 0);
    for f in out.split(|b| *b == 0).filter(|f| !f.is_empty()) {
        files += 1;
        bytes += std::fs::symlink_metadata(root.join(String::from_utf8_lossy(f).as_ref()))
            .map_or(0, |m| m.len());
        if files > MAX_NEW_FILES || bytes > MAX_NEW_BYTES {
            return Err("This project has a lot of files that git doesn't know or ignore. Add them to .gitignore to get copies.".into());
        }
    }
    Ok(())
}

/// Files git ignores that a copy needs: its .env files, what
/// `.worktreeinclude` names, as in Claude Code, and what the user allowed Claude to do in this project.
fn carry(from: &Path, to: &Path, prefix: &str) {
    let mut files: Vec<PathBuf> = vec![".claude/settings.local.json".into()];
    // A server without its .env doesn't start. Only next to the project's
    // top and the run's folder: nothing looks through node_modules here.
    for d in ["", prefix] {
        for e in std::fs::read_dir(from.join(d))
            .into_iter()
            .flatten()
            .flatten()
        {
            let name = e.file_name();
            if name == ".env" || name.to_string_lossy().starts_with(".env.") {
                files.push(Path::new(d).join(name));
            }
        }
    }
    if from.join(".worktreeinclude").is_file() {
        let g = git(from);
        if let Ok(out) = g.run(&[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-from=.worktreeinclude",
        ]) {
            let named = out.split(|b| *b == 0).filter(|f| !f.is_empty());
            files.extend(
                named
                    .take(MAX_NEW_FILES)
                    .map(|f| PathBuf::from(String::from_utf8_lossy(f).as_ref())),
            );
        }
    }
    for f in files {
        let (a, b) = (from.join(&f), to.join(&f));
        if a.is_file() && !b.exists() {
            let _ = b.parent().map(std::fs::create_dir_all);
            let _ = std::fs::copy(a, b);
        }
    }
}

/// Make a copy of the project the folder is in.
pub fn make(folder: &Path, dir: PathBuf) -> Result<Tree, String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let (root, prefix) = top(folder)?;
    too_much(&root)?;
    let s = snap(&root)?;
    if let Some(p) = dir.parent() {
        std::fs::create_dir_all(p)
            .map_err(|e| format!("Couldn't make a copy of the project: {e}"))?;
    }
    let none = dir.with_extension("no-hooks");
    let hooks = format!("core.hooksPath={}", none.display());
    let at = dir.to_string_lossy();
    git(&root)
        // The project's own scripts for a checkout aren't meant for this one.
        .run(&[
            "-c",
            &hooks,
            "-c",
            "core.longpaths=true",
            "worktree",
            "add",
            "--quiet",
            "--detach",
            &at,
            &s.commit,
        ])
        .map_err(|e| format!("Couldn't make a copy of the project: {e}"))?;
    let cwd = if prefix.is_empty() {
        dir.clone()
    } else {
        dir.join(prefix.trim_end_matches('/'))
    };
    let _ = std::fs::create_dir_all(&cwd);
    carry(&root, &dir, &prefix);
    Ok(Tree {
        dir,
        cwd,
        base: s.commit,
        ..Tree::default()
    })
}

/// The two versions as one: its tree, and the files where they clash.
fn join(g: &Git, base: &str, ours: &str, theirs: &str) -> Result<(String, Vec<String>), String> {
    let merge = format!("--merge-base={base}");
    let out = g.out(
        &[
            "merge-tree",
            "--write-tree",
            "-z",
            "--name-only",
            &merge,
            ours,
            theirs,
        ],
        None,
    )?;
    match out.status.code() {
        Some(0 | 1) => {
            let all = String::from_utf8_lossy(&out.stdout);
            let mut parts = all.split('\0');
            let tree = parts.next().unwrap_or("").trim().to_string();
            let clash = if out.status.success() { Vec::new() } else { parts.take_while(|p| !p.is_empty()).map(String::from).collect() };
            Ok((tree, clash))
        }
        _ if String::from_utf8_lossy(&out.stderr).contains("usage:") => {
            Err("The project changed meanwhile, and joining the two needs git 2.40 or newer. Update git, then try again.".into())
        }
        _ => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
    }
}

/// Does this file still hold both versions?
fn both(file: &Path) -> bool {
    std::fs::read(file).is_ok_and(|b| {
        let lines = || b.split(|c| *c == b'\n');
        lines().any(|l| l.starts_with(b"<<<<<<< ")) && lines().any(|l| l.starts_with(b">>>>>>> "))
    })
}

/// Bring what the copy's session changed into the folder. Gives how many
/// files that changed there. All of it or nothing.
pub fn bring(folder: &Path, tree: &mut Tree) -> Result<usize, No> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    if tree.gone || !tree.dir.is_dir() {
        return Err(No::Other(
            "Its copy of the project isn't there any more.".into(),
        ));
    }
    let left: Vec<String> = tree
        .clash
        .iter()
        .filter(|f| both(&tree.dir.join(f)))
        .cloned()
        .collect();
    if !left.is_empty() {
        return Err(No::Other(format!(
            "Both versions are still in {}.",
            few(&left)
        )));
    }
    let (root, _) = top(folder)?;
    let g = git(&root);
    // Someone may save a file between the look and the change. Look again then.
    for again in [true, false] {
        let (theirs, ours) = (snap(&tree.dir)?, snap(&root)?);
        let base = tree_of(&g, &tree.base)?;
        let (to, clash) = if theirs.tree == base {
            (ours.tree.clone(), Vec::new())
        } else if ours.tree == base {
            (theirs.tree.clone(), Vec::new())
        } else {
            join(&g, &tree.base, &ours.commit, &theirs.commit)?
        };
        if !clash.is_empty() {
            return Err(No::Clash(clash));
        }
        let mut changed = 0;
        if to != ours.tree {
            changed = g
                .run(&["diff", "--name-only", "-z", &ours.tree, &to])?
                .iter()
                .filter(|b| **b == 0)
                .count();
            match switch(&root, &ours, &to) {
                Err(_) if again => continue,
                r => r?,
            }
        }
        // The folder now has all of the copy's work.
        tree.base = theirs.commit;
        tree.brought = true;
        tree.trouble = None;
        tree.clash.clear();
        // Kept from git's own cleaning for as long as the copy is there.
        let _ = git(&tree.dir).run(&["update-ref", "refs/worktree/start", &tree.base]);
        return Ok(changed);
    }
    unreachable!()
}

/// Before a session goes on in its copy: give it what happened in the folder
/// since. Only when all its own work is there already.
pub fn refresh(folder: &Path, tree: &mut Tree) -> Result<(), String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let (root, _) = top(folder)?;
    let now = snap(&tree.dir)?;
    if now.tree != tree_of(&git(&root), &tree.base)? {
        return Ok(());
    }
    let to = snap(&root)?;
    if to.tree != now.tree {
        switch(&tree.dir, &now, &to.tree)?;
    }
    start_from(tree, &to.commit)
}

/// Put both versions in the copy, marked where they clash, for its session to
/// sort out. The folder stays as it is. Gives the commits of both.
pub fn mix(folder: &Path, tree: &mut Tree) -> Result<(String, String), String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let (root, _) = top(folder)?;
    let (theirs, ours) = (snap(&tree.dir)?, snap(&root)?);
    let (to, clash) = join(&git(&root), &tree.base, &ours.commit, &theirs.commit)?;
    // Asked again before it was done: what's left from last time still counts.
    let left = tree
        .clash
        .iter()
        .filter(|f| !clash.contains(f) && both(&tree.dir.join(f)));
    let left: Vec<String> = left.cloned().collect();
    switch(&tree.dir, &theirs, &to)?;
    start_from(tree, &ours.commit)?;
    tree.clash = [clash, left].concat();
    Ok((ours.commit, theirs.commit))
}

/// Take a copy away. Its commits stay in git for a while; its files don't.
pub fn remove(folder: &Path, tree: &Tree, within: &Path) -> Result<(), String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    // Whatever a run's file says, nothing outside the app's own place goes.
    if !tree.dir.starts_with(within)
        || tree.dir == within
        || tree.dir.components().any(|c| c.as_os_str() == "..")
    {
        return Err("That isn't one of the app's copies.".into());
    }
    let root = top(folder).map(|(r, _)| r);
    if let Ok(root) = &root {
        let at = tree.dir.to_string_lossy();
        let _ = git(root).run(&[
            "-c",
            "core.longpaths=true",
            "worktree",
            "remove",
            "--force",
            "--force",
            &at,
        ]);
    }
    if tree.dir.exists() {
        std::fs::remove_dir_all(&tree.dir).map_err(|e| {
            format!(
                "Couldn't remove {}: {e}. Something may still be running in it.",
                tree.dir.display()
            )
        })?;
    }
    if let Ok(root) = &root {
        let _ = git(root).run(&["worktree", "prune"]);
    }
    Ok(())
}

/// How much room a copy takes on the disk.
pub fn size(dir: &Path) -> u64 {
    let mut all = 0;
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            match e.file_type() {
                Ok(t) if t.is_dir() => todo.push(e.path()),
                Ok(t) if t.is_file() => all += e.metadata().map_or(0, |m| m.len()),
                _ => {}
            }
        }
    }
    all
}

/// "a.ts, b.ts and 3 more"
pub fn few(files: &[String]) -> String {
    match files {
        [] => String::new(),
        [one] => one.clone(),
        [a, b] => format!("{a} and {b}"),
        [a, b, rest @ ..] => format!("{a}, {b} and {} more", rest.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, name: &str, text: &str) {
        let f = root.join(name);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, text).unwrap();
    }
    fn read(root: &Path, name: &str) -> String {
        // Git for Windows writes files with its own line endings.
        std::fs::read_to_string(root.join(name)).map_or("-".into(), |t| t.replace("\r\n", "\n"))
    }
    fn run(root: &Path, args: &[&str]) -> String {
        let mut all = vec!["-c", "user.name=T", "-c", "user.email=t@localhost"];
        all.extend(args);
        git(root).text(&all).unwrap()
    }

    /// A project with a commit, something staged, something not, a new file
    /// and an ignored one.
    fn project() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("my project");
        write(&root, "a.txt", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n");
        write(&root, "web/page.html", "<p>old</p>\n");
        write(&root, "gone.txt", "bye\n");
        write(&root, ".gitignore", "node_modules\n.env\n");
        run(&root, &["init", "-q", "-b", "main"]);
        run(&root, &["add", "-A"]);
        run(&root, &["commit", "-qm", "first"]);
        write(&root, "staged.txt", "staged\n");
        run(&root, &["add", "staged.txt"]);
        write(&root, "web/page.html", "<p>mine, not committed</p>\n");
        write(&root, "new ünï.txt", "new\n");
        write(&root, ".env", "KEY=1\n");
        write(&root, "node_modules/x.js", "x\n");
        let within = t.path().join("wt");
        (t, root, within)
    }

    #[test]
    fn a_copy_has_everything_and_leaves_the_project_alone() {
        let (_t, root, within) = project();
        write(&root, ".worktreeinclude", ".env\n");
        let before = (
            run(&root, &["status", "--porcelain"]),
            run(&root, &["rev-parse", "HEAD"]),
            run(&root, &["log", "--all", "--oneline"]),
        );
        let tree = make(&root, within.join("r1-1a")).unwrap();
        assert_eq!(
            read(&tree.dir, "web/page.html"),
            "<p>mine, not committed</p>\n"
        );
        assert_eq!(read(&tree.dir, "new ünï.txt"), "new\n");
        assert_eq!(read(&tree.dir, "staged.txt"), "staged\n");
        assert_eq!(
            read(&tree.dir, ".env"),
            "KEY=1\n",
            "named in .worktreeinclude"
        );
        assert!(!tree.dir.join("node_modules").exists());
        assert_eq!(
            run(&tree.dir, &["status", "--porcelain"]),
            "",
            "its changes are its own from here"
        );
        assert_eq!(
            before,
            (
                run(&root, &["status", "--porcelain"]),
                run(&root, &["rev-parse", "HEAD"]),
                run(&root, &["log", "--branches", "--oneline"])
            )
        );
        remove(&root, &tree, &within).unwrap();
        assert!(!tree.dir.exists());
        assert_eq!(run(&root, &["worktree", "list"]).lines().count(), 1);
    }

    #[test]
    fn work_comes_back_as_changes_to_files() {
        let (_t, root, within) = project();
        let mut tree = make(&root, within.join("a")).unwrap();
        write(
            &tree.dir,
            "a.txt",
            "ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n",
        );
        write(&tree.dir, "src/deep/new.rs", "fn main() {}\n");
        std::fs::write(tree.dir.join("pic.png"), [0u8, 159, 146, 150]).unwrap();
        std::fs::remove_file(tree.dir.join("gone.txt")).unwrap();
        // It may commit, whatever it was told.
        run(&tree.dir, &["add", "a.txt"]);
        run(&tree.dir, &["commit", "-qm", "own"]);
        let head = run(&root, &["rev-parse", "HEAD"]);
        assert_eq!(bring(&root, &mut tree), Ok(4));
        assert!(tree.brought);
        assert!(read(&root, "a.txt").starts_with("ONE"));
        assert_eq!(
            std::fs::read(root.join("pic.png")).unwrap(),
            [0u8, 159, 146, 150]
        );
        assert!(!root.join("gone.txt").exists() && root.join("src/deep/new.rs").exists());
        assert_eq!(run(&root, &["rev-parse", "HEAD"]), head);
        assert_eq!(
            run(&root, &["diff", "--cached", "--name-only"]),
            "staged.txt",
            "what was staged still is, and nothing else"
        );
        // Twice does nothing more.
        assert_eq!(bring(&root, &mut tree), Ok(0));
    }

    #[test]
    fn windows_line_endings_are_not_changes() {
        let (_t, root, within) = project();
        run(&root, &["config", "core.autocrlf", "true"]);
        run(&root, &["config", "core.safecrlf", "true"]);
        write(&root, "crlf.txt", "one\r\ntwo\r\n");
        let mut a = make(&root, within.join("a")).unwrap();
        let mut b = make(&root, within.join("b")).unwrap();
        assert_eq!(run(&a.dir, &["status", "--porcelain"]), "");
        // One tool saves with Windows endings, the other without.
        write(&a.dir, "a.txt", "ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n");
        let all = "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nSEVEN\r\n";
        write(&b.dir, "a.txt", all);
        assert_eq!(bring(&root, &mut a), Ok(1));
        assert_eq!(bring(&root, &mut b), Ok(1));
        assert_eq!(read(&root, "a.txt"), "ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n");
        let diff = run(&root, &["diff", "--numstat", "a.txt"]);
        assert_eq!(diff, "2\t2\ta.txt", "only the lines that changed");
    }

    #[test]
    fn two_copies_join_and_a_clash_changes_nothing() {
        let (_t, root, within) = project();
        let mut a = make(&root, within.join("a")).unwrap();
        let mut b = make(&root, within.join("b")).unwrap();
        write(&a.dir, "a.txt", "ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n");
        write(&b.dir, "a.txt", "one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n");
        write(&b.dir, "b.txt", "b\n");
        assert_eq!(bring(&root, &mut a), Ok(1));
        assert_eq!(bring(&root, &mut b), Ok(2));
        assert_eq!(
            read(&root, "a.txt"),
            "ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n"
        );

        let mut c = make(&root, within.join("c")).unwrap();
        write(&c.dir, "a.txt", "ONE\ntwo\nthree\nC\nfive\nsix\nSEVEN\n");
        write(&c.dir, "c.txt", "c\n");
        write(&root, "a.txt", "ONE\ntwo\nthree\nU\nfive\nsix\nSEVEN\n");
        let before = run(&root, &["status", "--porcelain"]);
        assert_eq!(bring(&root, &mut c), Err(No::Clash(vec!["a.txt".into()])));
        assert_eq!(run(&root, &["status", "--porcelain"]), before);
        assert!(!root.join("c.txt").exists() && !c.brought);

        // Its session gets both and sorts it out.
        mix(&root, &mut c).unwrap();
        assert_eq!(c.clash, ["a.txt"]);
        assert!(both(&c.dir.join("a.txt")));
        assert_eq!(
            bring(&root, &mut c),
            Err(No::Other("Both versions are still in a.txt.".into()))
        );
        write(
            &c.dir,
            "a.txt",
            "ONE\ntwo\nthree\nU and C\nfive\nsix\nSEVEN\n",
        );
        assert_eq!(bring(&root, &mut c), Ok(2));
        assert!(read(&root, "a.txt").contains("U and C") && root.join("c.txt").exists());
    }

    #[test]
    fn a_session_that_goes_on_sees_what_happened_since() {
        let (_t, root, within) = project();
        let mut a = make(&root, within.join("a")).unwrap();
        write(&a.dir, "mine.txt", "1\n");
        // Not brought yet: nothing may get lost.
        write(&root, "a.txt", "changed\n");
        refresh(&root, &mut a).unwrap();
        assert!(a.dir.join("mine.txt").exists() && read(&a.dir, "a.txt").starts_with("one"));
        bring(&root, &mut a).unwrap();
        write(&root, "later.txt", "later\n");
        refresh(&root, &mut a).unwrap();
        assert_eq!(
            (
                read(&a.dir, "a.txt"),
                read(&a.dir, "later.txt"),
                read(&a.dir, "mine.txt")
            ),
            ("changed\n".into(), "later\n".into(), "1\n".into())
        );
        assert_eq!(run(&a.dir, &["status", "--porcelain"]), "");
        write(&a.dir, "mine.txt", "2\n");
        assert_eq!(bring(&root, &mut a), Ok(1));
        assert_eq!(read(&root, "mine.txt"), "2\n");
    }

    #[test]
    fn a_folder_inside_a_project_and_one_without_git() {
        let (t, root, within) = project();
        let tree = make(&root.join("web"), within.join("a")).unwrap();
        assert_eq!(tree.cwd, tree.dir.join("web"));
        assert_eq!(read(&tree.cwd, "page.html"), "<p>mine, not committed</p>\n");
        let plain = t.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(
            make(&plain, within.join("b")),
            Err("This folder isn't in git.".into())
        );
        // A project without its first commit works too.
        run(&plain, &["init", "-q"]);
        write(&plain, "x.txt", "x\n");
        let mut x = make(&plain, within.join("c")).unwrap();
        write(&x.dir, "x.txt", "y\n");
        assert_eq!(bring(&plain, &mut x), Ok(1));
        assert_eq!(read(&plain, "x.txt"), "y\n");
    }

    #[test]
    fn only_the_apps_own_copies_can_be_removed() {
        let (_t, root, within) = project();
        for dir in [root.clone(), within.clone(), within.join("../my project")] {
            let t = Tree {
                dir,
                ..Tree::default()
            };
            assert!(remove(&root, &t, &within).is_err());
        }
        assert!(root.join("a.txt").exists());
    }

    #[test]
    fn a_file_saved_at_the_wrong_moment_is_never_lost() {
        let (_t, root, within) = project();
        let a = make(&root, within.join("a")).unwrap();
        write(&a.dir, "a.txt", "theirs\n");
        let (ours, theirs) = (snap(&root).unwrap(), snap(&a.dir).unwrap());
        write(&root, "a.txt", "saved just now\n");
        assert!(switch(&root, &ours, &theirs.tree).is_err());
        assert_eq!(read(&root, "a.txt"), "saved just now\n");
    }
}
