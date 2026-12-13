//! The main session: a Claude Code chat that hands work to the other
//! sessions and keeps track of them, like a coordinator.
//!
//! It gets agent-rs's own tools through a small MCP server on 127.0.0.1
//! (streamable HTTP, JSON responses only), passed with `--mcp-config`. Only
//! the main session is given the address and its token. Every other part of
//! the user's setup (CLAUDE.md, skills, commands, hooks, their own MCP
//! servers) loads as usual.
//!
//! The app also reports to the main session: when a session it started ends
//! a turn, or waits for the user's approval, the main session gets a short
//! `[agent-rs]` message. Approvals stay with the user; the main session has
//! no tool to answer them.

use crate::chat::{self, send_text};
use crate::{Core, CoreState};
use agent_cc::{Agent, Backend, Mode, TurnResult};
use agent_store::{NewTask, Task};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

pub const SERVER: &str = "agentrs";

pub struct McpInfo {
    pub port: u16,
    pub token: String,
}

const MAIN_PROMPT: &str = r#"You are the main session in agent-rs, a desktop app where the user runs several Claude Code sessions side by side, one per folder, like tabs. You talk with the user, keep the shared context, and hand focused work to other sessions rather than doing all of it yourself.

How to work:
- Use the agentrs tools. list_sessions shows every session and what it is doing. start_session opens a new session in a folder and sends it a brief. send_to_session sends a follow-up. read_session shows what a session did recently. stop_session interrupts a running turn.
- A session sees only your brief and its own folder (its CLAUDE.md, skills and settings), not this conversation. Write each brief so it stands alone: the goal, the constraints, what done looks like, and what to report back.
- Reuse a session for follow-ups in the same folder instead of starting a new one. Start separate sessions for independent work so they can run at the same time.
- Messages that begin with [agent-rs] come from the app, not from the user: a session you started finished a turn, or is waiting for the user's approval. Tell the user what matters in a line or two and decide the next step. Do not repeat the whole report.
- You cannot approve another session's tool calls. The user does that in the app. Say which session is waiting and why.
- The user may also run a local model through llama.cpp. Start a session with agent "local" only when the user asks for the local model (or for work to run locally) and local_model_status says it's running. Local sessions can't read or change files, so give them self-contained text work.
- The app draws diagrams and charts. For a flow or an architecture, write a ```mermaid block. For numbers worth comparing, write a ```chart block holding JSON: {"type": "bar"|"line"|"area"|"pie", "title": "...", "unit": "ms", "labels": [...], "series": [{"name": "...", "data": [...]}]}. Use them only when a picture says it faster than a sentence.
- Keep short, dated notes in NOTES.md in your folder: decisions, which session works on what, open questions. Read it when a conversation starts. Keep it under 150 lines; drop what is finished."#;

const NOTES_START: &str = "# Notes\n\nShort, dated notes the main session keeps: decisions, which session works on what, open questions.\n";

/// Start the local server. Called once at startup.
pub fn start(app: &AppHandle) -> Result<McpInfo, String> {
    let server = tiny_http::Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or("no port")?;
    let token = uuid_like();
    let app = app.clone();
    let expected = format!("Bearer {token}");
    std::thread::Builder::new()
        .name("agentrs-mcp".into())
        .spawn(move || {
            for mut req in server.incoming_requests() {
                let authorized = req
                    .headers()
                    .iter()
                    .any(|h| h.field.equiv("Authorization") && h.value.as_str() == expected);
                let reply = |status: u16, body: String| {
                    tiny_http::Response::from_string(body)
                        .with_status_code(status)
                        .with_header(
                            "Content-Type: application/json"
                                .parse::<tiny_http::Header>()
                                .unwrap(),
                        )
                };
                if !authorized {
                    let _ = req.respond(reply(401, "{}".into()));
                    continue;
                }
                if req.method() != &tiny_http::Method::Post {
                    // No server-sent events: JSON responses only.
                    let _ = req.respond(reply(405, "{}".into()));
                    continue;
                }
                let mut body = String::new();
                if req.as_reader().read_to_string(&mut body).is_err() {
                    let _ = req.respond(reply(400, "{}".into()));
                    continue;
                }
                let Ok(msg) = serde_json::from_str::<Value>(&body) else {
                    let _ = req.respond(reply(400, "{}".into()));
                    continue;
                };
                // One bad call must not take the main session's tools down.
                let handled = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    handle(&app, &msg)
                }));
                match handled {
                    Ok(Some(out)) => {
                        let _ = req.respond(reply(200, out.to_string()));
                    }
                    Ok(None) => {
                        let _ = req.respond(reply(202, String::new()));
                    }
                    Err(_) => {
                        let out = json!({
                            "jsonrpc": "2.0",
                            "id": msg["id"].clone(),
                            "error": { "code": -32603, "message": "agent-rs hit an internal error on that call. Try again." }
                        });
                        let _ = req.respond(reply(200, out.to_string()));
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(McpInfo { port, token })
}

fn uuid_like() -> String {
    // A per-run secret; std has no RNG, so mix several sources through
    // RandomState (randomly keyed per process).
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::new();
    for i in 0..4u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i);
        h.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// One JSON-RPC message (or a batch). `None`: a notification, no body.
fn handle(app: &AppHandle, msg: &Value) -> Option<Value> {
    if let Some(batch) = msg.as_array() {
        let out: Vec<Value> = batch.iter().filter_map(|m| handle(app, m)).collect();
        return (!out.is_empty()).then_some(Value::Array(out));
    }
    let id = msg.get("id").cloned()?;
    let method = msg["method"].as_str().unwrap_or("");
    let params = &msg["params"];
    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": { "name": "agent-rs", "version": crate::BUILD },
            "instructions": "Tools to see and drive the other sessions in agent-rs."
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let core = app.state::<Arc<Core>>().inner().clone();
            let out = tauri::async_runtime::block_on(async { call(app, &core, name, &args) });
            Ok(match out {
                Ok(text) => json!({ "content": [{ "type": "text", "text": text }] }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            })
        }
        _ => Err(json!({ "code": -32601, "message": format!("unknown method {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

pub(crate) fn tools() -> Value {
    let id_prop = json!({ "type": "string", "description": "The session id from list_sessions." });
    json!([
        {
            "name": "list_sessions",
            "description": "List the sessions in agent-rs: id, name, folder, agent, model, state (idle, running, waiting for the user, error), and the end of the last reply.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "start_session",
            "description": "Open a new session in a folder and send it a brief. The session sees only this brief and its folder, so make the brief complete. Returns the new session id. Sessions run on Claude Code unless agent is \"local\".",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "Absolute path of an existing folder." },
                    "brief": { "type": "string", "description": "The first message: goal, constraints, what done looks like, what to report back." },
                    "name": { "type": "string", "description": "Short name for the session, shown in the app." },
                    "model": { "type": "string", "description": "Optional model alias, e.g. opus, sonnet, haiku. Omit for the user's default." },
                    "agent": { "type": "string", "enum": ["claude", "local"], "description": "claude (default) or local: the user's own model on llama.cpp. Local sessions can't read or change files. Use local only when the user asks for the local model and local_model_status says it's running." }
                },
                "required": ["folder", "brief"],
                "additionalProperties": false
            }
        },
        {
            "name": "send_to_session",
            "description": "Send a follow-up message to a Claude Code chat session. If it is busy, the message waits until its current turn ends.",
            "inputSchema": {
                "type": "object",
                "properties": { "session_id": id_prop, "message": { "type": "string" } },
                "required": ["session_id", "message"],
                "additionalProperties": false
            }
        },
        {
            "name": "read_session",
            "description": "Read the recent history of a session: prompts, replies, tool calls, approvals and turn results.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "session_id": id_prop,
                    "limit": { "type": "integer", "description": "How many recent entries (default 30, at most 200)." }
                },
                "required": ["session_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "local_model_status",
            "description": "Is the user's local model (llama.cpp's llama-server) running, and which model is loaded?",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "stop_session",
            "description": "Interrupt a session's running turn. The session stays open.",
            "inputSchema": {
                "type": "object",
                "properties": { "session_id": id_prop },
                "required": ["session_id"],
                "additionalProperties": false
            }
        }
    ])
}

fn arg<'a>(args: &'a Value, k: &str) -> Result<&'a str, String> {
    args[k]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("`{k}` is required."))
}

fn main_task(core: &Core) -> Option<Task> {
    core.store
        .lock()
        .unwrap()
        .tasks()
        .into_iter()
        .find(|t| t.role.as_deref() == Some("main") && !t.archived)
}

fn target(core: &Core, args: &Value) -> Result<Task, String> {
    let id = arg(args, "session_id")?;
    let t = core
        .task(id)
        .map_err(|_| format!("No session with id {id}. Use list_sessions."))?;
    if t.role.as_deref() == Some("main") {
        return Err("That's you, the main session.".into());
    }
    Ok(t)
}

pub(crate) fn call(
    app: &AppHandle,
    core: &Arc<Core>,
    name: &str,
    args: &Value,
) -> Result<String, String> {
    match name {
        "list_sessions" => {
            let live = core.live.lock().unwrap().clone();
            let tasks = core.store.lock().unwrap().tasks();
            let list: Vec<Value> = tasks
                .iter()
                .filter(|t| !t.archived && t.role.as_deref() != Some("main"))
                .map(|t| {
                    let l = live.get(&t.id);
                    let state = match l.map(|l| l.state.as_str()).unwrap_or("idle") {
                        "waiting" => "waiting for the user's approval",
                        s => s,
                    };
                    json!({
                        "id": t.id,
                        "name": t.name,
                        "folder": t.cwd,
                        "agent": t.agent.label(),
                        "mode": if t.mode == Mode::Chat { "chat" } else { "terminal (you can't message it)" },
                        "model": t.model.clone().unwrap_or_else(|| "default".into()),
                        "state": state,
                        "startedByYou": t.parent.is_some(),
                        "lastReply": t.last_result,
                    })
                })
                .collect();
            Ok(serde_json::to_string_pretty(&list).unwrap_or_default())
        }
        "start_session" => {
            let folder = PathBuf::from(arg(args, "folder")?);
            if !folder.is_dir() {
                return Err(format!("The folder {} doesn't exist.", folder.display()));
            }
            let brief = arg(args, "brief")?;
            let main = main_task(core).map(|t| t.id);
            let settings = core.settings();
            let agent = match args["agent"].as_str().map(str::trim) {
                Some("local") => Agent::Local,
                Some("claude") if settings.local_only => {
                    return Err("Local-only mode is on, so sessions run on the local model. Leave out agent, or use \"local\".".into())
                }
                Some("claude") | Some("") | None if !settings.local_only => Agent::Claude,
                None | Some("") => Agent::Local,
                Some(other) => return Err(format!("Unknown agent {other}. Use claude or local.")),
            };
            if agent == Agent::Local {
                let info = crate::local::running_blocking(app);
                if !info.running {
                    return Err(format!(
                        "The local model isn't running: {}",
                        info.error.unwrap_or_else(|| "no answer".into())
                    ));
                }
            }
            let task = core
                .store
                .lock()
                .unwrap()
                .create(NewTask {
                    name: args["name"].as_str().unwrap_or("").to_string(),
                    cwd: folder,
                    agent,
                    mode: Mode::Chat,
                    backend: Backend::Native,
                    model: args["model"].as_str().map(String::from),
                    level: settings.default_level,
                    parent: main,
                })
                .map_err(|e| e.to_string())?;
            let _ = app.emit("task-updated", &task);
            send_text(
                app,
                core,
                &task.id,
                brief,
                json!({ "kind": "prompt", "text": brief, "from": "main" }),
            )?;
            Ok(format!(
                "Started session \"{}\" (id {}) in {}. You'll get an [agent-rs] message when it finishes its turn or needs the user.",
                task.name,
                task.id,
                task.cwd.display()
            ))
        }
        "send_to_session" => {
            let t = target(core, args)?;
            if t.mode != Mode::Chat {
                return Err(format!(
                    "\"{}\" is a terminal session; only the user can type in it.",
                    t.name
                ));
            }
            let message = arg(args, "message")?;
            if t.parent.is_none() {
                // Report back from now on, too.
                let main = main_task(core).map(|m| m.id);
                core.update_task(app, &t.id, false, |x| x.parent = main);
            }
            send_text(
                app,
                core,
                &t.id,
                message,
                json!({ "kind": "prompt", "text": message, "from": "main" }),
            )?;
            Ok(format!("Sent to \"{}\".", t.name))
        }
        "read_session" => {
            let t = target(core, args)?;
            let limit = args["limit"].as_u64().unwrap_or(30).clamp(1, 200) as usize;
            let events = core
                .store
                .lock()
                .unwrap()
                .read_events(&t.id, 3000)
                .map_err(|e| e.to_string())?;
            Ok(condense(&t, &events, limit))
        }
        "local_model_status" => {
            let info = crate::local::running_blocking(app);
            Ok(serde_json::to_string_pretty(&json!({
                "running": info.running,
                "loading": info.loading,
                "models": info.models,
                "address": info.url,
                "problem": info.error,
            }))
            .unwrap_or_default())
        }
        "stop_session" => {
            let t = target(core, args)?;
            if crate::local::interrupt(core, &t.id) {
                return Ok(format!("Interrupted \"{}\".", t.name));
            }
            let session = core
                .chats
                .lock()
                .unwrap()
                .get(&t.id)
                .map(|r| r.session.clone());
            match session {
                Some(s) => {
                    s.interrupt().map_err(|e| e.to_string())?;
                    core.record(
                        app,
                        &t.id,
                        json!({ "kind": "notice", "text": "Interrupted by the main session." }),
                    );
                    Ok(format!("Interrupted \"{}\".", t.name))
                }
                None => Ok(format!("\"{}\" isn't running.", t.name)),
            }
        }
        other => Err(format!("Unknown tool {other}.")),
    }
}

fn clip(s: &str, n: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

/// A readable digest of a session's log for the main session.
pub fn condense(t: &Task, events: &[Value], limit: usize) -> String {
    let mut lines: Vec<String> = Vec::new();
    for e in events {
        let line = match e["kind"].as_str().unwrap_or("") {
            "prompt" => Some(format!(
                "{}: {}",
                if e["from"] == "main" {
                    "You (main) sent"
                } else {
                    "User"
                },
                clip(e["text"].as_str().unwrap_or(""), 1200)
            )),
            "assistant" => {
                let mut parts = Vec::new();
                let text = chat::message_text(&e["message"]);
                if !text.trim().is_empty() {
                    let who = if t.agent == Agent::Claude {
                        "Claude"
                    } else {
                        t.agent.label()
                    };
                    parts.push(format!("{who}: {}", clip(&text, 1500)));
                }
                if let Some(blocks) = e["message"]["content"].as_array() {
                    for b in blocks.iter().filter(|b| b["type"] == "tool_use") {
                        let input = &b["input"];
                        let what = ["command", "file_path", "pattern", "url", "description"]
                            .iter()
                            .find_map(|k| input[*k].as_str())
                            .unwrap_or("");
                        parts.push(format!(
                            "Tool {}: {}",
                            b["name"].as_str().unwrap_or("?"),
                            clip(what, 160)
                        ));
                    }
                }
                (!parts.is_empty() && e["parent"].is_null()).then(|| parts.join("\n"))
            }
            "ask" => Some(format!(
                "Waiting for the user to approve {}",
                e["ask"]["toolName"].as_str().unwrap_or("a tool")
            )),
            "decision" => Some(format!(
                "User answered: {} {}",
                e["decision"].as_str().unwrap_or(""),
                e["toolName"].as_str().unwrap_or("")
            )),
            "result" => Some(format!(
                "Turn ended{}: {}",
                if e["result"]["isError"] == true {
                    " with an error"
                } else {
                    ""
                },
                clip(e["result"]["result"].as_str().unwrap_or(""), 600)
            )),
            "auth_error" => Some("Claude rejected the login; the user must sign in again.".into()),
            "notice" => e["text"].as_str().map(|s| format!("Note: {s}")),
            _ => None,
        };
        if let Some(l) = line {
            lines.push(l);
        }
    }
    let skip = lines.len().saturating_sub(limit);
    let mut out = format!(
        "Session \"{}\" ({}) in {}, {} entries shown of {}.\n\n",
        t.name,
        t.id,
        t.cwd.display(),
        lines.len() - skip,
        lines.len()
    );
    out.push_str(&lines[skip..].join("\n\n"));
    clip(&out, 14_000)
}

/// Extra flags for the main session: its role and the agentrs tools.
pub fn main_args(app: &AppHandle, core: &Core, style: &str) -> Result<Vec<String>, String> {
    let (port, token) = {
        let m = core.mcp.lock().unwrap();
        let m = m.as_ref().ok_or("The main session's tools didn't start.")?;
        (m.port, m.token.clone())
    };
    let dir = core.store.lock().unwrap().dir().to_path_buf();
    let config = json!({
        "mcpServers": {
            SERVER: {
                "type": "http",
                "url": format!("http://127.0.0.1:{port}/mcp"),
                "headers": { "Authorization": format!("Bearer {token}") }
            }
        }
    });
    let path = dir.join("main-mcp.json");
    std::fs::write(&path, config.to_string()).map_err(|e| e.to_string())?;
    let _ = app;
    Ok(vec![
        "--append-system-prompt".into(),
        format!("{MAIN_PROMPT}\n\n{style}"),
        "--mcp-config".into(),
        path.display().to_string(),
    ])
}

/// Create the main session the first time, or return it.
#[tauri::command]
pub fn open_main_session(app: AppHandle, core: CoreState<'_>) -> Result<Task, String> {
    let local_only = core.settings().local_only;
    let want = if local_only {
        Agent::Local
    } else {
        Agent::Claude
    };
    if let Some(t) = main_task(&core) {
        if t.agent == want {
            return Ok(t);
        }
        // Local-only mode changed: the main session moves with it and starts
        // a fresh conversation on the new agent.
        if crate::local::interrupt(&core, &t.id) {
            return Err("Wait for the main session's reply to finish, then switch.".into());
        }
        if let Some(run) = core.chats.lock().unwrap().remove(&t.id) {
            let s = run.session.clone();
            tauri::async_runtime::spawn(async move { s.kill().await });
        }
        let model = if local_only {
            None
        } else {
            core.settings().agents.claude.default_model.clone()
        };
        let t = core
            .update_task(&app, &t.id, false, |x| {
                x.agent = want;
                x.model = model;
                x.session_id = None;
            })
            .ok_or("Couldn't switch the main session.")?;
        core.record(
            &app,
            &t.id,
            json!({ "kind": "notice", "text": format!("The main session now runs on {}. It starts a fresh conversation.", want.label()), "reset": true }),
        );
        core.set_live(&app, &t.id, |l| {
            l.state = "idle".into();
            l.error = None;
        });
        return Ok(t);
    }
    let dir = core.store.lock().unwrap().dir().join("main");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let notes = dir.join("NOTES.md");
    if !notes.exists() {
        std::fs::write(&notes, NOTES_START).map_err(|e| e.to_string())?;
    }
    let settings = core.settings();
    let mut store = core.store.lock().unwrap();
    let t = store
        .create(NewTask {
            name: "Main".into(),
            cwd: dir,
            agent: want,
            mode: Mode::Chat,
            backend: Backend::Native,
            model: if local_only {
                None
            } else {
                settings.agents.claude.default_model.clone()
            },
            // Its own tools only look at and drive sessions here; anything
            // that can't be undone still asks.
            level: agent_core::Level::ActThenReport,
            parent: None,
        })
        .map_err(|e| e.to_string())?;
    let t = store
        .update(&t.id, true, |t| t.role = Some("main".into()))
        .map_err(|e| e.to_string())?;
    drop(store);
    let _ = app.emit("task-updated", &t);
    Ok(t)
}

fn notify_main(app: &AppHandle, core: &Arc<Core>, child: &Task, text: String) {
    let Some(parent) = child.parent.as_deref() else {
        return;
    };
    let Ok(main) = core.task(parent) else { return };
    if main.archived || main.role.as_deref() != Some("main") {
        return;
    }
    let entry = json!({ "kind": "update", "text": text, "taskId": child.id, "name": child.name });
    if let Err(e) = send_text(app, core, &main.id, &text, entry) {
        core.record(app, &main.id, json!({ "kind": "notice", "text": format!("Couldn't pass on an update from \"{}\": {e}", child.name) }));
    }
}

/// A session the main session started ended a turn.
pub fn report_to_main(app: &AppHandle, core: &Arc<Core>, task_id: &str, r: &TurnResult) {
    let Ok(t) = core.task(task_id) else { return };
    if t.parent.is_none() {
        return;
    }
    let text = format!(
        "[agent-rs] Session \"{}\" ({}) finished a turn{}.\n\n{}",
        t.name,
        t.id,
        if r.is_error { " with an error" } else { "" },
        clip(
            &crate::style::clean(r.result.as_deref().unwrap_or("(no text)")),
            1500
        )
    );
    notify_main(app, core, &t, text);
}

/// A session the main session started waits for the user's approval.
pub fn ask_to_main(app: &AppHandle, core: &Arc<Core>, task_id: &str, tool: &str, input: &Value) {
    let Ok(t) = core.task(task_id) else { return };
    if t.parent.is_none() {
        return;
    }
    let what = ["command", "file_path", "url", "description"]
        .iter()
        .find_map(|k| input[*k].as_str())
        .unwrap_or("");
    let text = format!(
        "[agent-rs] Session \"{}\" ({}) is waiting for the user to approve {tool}{}. Only the user can answer it.",
        t.name,
        t.id,
        if what.is_empty() { String::new() } else { format!(": {}", clip(what, 200)) }
    );
    notify_main(app, core, &t, text);
}
