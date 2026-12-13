//! Tasks, settings and per-task event logs, as plain files.
//!
//! ```text
//! <data dir>/
//!   tasks.json        every task (small; rewritten atomically)
//!   settings.json     app settings
//!   logs/<task>.jsonl one line per event, append-only
//! ```

use agent_cc::{Agent, Backend, ClaudePaths, Mode, ProgramPaths};
use agent_core::{Gate, Level};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("no task {0}")]
    NoTask(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// One piece of work: a folder, an agent session and its settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    /// Which CLI runs the task. Tasks saved before agents existed are Claude.
    #[serde(default)]
    pub agent: Agent,
    pub mode: Mode,
    #[serde(default)]
    pub backend: Backend,
    #[serde(default)]
    pub model: Option<String>,
    /// Trust level for permission asks (Chat mode).
    pub level: Level,
    /// The task's own minimum gate for anything that isn't a read.
    #[serde(default = "default_floor")]
    pub floor: Gate,
    /// The agent's session id, used with `--resume` (Claude, Gemini).
    #[serde(default, alias = "claudeSessionId")]
    pub session_id: Option<String>,
    /// Tools the person allowed for the rest of this task.
    #[serde(default)]
    pub always_allow: Vec<String>,
    /// Terminal mode: has the session been started at least once?
    #[serde(default)]
    pub started: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub total_cost_usd: f64,
    #[serde(default)]
    pub last_result: Option<String>,
    /// `"main"` for the main session, which delegates to the others.
    #[serde(default)]
    pub role: Option<String>,
    /// The task that started this one (the main session), if any.
    #[serde(default)]
    pub parent: Option<String>,
    /// Index into the app's session colours.
    #[serde(default)]
    pub color: Option<u8>,
    pub created_at: u64,
    pub updated_at: u64,
}

fn default_floor() -> Gate {
    Gate::None
}

/// What the "new task" form sends.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTask {
    pub name: String,
    pub cwd: PathBuf,
    #[serde(default)]
    pub agent: Agent,
    pub mode: Mode,
    #[serde(default)]
    pub backend: Backend,
    #[serde(default)]
    pub model: Option<String>,
    pub level: Level,
    /// The task that starts this one (the main session), if any.
    #[serde(default)]
    pub parent: Option<String>,
}

/// Per-agent settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfig {
    #[serde(default, flatten)]
    pub paths: ProgramPaths,
    /// Model for new tasks. None means the agent's own default.
    #[serde(default)]
    pub default_model: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsConfig {
    #[serde(default)]
    pub claude: AgentConfig,
    #[serde(default)]
    pub codex: AgentConfig,
    #[serde(default)]
    pub gemini: AgentConfig,
    #[serde(default)]
    pub local: AgentConfig,
}

impl AgentsConfig {
    pub fn get(&self, agent: Agent) -> &AgentConfig {
        match agent {
            Agent::Claude => &self.claude,
            Agent::Codex => &self.codex,
            Agent::Gemini => &self.gemini,
            Agent::Local => &self.local,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub agents: AgentsConfig,
    #[serde(default)]
    pub default_agent: Agent,
    #[serde(default)]
    pub default_backend: Backend,
    /// Claude's overrides from before agents existed; moved into `agents`.
    #[serde(default, skip_serializing)]
    pub paths: ClaudePaths,
    /// Claude's default model from before agents existed; moved into `agents`.
    #[serde(default, skip_serializing)]
    pub default_model: Option<String>,
    #[serde(default = "default_level")]
    pub default_level: Level,
    #[serde(default = "default_theme")]
    pub theme: String,
    /// Claude Code uses only the saved /login: CLAUDE_CODE_OAUTH_TOKEN and
    /// ANTHROPIC_API_KEY are not passed on to the sessions.
    #[serde(default = "yes")]
    pub use_login_only: bool,
    /// Make one tiny request when the app starts, to confirm the login works.
    #[serde(default = "yes")]
    pub check_login_on_start: bool,
    /// llama.cpp's `llama-server` address.
    #[serde(default = "default_local_url")]
    pub local_url: String,
    /// Run every session on llama.cpp, without Claude, Codex or Gemini.
    #[serde(default)]
    pub local_only: bool,
    /// Enter sends a message (Shift+Enter for a new line). Off: Ctrl+Enter sends.
    #[serde(default = "yes")]
    pub send_with_enter: bool,
    /// How long replies should be: "brief", "balanced" or "detailed".
    #[serde(default = "default_reply_style")]
    pub reply_style: String,
    /// The AI acknowledges a message with an emoji reaction instead of
    /// repeating it back.
    #[serde(default = "yes")]
    pub react_instead_of_repeating: bool,
    /// The AI says so when an idea looks like a mistake, before doing it.
    #[serde(default = "yes")]
    pub pushback: bool,
    /// Preferences the user chose to keep, shown and editable in Settings.
    #[serde(default)]
    pub learned: Vec<Learned>,
}

/// One preference the user saved from a reply ("Remember this").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Learned {
    pub text: String,
    /// When it was saved or last confirmed, in ms since the epoch.
    pub at: i64,
}

fn default_reply_style() -> String {
    "balanced".into()
}

pub fn default_local_url() -> String {
    "http://127.0.0.1:8080".into()
}

/// How many session colours the app has.
pub const COLORS: u8 = 8;

fn yes() -> bool {
    true
}

fn default_level() -> Level {
    Level::Ask
}

fn default_theme() -> String {
    "system".into()
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            agents: AgentsConfig::default(),
            default_agent: Agent::Claude,
            default_backend: Backend::Native,
            paths: ClaudePaths::default(),
            default_model: None,
            default_level: Level::Ask,
            theme: default_theme(),
            use_login_only: true,
            check_login_on_start: true,
            local_url: default_local_url(),
            local_only: false,
            send_with_enter: true,
            reply_style: default_reply_style(),
            react_instead_of_repeating: true,
            pushback: true,
            learned: Vec::new(),
        }
    }
}

impl Settings {
    /// Move settings saved by older versions into their current place.
    fn migrate(mut self) -> Self {
        if self.agents.claude == AgentConfig::default() {
            self.agents.claude = AgentConfig {
                paths: std::mem::take(&mut self.paths),
                default_model: self.default_model.take(),
            };
        }
        self.paths = ClaudePaths::default();
        self.default_model = None;
        self
    }

    /// Overrides for one agent's program.
    pub fn paths(&self, agent: Agent) -> &ProgramPaths {
        &self.agents.get(agent).paths
    }
}

/// The colour fewest open tasks use, lowest first.
fn least_used(tasks: &[Task]) -> u8 {
    let mut n = [0usize; COLORS as usize];
    for t in tasks.iter().filter(|t| !t.archived) {
        if let Some(c) = t.color {
            n[(c % COLORS) as usize] += 1;
        }
    }
    (0..COLORS).min_by_key(|c| n[*c as usize]).unwrap_or(0)
}

pub struct Store {
    dir: PathBuf,
    tasks: Vec<Task>,
    settings: Settings,
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(tmp, path)
}

fn read_json<T: serde::de::DeserializeOwned + Default>(path: &Path) -> Result<T> {
    match fs::read(path) {
        Ok(bytes) if !bytes.is_empty() => Ok(serde_json::from_slice(&bytes)?),
        Ok(_) => Ok(T::default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.into()),
    }
}

impl Store {
    pub fn open(dir: impl Into<PathBuf>) -> Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(dir.join("logs"))?;
        let mut tasks: Vec<Task> = read_json(&dir.join("tasks.json"))?;
        // Tasks from before colours: hand them out in the order they were made.
        tasks.sort_by_key(|t| t.created_at);
        for i in 0..tasks.len() {
            if tasks[i].color.is_none() {
                let c = least_used(&tasks[..i]);
                tasks[i].color = Some(c);
            }
        }
        let settings: Settings = read_json::<Settings>(&dir.join("settings.json"))?.migrate();
        Ok(Store {
            dir,
            tasks,
            settings,
        })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn save_tasks(&self) -> Result<()> {
        write_atomic(
            &self.dir.join("tasks.json"),
            &serde_json::to_vec_pretty(&self.tasks)?,
        )?;
        Ok(())
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    pub fn set_settings(&mut self, s: Settings) -> Result<()> {
        write_atomic(
            &self.dir.join("settings.json"),
            &serde_json::to_vec_pretty(&s)?,
        )?;
        self.settings = s.migrate();
        Ok(())
    }

    /// Tasks, newest activity first.
    pub fn tasks(&self) -> Vec<Task> {
        let mut t = self.tasks.clone();
        t.sort_by_key(|t| std::cmp::Reverse(t.updated_at));
        t
    }

    pub fn get(&self, id: &str) -> Result<Task> {
        self.tasks
            .iter()
            .find(|t| t.id == id)
            .cloned()
            .ok_or_else(|| StoreError::NoTask(id.into()))
    }

    pub fn create(&mut self, new: NewTask) -> Result<Task> {
        let now = now_ms();
        let id = format!("t{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
        let name = if new.name.trim().is_empty() {
            new.cwd
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Task".into())
        } else {
            new.name.trim().to_string()
        };
        // Like terminal tabs: a second session in the same folder is "x 2".
        let taken = |n: &str| self.tasks.iter().any(|t| !t.archived && t.name == n);
        let name = if taken(&name) {
            (2..)
                .map(|i| format!("{name} {i}"))
                .find(|n| !taken(n))
                .unwrap_or(name)
        } else {
            name
        };
        // Terminal sessions get their id up front so a restart can resume them.
        let session_id = match new.mode {
            Mode::Terminal => Some(uuid::Uuid::new_v4().to_string()),
            Mode::Chat => None,
        };
        let task = Task {
            id,
            name,
            cwd: new.cwd,
            agent: new.agent,
            // Only Claude Code has a chat mode.
            mode: if new.agent == Agent::Local {
                Mode::Chat
            } else if new.agent.supports_chat() {
                new.mode
            } else {
                Mode::Terminal
            },
            backend: new.backend,
            model: new.model.filter(|m| !m.trim().is_empty()),
            level: new.level,
            floor: Gate::None,
            session_id,
            always_allow: Vec::new(),
            started: false,
            archived: false,
            total_cost_usd: 0.0,
            last_result: None,
            role: None,
            parent: new.parent,
            color: Some(least_used(&self.tasks)),
            created_at: now,
            updated_at: now,
        };
        self.tasks.push(task.clone());
        self.save_tasks()?;
        Ok(task)
    }

    /// Change a task and save. `touch` moves it to the top of the list.
    pub fn update(&mut self, id: &str, touch: bool, f: impl FnOnce(&mut Task)) -> Result<Task> {
        let t = self
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(|| StoreError::NoTask(id.into()))?;
        f(t);
        if touch {
            t.updated_at = now_ms();
        }
        let out = t.clone();
        self.save_tasks()?;
        Ok(out)
    }

    /// Remove a task and its log for good.
    pub fn delete(&mut self, id: &str) -> Result<()> {
        self.tasks.retain(|t| t.id != id);
        self.save_tasks()?;
        let _ = fs::remove_file(self.log_path(id));
        Ok(())
    }

    fn log_path(&self, id: &str) -> PathBuf {
        // Task ids are generated by us; still, never let one leave the logs folder.
        let safe: String = id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        self.dir.join("logs").join(format!("{safe}.jsonl"))
    }

    pub fn append_event(&self, id: &str, event: &Value) -> Result<()> {
        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.log_path(id))?;
        let mut line = serde_json::to_vec(event)?;
        line.push(b'\n');
        f.write_all(&line)?;
        Ok(())
    }

    /// The last `limit` events of a task, oldest first.
    pub fn read_events(&self, id: &str, limit: usize) -> Result<Vec<Value>> {
        let f = match File::open(self.log_path(id)) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        let mut all: std::collections::VecDeque<Value> = std::collections::VecDeque::new();
        for line in BufReader::new(f).lines() {
            let line = line?;
            if let Ok(v) = serde_json::from_str(&line) {
                all.push_back(v);
                if all.len() > limit {
                    all.pop_front();
                }
            }
        }
        Ok(all.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn new(mode: Mode) -> NewTask {
        NewTask {
            name: "".into(),
            cwd: "/work/agent-rs".into(),
            agent: Agent::Claude,
            mode,
            backend: Backend::Native,
            model: Some(" ".into()),
            level: Level::Ask,
            parent: None,
        }
    }

    #[test]
    fn tasks_persist_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let id = {
            let mut s = Store::open(dir.path()).unwrap();
            let t = s.create(new(Mode::Chat)).unwrap();
            assert_eq!(t.name, "agent-rs", "name falls back to the folder");
            assert_eq!(t.model, None, "blank model is dropped");
            assert!(t.session_id.is_none());
            s.update(&t.id, true, |t| t.session_id = Some("abc".into()))
                .unwrap();
            t.id
        };
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(s.get(&id).unwrap().session_id.as_deref(), Some("abc"));
    }

    #[test]
    fn sessions_in_one_folder_are_numbered_like_tabs() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let names: Vec<String> = (0..3)
            .map(|_| s.create(new(Mode::Chat)).unwrap().name)
            .collect();
        assert_eq!(names, ["agent-rs", "agent-rs 2", "agent-rs 3"]);
    }

    #[test]
    fn sessions_get_different_colours_and_local_is_chat() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let a = s.create(new(Mode::Chat)).unwrap();
        let b = s.create(new(Mode::Chat)).unwrap();
        assert_ne!(a.color, b.color);
        let mut n = new(Mode::Terminal);
        n.agent = Agent::Local;
        assert_eq!(s.create(n).unwrap().mode, Mode::Chat);
    }

    #[test]
    fn terminal_tasks_get_a_session_id_up_front() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Terminal)).unwrap();
        let id = t.session_id.unwrap();
        assert_eq!(id.len(), 36);
    }

    #[test]
    fn other_agents_get_terminal_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let mut n = new(Mode::Chat);
        n.agent = Agent::Codex;
        let t = s.create(n).unwrap();
        assert_eq!((t.agent, t.mode), (Agent::Codex, Mode::Terminal));
    }

    #[test]
    fn old_files_still_load() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("tasks.json"),
            r#"[{"id":"t1","name":"x","cwd":"/x","mode":"terminal","level":"ask","claudeSessionId":"u1","createdAt":1,"updatedAt":1}]"#,
        )
        .unwrap();
        std::fs::write(
            dir.path().join("settings.json"),
            r#"{"paths":{"nativeProgram":"/opt/claude"},"defaultModel":"opus"}"#,
        )
        .unwrap();
        let s = Store::open(dir.path()).unwrap();
        let t = s.get("t1").unwrap();
        assert_eq!(
            (t.agent, t.session_id.as_deref()),
            (Agent::Claude, Some("u1"))
        );
        let c = &s.settings().agents.claude;
        assert_eq!(c.default_model.as_deref(), Some("opus"));
        assert_eq!(
            c.paths.native_program.as_deref(),
            Some(Path::new("/opt/claude"))
        );
        let saved = serde_json::to_value(s.settings()).unwrap();
        assert!(saved.get("paths").is_none());
        assert_eq!(saved["agents"]["claude"]["nativeProgram"], "/opt/claude");
    }

    #[test]
    fn event_log_keeps_the_tail() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Chat)).unwrap();
        for i in 0..10 {
            s.append_event(&t.id, &json!({ "n": i })).unwrap();
        }
        let tail = s.read_events(&t.id, 3).unwrap();
        assert_eq!(tail, vec![json!({"n":7}), json!({"n":8}), json!({"n":9})]);
        s.delete(&t.id).unwrap();
        assert!(s.read_events(&t.id, 3).unwrap().is_empty());
        assert!(s.get(&t.id).is_err());
    }

    #[test]
    fn settings_round_trip_with_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        assert_eq!(s.settings().default_level, Level::Ask);
        let mut set = s.settings().clone();
        set.default_backend = Backend::Wsl {
            distro: Some("Ubuntu".into()),
        };
        s.set_settings(set.clone()).unwrap();
        assert_eq!(Store::open(dir.path()).unwrap().settings(), &set);
    }
}
