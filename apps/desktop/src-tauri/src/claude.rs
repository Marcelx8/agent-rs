//! Claude Code's login and what its sessions offer (commands, skills,
//! models), as the app has seen them this run.

use crate::{Core, CoreState};
use agent_cc::{Agent, Capabilities, LoginCheck, ModelOption, SlashCommand};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct ClaudeInfo {
    /// The last real use of the login this run.
    pub check: Option<LoginCheck>,
    pub checking: bool,
    /// Models from the newest session's `initialize` answer.
    pub models: Vec<ModelOption>,
    /// Commands and skills, by task folder (project ones differ per folder).
    pub commands: HashMap<PathBuf, Vec<SlashCommand>>,
    /// The newest list from any folder, for folders not seen yet.
    pub any_commands: Vec<SlashCommand>,
    /// Where the newest session said its credentials came from.
    pub account: Value,
}

fn now_ms() -> u64 {
    agent_store::now_ms()
}

fn emit(app: &AppHandle, core: &Core) {
    let check = core.claude.lock().unwrap().check.clone();
    let _ = app.emit("claude-login", json!({ "check": check }));
}

/// A turn finished without an error: the login works.
pub fn login_worked(app: &AppHandle, core: &Core) {
    let changed = {
        let mut c = core.claude.lock().unwrap();
        let was_ok = c.check.as_ref().is_some_and(|k| k.ok);
        c.check = Some(LoginCheck {
            ok: true,
            at: now_ms(),
            message: None,
        });
        !was_ok
    };
    if changed {
        emit(app, core);
    }
}

/// Claude refused the login (expired, revoked or missing).
pub fn login_rejected(app: &AppHandle, core: &Core, text: &str) {
    core.claude.lock().unwrap().check = Some(LoginCheck {
        ok: false,
        at: now_ms(),
        message: Some(text.trim().chars().take(300).collect()),
    });
    emit(app, core);
}

pub fn got_capabilities(app: &AppHandle, core: &Arc<Core>, task_id: &str, caps: Capabilities) {
    let Ok(task) = core.task(task_id) else { return };
    {
        let mut c = core.claude.lock().unwrap();
        if !caps.models.is_empty() {
            c.models = caps.models.clone();
        }
        if !caps.commands.is_empty() {
            c.any_commands = caps.commands.clone();
            c.commands.insert(task.cwd.clone(), caps.commands);
        }
        c.account = caps.account;
    }
    let _ = app.emit("claude-caps", json!({ "taskId": task_id, "cwd": task.cwd }));
}

/// Run a real login check in the background and report it.
pub fn recheck(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let core = app.state::<Arc<Core>>().inner().clone();
        run_check(&app, &core).await;
    });
}

async fn run_check(app: &AppHandle, core: &Arc<Core>) -> LoginCheck {
    {
        let mut c = core.claude.lock().unwrap();
        c.checking = true;
    }
    let _ = app.emit("claude-login", json!({ "checking": true }));
    let settings = core.settings();
    let check =
        agent_cc::check_claude_login(&settings.default_backend, settings.paths(Agent::Claude))
            .await;
    {
        let mut c = core.claude.lock().unwrap();
        c.checking = false;
        c.check = Some(check.clone());
    }
    emit(app, core);
    check
}

/// Use the login for real (one tiny request) and say whether it worked.
#[tauri::command]
pub async fn check_claude_login(app: AppHandle, core: CoreState<'_>) -> Result<LoginCheck, String> {
    let core = core.inner().clone();
    Ok(run_check(&app, &core).await)
}

/// What the app knows about Claude's login this run, and which variables in
/// the app's environment would override the saved /login.
#[tauri::command]
pub fn claude_login_info(core: CoreState<'_>) -> Value {
    let c = core.claude.lock().unwrap();
    json!({
        "check": c.check,
        "checking": c.checking,
        "account": c.account,
        "tokenVars": agent_cc::env::token_vars_present(),
        "loginOnly": agent_cc::env::login_only(),
    })
}

/// Slash commands and skills for a task's folder.
#[tauri::command]
pub fn task_commands(core: CoreState<'_>, task_id: String) -> Vec<SlashCommand> {
    let Ok(task) = core.task(&task_id) else {
        return Vec::new();
    };
    let c = core.claude.lock().unwrap();
    c.commands
        .get(&task.cwd)
        .cloned()
        .unwrap_or_else(|| c.any_commands.clone())
}
