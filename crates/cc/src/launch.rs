//! Build the command line that starts Claude Code.
//!
//! Two backends: the `claude` on this machine's PATH (Windows, macOS or Linux),
//! or `claude` inside WSL, started from Windows through `wsl.exe`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Where Claude Code runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Backend {
    /// `claude` on this machine. `program` overrides PATH lookup.
    #[default]
    Native,
    /// `claude` inside WSL. `distro` empty means the default distro.
    Wsl {
        #[serde(default)]
        distro: Option<String>,
    },
}

/// Optional overrides from the app's settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudePaths {
    /// Full path to `claude` (or `claude.exe` / `claude.cmd`) on this machine.
    #[serde(default)]
    pub native_program: Option<PathBuf>,
    /// Command to run inside WSL. Defaults to `claude`.
    #[serde(default)]
    pub wsl_command: Option<String>,
}

/// How the session talks to us.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// Headless stream-json; permission asks come to the host.
    Chat,
    /// The normal interactive terminal UI, for a PTY.
    Terminal,
}

/// Everything needed to start one session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSpec {
    pub backend: Backend,
    pub mode: Mode,
    /// Working folder. For WSL this may be a Windows path, a `\\wsl$\...`
    /// path or a Linux path.
    pub cwd: PathBuf,
    #[serde(default)]
    pub model: Option<String>,
    /// Continue this Claude Code session id.
    #[serde(default)]
    pub resume: Option<String>,
    /// Start a new session with this id (Terminal mode, so it can be resumed).
    #[serde(default)]
    pub session_id: Option<String>,
    /// Passed through as `--permission-mode` (Terminal mode only).
    #[serde(default)]
    pub permission_mode: Option<String>,
}

/// A ready-to-run command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// Working folder for the spawned process (None for WSL: it uses `--cd`).
    pub cwd: Option<PathBuf>,
}

#[derive(Debug, thiserror::Error)]
pub enum LaunchError {
    #[error(
        "couldn't find `claude` on PATH. Install Claude Code, or set its path in Settings ({0})"
    )]
    NotFound(String),
    #[error("couldn't find wsl.exe; is WSL installed?")]
    NoWsl,
    #[error("the folder {0} doesn't exist")]
    NoFolder(String),
}

/// The CLI flags for a mode, without the program.
pub fn claude_args(spec: &LaunchSpec) -> Vec<String> {
    let mut a: Vec<String> = Vec::new();
    match spec.mode {
        Mode::Chat => {
            a.extend(
                [
                    "-p",
                    "--input-format",
                    "stream-json",
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--include-partial-messages",
                    "--permission-prompt-tool",
                    "stdio",
                ]
                .map(String::from),
            );
        }
        Mode::Terminal => {
            if let Some(m) = &spec.permission_mode {
                a.push("--permission-mode".into());
                a.push(m.clone());
            }
        }
    }
    if let Some(m) = spec.model.as_deref().filter(|m| !m.is_empty()) {
        a.push("--model".into());
        a.push(m.to_string());
    }
    if let Some(id) = &spec.resume {
        a.push("--resume".into());
        a.push(id.clone());
    } else if let Some(id) = &spec.session_id {
        a.push("--session-id".into());
        a.push(id.clone());
    }
    a
}

/// Resolve the full command for a spec.
pub fn build(spec: &LaunchSpec, paths: &ClaudePaths) -> Result<Launch, LaunchError> {
    if matches!(spec.backend, Backend::Native) && !spec.cwd.is_dir() {
        return Err(LaunchError::NoFolder(spec.cwd.display().to_string()));
    }
    let mut launch = base(&spec.backend, paths, &spec.cwd)?;
    launch.args.extend(claude_args(spec));
    Ok(launch)
}

/// The command that starts `claude` with no flags yet, in `cwd`.
pub fn base(backend: &Backend, paths: &ClaudePaths, cwd: &Path) -> Result<Launch, LaunchError> {
    match backend {
        Backend::Native => {
            let program = match &paths.native_program {
                Some(p) => p.clone(),
                None => which::which("claude").map_err(|e| LaunchError::NotFound(e.to_string()))?,
            };
            let (program, args) = unwrap_script_shim(&program);
            Ok(Launch {
                program,
                args,
                cwd: Some(cwd.to_path_buf()),
            })
        }
        Backend::Wsl { distro } => {
            let wsl = which::which("wsl").map_err(|_| LaunchError::NoWsl)?;
            let cmd = paths.wsl_command.clone().unwrap_or_else(|| "claude".into());
            Ok(Launch {
                program: wsl,
                args: wsl_args(distro.as_deref(), cwd, &cmd, Vec::new()),
                cwd: None,
            })
        }
    }
}

/// `wsl.exe` arguments that start `claude` in a login shell (so ~/.local/bin
/// and the like are on PATH) in the right folder.
pub fn wsl_args(
    distro: Option<&str>,
    cwd: &Path,
    claude_cmd: &str,
    args: Vec<String>,
) -> Vec<String> {
    let mut a = Vec::new();
    if let Some(d) = distro.filter(|d| !d.is_empty()) {
        a.push("-d".into());
        a.push(d.to_string());
    }
    a.push("--cd".into());
    a.push(wsl_cd_path(cwd));
    // --exec: no default shell in between, so our quoting reaches bash as is.
    a.push("--exec".into());
    a.push("bash".into());
    a.push("-lc".into());
    // `$0` is the claude command, the rest are its flags. No string splicing.
    a.push(r#"exec "$0" "$@""#.into());
    a.push(claude_cmd.into());
    a.extend(args);
    a
}

/// `wsl --cd` takes Windows paths as they are, and treats a path that starts
/// with `/` as a Linux path. Turn `\\wsl$\Distro\home\me` and
/// `\\wsl.localhost\Distro\home\me` into `/home/me`.
pub fn wsl_cd_path(cwd: &Path) -> String {
    let s = cwd.to_string_lossy().to_string();
    let norm = s.replace('/', "\\");
    for prefix in [
        r"\\wsl$\",
        r"\\wsl.localhost\",
        r"\\?\UNC\wsl$\",
        r"\\?\UNC\wsl.localhost\",
    ] {
        if let Some(rest) = norm.strip_prefix(prefix) {
            // Drop the distro name.
            let after = rest.split_once('\\').map(|(_, r)| r).unwrap_or("");
            return format!("/{}", after.replace('\\', "/"));
        }
    }
    s
}

/// npm installs `claude` as a `.cmd` shim on Windows. Running a `.cmd` needs
/// `cmd.exe`, and killing `cmd.exe` leaves node running. Prefer starting the
/// package's `cli.js` with node directly; fall back to `cmd /c`.
fn unwrap_script_shim(program: &Path) -> (PathBuf, Vec<String>) {
    let ext = program
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "cmd" && ext != "bat" {
        return (program.to_path_buf(), Vec::new());
    }
    if let Some(dir) = program.parent() {
        let cli = dir
            .join("node_modules")
            .join("@anthropic-ai")
            .join("claude-code")
            .join("cli.js");
        if cli.is_file() {
            let node = dir.join("node.exe");
            let node = if node.is_file() {
                node
            } else {
                which::which("node").unwrap_or_else(|_| "node".into())
            };
            return (node, vec![cli.to_string_lossy().to_string()]);
        }
    }
    (
        "cmd.exe".into(),
        vec![
            "/d".into(),
            "/c".into(),
            program.to_string_lossy().to_string(),
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(mode: Mode) -> LaunchSpec {
        LaunchSpec {
            backend: Backend::Native,
            mode,
            cwd: ".".into(),
            model: None,
            resume: None,
            session_id: None,
            permission_mode: None,
        }
    }

    #[test]
    fn chat_mode_uses_stream_json_and_host_permissions() {
        let a = claude_args(&spec(Mode::Chat));
        let joined = a.join(" ");
        assert!(joined
            .starts_with("-p --input-format stream-json --output-format stream-json --verbose"));
        assert!(joined.contains("--permission-prompt-tool stdio"));
        assert!(!joined.contains("--resume"));
    }

    #[test]
    fn resume_wins_over_session_id() {
        let mut s = spec(Mode::Terminal);
        s.session_id = Some("new".into());
        assert_eq!(claude_args(&s), vec!["--session-id", "new"]);
        s.resume = Some("old".into());
        s.model = Some("opus".into());
        assert_eq!(claude_args(&s), vec!["--model", "opus", "--resume", "old"]);
    }

    #[test]
    fn wsl_paths_are_translated() {
        assert_eq!(
            wsl_cd_path(Path::new(r"\\wsl$\Ubuntu\home\marcel\code")),
            "/home/marcel/code"
        );
        assert_eq!(
            wsl_cd_path(Path::new(r"\\wsl.localhost\Ubuntu-24.04\home\m")),
            "/home/m"
        );
        assert_eq!(
            wsl_cd_path(Path::new(r"C:\Users\m\code")),
            r"C:\Users\m\code"
        );
        assert_eq!(wsl_cd_path(Path::new("/home/m")), "/home/m");
    }

    #[test]
    fn wsl_args_pass_flags_without_splicing() {
        let a = wsl_args(
            Some("Ubuntu"),
            Path::new("/home/m"),
            "claude",
            vec!["-p".into()],
        );
        assert_eq!(
            a,
            vec![
                "-d",
                "Ubuntu",
                "--cd",
                "/home/m",
                "--exec",
                "bash",
                "-lc",
                r#"exec "$0" "$@""#,
                "claude",
                "-p"
            ]
        );
    }
}
