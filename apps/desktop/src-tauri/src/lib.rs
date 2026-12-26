//! agent-rs desktop: several coding-agent tasks side by side (Claude Code,
//! Codex, Gemini CLI), each in its own folder, with Claude's permission asks
//! answered in one place.
// The list of tools for the main session is one long json!, which nests deep.
#![recursion_limit = "256"]
// `as_chunks` says the same but needs a newer Rust than the build asks for.
#![allow(unknown_lints, clippy::chunks_exact_to_as_chunks)]

/// What the app is called where people see it (src/name.ts).
pub(crate) const APP: &str = env!("APP_NAME");

mod apps;
mod capture;
mod changes;
mod chat;
mod checklist;
mod claude;
mod collections;
mod card_use;
mod carry;
mod comfy;
mod comfy_home;
mod companion;
mod conn;
mod copies;
mod correct;
mod design;
mod fit;
mod flow;
mod gpu_whisper;
mod graph;
mod habits;
mod hands;
mod heat;
mod instant;
mod kept;
mod listen;
mod local;
mod make;
mod mcp;
mod methods;
mod offline;
mod planner;
mod preview;
mod pty;
mod router;
mod sites;
mod skills;
mod spot;
mod studio;
mod style;
mod teach;
mod voice;
mod voice_engine;
mod wake_spot;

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
    /// Local-model sessions working on a turn.
    pub locals: Mutex<HashMap<String, local::LocalRun>>,
    /// Held while a Claude process is started, so two callers (opening a
    /// session and sending to it at once) can't start two for one session.
    pub spawning: Mutex<()>,
    /// Methods being played, by run id.
    pub runs: Mutex<methods::Runs>,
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
    /// What it is doing right now, in a few words ("Running npm test").
    pub activity: Option<String>,
    /// When it entered its current state, in ms since the epoch.
    pub since: u64,
    /// When it started its current step (`activity`), in ms since the epoch.
    pub step_since: u64,
    /// Writing its notes before it carries on in a fresh session.
    pub noting: bool,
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
                since: agent_store::now_ms(),
                ..Default::default()
            });
            let before = l.state.clone();
            f(l);
            if l.state != before {
                l.since = agent_store::now_ms();
            }
            if !matches!(l.state.as_str(), "running" | "waiting" | "starting") {
                l.activity = None;
                l.step_since = 0;
            }
            l.clone()
        };
        let _ = app.emit("task-live", &snapshot);
    }
}

#[tauri::command]
fn app_info(core: CoreState<'_>) -> Value {
    let store = core.store.lock().unwrap();
    json!({ "build": BUILD, "dataDir": store.dir(), "os": std::env::consts::OS, "recovered": store.recovered() })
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
    if core.settings().local_only && task.agent != Agent::Local {
        return Err("Local-only mode is on, so new sessions run on llama.cpp. Turn it off in Settings to use other agents.".into());
    }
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
    archive(&app, &core, &task_id, archived)?;
    if archived {
        methods::turn_ended(&app, &core, &task_id, Err("The session was archived."));
    }
    Ok(())
}

pub(crate) fn archive(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
    archived: bool,
) -> Result<(), String> {
    if archived {
        stop_everything_for(core, task_id);
        core.set_live(app, task_id, |l| {
            l.state = "stopped".into();
            l.pending.clear();
        });
    }
    core.update_task(app, task_id, false, |t| t.archived = archived);
    Ok(())
}

#[tauri::command]
fn delete_task(app: AppHandle, core: CoreState<'_>, task_id: String) -> Result<(), String> {
    stop_everything_for(&core, &task_id);
    methods::turn_ended(&app, &core, &task_id, Err("The session was deleted."));
    core.store
        .lock()
        .unwrap()
        .delete(&task_id)
        .map_err(|e| e.to_string())?;
    kept::remove(core.store.lock().unwrap().dir(), &task_id);
    core.live.lock().unwrap().remove(&task_id);
    let _ = app.emit("task-deleted", json!({ "taskId": task_id }));
    Ok(())
}

pub(crate) fn stop_everything_for(core: &Core, task_id: &str) {
    local::interrupt(core, task_id);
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
        .read_events(&task_id, agent_store::SHOWN_EVENTS)
        .map_err(|e| e.to_string())
}

/// What was said in your sessions, newest used first, that holds these words.
/// Archived ones count too: that's often where the old decision is. It reads
/// files for up to a second and a half, so not on the main thread.
pub(crate) fn find_said(
    core: &Core,
    query: &str,
    each: usize,
    most: usize,
) -> Vec<agent_store::Said> {
    let (dir, tasks) = {
        let s = core.store.lock().unwrap();
        (s.dir().to_path_buf(), s.tasks())
    };
    let ids: Vec<String> = tasks.into_iter().map(|t| t.id).collect();
    let time = std::time::Duration::from_millis(1500);
    agent_store::search_said(&dir, &ids, query, each, most, time)
}

#[tauri::command]
async fn search_said(core: CoreState<'_>, query: String) -> Result<Vec<agent_store::Said>, String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || find_said(&core, &query, 3, 12))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_task_color(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    color: u8,
) -> Result<(), String> {
    let color = color % agent_store::COLORS;
    core.update_task(&app, &task_id, false, |t| t.color = Some(color));
    Ok(())
}

/// Keep what's typed in a session's message box, so it's still there after
/// switching sessions or restarting. Saved quietly: nothing else redraws.
#[tauri::command]
fn set_draft(core: CoreState<'_>, task_id: String, text: String) -> Result<(), String> {
    let text: String = text.chars().take(200_000).collect();
    core.store
        .lock()
        .unwrap()
        .update(&task_id, false, |t| t.draft = text)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The main session's notes file, if it has one.
#[tauri::command]
fn read_notes(core: CoreState<'_>, task_id: String) -> Result<Option<String>, String> {
    let t = core.task(&task_id)?;
    let p = t.cwd.join("NOTES.md");
    Ok(std::fs::read_to_string(p)
        .ok()
        .map(|s| s.chars().take(20_000).collect()))
}

/// A file a session wrote, for the preview window. Only inside the task's
/// folder, only text, at most 2 MB.
#[tauri::command]
fn read_task_file(core: CoreState<'_>, task_id: String, path: String) -> Result<String, String> {
    let t = core.task(&task_id)?;
    let p = std::path::Path::new(&path);
    let p = if p.is_absolute() {
        p.to_path_buf()
    } else {
        t.cwd.join(p)
    };
    let full = p
        .canonicalize()
        .map_err(|_| format!("{} isn't there any more.", p.display()))?;
    let root = t.cwd.canonicalize().map_err(|e| e.to_string())?;
    if !full.starts_with(&root) {
        return Err("That file is outside the session's folder.".into());
    }
    let meta = std::fs::metadata(&full).map_err(|e| e.to_string())?;
    if meta.len() > 2_000_000 {
        return Err("That file is too big to preview.".into());
    }
    std::fs::read_to_string(&full).map_err(|_| "That file isn't text.".into())
}

/// A URL for the preview window: a file from the session's folder, or
/// markup from a reply. See `preview.rs` for what the page may do.
#[tauri::command]
fn preview_url(
    core: CoreState<'_>,
    previews: tauri::State<'_, preview::Previews>,
    task_id: Option<String>,
    path: Option<String>,
    html: Option<String>,
) -> Result<String, String> {
    let root = match &task_id {
        Some(id) => Some(core.task(id)?.cwd),
        None => None,
    };
    match (root, path, html) {
        (Some(root), Some(path), _) => {
            let p = std::path::Path::new(&path);
            let p = if p.is_absolute() {
                p.to_path_buf()
            } else {
                root.join(p)
            };
            if !is_previewable(&p) {
                return Err("Only HTML and SVG files preview here.".into());
            }
            previews.add_file(&root, &p)
        }
        (root, None, Some(html)) => Ok(previews.add_html(html, root)),
        _ => Err("Nothing to preview.".into()),
    }
}

/// Open a preview in the system browser: a file from the session's folder,
/// or markup from a reply, written to a file under the app's data folder.
#[tauri::command]
fn open_preview(
    app: tauri::AppHandle,
    core: CoreState<'_>,
    task_id: Option<String>,
    path: Option<String>,
    html: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let file = if let (Some(task_id), Some(path)) = (task_id, path) {
        let t = core.task(&task_id)?;
        let p = std::path::Path::new(&path);
        let p = if p.is_absolute() {
            p.to_path_buf()
        } else {
            t.cwd.join(p)
        };
        let full = p
            .canonicalize()
            .map_err(|_| format!("{} isn't there any more.", p.display()))?;
        let root = t.cwd.canonicalize().map_err(|e| e.to_string())?;
        if !full.starts_with(&root) || !is_previewable(&full) {
            return Err("Only HTML and SVG files in the session's folder open from here.".into());
        }
        full
    } else if let Some(html) = html {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("previews");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let ext = if html.trim_start().starts_with("<svg") {
            "svg"
        } else {
            "html"
        };
        let name = format!("preview-{:016x}.{ext}", fxhash(&html));
        let file = dir.join(name);
        std::fs::write(&file, html).map_err(|e| e.to_string())?;
        file
    } else {
        return Err("Nothing to open.".into());
    };
    app.opener()
        .open_path(plain_path(&file), None::<&str>)
        .map_err(|e| format!("Couldn't open the browser: {e}"))
}

fn is_previewable(p: &std::path::Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "html" | "htm" | "svg"))
}

/// A real path without Windows' `\\\\?\\` in front, which other programs trip over.
pub(crate) fn plain_path(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn fxhash(s: &str) -> u64 {
    // FNV-1a: stable names, so opening the same mock twice reuses its file.
    s.bytes().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ b as u64).wrapping_mul(0x100000001b3)
    })
}

#[tauri::command]
fn get_settings(core: CoreState<'_>) -> Settings {
    core.settings()
}

#[tauri::command]
fn save_settings(app: AppHandle, core: CoreState<'_>, settings: Settings) -> Result<(), String> {
    agent_cc::env::set_login_only(settings.use_login_only);
    let before = style::prompt(&core.settings());
    let after = style::prompt(&settings);
    let key = |s: &Settings| (s.voice.commands, s.voice.hotkey.clone());
    let new_key = key(&settings) != key(&core.settings());
    core.store
        .lock()
        .unwrap()
        .set_settings(settings)
        .map_err(|e| e.to_string())?;
    if before != after {
        // Sessions read the style when they start: restart the idle ones so
        // the next message uses it, on the same conversation.
        chat::restart_idle(&app, &core);
    }
    if new_key {
        // The page asks again with set_voice_hotkey to show any problem.
        let _ = listen::register_hotkey(&app);
    }
    Ok(())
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
async fn probe_agent(
    core: CoreState<'_>,
    agent: Agent,
    backend: Backend,
    paths: ProgramPaths,
) -> Result<AgentStatus, String> {
    if agent == Agent::Local {
        return Ok(local::status(&local::base_url(&core)).await);
    }
    Ok(agent_cc::probe_status(agent, &backend, &paths).await)
}

/// Status of every agent on a backend, using the saved overrides.
#[tauri::command]
async fn agent_statuses(core: CoreState<'_>, backend: Backend) -> Result<Vec<AgentStatus>, String> {
    let settings = core.settings();
    let url = local::base_url(&core);
    let checks = Agent::ALL.map(|a| {
        let paths = settings.paths(a).clone();
        let backend = backend.clone();
        let url = url.clone();
        async move {
            if a == Agent::Local {
                local::status(&url).await
            } else {
                agent_cc::probe_status(a, &backend, &paths).await
            }
        }
    });
    let [a, b, c, d] = checks;
    let (a, b, c, d) = tokio::join!(a, b, c, d);
    let mut out = vec![a, b, c, d];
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
    if agent == Agent::Local {
        return Ok(local::models(&local::base_url(&core)).await);
    }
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

/// The window only ever shows the app itself. A link or a script in a reply
/// can't send it to another page, where that page could reach the app's
/// commands; web links open in the browser instead.
fn nav_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("nav-guard")
        .on_navigation(|_webview, url| {
            let own = matches!(url.scheme(), "tauri" | "asset")
                || matches!(
                    url.host_str(),
                    Some("tauri.localhost") | Some("ipc.localhost")
                )
                || matches!(url.as_str(), "about:blank" | "about:srcdoc")
                // The preview frame. Windows reports only the window's own
                // page here, so this is for macOS and Linux, which report
                // frames too. Each preview page is handed out once, to its
                // frame, so the window itself can't be sent to one.
                || (!cfg!(windows) && url.scheme() == preview::SCHEME)
                // The same for a dev server in the Studio's Site tab. The app
                // answers no commands from any page but its own.
                || (!cfg!(windows) && is_local_site(url))
                || (cfg!(debug_assertions)
                    && url.host_str() == Some("localhost")
                    && url.port() == Some(1430));
            if !own && matches!(url.scheme(), "http" | "https") {
                let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
            }
            own
        })
        .build()
}

/// A web server on this computer, other than the app's own.
fn is_local_site(url: &tauri::Url) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost") | Some("127.0.0.1"))
        && url.port().is_some()
}

/// When this process started, for the start-up timings below.
static STARTED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

/// Print a timing when `AGENTRS_PERF` is set, so start-up and big
/// transcripts can be measured on a real machine. Does nothing otherwise.
#[tauri::command]
fn perf_mark(label: String, detail: Option<String>) -> bool {
    if std::env::var_os("AGENTRS_PERF").is_none() {
        return false;
    }
    let since = STARTED.get().map(|t| t.elapsed().as_millis()).unwrap_or(0);
    eprintln!(
        "[perf] {label}: {since} ms after launch{}",
        detail.map(|d| format!(" ({d})")).unwrap_or_default()
    );
    true
}

/// The Mac menu bar: Tauri's default one, less Window > Minimize, whose
/// Cmd+M would swallow the app's own Cmd+M (open the main session). The Edit
/// menu stays, since it's what makes Cmd+C, Cmd+V and Cmd+Z work in text boxes.
#[cfg(target_os = "macos")]
fn mac_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, PredefinedMenuItem as Item, Submenu};
    let name = app.package_info().name.clone();
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                &name,
                true,
                &[
                    &Item::about(app, None, None)?,
                    &Item::separator(app)?,
                    &Item::services(app, None)?,
                    &Item::separator(app)?,
                    &Item::hide(app, None)?,
                    &Item::hide_others(app, None)?,
                    &Item::show_all(app, None)?,
                    &Item::separator(app)?,
                    &Item::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &Item::undo(app, None)?,
                    &Item::redo(app, None)?,
                    &Item::separator(app)?,
                    &Item::cut(app, None)?,
                    &Item::copy(app, None)?,
                    &Item::paste(app, None)?,
                    &Item::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "View", true, &[&Item::fullscreen(app, None)?])?,
            &Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &Item::maximize(app, None)?,
                    &Item::separator(app)?,
                    &Item::close_window(app, None)?,
                ],
            )?,
        ],
    )
}

pub fn run() {
    STARTED.get_or_init(std::time::Instant::now);
    // macOS: read the shell's PATH now, so the CLIs are found when needed.
    agent_cc::path::warm();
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
    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(mac_menu);
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(nav_guard())
        .plugin(listen::plugin())
        .manage(preview::Previews::default())
        .manage(listen::Listener::default())
        .manage(companion::Hits::default())
        .manage(studio::Picked::default())
        .manage(comfy::Comfy::default())
        .manage(design::Showing::default())
        // Off the window's own thread: a big model or video would freeze it.
        .register_asynchronous_uri_scheme_protocol(preview::SCHEME, |ctx, req, answer| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                answer.respond(app.state::<preview::Previews>().serve(&req));
            });
        })
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title(APP);
            }
            #[cfg(not(windows))]
            {
                // HTTPS, used only to download the voice models, runs on ring.
                #[allow(deprecated)]
                let _ = rustls::crypto::ring::default_provider().install_default();
            }
            let models = app.path().app_local_data_dir()?.join("voice-models");
            app.manage(voice_engine::Engine::new(models));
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
            let runs = methods::load_runs(store.dir());
            app.manage(Arc::new(Core {
                store: Mutex::new(store),
                chats: Mutex::new(HashMap::new()),
                ptys: Mutex::new(HashMap::new()),
                live: Mutex::new(HashMap::new()),
                claude: Mutex::new(claude::ClaudeInfo::default()),
                mcp: Mutex::new(mcp),
                locals: Mutex::new(HashMap::new()),
                spawning: Mutex::new(()),
                runs: Mutex::new(runs),
            }));
            carry::watch(
                app.handle().clone(),
                app.state::<Arc<Core>>().inner().clone(),
            );
            if settings.check_login_on_start && !settings.local_only {
                // Use the saved /login once, so a stale token shows up as
                // "Sign in again" before the first task fails on it.
                claude::recheck(app.handle());
            }
            if let Err(e) = listen::register_hotkey(app.handle()) {
                eprintln!("{e}");
            }
            eprintln!("agent-rs desktop, build {BUILD}");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            perf_mark,
            studio::studio_open,
            studio::studio_done,
            studio::studio_stat,
            studio::studio_list,
            studio::studio_pick,
            studio::studio_outside,
            make::studio_save,
            make::studio_export,
            offline::studio_offline,
            comfy::comfy_status,
            comfy::comfy_look,
            comfy::comfy_fit,
            comfy::comfy_run,
            comfy::comfy_stop,
            comfy::comfy_runs,
            comfy::comfy_lora,
            comfy::comfy_new,
            comfy::comfy_bring,
            comfy::comfy_open,
            comfy::comfy_start,
            comfy::comfy_quit,
            comfy::comfy_folder,
            collections::collections,
            collections::collection_put,
            collections::collection_take,
            collections::collection_name,
            changes::changes_list,
            changes::changes_diff,
            sites::sites,
            design::design_read,
            design::design_page,
            design::design_font,
            design::design_keep,
            design::design_kept,
            design::design_open,
            design::design_forget,
            design::design_follow,
            design::design_following,
            design::design_export,
            design::design_report,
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
            search_said,
            get_settings,
            save_settings,
            set_task_model,
            set_task_color,
            set_draft,
            read_notes,
            read_task_file,
            preview_url,
            open_preview,
            probe_agent,
            agent_statuses,
            list_models,
            sign_out,
            wsl_available,
            chat::send_message,
            chat::react_to_reply,
            carry::carry_on,
            carry::go_back,
            carry::kept_notes,
            carry::save_kept_notes,
            chat::respond_permission,
            chat::interrupt_task,
            chat::stop_task,
            chat::warm_session,
            chat::new_conversation,
            claude::check_claude_login,
            claude::claude_login_info,
            claude::task_commands,
            mcp::open_main_session,
            methods::methods_list,
            methods::method_save,
            methods::method_delete,
            methods::method_export,
            habits::habit_now,
            habits::habit_settle,
            habits::habits_forget,
            skills::skills_list,
            skills::skill_save,
            skills::skill_remove,
            methods::runs_list,
            methods::run_start,
            methods::run_approve,
            methods::run_change,
            methods::run_skip,
            methods::run_limit,
            methods::run_retry,
            methods::run_stop,
            methods::run_delete,
            methods::own::run_bring,
            methods::own::run_sort_out,
            methods::own::run_copies_size,
            methods::own::run_clear_copies,
            local::local_info,
            voice::voice_status,
            voice::tts_speak,
            voice::tts_prepare,
            voice::stt_transcribe,
            voice::voice_download,
            voice::voice_cancel_download,
            voice::voice_remove,
            voice::voice_warm,
            capture::list_windows,
            hands::screen_look,
            hands::screen_act,
            hands::screen_answer,
            hands::screen_routines,
            hands::screen_forget_routine,
            hands::screen_replay,
            planner::screen_plan,
            planner::screen_plan_warm,
            hands::screen_resume,
            correct::screen_correct,
            correct::screen_hold,
            instant::screen_instant,
            capture::capture_window,
            capture::studio_shot,
            capture::read_image_text,
            listen::listen_start,
            listen::listen_feed,
            listen::listen_finish,
            listen::listen_cancel,
            listen::listen_join,
            apps::open_app,
            mcp::open_quick_session,
            listen::set_voice_hotkey,
            companion::companion_show,
            companion::companion_hide,
            companion::companion_drag,
            companion::companion_place,
            companion::companion_keep,
            companion::companion_hits,
            companion::companion_report,
            router::route_command,
            router::remember_heard_app,
            router::forget_heard_apps,
            router::heard_apps,
            router::forget_heard_app,
            conn::connections,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::login_open,
        ])
        .build(tauri::generate_context!())
        .expect("error while building agent-rs");

    app.run(|app, event| {
        // Closed from the taskbar while the orb is out: without this window
        // nothing hears or moves the orb, so it goes too and the app ends.
        if let RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } = &event
        {
            if label == "main" {
                if let Some(orb) = app.get_webview_window(companion::LABEL) {
                    let _ = orb.destroy();
                }
            }
        }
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
            // All at once: one by one, a slow exit on each adds up on close.
            tauri::async_runtime::block_on(async {
                let kills: Vec<_> = chats
                    .into_iter()
                    .map(|s| tauri::async_runtime::spawn(async move { s.kill().await }))
                    .collect();
                for k in kills {
                    let _ = k.await;
                }
            });
            for (_, mut p) in core.ptys.lock().unwrap().drain() {
                let _ = p.killer.kill();
            }
            // On macOS and Linux, whatever the sessions started goes too.
            agent_cc::job::end_all();
        }
    });
}
