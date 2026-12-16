//! Terminal mode: the agent's own screen in a pseudo-terminal, shown with
//! xterm.js. Claude and Gemini get a fixed session id per task, so reopening
//! resumes it; Codex resumes the folder's most recent session. The same
//! machinery runs each agent's own sign-in.

use crate::{spec_for, Core, CoreState};
use agent_cc::{Agent, Backend, Mode};
use base64::Engine;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Bytes of output kept so a re-opened view can redraw the screen.
const SCROLLBACK: usize = 512 * 1024;

pub struct PtyRun {
    pub writer: Box<dyn Write + Send>,
    pub master: Box<dyn MasterPty + Send>,
    pub killer: Box<dyn ChildKiller + Send + Sync>,
    pub scrollback: Arc<Mutex<VecDeque<u8>>>,
    /// Tells a restarted terminal apart from the one it replaced.
    pub generation: u64,
}

static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Does Claude Code already have a saved conversation with this id?
/// Only checkable for the native backend; WSL tasks trust the `started` flag.
fn native_session_exists(id: &str) -> Option<bool> {
    let root = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|h| PathBuf::from(h).join(".claude"))
        })?;
    let projects = std::fs::read_dir(root.join("projects")).ok()?;
    let file = format!("{id}.jsonl");
    Some(projects.flatten().any(|d| d.path().join(&file).is_file()))
}

/// Prefix of the terminal key for an agent's sign-in screen.
pub const LOGIN_PREFIX: &str = "login:";

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(5),
        cols: cols.max(20),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Re-attach to a running terminal: resize it and return its saved output.
fn reattach(core: &Core, key: &str, size: PtySize) -> Option<Value> {
    let ptys = core.ptys.lock().unwrap();
    let run = ptys.get(key)?;
    let _ = run.master.resize(size);
    let replay: Vec<u8> = run.scrollback.lock().unwrap().iter().copied().collect();
    Some(json!({ "attached": true, "replay": b64(&replay) }))
}

/// Start `launch` in a new pseudo-terminal under `key`, stream its output
/// as `pty-data`, and call `on_exit(success, seconds alive)` when it ends.
fn spawn(
    app: &AppHandle,
    core: &Core,
    key: &str,
    agent: Agent,
    launch: &agent_cc::Launch,
    size: PtySize,
    on_exit: impl FnOnce(&AppHandle, &Core, Option<u32>, bool, Duration) + Send + 'static,
) -> Result<u64, String> {
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|e| format!("couldn't open a terminal: {e}"))?;
    let mut cmd = CommandBuilder::new(&launch.program);
    cmd.args(&launch.args);
    if let Some(d) = &launch.cwd {
        cmd.cwd(d);
    }
    for k in agent_cc::env::removals(agent) {
        cmd.env_remove(k);
    }
    if let Some(p) = agent_cc::path::search_path() {
        cmd.env("PATH", p);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("couldn't start {}: {e}", launch.program.display()))?;
    drop(pair.slave);
    if let Some(pid) = child.process_id() {
        agent_cc::job::adopt(pid);
    }
    let killer = child.clone_killer();
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let scrollback = Arc::new(Mutex::new(VecDeque::with_capacity(64 * 1024)));
    let generation = GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    core.ptys.lock().unwrap().insert(
        key.to_string(),
        PtyRun {
            writer,
            master: pair.master,
            killer,
            scrollback: scrollback.clone(),
            generation,
        },
    );

    // Reader: forward output; a blocking read costs no CPU while idle.
    let app_r = app.clone();
    let key_r = key.to_string();
    std::thread::Builder::new()
        .name(format!("pty-{key}"))
        .spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        {
                            let mut sb = scrollback.lock().unwrap();
                            sb.extend(&buf[..n]);
                            let over = sb.len().saturating_sub(SCROLLBACK);
                            sb.drain(..over);
                        }
                        let _ = app_r.emit(
                            "pty-data",
                            json!({ "taskId": key_r, "data": b64(&buf[..n]) }),
                        );
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;

    let started_at = Instant::now();
    let app_w = app.clone();
    let key_w = key.to_string();
    std::thread::Builder::new()
        .name(format!("pty-wait-{key}"))
        .spawn(move || {
            let status = child.wait();
            let core = app_w.state::<Arc<Core>>();
            {
                let mut ptys = core.ptys.lock().unwrap();
                if ptys.get(&key_w).is_some_and(|r| r.generation != generation) {
                    // Replaced by a newer terminal under the same key.
                    return;
                }
                ptys.remove(&key_w);
            }
            let code = status.as_ref().map(|s| s.exit_code()).ok();
            let ok = status.as_ref().map(|s| s.success()).unwrap_or(false);
            on_exit(&app_w, &core, code, ok, started_at.elapsed());
            let _ = app_w.emit(
                "pty-exit",
                json!({ "taskId": key_w, "code": code, "generation": generation }),
            );
        })
        .map_err(|e| e.to_string())?;
    Ok(generation)
}

/// Open (or re-attach to) the task's terminal. Returns the saved output so
/// the view can redraw.
#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    cols: u16,
    rows: u16,
) -> Result<Value, String> {
    let size = size(cols, rows);
    if let Some(v) = reattach(&core, &task_id, size) {
        return Ok(v);
    }

    let task = core.task(&task_id)?;
    let id = task.session_id.clone().unwrap_or_default();
    if task.agent.takes_session_id() && id.is_empty() {
        return Err("This task has no session id; make a new terminal task.".into());
    }
    let resume = match (task.agent, &task.backend) {
        (Agent::Claude, Backend::Native) => native_session_exists(&id).unwrap_or(task.started),
        _ => task.started,
    };
    let spec = if resume {
        spec_for(&task, Mode::Terminal, Some(id.clone()), None)
    } else {
        spec_for(&task, Mode::Terminal, None, Some(id.clone()))
    };
    let settings = core.settings();
    let launch =
        agent_cc::launch::build(&spec, settings.paths(task.agent)).map_err(|e| e.to_string())?;

    let label = task.agent.label();
    let id_w = task_id.clone();
    spawn(
        &app,
        &core,
        &task_id,
        task.agent,
        &launch,
        size,
        move |app, core, code, ok, alive| {
            if resume && !ok && alive < Duration::from_secs(5) {
                // Most likely the agent had no saved conversation to resume.
                core.update_task(app, &id_w, false, |t| t.started = false);
                core.record(app, &id_w, json!({ "kind": "notice", "text": format!("{label} couldn't resume the saved conversation. Open the terminal again to start a fresh one.") }));
            }
            core.record(app, &id_w, json!({ "kind": "terminal_end", "code": code }));
            core.set_live(app, &id_w, |l| l.state = "stopped".into());
        },
    )?;
    core.update_task(&app, &task_id, true, |t| t.started = true);
    core.record(
        &app,
        &task_id,
        json!({ "kind": "terminal_start", "resume": resume }),
    );
    core.set_live(&app, &task_id, |l| {
        l.state = "running".into();
        l.error = None;
    });
    Ok(json!({ "attached": false, "replay": "" }))
}

/// Start the terminal that runs an agent's own sign-in.
/// When it ends the UI checks the agent's status again.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn login_open(
    app: AppHandle,
    core: CoreState<'_>,
    agent: Agent,
    backend: Backend,
    device_code: bool,
    cols: u16,
    rows: u16,
) -> Result<Value, String> {
    let key = format!("{LOGIN_PREFIX}{}", agent.id());
    let size = size(cols, rows);
    // A sign-in is shown in one place only: start over rather than re-attach.
    // The old one stays in the map until the new one replaces it, so its exit
    // is recognised as superseded and not reported.
    if let Some(old) = core.ptys.lock().unwrap().get_mut(&key) {
        let _ = old.killer.kill();
    }
    let settings = core.settings();
    let dir = match backend {
        // Gemini CLI asks whether to trust the folder it starts in, so give it
        // an empty one of ours rather than the home folder.
        Backend::Native if agent == Agent::Gemini => {
            let d = core.store.lock().unwrap().dir().join("sign-in");
            std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            d
        }
        Backend::Native => crate::home_dir(),
        Backend::Wsl { .. } => "~".into(),
    };
    let mut launch = agent_cc::launch::base(agent, &backend, settings.paths(agent), &dir)
        .map_err(|e| e.to_string())?;
    launch.args.extend(agent.login_args(device_code));
    let generation = spawn(
        &app,
        &core,
        &key,
        agent,
        &launch,
        size,
        move |app, core, _, _, _| {
            if agent == Agent::Claude {
                // A new login: sessions started with the old token must restart.
                crate::chat::after_claude_login(app, core);
            }
        },
    )?;
    Ok(json!({ "attached": false, "replay": "", "generation": generation }))
}

#[tauri::command]
pub fn pty_write(core: CoreState<'_>, task_id: String, data: String) -> Result<(), String> {
    let mut ptys = core.ptys.lock().unwrap();
    let run = ptys
        .get_mut(&task_id)
        .ok_or("The terminal isn't running.")?;
    run.writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    run.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(
    core: CoreState<'_>,
    task_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    if let Some(run) = core.ptys.lock().unwrap().get(&task_id) {
        run.master
            .resize(PtySize {
                rows: rows.max(5),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn pty_kill(core: CoreState<'_>, task_id: String) -> Result<(), String> {
    if let Some(run) = core.ptys.lock().unwrap().get_mut(&task_id) {
        run.killer.kill().map_err(|e| e.to_string())?;
    }
    Ok(())
}
