//! Chat mode: headless Claude Code sessions with permission asks in the app.

use crate::{carry, spec_for, Core, CoreState};
use agent_cc::{Agent, ChatSession, Incoming, Mode, PermissionRequest, SessionEvent};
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
    /// The person ended it with End session, so its exit isn't a crash.
    pub user_stop: bool,
    /// Carrying a long conversation on in a fresh session.
    pub carry: carry::Track,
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
    let _one_at_a_time = core.spawning.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(run) = core.chats.lock().unwrap().get(task_id) {
        return Ok(run.session.clone());
    }
    let task = core.task(task_id)?;
    let settings = core.settings();
    let spec = spec_for(&task, Mode::Chat, task.session_id.clone(), None);
    let mut launch =
        agent_cc::launch::build(&spec, settings.paths(task.agent)).map_err(|e| e.to_string())?;
    // Claude Code takes the app's style (reply length, reactions, pushback,
    // kept preferences) as an addition to its system prompt.
    let mut style = crate::style::prompt(&settings);
    // A design system the user chose for this folder.
    if let Some(d) = crate::design::prompt(core, &task.cwd) {
        style = format!("{style}\n{d}");
    }
    if task.role.as_deref() == Some("main") {
        let (args, env) = crate::mcp::main_args(app, core, &style)?;
        launch.args.extend(args);
        launch.env.extend(env);
    } else if task.role.as_deref() == Some("quick") && task.agent == Agent::Claude {
        // The companion's quick questions: no tools and no MCP servers, so it
        // starts fast, can't touch anything, and never stops to ask.
        launch.args.extend([
            "--tools".to_string(),
            String::new(),
            "--strict-mcp-config".to_string(),
            "--append-system-prompt".to_string(),
            format!("{style}\n\n{}", crate::mcp::QUICK_PROMPT),
        ]);
    } else if task.agent == Agent::Claude {
        launch.args.extend(stage_args(&task));
        launch
            .args
            .extend(["--append-system-prompt".to_string(), style]);
    }
    if task.agent == Agent::Claude && task.role.as_deref() != Some("quick") && settings.studio_skills
    {
        let data = core.store.lock().unwrap().dir().to_path_buf();
        launch
            .args
            .extend(crate::teach::args(&data, &task.backend));
    }
    launch.env.extend(carry::env(core, &task));
    core.set_live(app, task_id, |l| {
        l.state = "starting".into();
        l.error = None;
        l.auth_error = false;
    });
    // Starting a process needs the runtime, and a plain command calls this from
    // the window's own thread, which isn't in it.
    let runtime = tauri::async_runtime::handle();
    let _inside = runtime.inner().enter();
    let (session, events) = ChatSession::spawn(&launch).map_err(|e| {
        // Never left on "starting": the next message can try again, and the
        // session says why this one didn't open.
        let why = e.to_string();
        core.set_live(app, task_id, |l| {
            l.state = "stopped".into();
            l.error = Some(why.clone());
        });
        why
    })?;
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed);
    core.chats.lock().unwrap().insert(
        task_id.to_string(),
        ChatRun {
            session: session.clone(),
            pending: HashMap::new(),
            generation,
            user_stop: false,
            carry: carry::Track::new(task.session_id.is_none()),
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

/// What a stage of a method sets for its session. Tools that are off aren't
/// only asked to be left alone: Claude Code doesn't have them.
fn stage_args(task: &agent_store::Task) -> Vec<String> {
    let mut args = Vec::new();
    let mut off = Vec::new();
    if task.reads_only {
        off.push("Edit,MultiEdit,Write,NotebookEdit");
    }
    for o in &task.off {
        match o.as_str() {
            "commands" => off.push("Bash,PowerShell,KillShell"),
            "web" => off.push("WebFetch,WebSearch"),
            "helpers" => off.push("Agent,Task"),
            _ => {}
        }
    }
    if !off.is_empty() {
        args.extend(["--disallowedTools".to_string(), off.join(",")]);
    }
    if let Some(e) = &task.effort {
        args.extend(["--effort".to_string(), e.clone()]);
    }
    if let Some(b) = task.budget_usd {
        args.extend(["--max-budget-usd".to_string(), format!("{b:.4}")]);
    }
    args
}

/// What one turn used. Claude Code gives the session's running total, which
/// starts again from zero when an older version picks a conversation back up.
fn turn_cost(seen: f64, total: f64) -> f64 {
    if total >= seen {
        total - seen
    } else {
        total
    }
}

/// Add what a turn used to its task.
pub fn count_cost(app: &AppHandle, core: &Core, id: &str, r: &agent_cc::TurnResult) -> f64 {
    let mut spent = 0.0;
    if let Some(total) = r.total_cost_usd.filter(|c| *c > 0.0) {
        core.update_task(app, id, false, |t| {
            spent = turn_cost(t.cost_seen, total);
            t.cost_seen = total;
            t.total_cost_usd += spent;
        });
    }
    spent
}

/// Does a stage let this command run without asking? Only a single plain
/// command that starts with one of its words, never something joined on.
fn allowed_start(tool: &str, input: &Value, allow: &[String]) -> bool {
    if tool != "Bash" && tool != "PowerShell" {
        return false;
    }
    let Some(cmd) = input["command"].as_str().map(str::trim) else {
        return false;
    };
    if cmd.contains(|c: char| ";&|<>`$(){}\n\r".contains(c)) {
        return false;
    }
    let words: Vec<&str> = cmd.split_whitespace().collect();
    allow.iter().any(|a| {
        let start: Vec<&str> = a.split_whitespace().collect();
        !start.is_empty() && words.starts_with(&start)
    })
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
    // A resume that dies before Claude says hello means the saved conversation
    // couldn't be opened (deleted, or from another machine).
    let resuming = core
        .task(&task_id)
        .ok()
        .and_then(|t| t.session_id)
        .is_some();
    let mut got_init = false;
    let mut last_stderr: Option<String> = None;
    // What the left panel says it is doing; only sent when it changes.
    let mut activity: Option<String> = None;
    while let Some(ev) = events.recv().await {
        if let SessionEvent::Message(m) = &ev {
            if carry::seen(&app, &core, &task_id, generation, m) {
                continue;
            }
        }
        match ev {
            SessionEvent::Message(Incoming::Init {
                session_id, model, ..
            }) => {
                got_init = true;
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
                    set_activity(&app, &core, &task_id, &mut activity, "Writing a reply");
                }
            }
            SessionEvent::Message(Incoming::Assistant {
                message,
                parent_tool_use_id,
                error,
            }) => {
                let text = message_text(&message);
                if let Some(doing) = activity_of(&message, parent_tool_use_id.is_some()) {
                    set_activity(&app, &core, &task_id, &mut activity, &doing);
                }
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
                activity = None;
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
                } else if agent_cc::protocol::is_network_failure(&text) {
                    core.record(
                        &app,
                        &task_id,
                        json!({ "kind": "net_error", "text": text, "retry": last_prompt(&core, &task_id) }),
                    );
                }
                let spent = count_cost(&app, &core, &task_id, &r);
                core.update_task(&app, &task_id, true, |t| {
                    if let Some(text) = &r.result {
                        t.last_result = Some(crate::style::clean(text).chars().take(280).collect());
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
                crate::methods::finished(&app, &core, &task_id, &r, spent);
                if !r.is_error {
                    crate::habits::finished(&app, &core, &task_id);
                }
                // A finished turn is easy to miss from another window.
                if let Some(w) = app.get_webview_window("main") {
                    if !w.is_focused().unwrap_or(true) {
                        let _ =
                            w.request_user_attention(Some(tauri::UserAttentionType::Informational));
                    }
                }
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
            SessionEvent::Message(Incoming::Other(v)) => {
                if let Some(entry) = system_entry(&v) {
                    core.record(&app, &task_id, entry);
                }
            }
            SessionEvent::Stderr { line } => {
                // Keep the log readable if something prints a flood.
                stderr_lines += 1;
                if !line.trim().is_empty() {
                    last_stderr = Some(line.clone());
                }
                if stderr_lines <= 200 {
                    core.record(&app, &task_id, json!({ "kind": "stderr", "line": line }));
                }
            }
            SessionEvent::Exited { code } => {
                let was = core
                    .live
                    .lock()
                    .unwrap()
                    .get(&task_id)
                    .map(|l| l.state.clone())
                    .unwrap_or_default();
                let mid_turn = matches!(was.as_str(), "running" | "waiting" | "starting");
                let (mine, user_stop, carrying) = {
                    let mut chats = core.chats.lock().unwrap();
                    match chats.get(&task_id) {
                        Some(r) if r.generation == generation => {
                            let r = chats.remove(&task_id).expect("just seen");
                            (true, r.user_stop, r.carry)
                        }
                        _ => (false, false, carry::Track::new(false)),
                    }
                };
                // A process that was already replaced ends quietly: the session goes on.
                if mine {
                    core.record(
                        &app,
                        &task_id,
                        json!({ "kind": "session_end", "code": code }),
                    );
                }
                if carry::died(&app, &core, &task_id, carrying, user_stop) {
                    break;
                }
                if mine && user_stop {
                    // End session: a stop the person asked for, not a crash.
                    core.record(
                        &app,
                        &task_id,
                        json!({ "kind": "notice", "ended": true, "text": "Ended the session. Your next message picks the conversation back up." }),
                    );
                    core.set_live(&app, &task_id, |l| {
                        l.state = "stopped".into();
                        l.pending.clear();
                        l.error = None;
                    });
                    crate::methods::turn_ended(
                        &app,
                        &core,
                        &task_id,
                        Err("You ended the session."),
                    );
                    break;
                }
                let resume_failed = mine && resuming && !got_init && code != Some(0);
                if resume_failed {
                    // Start the next message as a new conversation, so the user isn't
                    // stuck retrying a session Claude can't open. The history stays in the log.
                    core.update_task(&app, &task_id, false, |t| t.session_id = None);
                    carry::lost(&app, &core, &task_id);
                    core.record(
                        &app,
                        &task_id,
                        json!({
                            "kind": "resume_failed",
                            "text": last_stderr.clone(),
                            // Only offer to resend if a message was on its way;
                            // opening the session alone sends nothing.
                            "retry": if mid_turn { last_prompt(&core, &task_id) } else { None },
                        }),
                    );
                    // Not an error: nothing was lost, and the next message just
                    // starts fresh. The card in the conversation says so.
                    core.set_live(&app, &task_id, |l| {
                        l.state = "stopped".into();
                        l.pending.clear();
                        l.error = None;
                    });
                    crate::methods::turn_ended(
                        &app,
                        &core,
                        &task_id,
                        Err("The session couldn't be opened again."),
                    );
                    break;
                }
                if mine && mid_turn {
                    // The process died with a turn under way (crash, killed,
                    // laptop slept). The conversation is saved; the next
                    // message resumes it.
                    core.record(
                        &app,
                        &task_id,
                        json!({ "kind": "crash", "code": code, "retry": last_prompt(&core, &task_id) }),
                    );
                    let r = agent_cc::TurnResult {
                        subtype: "error_during_execution".into(),
                        is_error: true,
                        result: Some("Claude Code stopped in the middle of the turn.".into()),
                        session_id: None,
                        total_cost_usd: None,
                        duration_ms: None,
                        num_turns: None,
                    };
                    crate::mcp::report_to_main(&app, &core, &task_id, &r);
                }
                if mine {
                    let failed = mid_turn || matches!(code, Some(c) if c != 0);
                    core.set_live(&app, &task_id, |l| {
                        l.state = if failed {
                            "error".into()
                        } else {
                            "stopped".into()
                        };
                        l.pending.clear();
                        l.error = failed.then(|| {
                            format!(
                                "Claude Code stopped (exit code {}). Your next message resumes the conversation.",
                                code.map(|c| c.to_string()).unwrap_or_else(|| "none".into())
                            )
                        });
                    });
                    crate::methods::turn_ended(
                        &app,
                        &core,
                        &task_id,
                        Err("Claude Code stopped before it finished."),
                    );
                }
                break;
            }
        }
    }
}

fn set_activity(
    app: &AppHandle,
    core: &Core,
    task_id: &str,
    current: &mut Option<String>,
    doing: &str,
) {
    if current.as_deref() == Some(doing) {
        return;
    }
    *current = Some(doing.to_string());
    let doing = doing.to_string();
    core.set_live(app, task_id, |l| {
        if matches!(l.state.as_str(), "running" | "waiting" | "starting") {
            l.activity = Some(doing);
            l.step_since = agent_store::now_ms();
        }
    });
}

/// What an assistant message shows the session doing, from its last tool
/// call. Work inside a subagent reads as the subagent's.
pub fn activity_of(message: &Value, in_subagent: bool) -> Option<String> {
    let blocks = message.get("content")?.as_array()?;
    let tool = blocks.iter().rev().find(|b| b["type"] == "tool_use")?;
    let name = tool["name"].as_str().unwrap_or("a tool");
    let doing = describe_tool(name, &tool["input"]);
    Some(if in_subagent {
        format!("Subagent: {doing}")
    } else {
        doing
    })
}

/// A tool call in a few plain words, for the session list.
pub fn describe_tool(name: &str, input: &Value) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let file = |k: &str| {
        let p = s(k);
        p.rsplit(['/', '\\']).next().unwrap_or(p).to_string()
    };
    let short = |t: &str, n: usize| {
        let t = t.lines().next().unwrap_or("").trim();
        if t.chars().count() > n {
            format!("{}…", t.chars().take(n).collect::<String>())
        } else {
            t.to_string()
        }
    };
    match name {
        "Bash" | "PowerShell" => format!("Running {}", short(s("command"), 48)),
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => {
            let f = if s("file_path").is_empty() {
                file("notebook_path")
            } else {
                file("file_path")
            };
            format!("Editing {f}")
        }
        "Read" => format!("Reading {}", file("file_path")),
        "Grep" | "Glob" => format!("Searching for {}", short(s("pattern"), 40)),
        "WebSearch" => format!("Searching the web for {}", short(s("query"), 40)),
        "WebFetch" => "Reading a web page".into(),
        "Task" | "Agent" => format!("Running a subagent: {}", short(s("description"), 40)),
        "TodoWrite" => "Updating its to-do list".into(),
        "ExitPlanMode" => "Proposing a plan".into(),
        "mcp__agentrs__start_session" => "Starting a session".into(),
        "mcp__agentrs__send_to_session" => "Messaging a session".into(),
        "mcp__agentrs__read_session" => "Reading a session".into(),
        "mcp__agentrs__list_sessions" => "Checking on sessions".into(),
        "mcp__agentrs__stop_session" => "Interrupting a session".into(),
        "mcp__agentrs__local_model_status" => "Checking the local model".into(),
        "mcp__agentrs__look_at_screen" => "Looking at your screen".into(),
        "mcp__agentrs__comfy_status" => "Checking ComfyUI".into(),
        "mcp__agentrs__comfy_run" => "Starting ComfyUI".into(),
        "mcp__agentrs__list_methods" => "Looking at your methods".into(),
        "mcp__agentrs__run_method" => "Starting a method".into(),
        "mcp__agentrs__run_status" => "Checking on a run".into(),
        "mcp__agentrs__save_method" => "Saving a method".into(),
        "mcp__agentrs__act_on_screen" => "Working on your screen".to_string(),
        n if n.starts_with("mcp__") => {
            let mut parts = n.splitn(3, "__").skip(1);
            let server = parts.next().unwrap_or("a tool");
            let tool = parts.next().unwrap_or("").replace('_', " ");
            format!("Using {server}: {tool}")
        }
        n => format!("Using {n}"),
    }
}

/// The text of the user's last message, to offer sending it again.
pub fn last_prompt(core: &Core, task_id: &str) -> Option<String> {
    let events = core.store.lock().unwrap().read_events(task_id, 400).ok()?;
    events
        .iter()
        .rev()
        .find(|e| e["kind"] == "prompt")
        .and_then(|e| e["text"].as_str().map(String::from))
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
    let by_stage = v == Verdict::Ask && allowed_start(&req.tool_name, &req.input, &task.allow);
    let standing = v == Verdict::Ask && task.always_allow.contains(&key);
    let session = core
        .chats
        .lock()
        .unwrap()
        .get(task_id)
        .map(|r| r.session.clone());
    let Some(session) = session else { return };

    if !v.needs_person() || standing || by_stage {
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
                "why": if standing {
                    "always allowed in this task"
                } else if by_stage {
                    "allowed by this stage of the method"
                } else {
                    "trust level"
                },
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
    fn a_turn_costs_what_the_running_total_grew() {
        use super::turn_cost;
        assert!((turn_cost(0.0, 0.10) - 0.10).abs() < 1e-9);
        assert!((turn_cost(0.10, 0.25) - 0.15).abs() < 1e-9);
        // Picked up by a version that starts counting from zero.
        assert!((turn_cost(0.25, 0.05) - 0.05).abs() < 1e-9);
    }

    #[test]
    fn a_stage_allows_only_plain_commands_it_names() {
        use super::allowed_start;
        use serde_json::json;
        let allow = vec!["npm test".to_string(), "cargo".to_string()];
        let ok = |c: &str| allowed_start("Bash", &json!({ "command": c }), &allow);
        assert!(ok("npm test"));
        assert!(ok("npm  test -- --watch"));
        assert!(ok("cargo build"));
        for no in [
            "npm testing",
            "npm install",
            "cargo test && git push",
            "cargo test; rm x",
            "cargo test | sh",
            "cargo run > out.txt",
            "cargo run $(cat x)",
            "cargo test\nrm x",
            "FOO=1 cargo test",
            "",
        ] {
            assert!(!ok(no), "{no}");
        }
        assert!(!allowed_start(
            "Write",
            &json!({ "command": "cargo" }),
            &allow
        ));
    }

    #[test]
    fn tool_calls_read_as_plain_activity() {
        use super::describe_tool;
        use serde_json::json;
        assert_eq!(
            describe_tool("Bash", &json!({ "command": "npm test\necho done" })),
            "Running npm test"
        );
        assert_eq!(
            describe_tool("Edit", &json!({ "file_path": "C:\\code\\src\\App.tsx" })),
            "Editing App.tsx"
        );
        assert_eq!(
            describe_tool("mcp__github__create_issue", &json!({})),
            "Using github: create issue"
        );
    }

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
    images: Option<Vec<PastedImage>>,
) -> Result<(), String> {
    // Async so it runs on the tokio runtime the session's tasks need.
    let text = text.trim().to_string();
    let images = images.unwrap_or_default();
    if text.is_empty() && images.is_empty() {
        return Err("Type a message first.".into());
    }
    let core = core.inner().clone();
    if core.task(&task_id)?.role.as_deref() == Some("main") {
        // The user is talking to the main session again: an Esc-twice stop
        // of screen actions ends here.
        crate::hands::resume();
    }
    if !images.is_empty() && core.task(&task_id)?.agent != Agent::Claude {
        return Err("Only Claude sessions take pasted images.".into());
    }
    let blocks = images
        .iter()
        .map(PastedImage::block)
        .collect::<Result<Vec<_>, _>>()?;
    // The log keeps the small preview only; the full image goes to Claude.
    let thumbs: Vec<&str> = images.iter().map(|i| i.thumb.as_str()).collect();
    // A 🙏 since the last message rides along with this one.
    let thanks = thanks_waiting(&core, &task_id);
    let sent = match thanks {
        Some(_) => format!("{}\n\n{text}", crate::style::THANKS),
        None => text.clone(),
    };
    let mut entry =
        json!({ "kind": "prompt", "text": text, "sent": (sent != text).then_some(&sent) });
    if !thumbs.is_empty() {
        entry["images"] = json!(thumbs);
    }
    crate::methods::before_talk(&app, &core, &task_id);
    send_content(&app, &core, &task_id, &sent, &blocks, entry)?;
    crate::methods::talked_to(&app, &core, &task_id);
    if let Some(ts) = thanks {
        core.record(
            &app,
            &task_id,
            json!({ "kind": "reaction_sent", "target": ts }),
        );
    }
    Ok(())
}

/// An image pasted into the message box.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PastedImage {
    /// image/png, image/jpeg, image/gif or image/webp.
    media_type: String,
    /// The image, base64.
    data: String,
    /// A small data: URL preview for the transcript.
    thumb: String,
}

/// The Messages API caps a base64 image at 5 MB.
const MAX_IMAGE_B64: usize = 5 * 1024 * 1024;

impl PastedImage {
    fn block(&self) -> Result<Value, String> {
        if !["image/png", "image/jpeg", "image/gif", "image/webp"]
            .contains(&self.media_type.as_str())
        {
            return Err(format!("Claude can't read {} images.", self.media_type));
        }
        if self.data.len() > MAX_IMAGE_B64 {
            return Err("That image is too big to send (over 5 MB).".into());
        }
        Ok(json!({
            "type": "image",
            "source": { "type": "base64", "media_type": self.media_type, "data": self.data }
        }))
    }
}

/// The reply a 🙏 went on, if it hasn't gone to the session yet.
fn thanks_waiting(core: &Core, task_id: &str) -> Option<i64> {
    let events = core.store.lock().unwrap().read_events(task_id, 200).ok()?;
    for e in events.iter().rev() {
        match e["kind"].as_str() {
            Some("prompt") | Some("reaction_sent") => return None,
            Some("reaction") if e["emoji"] == "🙏" && e["sent"] == false => {
                return e["target"].as_i64()
            }
            _ => {}
        }
    }
    None
}

/// The user reacted to a reply: show it, and tell the session what it means.
#[tauri::command]
pub async fn react_to_reply(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    emoji: String,
    target: i64,
) -> Result<(), String> {
    if !crate::style::REACTIONS.contains(&emoji.as_str()) {
        return Err(format!("Unknown reaction {emoji}."));
    }
    let core = core.inner().clone();
    match crate::style::feedback(&emoji) {
        Some(text) => send_text(
            &app,
            &core,
            &task_id,
            text,
            json!({ "kind": "reaction", "emoji": emoji, "target": target, "sent": true, "text": text }),
        ),
        None => {
            core.record(
                &app,
                &task_id,
                json!({ "kind": "reaction", "emoji": emoji, "target": target, "sent": false }),
            );
            Ok(())
        }
    }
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
    send_content(app, core, task_id, text, &[], entry)
}

/// [`send_text`] with image blocks before the text (Claude sessions only).
pub fn send_content(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
    text: &str,
    images: &[Value],
    entry: Value,
) -> Result<(), String> {
    if core.task(task_id)?.agent == Agent::Local {
        return crate::local::send(app, core, task_id, entry);
    }
    carry::before_send(app, core, task_id);
    ensure_session(app, core, task_id)?;
    core.record(app, task_id, entry);
    pass_on(app, core, task_id, text, images, 1)?;
    core.update_task(app, task_id, true, |_| {});
    core.set_live(app, task_id, |l| l.auth_error = false);
    refresh_live(app, core, task_id, Some("running"));
    Ok(())
}

/// Hand a message that's already in the log to the session, with what a fresh
/// one has to know first. `unsent` messages in the log haven't gone out yet,
/// this one included.
pub fn pass_on(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
    text: &str,
    images: &[Value],
    unsent: usize,
) -> Result<(), String> {
    let session = ensure_session(app, core, task_id)?;
    if carry::hold(core, task_id, text, images) {
        return Ok(());
    }
    let sent = match carry::ahead(core, task_id, unsent) {
        Some(first) if text.starts_with('/') => {
            return carry::seed_first(core, task_id, &session, &first, text, images);
        }
        Some(first) => session.send_prompt_with_images(&format!("{first}{text}"), images),
        None => session.send_prompt_with_images(text, images),
    };
    sent.map_err(|e| e.to_string())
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
    restart_idle(app, core);
    crate::claude::recheck(app);
}

/// End the sessions that aren't mid-turn; their next message resumes the
/// same conversation with what changed (a new login, a new style).
pub fn restart_idle(app: &AppHandle, core: &Core) {
    let idle: Vec<(String, ChatSession)> = {
        let live = core.live.lock().unwrap();
        let mut chats = core.chats.lock().unwrap();
        let ids: Vec<String> = chats
            .iter()
            .filter(|(id, run)| {
                run.pending.is_empty()
                    && run.carry.hidden.is_none()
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
    if task.mode != Mode::Chat || task.archived || task.agent == Agent::Local {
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
    if crate::local::interrupt(&core, &task_id) {
        return Err("Wait for the reply to stop, then start a new conversation.".into());
    }
    let run = core.chats.lock().unwrap().remove(&task_id);
    if let Some(run) = run {
        if !run.pending.is_empty() {
            core.chats.lock().unwrap().insert(task_id, run);
            return Err("Answer the waiting question first.".into());
        }
        if run.carry.hidden.is_some() {
            core.chats.lock().unwrap().insert(task_id, run);
            return Err("It's just saving its notes. Try again in a moment.".into());
        }
        run.session.kill().await;
    }
    core.update_task(&app, &task_id, false, |t| t.session_id = None);
    carry::cleared(&app, &core, &task_id);
    core.record(
        &app,
        &task_id,
        json!({ "kind": "notice", "text": "Started a new conversation. The next message begins fresh.", "reset": true }),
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
    interrupt(&app, &core, &task_id)
}

/// Stop the turn a session is on.
pub fn interrupt(app: &AppHandle, core: &Core, task_id: &str) -> Result<(), String> {
    if crate::local::interrupt(core, task_id) {
        return Ok(());
    }
    let session = core
        .chats
        .lock()
        .unwrap()
        .get(task_id)
        .map(|r| r.session.clone());
    if let Some(s) = session {
        s.interrupt().map_err(|e| e.to_string())?;
        if carry::interrupted(app, core, task_id) {
            return Ok(());
        }
        core.record(
            app,
            task_id,
            json!({ "kind": "notice", "text": "Interrupted." }),
        );
    }
    Ok(())
}

/// End the task's Claude Code process. The conversation can be resumed.
#[tauri::command]
pub async fn stop_task(core: CoreState<'_>, task_id: String) -> Result<(), String> {
    if crate::local::interrupt(&core, &task_id) {
        return Ok(());
    }
    let session = core.chats.lock().unwrap().get_mut(&task_id).map(|r| {
        r.user_stop = true;
        r.session.clone()
    });
    if let Some(s) = session {
        s.kill().await;
    }
    Ok(())
}

/// System lines worth keeping in the log: compaction and background work.
/// Everything else (hooks, plain status pings) stays out of the transcript.
fn system_entry(v: &Value) -> Option<Value> {
    if v.get("type").and_then(Value::as_str) != Some("system") {
        return None;
    }
    let sub = v.get("subtype").and_then(Value::as_str).unwrap_or("");
    match sub {
        "compact_boundary" => {
            let meta = v.get("compact_metadata").cloned().unwrap_or(Value::Null);
            Some(json!({
                "kind": "system",
                "subtype": "compact_boundary",
                "trigger": meta.get("trigger"),
                "preTokens": meta.get("pre_tokens"),
            }))
        }
        "status" if v.get("status").and_then(Value::as_str) == Some("compacting") => {
            Some(json!({ "kind": "system", "subtype": "compacting" }))
        }
        // Background tasks and subagents report in with their own subtypes;
        // keep the readable parts only.
        s if s.starts_with("task_") => Some(json!({
            "kind": "system",
            "subtype": s,
            "taskId": v.get("task_id"),
            "status": v.get("status"),
            "summary": v.get("summary").or_else(|| v.get("description")).or_else(|| v.get("message")),
        })),
        _ => None,
    }
}
