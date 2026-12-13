//! Tasks, settings and per-task event logs, as plain files.
//!
//! ```text
//! <data dir>/
//!   tasks.json        every task (small; rewritten atomically)
//!   settings.json     app settings
//!   logs/<task>.jsonl one line per event, append-only
//! ```

use agent_cc::{Backend, ClaudePaths, Mode};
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

/// One piece of work: a folder, a Claude Code session and its settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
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
    /// Claude Code's session id, used with `--resume`.
    #[serde(default)]
    pub claude_session_id: Option<String>,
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
    pub mode: Mode,
    #[serde(default)]
    pub backend: Backend,
    #[serde(default)]
    pub model: Option<String>,
    pub level: Level,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub paths: ClaudePaths,
    #[serde(default)]
    pub default_backend: Backend,
    #[serde(default)]
    pub default_model: Option<String>,
    #[serde(default = "default_level")]
    pub default_level: Level,
    #[serde(default = "default_theme")]
    pub theme: String,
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
            paths: ClaudePaths::default(),
            default_backend: Backend::Native,
            default_model: None,
            default_level: Level::Ask,
            theme: default_theme(),
        }
    }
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
        let tasks: Vec<Task> = read_json(&dir.join("tasks.json"))?;
        let settings: Settings = read_json(&dir.join("settings.json"))?;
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
        self.settings = s;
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
        // Terminal sessions get their Claude Code id up front so a restart can resume them.
        let claude_session_id = match new.mode {
            Mode::Terminal => Some(uuid::Uuid::new_v4().to_string()),
            Mode::Chat => None,
        };
        let task = Task {
            id,
            name,
            cwd: new.cwd,
            mode: new.mode,
            backend: new.backend,
            model: new.model.filter(|m| !m.trim().is_empty()),
            level: new.level,
            floor: Gate::None,
            claude_session_id,
            always_allow: Vec::new(),
            started: false,
            archived: false,
            total_cost_usd: 0.0,
            last_result: None,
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
            mode,
            backend: Backend::Native,
            model: Some(" ".into()),
            level: Level::Ask,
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
            assert!(t.claude_session_id.is_none());
            s.update(&t.id, true, |t| t.claude_session_id = Some("abc".into()))
                .unwrap();
            t.id
        };
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(
            s.get(&id).unwrap().claude_session_id.as_deref(),
            Some("abc")
        );
    }

    #[test]
    fn terminal_tasks_get_a_session_id_up_front() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Terminal)).unwrap();
        let id = t.claude_session_id.unwrap();
        assert_eq!(id.len(), 36);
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
