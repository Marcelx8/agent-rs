//! Terminal mode: the real Claude Code screen in a pseudo-terminal, shown with
//! xterm.js. The session id is fixed per task, so reopening resumes it.

use crate::{spec_for, Core, CoreState};
use agent_cc::{Backend, Mode};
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
}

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
    let size = PtySize {
        rows: rows.max(5),
        cols: cols.max(20),
        pixel_width: 0,
        pixel_height: 0,
    };
    if let Some(run) = core.ptys.lock().unwrap().get(&task_id) {
        let _ = run.master.resize(size);
        let replay: Vec<u8> = run.scrollback.lock().unwrap().iter().copied().collect();
        return Ok(json!({ "attached": true, "replay": b64(&replay) }));
    }

    let task = core.task(&task_id)?;
    let id = task
        .claude_session_id
        .clone()
        .ok_or("This task has no session id; make a new terminal task.")?;
    let resume = match task.backend {
        Backend::Native => native_session_exists(&id).unwrap_or(task.started),
        Backend::Wsl { .. } => task.started,
    };
    let spec = if resume {
        spec_for(&task, Mode::Terminal, Some(id.clone()), None)
    } else {
        spec_for(&task, Mode::Terminal, None, Some(id.clone()))
    };
    let settings = core.settings();
    let launch = agent_cc::launch::build(&spec, &settings.paths).map_err(|e| e.to_string())?;

    let pair = native_pty_system()
        .openpty(size)
        .map_err(|e| format!("couldn't open a terminal: {e}"))?;
    let mut cmd = CommandBuilder::new(&launch.program);
    cmd.args(&launch.args);
    if let Some(d) = &launch.cwd {
        cmd.cwd(d);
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

    core.ptys.lock().unwrap().insert(
        task_id.clone(),
        PtyRun {
            writer,
            master: pair.master,
            killer,
            scrollback: scrollback.clone(),
        },
    );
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

    // Reader: forward output in small batches; a blocking read costs no CPU while idle.
    let app_r = app.clone();
    let id_r = task_id.clone();
    let sb = scrollback.clone();
    std::thread::Builder::new()
        .name(format!("pty-{task_id}"))
        .spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        {
                            let mut sb = sb.lock().unwrap();
                            sb.extend(&buf[..n]);
                            let over = sb.len().saturating_sub(SCROLLBACK);
                            sb.drain(..over);
                        }
                        let _ = app_r.emit(
                            "pty-data",
                            json!({ "taskId": id_r, "data": b64(&buf[..n]) }),
                        );
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;

    // Waiter: report the exit, and undo `started` if a resume failed at once.
    let started_at = Instant::now();
    let app_w = app.clone();
    let id_w = task_id.clone();
    std::thread::Builder::new()
        .name(format!("pty-wait-{task_id}"))
        .spawn(move || {
            let status = child.wait();
            let core = app_w.state::<Arc<Core>>();
            core.ptys.lock().unwrap().remove(&id_w);
            let code = status.as_ref().map(|s| s.exit_code()).ok();
            let ok = status.as_ref().map(|s| s.success()).unwrap_or(false);
            if resume && !ok && started_at.elapsed() < Duration::from_secs(5) {
                // Most likely Claude Code had no saved conversation to resume.
                core.update_task(&app_w, &id_w, false, |t| t.started = false);
                core.record(&app_w, &id_w, json!({ "kind": "notice", "text": "Couldn't resume the saved conversation. Open the terminal again to start a fresh one." }));
            }
            core.record(&app_w, &id_w, json!({ "kind": "terminal_end", "code": code }));
            core.set_live(&app_w, &id_w, |l| l.state = "stopped".into());
            let _ = app_w.emit("pty-exit", json!({ "taskId": id_w, "code": code }));
        })
        .map_err(|e| e.to_string())?;

    Ok(json!({ "attached": false, "replay": "" }))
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
