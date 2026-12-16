//! The coding agents a task can run: Claude Code, OpenAI Codex CLI and
//! Gemini CLI. Each one runs on the user's own login for that CLI; agent-rs
//! never sees a password or an API key.
//!
//! Only Claude Code has a host permission protocol (stream-json with
//! `--permission-prompt-tool stdio`), so only Claude tasks can use Chat mode.
//! Codex and Gemini run in Terminal mode, where they ask for approval in their
//! own screen.

use serde::{Deserialize, Serialize};

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, Default,
)]
#[serde(rename_all = "snake_case")]
pub enum Agent {
    #[default]
    Claude,
    Codex,
    Gemini,
    /// A local model served by llama.cpp's `llama-server` (OpenAI-compatible
    /// HTTP). Chat only, no tools, no login.
    Local,
}

/// How a terminal session should start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Start<'a> {
    /// A fresh session. Claude and Gemini take the id we pick, so the task
    /// can resume exactly this session later. Codex picks its own.
    New(Option<&'a str>),
    /// Continue an earlier session. Codex has no id we can set up front, so
    /// it resumes the most recent session in the task's folder.
    Resume(&'a str),
}

/// A model the agent offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    /// What goes on the command line. Empty means the agent's own default.
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub hint: Option<String>,
}

impl ModelOption {
    fn new(id: &str, label: &str, hint: &str) -> Self {
        ModelOption {
            id: id.into(),
            label: label.into(),
            hint: (!hint.is_empty()).then(|| hint.into()),
        }
    }
}

impl Agent {
    pub const ALL: [Agent; 4] = [Agent::Claude, Agent::Codex, Agent::Gemini, Agent::Local];

    pub fn id(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
            Agent::Gemini => "gemini",
            Agent::Local => "local",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Agent::Claude => "Claude Code",
            Agent::Codex => "Codex",
            Agent::Gemini => "Gemini CLI",
            Agent::Local => "llama.cpp",
        }
    }

    /// The program name on PATH.
    pub fn command(self) -> &'static str {
        match self {
            Agent::Local => "llama-server",
            a => a.id(),
        }
    }

    /// Is it a CLI the app starts (not a server it talks to)?
    pub fn is_cli(self) -> bool {
        !matches!(self, Agent::Local)
    }

    /// Where npm puts the JavaScript entry point, relative to the folder that
    /// holds the `.cmd` shim on Windows.
    pub fn npm_entry(self) -> &'static [&'static str] {
        match self {
            Agent::Claude => &["node_modules", "@anthropic-ai", "claude-code", "cli.js"],
            Agent::Codex => &["node_modules", "@openai", "codex", "bin", "codex.js"],
            Agent::Gemini => &[
                "node_modules",
                "@google",
                "gemini-cli",
                "bundle",
                "gemini.js",
            ],
            Agent::Local => &[],
        }
    }

    /// Can a task use Chat mode (approvals in agent-rs)?
    pub fn supports_chat(self) -> bool {
        matches!(self, Agent::Claude | Agent::Local)
    }

    /// Does the agent take a session id we choose?
    pub fn takes_session_id(self) -> bool {
        matches!(self, Agent::Claude | Agent::Gemini)
    }

    fn model_flag(self) -> &'static str {
        match self {
            Agent::Claude => "--model",
            Agent::Codex | Agent::Gemini | Agent::Local => "-m",
        }
    }

    /// Flags for the agent's own interactive screen.
    pub fn terminal_args(self, model: Option<&str>, start: Start<'_>) -> Vec<String> {
        let mut a: Vec<String> = Vec::new();
        // Codex takes `resume` as a subcommand, before its options.
        if let (Agent::Codex, Start::Resume(_)) = (self, start) {
            a.push("resume".into());
            a.push("--last".into());
        }
        if let Some(m) = model.filter(|m| !m.trim().is_empty()) {
            a.push(self.model_flag().into());
            a.push(m.trim().into());
        }
        match (self, start) {
            (Agent::Codex, _) => {}
            (_, Start::Resume(id)) => {
                a.push("--resume".into());
                a.push(id.into());
            }
            (_, Start::New(Some(id))) => {
                a.push("--session-id".into());
                a.push(id.into());
            }
            (_, Start::New(None)) => {}
        }
        a
    }

    /// The agent's own sign-in, run in a terminal so its prompts and browser
    /// link show. Gemini has no login command: its first screen asks how to
    /// sign in.
    pub fn login_args(self, device_code: bool) -> Vec<String> {
        match self {
            Agent::Claude => vec!["auth".into(), "login".into()],
            Agent::Codex if device_code => vec!["login".into(), "--device-auth".into()],
            Agent::Codex => vec!["login".into()],
            Agent::Gemini | Agent::Local => Vec::new(),
        }
    }

    /// The agent's own sign-out, if it has one.
    pub fn logout_args(self) -> Option<Vec<String>> {
        match self {
            Agent::Claude => Some(vec!["auth".into(), "logout".into()]),
            Agent::Codex => Some(vec!["logout".into()]),
            Agent::Gemini | Agent::Local => None,
        }
    }

    /// Models to offer when the agent can't list its own.
    pub fn fallback_models(self) -> Vec<ModelOption> {
        let mut v = vec![ModelOption::new("", "Default", "The agent's own default")];
        match self {
            Agent::Claude => v.extend([
                ModelOption::new("fable", "Fable", "Latest Fable model"),
                ModelOption::new("opus", "Opus", "Latest Opus model"),
                ModelOption::new("sonnet", "Sonnet", "Latest Sonnet model"),
            ]),
            Agent::Codex | Agent::Local => {}
            Agent::Gemini => v.extend([
                ModelOption::new("auto", "Auto", "Gemini CLI picks per request"),
                ModelOption::new("gemini-2.5-pro", "gemini-2.5-pro", ""),
            ]),
        }
        v
    }

    /// The flags that make the agent print its model list, if it has one.
    pub fn list_models_args(self) -> Option<Vec<String>> {
        match self {
            Agent::Claude | Agent::Local => None,
            Agent::Codex => Some(vec!["debug".into(), "models".into()]),
            Agent::Gemini => Some(vec!["--list-models".into()]),
        }
    }

    /// Read the output of [`Agent::list_models_args`].
    pub fn parse_models(self, out: &str) -> Vec<ModelOption> {
        let mut v = vec![ModelOption::new("", "Default", "The agent's own default")];
        match self {
            Agent::Claude | Agent::Local => return self.fallback_models(),
            Agent::Codex => {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(out.trim()) else {
                    return self.fallback_models();
                };
                let models = json["models"].as_array().cloned().unwrap_or_default();
                for m in models {
                    if m["visibility"].as_str().is_some_and(|s| s != "list") {
                        continue;
                    }
                    let Some(slug) = m["slug"].as_str() else {
                        continue;
                    };
                    let label = m["display_name"].as_str().unwrap_or(slug);
                    let hint = m["description"].as_str().unwrap_or("");
                    v.push(ModelOption::new(slug, label, hint));
                }
            }
            Agent::Gemini => {
                // "gemini-2.5-pro (gemini-2.5-pro)" then indented details.
                let mut last: Option<usize> = None;
                for line in out.lines() {
                    if !line.starts_with(' ') {
                        if let Some((id, rest)) = line.trim().split_once(" (") {
                            if !id.is_empty() && !id.contains(' ') && rest.ends_with(')') {
                                let label = rest.trim_end_matches(')');
                                v.push(ModelOption::new(id, label, ""));
                                last = Some(v.len() - 1);
                                continue;
                            }
                        }
                        last = None;
                    } else if let (Some(i), Some(d)) =
                        (last, line.trim().strip_prefix("Description:"))
                    {
                        v[i].hint = Some(d.trim().to_string());
                    }
                }
            }
        }
        if v.len() == 1 {
            self.fallback_models()
        } else {
            v
        }
    }
}

/// Sign-in state of one agent, as the app shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthState {
    /// The CLI isn't installed, or couldn't be started.
    Missing,
    SignedOut,
    SignedIn,
    /// A login is saved, but Claude rejected it the last time it was used
    /// (expired or revoked token). Signing in again fixes it.
    Rejected,
    /// Installed, but we couldn't tell whether it's signed in.
    Unknown,
}

/// The result of actually using the login (a real request), not just
/// finding it on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginCheck {
    pub ok: bool,
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub agent: Agent,
    pub state: AuthState,
    #[serde(default)]
    pub version: Option<String>,
    /// Who it's signed in as, or how ("ChatGPT", "API key").
    #[serde(default)]
    pub account: Option<String>,
    /// Which credentials the CLI uses: the saved /login, or a variable.
    #[serde(default)]
    pub source: Option<String>,
    /// The last real use of the login, when there was one this run.
    #[serde(default)]
    pub checked: Option<LoginCheck>,
    /// Why it's missing or unknown.
    #[serde(default)]
    pub detail: Option<String>,
}

/// `claude auth status --json`, with where the credentials come from.
pub fn parse_claude_source(out: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(out.trim()).ok()?;
    if v["loggedIn"].as_bool() != Some(true) {
        return None;
    }
    let dir = v["configDirectory"].as_str();
    Some(match v["authMethod"].as_str().unwrap_or("") {
        "claude.ai" | "claudeai" | "oauth" => match dir {
            Some(d) => format!("Your /login, saved in {d}"),
            None => "Your /login".into(),
        },
        "oauth_token" => "CLAUDE_CODE_OAUTH_TOKEN from your environment".into(),
        "api_key" => match v["apiKeySource"].as_str() {
            Some("/login managed key") | None => "API key from your /login".into(),
            Some(src) if src.chars().all(|c| c.is_ascii_uppercase() || c == '_') => {
                format!("{src} from your environment")
            }
            Some(src) => format!("API key ({src})"),
        },
        other => other.replace(['_', '-'], " "),
    })
}

/// `claude auth status --json`.
pub fn parse_claude_auth(out: &str) -> (AuthState, Option<String>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(out.trim()) else {
        return (AuthState::Unknown, None);
    };
    match v["loggedIn"].as_bool() {
        Some(true) => {
            let who = [
                "email",
                "emailAddress",
                "accountEmail",
                "orgName",
                "organizationName",
            ]
            .iter()
            .find_map(|k| v[*k].as_str().or_else(|| v["account"][*k].as_str()))
            .map(String::from);
            let how = v["authMethod"].as_str().map(|m| match m {
                "claude.ai" | "claudeai" | "oauth" => "Claude subscription".to_string(),
                other => other.replace(['_', '-'], " "),
            });
            (AuthState::SignedIn, who.or(how))
        }
        Some(false) => (AuthState::SignedOut, None),
        None => (AuthState::Unknown, None),
    }
}

/// `codex login status`: exit code 0 and "Logged in using …" when signed in.
pub fn parse_codex_auth(success: bool, out: &str) -> (AuthState, Option<String>) {
    let text = out.trim();
    let lower = text.to_ascii_lowercase();
    if lower.contains("not logged in") {
        return (AuthState::SignedOut, None);
    }
    if success && lower.contains("logged in") {
        let how = text
            .lines()
            .find(|l| l.to_ascii_lowercase().contains("logged in"))
            .and_then(|l| l.split_once(" using "))
            .map(|(_, how)| how.trim().trim_end_matches('.').to_string());
        return (AuthState::SignedIn, how);
    }
    if success {
        (AuthState::Unknown, None)
    } else {
        (AuthState::SignedOut, None)
    }
}

/// Shell script that reports Gemini CLI's sign-in files and env, one marker
/// per line, then the accounts file. Runs in `sh`, so it works in WSL too.
pub const GEMINI_AUTH_SCRIPT: &str = r#"d="${GEMINI_CLI_HOME:-$HOME}/.gemini"
[ -n "$GEMINI_API_KEY" ] && echo __APIKEY__
[ -n "$GOOGLE_API_KEY" ] && echo __APIKEY__
[ "$GOOGLE_GENAI_USE_VERTEXAI" = "true" ] && echo __VERTEX__
[ -s "$d/oauth_creds.json" ] && echo __OAUTH__
cat "$d/google_accounts.json" 2>/dev/null
exit 0"#;

/// Read Gemini CLI's state from what [`GEMINI_AUTH_SCRIPT`] printed (or the
/// same facts gathered natively).
pub fn parse_gemini_auth(out: &str) -> (AuthState, Option<String>) {
    let has = |m: &str| out.lines().any(|l| l.trim() == m);
    let account = out
        .find('{')
        .and_then(|i| serde_json::from_str::<serde_json::Value>(out[i..].trim()).ok())
        .and_then(|v| v["active"].as_str().map(String::from))
        .filter(|s| !s.is_empty());
    if has("__OAUTH__") {
        return (
            AuthState::SignedIn,
            account.or(Some("Google account".into())),
        );
    }
    if has("__APIKEY__") {
        return (AuthState::SignedIn, Some("API key".into()));
    }
    if has("__VERTEX__") {
        return (AuthState::SignedIn, Some("Vertex AI".into()));
    }
    (AuthState::SignedOut, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_args_per_agent() {
        assert_eq!(
            Agent::Claude.terminal_args(Some("opus"), Start::New(Some("u1"))),
            vec!["--model", "opus", "--session-id", "u1"]
        );
        assert_eq!(
            Agent::Gemini.terminal_args(None, Start::Resume("u1")),
            vec!["--resume", "u1"]
        );
        assert_eq!(
            Agent::Codex.terminal_args(Some("gpt-x"), Start::Resume("ignored")),
            vec!["resume", "--last", "-m", "gpt-x"]
        );
        assert!(Agent::Codex
            .terminal_args(Some(" "), Start::New(Some("u1")))
            .is_empty());
    }

    #[test]
    fn claude_auth_status() {
        assert_eq!(
            parse_claude_source(r#"{"loggedIn":true,"authMethod":"oauth_token"}"#).as_deref(),
            Some("CLAUDE_CODE_OAUTH_TOKEN from your environment")
        );
        assert_eq!(
            parse_claude_source(r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"C:\\Users\\m\\.claude"}"#).as_deref(),
            Some("Your /login, saved in C:\\Users\\m\\.claude")
        );
        assert_eq!(
            parse_claude_source(
                r#"{"loggedIn":true,"authMethod":"api_key","apiKeySource":"ANTHROPIC_API_KEY"}"#
            )
            .as_deref(),
            Some("ANTHROPIC_API_KEY from your environment")
        );
        let (s, who) = parse_claude_auth(r#"{"loggedIn":false,"authMethod":"none"}"#);
        assert_eq!((s, who), (AuthState::SignedOut, None));
        let (s, who) =
            parse_claude_auth(r#"{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.c"}"#);
        assert_eq!(s, AuthState::SignedIn);
        assert_eq!(who.as_deref(), Some("a@b.c"));
        let (_, who) = parse_claude_auth(r#"{"loggedIn":true,"authMethod":"claude.ai"}"#);
        assert_eq!(who.as_deref(), Some("Claude subscription"));
        assert_eq!(parse_claude_auth("nope").0, AuthState::Unknown);
    }

    #[test]
    fn codex_auth_status() {
        assert_eq!(
            parse_codex_auth(false, "Not logged in\n").0,
            AuthState::SignedOut
        );
        let (s, how) = parse_codex_auth(true, "Logged in using ChatGPT\n");
        assert_eq!(s, AuthState::SignedIn);
        assert_eq!(how.as_deref(), Some("ChatGPT"));
    }

    #[test]
    fn gemini_auth_status() {
        assert_eq!(parse_gemini_auth("").0, AuthState::SignedOut);
        let (s, who) = parse_gemini_auth("__OAUTH__\n{\"active\":\"m@x.y\",\"old\":[]}\n");
        assert_eq!(s, AuthState::SignedIn);
        assert_eq!(who.as_deref(), Some("m@x.y"));
        assert_eq!(
            parse_gemini_auth("__APIKEY__\n").1.as_deref(),
            Some("API key")
        );
    }

    #[test]
    fn model_lists() {
        let codex = r#"{"models":[{"slug":"a-1","display_name":"A 1","description":"Best","visibility":"list"},{"slug":"hidden","visibility":"hide"}]}"#;
        let m = Agent::Codex.parse_models(codex);
        assert_eq!(
            m.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            vec!["", "a-1"]
        );
        assert_eq!(m[1].hint.as_deref(), Some("Best"));

        let gemini = "Available Gemini Models:\n\nauto (Auto)\n  Description:   Let it decide\n  Context limit: 1\n\ngemini-2.5-pro (gemini-2.5-pro)\n  Context limit: 1\n";
        let m = Agent::Gemini.parse_models(gemini);
        assert_eq!(
            m.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            vec!["", "auto", "gemini-2.5-pro"]
        );
        assert_eq!(m[1].hint.as_deref(), Some("Let it decide"));

        assert!(Agent::Codex.parse_models("garbage").len() == 1);
        assert!(Agent::Claude.parse_models("").len() > 1);
    }
}
