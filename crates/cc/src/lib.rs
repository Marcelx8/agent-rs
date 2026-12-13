//! Drive the Claude Code CLI on this machine, on the user's own login.
//!
//! - [`launch`] builds the command line (native or WSL, chat or terminal mode).
//! - [`protocol`] reads and writes the stream-json wire format.
//! - [`session::ChatSession`] runs one headless session and streams its events.
//! - [`job`] makes child processes die with the app on Windows.

pub mod job;
pub mod launch;
pub mod protocol;
pub mod session;

pub use launch::{Backend, ClaudePaths, Launch, LaunchSpec, Mode};
pub use protocol::{Incoming, PermissionRequest, TurnResult};
pub use session::{ChatSession, SessionError, SessionEvent};

/// What `claude --version` says for a backend, or why it couldn't run.
pub async fn probe_version(backend: &Backend, paths: &ClaudePaths) -> Result<String, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| ".".into());
    let dir = match backend {
        Backend::Native => home,
        Backend::Wsl { .. } => "~".into(),
    };
    let launch = launch::base(backend, paths, &dir).map_err(|e| e.to_string())?;
    let mut cmd = tokio::process::Command::new(&launch.program);
    cmd.args(&launch.args).arg("--version").kill_on_drop(true);
    if let Some(d) = &launch.cwd {
        cmd.current_dir(d);
    }
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| "timed out".to_string())?
        .map_err(|e| format!("couldn't start {}: {e}", launch.program.display()))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() && !text.is_empty() {
        Ok(text)
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("exited with {}", out.status)
        } else {
            err
        })
    }
}
