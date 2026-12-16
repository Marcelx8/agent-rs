//! The environment agent-rs gives the CLIs it starts.
//!
//! The app may itself be started from a shell that Claude Code, an IDE or a
//! hosted runner opened. Those shells carry variables that describe *that*
//! session (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, a token file descriptor,
//! a remote-session id, ...). A `claude` started with them believes it is a
//! child of that session: it can skip project hooks, pick the wrong login or
//! fail to authenticate. So every CLI we start gets those variables removed,
//! and runs exactly as it would from a fresh terminal.
//!
//! Separately, `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` override the
//! saved `/login`. When "use my /login" is on (the default) they are removed
//! for Claude Code too, so every session uses the account `claude auth login`
//! saved.

use crate::agent::Agent;
use std::sync::atomic::{AtomicBool, Ordering};

static LOGIN_ONLY: AtomicBool = AtomicBool::new(true);

/// Use only the saved `/login` for Claude Code (ignore token variables).
pub fn set_login_only(on: bool) {
    LOGIN_ONLY.store(on, Ordering::Relaxed);
}

pub fn login_only() -> bool {
    LOGIN_ONLY.load(Ordering::Relaxed)
}

/// Variables that describe the Claude Code session that launched us, never
/// the user's own configuration.
const SESSION_VARS: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_PID",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_VERSION",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
    "CLAUDE_CODE_ACCOUNT_UUID",
    "CLAUDE_CODE_ORGANIZATION_UUID",
    "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
    "CLAUDE_CODE_WEBSOCKET_AUTH_FILE_DESCRIPTOR",
    "CLAUDE_AFTER_LAST_COMPACT",
];

const SESSION_PREFIXES: &[&str] = &[
    "CLAUDE_CODE_SESSION",
    "CLAUDE_CODE_CHILD",
    "CLAUDE_CODE_REMOTE",
    "CLAUDE_CODE_MESSAGING",
    "CLAUDE_CODE_MCP_SERVE",
    "CLAUDE_CODE_COORDINATOR",
    "CLAUDE_CODE_TERMINAL_MCP",
    "CLAUDE_CODE_CONTAINER",
    "CLAUDE_CODE_CCR",
    "CLAUDE_CODE_HOST_",
    "CLAUDE_CODE_IDE",
    "CLAUDE_AGENT_SDK_",
];

/// Variables that replace the saved `/login`.
pub const TOKEN_VARS: &[&str] = &["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];

fn is_session_var(name: &str) -> bool {
    SESSION_VARS.contains(&name) || SESSION_PREFIXES.iter().any(|p| name.starts_with(p))
}

/// Which of `names` to remove before starting `agent`.
pub fn removals_from<'a>(
    agent: Agent,
    login_only: bool,
    names: impl IntoIterator<Item = &'a str>,
) -> Vec<String> {
    names
        .into_iter()
        .filter(|n| {
            is_session_var(n) || (agent == Agent::Claude && login_only && TOKEN_VARS.contains(n))
        })
        .map(String::from)
        .collect()
}

/// Which variables of this process to remove before starting `agent`.
pub fn removals(agent: Agent) -> Vec<String> {
    let names: Vec<String> = std::env::vars_os()
        .filter_map(|(k, _)| k.into_string().ok())
        .collect();
    removals_from(agent, login_only(), names.iter().map(String::as_str))
}

/// Token variables set in this process that override the saved login.
pub fn token_vars_present() -> Vec<String> {
    TOKEN_VARS
        .iter()
        .filter(|k| std::env::var_os(k).is_some_and(|v| !v.is_empty()))
        .map(|k| k.to_string())
        .collect()
}

/// Remove the variables from a tokio command, and give it the PATH the
/// CLIs are found on (see [`crate::path`]).
pub fn apply(cmd: &mut tokio::process::Command, agent: Agent) {
    for k in removals(agent) {
        cmd.env_remove(k);
    }
    if let Some(p) = crate::path::search_path() {
        cmd.env("PATH", p);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_session_vars_and_keeps_user_config() {
        let names = [
            "CLAUDECODE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_CODE_SESSION_ID",
            "CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE",
            "CLAUDE_CODE_GIT_BASH_PATH",
            "CLAUDE_CODE_USE_BEDROCK",
            "CLAUDE_CONFIG_DIR",
            "CLAUDE_CODE_OAUTH_TOKEN",
            "ANTHROPIC_API_KEY",
            "PATH",
        ];
        let r = removals_from(Agent::Claude, true, names);
        assert!(r.contains(&"CLAUDECODE".to_string()));
        assert!(r.contains(&"CLAUDE_CODE_ENTRYPOINT".to_string()));
        assert!(r.contains(&"CLAUDE_CODE_SESSION_ID".to_string()));
        assert!(r.contains(&"CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE".to_string()));
        assert!(r.contains(&"CLAUDE_CODE_OAUTH_TOKEN".to_string()));
        assert!(r.contains(&"ANTHROPIC_API_KEY".to_string()));
        for keep in [
            "CLAUDE_CODE_GIT_BASH_PATH",
            "CLAUDE_CODE_USE_BEDROCK",
            "CLAUDE_CONFIG_DIR",
            "PATH",
        ] {
            assert!(!r.contains(&keep.to_string()), "{keep}");
        }
        // Token variables stay when the user wants them, and for other agents.
        assert!(!removals_from(Agent::Claude, false, names).contains(&"ANTHROPIC_API_KEY".into()));
        assert!(!removals_from(Agent::Codex, true, names).contains(&"ANTHROPIC_API_KEY".into()));
    }
}
