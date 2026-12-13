//! Chat mode: headless Claude Code sessions with permission asks in the app.

use crate::{spec_for, Core, CoreState};
use agent_cc::{ChatSession, Incoming, Mode, PermissionRequest, SessionEvent};
use agent_core::tools::{verdict, Verdict};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

static GENERATION: AtomicU64 = AtomicU64::new(1);

pub struct ChatRun {
    pub session: ChatSession,
    /// Asks waiting for the person, by request id.
    pub pending: HashMap<String, Pending>,
    /// Which process this is, so a late exit of an old one is ignored.
    pub generation: u64,
}

#[derive(Clone)]
pub struct Pending {
    pub request: PermissionRequest,
    pub verdict: Verdict,
    pub risk: agent_core::Risk,
}

impl Pending {
    fn to_json(&self, task_id: &str) -> Value {
        json!({
            "taskId": task_id,
            "requestId": self.request.request_id,
            "toolName": self.request.tool_name,
            "input": self.request.input,
            "toolUseId": self.request.tool_use_id,
            "title": self.request.title,
            "description": self.request.description,
            "risk": self.risk,
            "verdict": self.verdict,
        })
    }
}

fn pending_list(core: &Core, task_id: &str) -> Vec<Value> {
    core.chats
        .lock()
        .unwrap()
        .get(task_id)
        .map(|r| r.pending.values().map(|p| p.to_json(task_id)).collect())
        .unwrap_or_default()
}

/// Start the task's session if it isn't running. Resumes the Claude Code
/// session when the task has one.
pub fn ensure_session(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
) -> Result<ChatSession, String> {
    if let Some(run) = core.chats.lock().unwrap().get(task_id) {
        return Ok(run.session.clone());
    }
    let task = core.task(task_id)?;
    let settings = core.settings();
    let spec = spec_for(&task, Mode::Chat, task.session_id.clone(), None);
    let mut launch =
        agent_cc::launch::build(&spec, settings.paths(task.agent)).map_err(|e| e.to_string())?;
    if task.role.as_deref() == Some("main") {
        launch.args.extend(crate::mcp::main_args(app, core)?);
    }
    core.set_live(app, task_id, |l| {
        l.state = "starting".into();
        l.error = None;
        l.auth_error = false;
    });
    let (session, events) = ChatSession::spawn(&launch).map_err(|e| e.to_string())?;
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed);
    core.chats.lock().unwrap().insert(
        task_id.to_string(),
        ChatRun {
            session: session.clone(),
            pending: HashMap::new(),
            generation,
        },
    );
    core.record(
        app,
        task_id,
        json!({ "kind": "session_start", "resume": task.session_id, "program": launch.program }),
    );
    let app2 = app.clone();
    let id = task_id.to_string();
    tauri::async_runtime::spawn(pump(app2, id, generation, events));
    Ok(session)
}

/// Turn session events into log entries, auto-answers and UI updates.
async fn pump(
    app: AppHandle,
    task_id: String,
    generation: u64,
    mut events: tokio::sync::mpsc::UnboundedReceiver<SessionEvent>,
) {
    let core = app.state::<Arc<Core>>().inner().clone();
    let mut stderr_lines = 0usize;
    while let Some(ev) = events.recv().await {
        match ev {
            SessionEvent::Message(Incoming::Init {
                session_id, model, ..
            }) => {
                core.update_task(&app, &task_id, false, |t| {
                    t.session_id = Some(session_id.clone())
                });
                core.record(
                    &app,
                    &task_id,
                    json!({ "kind": "init", "sessionId": session_id, "model": model }),
                );
            }
            SessionEvent::Message(Incoming::TextDelta {
                text,
                parent_tool_use_id,
            }) => {
                if parent_tool_use_id.is_none() {
                    let _ = app.emit("task-delta", json!({ "taskId": task_id, "text": text }));
                }
            }
            SessionEvent::Message(Incoming::Assistant {
                message,
                parent_tool_use_id,
                error,
            }) => {
                let text = message_text(&message);
                core.record(
                    &app,
                    &task_id,
                    json!({ "kind": "assistant", "message": message, "parent": parent_tool_use_id, "error": error }),
                );
                if error.is_some() && agent_cc::protocol::is_auth_failure(error.as_deref(), &text) {
                    auth_failed(&app, &core, &task_id, &text);
                }
            }
            SessionEvent::Message(Incoming::User {
                message,
                parent_tool_use_id,
            }) => {
                core.record(&app, &task_id, json!({ "kind": "tool_result", "message": message, "parent": parent_tool_use_id }));
            }
            SessionEvent::Message(Incoming::PermissionRequest(req)) => {
                on_permission(&app, &core, &task_id, req);
            }
            SessionEvent::Message(Incoming::ControlCancel { request_id }) => {
                if let Some(run) = core.chats.lock().unwrap().get_mut(&task_id) {
                    run.pending.remove(&request_id);
                }
                core.record(
                    &app,
                    &task_id,
                    json!({ "kind": "ask_cancelled", "requestId": request_id }),
                );
                refresh_live(&app, &core, &task_id, None);
            }
            SessionEvent::Message(Incoming::Result(r)) => {
                let text = r.result.clone().unwrap_or_default();
                let auth = r.is_error && agent_cc::protocol::is_auth_failure(None, &text);
                if auth {
                    // Usually already reported by the assistant line; harmless twice.
                    let already = core
                        .live
                        .lock()
                        .unwrap()
                        .get(&task_id)
                        .is_some_and(|l| l.auth_error);
                    if !already {
                        auth_failed(&app, &core, &task_id, &text);
                    }
                } else if !r.is_error {
                    crate::claude::login_worked(&app, &core);
                }
                core.update_task(&app, &task_id, true, |t| {
                    t.total_cost_usd += r.total_cost_usd.unwrap_or(0.0);
                    if let Some(text) = &r.result {
                        t.last_result = Some(text.chars().take(280).collect());
                    }
                    if let Some(id) = &r.session_id {
                        t.session_id = Some(id.clone());
                    }
                });
                core.record(&app, &task_id, json!({ "kind": "result", "result": r }));
                refresh_live(
                    &app,
                    &core,
                    &task_id,
                    Some(if r.is_error { "error" } else { "idle" }),
                );
                crate::mcp::report_to_main(&app, &core, &task_id, &r);
            }
            SessionEvent::Message(Incoming::ControlResponse {
                ok: false, error, ..
            }) => {
                core.record(&app, &task_id, json!({ "kind": "notice", "text": error.unwrap_or_else(|| "A control request failed.".into()) }));
            }
            SessionEvent::Message(Incoming::ControlResponse {
                ok: true, response, ..
            }) => {
                if let Some(caps) = agent_cc::protocol::capabilities(&response) {
                    crate::claude::got_capabilities(&app, &core, &task_id, caps);
                }
            }
            SessionEvent::Message(_) => {}
            SessionEvent::Stderr { line } => {
                // Keep the log readable if something prints a flood.
                stderr_lines += 1;
                if stderr_lines <= 200 {
                    core.record(&app, &task_id, json!({ "kind": "stderr", "line": line }));
                }
            }
            SessionEvent::Exited { code } => {
                let mine = {
                    let mut chats = core.chats.lock().unwrap();
                    match chats.get(&task_id) {
                        Some(r) if r.generation == generation => {
                            chats.remove(&task_id);
                            true
                        }
                        _ => false,
                    }
                };
                core.record(
                    &app,
                    &task_id,
                    json!({ "kind": "session_end", "code": code }),
                );
                if mine {
                    let failed = matches!(code, Some(c) if c != 0);
                    core.set_live(&app, &task_id, |l| {
                        l.state = if failed {
                            "error".into()
                        } else {
                            "stopped".into()
                        };
                        l.pending.clear();
                        l.error = failed.then(|| {
                            format!(
                                "Claude Code stopped (exit code {}). See the log above.",
                                code.unwrap_or(-1)
                            )
                        });
                    });
                }
                break;
            }
        }
    }
}

fn refresh_live(app: &AppHandle, core: &Core, task_id: &str, state_if_none_pending: Option<&str>) {
    let pending = pending_list(core, task_id);
    core.set_live(app, task_id, |l| {
        if !pending.is_empty() {
            l.state = "waiting".into();
        } else if let Some(s) = state_if_none_pending {
            l.state = s.into();
        } else if l.state == "waiting" {
            l.state = "running".into();
        }
        l.pending = pending;
    });
}

/// What "always allow" remembers. Shell commands are split by risk, so allowing
/// `npm test` for the task doesn't also allow `git push`.
pub fn always_key(tool: &str, risk: agent_core::Risk) -> String {
    use agent_core::Risk;
    if tool == "Bash" || tool == "PowerShell" {
        let kind = match risk {
            Risk::Read => "reads",
            Risk::Reversible => "local changes",
            Risk::External => "outside this machine",
            Risk::Irreversible => "can't be undone",
        };
        format!("{tool} ({kind})")
    } else {
        tool.to_string()
    }
}

fn on_permission(app: &AppHandle, core: &Arc<Core>, task_id: &str, req: PermissionRequest) {
    let Ok(task) = core.task(task_id) else { return };
    let (risk, v) = verdict(&req.tool_name, &req.input, task.floor, task.level);
    let key = always_key(&req.tool_name, risk);
    let standing = v == Verdict::Ask && task.always_allow.contains(&key);
    let session = core
        .chats
        .lock()
        .unwrap()
        .get(task_id)
        .map(|r| r.session.clone());
    let Some(session) = session else { return };

    if !v.needs_person() || standing {
        let _ = session.allow(&req.request_id, req.input.clone());
        core.record(
            app,
            task_id,
            json!({
                "kind": "auto_allowed",
                "toolName": req.tool_name,
                "input": req.input,
                "risk": risk,
                "flagged": v == Verdict::AllowAndFlag,
                "why": if standing { "always allowed in this task" } else { "trust level" },
            }),
        );
        return;
    }

    let p = Pending {
        request: req,
        verdict: v,
        risk,
    };
    core.record(
        app,
        task_id,
        json!({ "kind": "ask", "ask": p.to_json(task_id) }),
    );
    let (tool, input) = (p.request.tool_name.clone(), p.request.input.clone());
    if let Some(run) = core.chats.lock().unwrap().get_mut(task_id) {
        run.pending.insert(p.request.request_id.clone(), p);
    }
    refresh_live(app, core, task_id, None);
    crate::mcp::ask_to_main(app, core, task_id, &tool, &input);
    // Flash the taskbar so a waiting task is noticed from another window.
    if let Some(w) = app.get_webview_window("main") {
        if !w.is_focused().unwrap_or(true) {
            let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::always_key;
    use agent_core::Risk;

    #[test]
    fn always_allow_keeps_shell_risks_apart() {
        assert_eq!(always_key("Bash", Risk::Reversible), "Bash (local changes)");
        assert_ne!(
            always_key("Bash", Risk::Reversible),
            always_key("Bash", Risk::External)
        );
        assert_eq!(always_key("Edit", Risk::Reversible), "Edit");
    }
}

#[tauri::command]
pub async fn send_message(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    text: String,
) -> Result<(), String> {
    // Async so it runs on the tokio runtime the session's tasks need.
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("Type a message first.".into());
    }
    let core = core.inner().clone();
    send_text(
        &app,
        &core,
        &task_id,
        &text,
        json!({ "kind": "prompt", "text": text }),
    )
}

/// Send `text` as the next user message of a chat task, starting or resuming
/// its session if needed. `entry` is what the log shows for it.
pub fn send_text(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
    text: &str,
    entry: Value,
) -> Result<(), String> {
    let session = ensure_session(app, core, task_id)?;
    core.record(app, task_id, entry);
    session.send_prompt(text).map_err(|e| e.to_string())?;
    core.update_task(app, task_id, true, |_| {});
    core.set_live(app, task_id, |l| l.auth_error = false);
    refresh_live(app, core, task_id, Some("running"));
    Ok(())
}

/// The plain text of an assistant message.
pub fn message_text(message: &Value) -> String {
    message["content"]
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

fn auth_failed(app: &AppHandle, core: &Arc<Core>, task_id: &str, text: &str) {
    core.record(app, task_id, json!({ "kind": "auth_error", "text": text }));
    core.set_live(app, task_id, |l| l.auth_error = true);
    crate::claude::login_rejected(app, core, text);
}

/// After a new Claude sign-in: sessions started with the old token can't
/// use the new one, so end the ones that aren't mid-turn. Their next message
/// resumes the same conversation with the new login.
pub fn after_claude_login(app: &AppHandle, core: &Core) {
    let idle: Vec<(String, ChatSession)> = {
        let live = core.live.lock().unwrap();
        let mut chats = core.chats.lock().unwrap();
        let ids: Vec<String> = chats
            .iter()
            .filter(|(id, run)| {
                run.pending.is_empty()
                    && !live
                        .get(*id)
                        .is_some_and(|l| l.state == "running" || l.state == "starting")
            })
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| chats.remove(&id).map(|r| (id, r.session)))
            .collect()
    };
    for (id, s) in idle {
        tauri::async_runtime::spawn(async move { s.kill().await });
        core.set_live(app, &id, |l| {
            l.state = "stopped".into();
            l.auth_error = false;
            l.error = None;
        });
    }
    crate::claude::recheck(app);
}

/// Start the task's session without sending anything, so its commands,
/// skills and models are known before the first message.
#[tauri::command]
pub async fn warm_session(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
) -> Result<(), String> {
    let core = core.inner().clone();
    let task = core.task(&task_id)?;
    if task.mode != Mode::Chat || task.archived {
        return Ok(());
    }
    ensure_session(&app, &core, &task_id)?;
    let starting = core
        .live
        .lock()
        .unwrap()
        .get(&task_id)
        .is_some_and(|l| l.state == "starting");
    if starting {
        core.set_live(&app, &task_id, |l| l.state = "idle".into());
    }
    Ok(())
}

/// Start a fresh conversation in the same task (like /clear).
#[tauri::command]
pub async fn new_conversation(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
) -> Result<(), String> {
    let core = core.inner().clone();
    let run = core.chats.lock().unwrap().remove(&task_id);
    if let Some(run) = run {
        if !run.pending.is_empty() {
            core.chats.lock().unwrap().insert(task_id, run);
            return Err("Answer the waiting question first.".into());
        }
        run.session.kill().await;
    }
    core.update_task(&app, &task_id, false, |t| t.session_id = None);
    core.record(
        &app,
        &task_id,
        json!({ "kind": "notice", "text": "Started a new conversation. The next message begins fresh." }),
    );
    core.set_live(&app, &task_id, |l| {
        l.state = "idle".into();
        l.error = None;
        l.auth_error = false;
    });
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    Allow,
    /// Allow now and for the rest of this task (same tool).
    Always,
    Deny,
    /// Deny and stop the turn.
    DenyAndStop,
}

#[tauri::command]
pub fn respond_permission(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    request_id: String,
    decision: Decision,
    message: Option<String>,
    edited_input: Option<Value>,
) -> Result<(), String> {
    let core = core.inner().clone();
    let (session, pending) = {
        let mut chats = core.chats.lock().unwrap();
        let run = chats
            .get_mut(&task_id)
            .ok_or("This task's session has ended; the request is gone.")?;
        let p = run
            .pending
            .remove(&request_id)
            .ok_or("That request was already answered.")?;
        (run.session.clone(), p)
    };
    let tool = pending.request.tool_name.clone();
    let key = always_key(&tool, pending.risk);
    let result = match decision {
        Decision::Allow | Decision::Always => {
            let input = edited_input.unwrap_or_else(|| pending.request.input.clone());
            if matches!(decision, Decision::Always) && pending.verdict == Verdict::Ask {
                let key = key.clone();
                core.update_task(&app, &task_id, false, |t| {
                    if !t.always_allow.contains(&key) {
                        t.always_allow.push(key);
                    }
                });
            }
            session.allow(&request_id, input)
        }
        Decision::Deny => session.deny(&request_id, message.as_deref().unwrap_or(""), false),
        Decision::DenyAndStop => session.deny(&request_id, message.as_deref().unwrap_or(""), true),
    };
    core.record(
        &app,
        &task_id,
        json!({
            "kind": "decision",
            "requestId": request_id,
            "toolName": tool,
            "alwaysKey": key,
            "decision": match decision {
                Decision::Allow => "allow",
                Decision::Always => "always",
                Decision::Deny => "deny",
                Decision::DenyAndStop => "deny_and_stop",
            },
            "message": message,
        }),
    );
    refresh_live(&app, &core, &task_id, None);
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn interrupt_task(app: AppHandle, core: CoreState<'_>, task_id: String) -> Result<(), String> {
    let session = core
        .chats
        .lock()
        .unwrap()
        .get(&task_id)
        .map(|r| r.session.clone());
    if let Some(s) = session {
        s.interrupt().map_err(|e| e.to_string())?;
        core.record(
            &app,
            &task_id,
            json!({ "kind": "notice", "text": "Interrupted." }),
        );
    }
    Ok(())
}

/// End the task's Claude Code process. The conversation can be resumed.
#[tauri::command]
pub async fn stop_task(core: CoreState<'_>, task_id: String) -> Result<(), String> {
    let session = core
        .chats
        .lock()
        .unwrap()
        .get(&task_id)
        .map(|r| r.session.clone());
    if let Some(s) = session {
        s.kill().await;
    }
    Ok(())
}
