//! Drive coding-agent CLIs on this machine, on the user's own logins.
//!
//! - [`agent`] knows each supported CLI: Claude Code, Codex and Gemini CLI.
//! - [`launch`] builds the command line (native or WSL, chat or terminal mode).
//! - [`protocol`] reads and writes the stream-json wire format.
//! - [`session::ChatSession`] runs one headless session and streams its events.
//! - [`job`] makes child processes die with the app on Windows.

pub mod agent;
pub mod job;
pub mod launch;
pub mod protocol;
pub mod session;

pub use agent::{Agent, AgentStatus, AuthState, ModelOption};
pub use launch::{Backend, ClaudePaths, Launch, LaunchSpec, Mode, ProgramPaths};
pub use protocol::{Incoming, PermissionRequest, TurnResult};
pub use session::{ChatSession, SessionError, SessionEvent};

fn home_dir() -> std::path::PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| ".".into())
}

/// What a short run of a CLI printed.
#[derive(Debug, Clone)]
pub struct Captured {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

async fn capture(launch: &Launch, extra: &[String], secs: u64) -> Result<Captured, String> {
    let mut cmd = tokio::process::Command::new(&launch.program);
    cmd.args(&launch.args)
        .args(extra)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    if let Some(d) = &launch.cwd {
        cmd.current_dir(d);
    }
    // Keep the CLIs from opening pagers or colouring output we parse.
    cmd.env("NO_COLOR", "1").env("TERM", "dumb");
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(secs), cmd.output())
        .await
        .map_err(|_| "timed out".to_string())?
        .map_err(|e| format!("couldn't start {}: {e}", launch.program.display()))?;
    Ok(Captured {
        success: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
    })
}

/// Run the agent's CLI with `args` in the home folder and capture its output.
pub async fn run_agent(
    agent: Agent,
    backend: &Backend,
    paths: &ProgramPaths,
    args: &[String],
    secs: u64,
) -> Result<Captured, String> {
    let dir = match backend {
        Backend::Native => home_dir(),
        Backend::Wsl { .. } => "~".into(),
    };
    let launch = launch::base(agent, backend, paths, &dir).map_err(|e| e.to_string())?;
    capture(&launch, args, secs).await
}

/// What `<agent> --version` says for a backend, or why it couldn't run.
pub async fn probe_version(
    agent: Agent,
    backend: &Backend,
    paths: &ProgramPaths,
) -> Result<String, String> {
    let out = run_agent(agent, backend, paths, &["--version".into()], 30).await?;
    let text = out.stdout.trim().to_string();
    if out.success && !text.is_empty() {
        Ok(text.lines().next().unwrap_or("").to_string())
    } else {
        let err = out.stderr.trim().to_string();
        Err(if err.is_empty() {
            "exited with an error".to_string()
        } else {
            err.lines().last().unwrap_or("").to_string()
        })
    }
}

/// Is the agent installed, and is it signed in? Never starts a sign-in.
pub async fn probe_status(agent: Agent, backend: &Backend, paths: &ProgramPaths) -> AgentStatus {
    let mut status = AgentStatus {
        agent,
        state: AuthState::Missing,
        version: None,
        account: None,
        detail: None,
    };
    match probe_version(agent, backend, paths).await {
        Ok(v) => status.version = Some(v),
        Err(e) => {
            status.detail = Some(e);
            return status;
        }
    }
    let (state, account) = match agent {
        Agent::Claude => {
            match run_agent(
                agent,
                backend,
                paths,
                &["auth".into(), "status".into(), "--json".into()],
                30,
            )
            .await
            {
                Ok(out) => agent::parse_claude_auth(&out.stdout),
                Err(e) => {
                    status.detail = Some(e);
                    (AuthState::Unknown, None)
                }
            }
        }
        Agent::Codex => {
            match run_agent(
                agent,
                backend,
                paths,
                &["login".into(), "status".into()],
                30,
            )
            .await
            {
                Ok(out) => {
                    agent::parse_codex_auth(out.success, &format!("{}\n{}", out.stdout, out.stderr))
                }
                Err(e) => {
                    status.detail = Some(e);
                    (AuthState::Unknown, None)
                }
            }
        }
        Agent::Gemini => match gemini_auth_facts(backend).await {
            Ok(text) => agent::parse_gemini_auth(&text),
            Err(e) => {
                status.detail = Some(e);
                (AuthState::Unknown, None)
            }
        },
    };
    status.state = state;
    status.account = account;
    status
}

/// Gemini CLI has no status command: look at its files and env directly.
async fn gemini_auth_facts(backend: &Backend) -> Result<String, String> {
    match backend {
        Backend::Native => {
            let mut out = String::new();
            let set = |k: &str| std::env::var(k).is_ok_and(|v| !v.is_empty());
            if set("GEMINI_API_KEY") || set("GOOGLE_API_KEY") {
                out.push_str("__APIKEY__\n");
            }
            if std::env::var("GOOGLE_GENAI_USE_VERTEXAI").is_ok_and(|v| v == "true") {
                out.push_str("__VERTEX__\n");
            }
            let dir = std::env::var_os("GEMINI_CLI_HOME")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(home_dir)
                .join(".gemini");
            if std::fs::metadata(dir.join("oauth_creds.json")).is_ok_and(|m| m.len() > 0) {
                out.push_str("__OAUTH__\n");
            }
            if let Ok(a) = std::fs::read_to_string(dir.join("google_accounts.json")) {
                out.push_str(&a);
            }
            Ok(out)
        }
        Backend::Wsl { distro } => {
            let wsl = which::which("wsl").map_err(|_| "couldn't find wsl.exe".to_string())?;
            let args = launch::wsl_args(
                distro.as_deref(),
                std::path::Path::new("~"),
                "sh",
                vec!["-c".into(), agent::GEMINI_AUTH_SCRIPT.into()],
            );
            let l = Launch {
                program: wsl,
                args,
                cwd: None,
            };
            Ok(capture(&l, &[], 30).await?.stdout)
        }
    }
}

/// The models the agent offers. Falls back to a short built-in list.
pub async fn list_models(
    agent: Agent,
    backend: &Backend,
    paths: &ProgramPaths,
) -> Vec<ModelOption> {
    let Some(args) = agent.list_models_args() else {
        return agent.fallback_models();
    };
    match run_agent(agent, backend, paths, &args, 30).await {
        Ok(out) if out.success => agent.parse_models(&out.stdout),
        _ => agent.fallback_models(),
    }
}
