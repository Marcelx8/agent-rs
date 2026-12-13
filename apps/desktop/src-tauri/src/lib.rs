//! agent-rs desktop: several coding-agent tasks side by side (Claude Code,
//! Codex, Gemini CLI), each in its own folder, with Claude's permission asks
//! answered in one place.

mod chat;
mod claude;
mod mcp;
mod pty;

use agent_cc::{Agent, AgentStatus, Backend, Mode, ModelOption, ProgramPaths};
use agent_core::{Gate, Level};
use agent_store::{NewTask, Settings, Store, Task};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

pub const BUILD: &str = env!("AGENT_BUILD");

pub fn home_dir() -> std::path::PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| ".".into())
}

/// Shared state. Locks are held briefly and never across an await.
pub struct Core {
    pub store: Mutex<Store>,
    pub chats: Mutex<HashMap<String, chat::ChatRun>>,
    pub ptys: Mutex<HashMap<String, pty::PtyRun>>,
    /// What each task is doing right now, for the task list.
    pub live: Mutex<HashMap<String, Live>>,
    /// Claude's login and what its sessions offer, as seen this run.
    pub claude: Mutex<claude::ClaudeInfo>,
    /// The local tools server the main session uses.
    pub mcp: Mutex<Option<mcp::McpInfo>>,
}

/// Runtime state of a task, sent to the UI as `task-live`.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    pub task_id: String,
    /// idle | starting | running | waiting | stopped | error
    pub state: String,
    pub pending: Vec<Value>,
    pub error: Option<String>,
    /// Claude rejected the login in this task's last turn.
    pub auth_error: bool,
}

type CoreState<'a> = State<'a, Arc<Core>>;

impl Core {
    pub fn settings(&self) -> Settings {
        self.store.lock().unwrap().settings().clone()
    }

    pub fn task(&self, id: &str) -> Result<Task, String> {
        self.store
            .lock()
            .unwrap()
            .get(id)
            .map_err(|e| e.to_string())
    }

    /// Append an entry to a task's log and send it to the UI.
    pub fn record(&self, app: &AppHandle, task_id: &str, mut entry: Value) {
        entry["ts"] = json!(agent_store::now_ms());
        let _ = self.store.lock().unwrap().append_event(task_id, &entry);
        let _ = app.emit("task-log", json!({ "taskId": task_id, "entry": entry }));
    }

    pub fn update_task(
        &self,
        app: &AppHandle,
        id: &str,
        touch: bool,
        f: impl FnOnce(&mut Task),
    ) -> Option<Task> {
        let t = self.store.lock().unwrap().update(id, touch, f).ok()?;
        let _ = app.emit("task-updated", &t);
        Some(t)
    }

    pub fn set_live(&self, app: &AppHandle, task_id: &str, f: impl FnOnce(&mut Live)) {
        let snapshot = {
            let mut map = self.live.lock().unwrap();
            let l = map.entry(task_id.to_string()).or_insert_with(|| Live {
                task_id: task_id.to_string(),
                state: "idle".into(),
                ..Default::default()
            });
            f(l);
            l.clone()
        };
        let _ = app.emit("task-live", &snapshot);
    }
}

#[tauri::command]
fn app_info(core: CoreState<'_>) -> Value {
    json!({ "build": BUILD, "dataDir": core.store.lock().unwrap().dir(), "os": std::env::consts::OS })
}

#[tauri::command]
fn list_tasks(core: CoreState<'_>) -> Vec<Task> {
    core.store.lock().unwrap().tasks()
}

#[tauri::command]
fn live_states(core: CoreState<'_>) -> Vec<Live> {
    core.live.lock().unwrap().values().cloned().collect()
}

#[tauri::command]
fn create_task(app: AppHandle, core: CoreState<'_>, task: NewTask) -> Result<Task, String> {
    if task.mode == Mode::Chat && !task.agent.supports_chat() {
        return Err(format!("{} runs in a terminal task.", task.agent.label()));
    }
    if matches!(task.backend, Backend::Native) && !task.cwd.is_dir() {
        return Err(format!("The folder {} doesn't exist.", task.cwd.display()));
    }
    let t = core
        .store
        .lock()
        .unwrap()
        .create(task)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("task-updated", &t);
    Ok(t)
}

#[tauri::command]
fn rename_task(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    name: String,
) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("A task needs a name.".into());
    }
    core.update_task(&app, &task_id, false, |t| t.name = name);
    Ok(())
}

#[tauri::command]
fn set_task_level(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    level: Level,
) -> Result<(), String> {
    core.update_task(&app, &task_id, false, |t| t.level = level);
    Ok(())
}

#[tauri::command]
fn set_task_floor(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    floor: Gate,
) -> Result<(), String> {
    core.update_task(&app, &task_id, false, |t| t.floor = floor);
    Ok(())
}

#[tauri::command]
fn forget_always_allow(app: AppHandle, core: CoreState<'_>, task_id: String) -> Result<(), String> {
    core.update_task(&app, &task_id, false, |t| t.always_allow.clear());
    Ok(())
}

#[tauri::command]
fn archive_task(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    archived: bool,
) -> Result<(), String> {
    if archived {
        stop_everything_for(&core, &task_id);
    }
    core.update_task(&app, &task_id, false, |t| t.archived = archived);
    Ok(())
}

#[tauri::command]
fn delete_task(app: AppHandle, core: CoreState<'_>, task_id: String) -> Result<(), String> {
    stop_everything_for(&core, &task_id);
    core.store
        .lock()
        .unwrap()
        .delete(&task_id)
        .map_err(|e| e.to_string())?;
    core.live.lock().unwrap().remove(&task_id);
    let _ = app.emit("task-deleted", json!({ "taskId": task_id }));
    Ok(())
}

fn stop_everything_for(core: &Core, task_id: &str) {
    if let Some(run) = core.chats.lock().unwrap().remove(task_id) {
        let s = run.session.clone();
        tauri::async_runtime::spawn(async move { s.kill().await });
    }
    if let Some(mut p) = core.ptys.lock().unwrap().remove(task_id) {
        let _ = p.killer.kill();
    }
}

#[tauri::command]
fn task_history(core: CoreState<'_>, task_id: String) -> Result<Vec<Value>, String> {
    core.store
        .lock()
        .unwrap()
        .read_events(&task_id, 3000)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(core: CoreState<'_>) -> Settings {
    core.settings()
}

#[tauri::command]
fn save_settings(core: CoreState<'_>, settings: Settings) -> Result<(), String> {
    agent_cc::env::set_login_only(settings.use_login_only);
    core.store
        .lock()
        .unwrap()
        .set_settings(settings)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_task_model(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    model: Option<String>,
) -> Result<(), String> {
    let model = model
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty());
    // A running chat keeps its model until it restarts; stop it between turns
    // so the next message resumes the same conversation on the new model.
    let idle_chat = {
        let chats = core.chats.lock().unwrap();
        match chats.get(&task_id) {
            Some(run) if !run.pending.is_empty() => {
                return Err("Answer the waiting question first, then change the model.".into())
            }
            Some(_) => true,
            None => false,
        }
    };
    let busy = core
        .live
        .lock()
        .unwrap()
        .get(&task_id)
        .is_some_and(|l| l.state == "running" || l.state == "starting");
    if idle_chat && busy {
        return Err("Wait for the current turn to finish, then change the model.".into());
    }
    if idle_chat {
        if let Some(run) = core.chats.lock().unwrap().remove(&task_id) {
            let s = run.session.clone();
            tauri::async_runtime::spawn(async move { s.kill().await });
        }
        core.set_live(&app, &task_id, |l| l.state = "idle".into());
    }
    let shown = model.clone().unwrap_or_else(|| "the default model".into());
    core.update_task(&app, &task_id, false, |t| t.model = model);
    core.record(
        &app,
        &task_id,
        json!({ "kind": "notice", "text": format!("Model set to {shown}. It applies from the next start.") }),
    );
    Ok(())
}

/// Is one agent installed and signed in, with the given overrides?
#[tauri::command]
async fn probe_agent(agent: Agent, backend: Backend, paths: ProgramPaths) -> AgentStatus {
    agent_cc::probe_status(agent, &backend, &paths).await
}

/// Status of every agent on a backend, using the saved overrides.
#[tauri::command]
async fn agent_statuses(core: CoreState<'_>, backend: Backend) -> Result<Vec<AgentStatus>, String> {
    let settings = core.settings();
    let checks = Agent::ALL.map(|a| {
        let paths = settings.paths(a).clone();
        let backend = backend.clone();
        async move { agent_cc::probe_status(a, &backend, &paths).await }
    });
    let [a, b, c] = checks;
    let (a, b, c) = tokio::join!(a, b, c);
    let mut out = vec![a, b, c];
    // `auth status` only reads the saved login; a real request this run
    // tells whether Claude still accepts it.
    let check = core.claude.lock().unwrap().check.clone();
    if let (Some(check), Some(s)) = (check, out.iter_mut().find(|s| s.agent == Agent::Claude)) {
        if !check.ok && s.state != agent_cc::AuthState::Missing {
            s.state = agent_cc::AuthState::Rejected;
        }
        s.checked = Some(check);
    }
    Ok(out)
}

/// The models an agent offers on a backend.
#[tauri::command]
async fn list_models(
    core: CoreState<'_>,
    agent: Agent,
    backend: Backend,
) -> Result<Vec<ModelOption>, String> {
    if agent == Agent::Claude {
        // The CLI's own list, from the newest session's handshake.
        let seen = core.claude.lock().unwrap().models.clone();
        if !seen.is_empty() {
            return Ok(seen);
        }
    }
    let paths = core.settings().paths(agent).clone();
    Ok(agent_cc::list_models(agent, &backend, &paths).await)
}

/// Run the agent's own sign-out.
#[tauri::command]
async fn sign_out(core: CoreState<'_>, agent: Agent, backend: Backend) -> Result<(), String> {
    let args = agent
        .logout_args()
        .ok_or_else(|| format!("{} signs out from inside its own screen.", agent.label()))?;
    let paths = core.settings().paths(agent).clone();
    let out = agent_cc::run_agent(agent, &backend, &paths, &args, 30).await?;
    if out.success {
        Ok(())
    } else {
        Err(format!("{} {}", out.stdout.trim(), out.stderr.trim())
            .trim()
            .to_string())
    }
}

#[tauri::command]
fn wsl_available() -> bool {
    cfg!(windows)
        && agent_cc::launch::base(
            Agent::Claude,
            &Backend::Wsl { distro: None },
            &ProgramPaths::default(),
            ".".as_ref(),
        )
        .is_ok()
}

/// A task's launch spec from its stored settings.
pub fn spec_for(
    task: &Task,
    mode: Mode,
    resume: Option<String>,
    session_id: Option<String>,
) -> agent_cc::LaunchSpec {
    agent_cc::LaunchSpec {
        agent: task.agent,
        backend: task.backend.clone(),
        mode,
        cwd: task.cwd.clone(),
        model: task.model.clone(),
        resume,
        session_id,
        permission_mode: None,
    }
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        // A second launch focuses the running window instead of starting a
        // copy that fights over the same task files.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let store = Store::open(dir)?;
            let settings = store.settings().clone();
            agent_cc::env::set_login_only(settings.use_login_only);
            let mcp = match mcp::start(app.handle()) {
                Ok(m) => Some(m),
                Err(e) => {
                    eprintln!("main session tools didn't start: {e}");
                    None
                }
            };
            app.manage(Arc::new(Core {
                store: Mutex::new(store),
                chats: Mutex::new(HashMap::new()),
                ptys: Mutex::new(HashMap::new()),
                live: Mutex::new(HashMap::new()),
                claude: Mutex::new(claude::ClaudeInfo::default()),
                mcp: Mutex::new(mcp),
            }));
            if settings.check_login_on_start {
                // Use the saved /login once, so a stale token shows up as
                // "Sign in again" before the first task fails on it.
                claude::recheck(app.handle());
            }
            eprintln!("agent-rs desktop, build {BUILD}");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            list_tasks,
            live_states,
            create_task,
            rename_task,
            set_task_level,
            set_task_floor,
            forget_always_allow,
            archive_task,
            delete_task,
            task_history,
            get_settings,
            save_settings,
            set_task_model,
            probe_agent,
            agent_statuses,
            list_models,
            sign_out,
            wsl_available,
            chat::send_message,
            chat::respond_permission,
            chat::interrupt_task,
            chat::stop_task,
            chat::warm_session,
            chat::new_conversation,
            claude::check_claude_login,
            claude::claude_login_info,
            claude::task_commands,
            mcp::open_main_session,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::login_open,
        ])
        .build(tauri::generate_context!())
        .expect("error while building agent-rs");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            // Closing the window quits: end every session we started.
            let core = app.state::<Arc<Core>>();
            let chats: Vec<_> = core
                .chats
                .lock()
                .unwrap()
                .drain()
                .map(|(_, r)| r.session)
                .collect();
            tauri::async_runtime::block_on(async {
                for s in chats {
                    s.kill().await;
                }
            });
            for (_, mut p) in core.ptys.lock().unwrap().drain() {
                let _ = p.killer.kill();
            }
        }
    });
}
