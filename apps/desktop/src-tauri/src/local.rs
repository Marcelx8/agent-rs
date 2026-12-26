//! Local models through llama.cpp's `llama-server` (OpenAI-compatible HTTP).
//!
//! A local session is a plain chat: the app keeps the conversation in the
//! task's log and sends it to `/v1/chat/completions` each turn, streaming the
//! reply. There are no file or shell tools. The main session, when it runs on
//! the local model (local-only mode), gets the agentrs tools as OpenAI
//! function calls, so it can still start and follow other sessions; that
//! needs `llama-server --jinja`.

use crate::{Core, CoreState};
use agent_cc::{Agent, AgentStatus, AuthState, ModelOption, TurnResult};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// A local session that's working on a turn.
pub struct LocalRun {
    pub cancel: Arc<AtomicBool>,
    /// A message arrived while the turn ran: run another turn after it.
    pub more: Arc<AtomicBool>,
}

/// The longest tool loop one turn may run.
const MAX_ROUNDS: usize = 8;

fn client(timeout: Option<Duration>) -> reqwest::Client {
    let mut b = reqwest::Client::builder().no_proxy();
    if let Some(t) = timeout {
        b = b.timeout(t);
    }
    b.build().unwrap_or_default()
}

pub fn base_url(core: &Core) -> String {
    core.settings()
        .local_url
        .trim()
        .trim_end_matches('/')
        .to_string()
}

/// What `/health` and `/v1/models` say.
#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalInfo {
    pub running: bool,
    /// The server answers but is still loading its model.
    pub loading: bool,
    pub models: Vec<String>,
    pub url: String,
    pub error: Option<String>,
}

pub async fn probe(url: &str) -> LocalInfo {
    let mut info = LocalInfo {
        url: url.to_string(),
        ..Default::default()
    };
    let c = client(Some(Duration::from_secs(3)));
    match c.get(format!("{url}/health")).send().await {
        Ok(r) if r.status().as_u16() == 503 => {
            info.loading = true;
            info.error = Some("llama-server is loading its model.".into());
            return info;
        }
        Ok(r) if r.status().is_success() => {}
        Ok(r) => {
            info.error = Some(format!("{url}/health answered {}", r.status()));
            return info;
        }
        Err(_) => {
            info.error = Some(format!("Nothing is answering at {url}."));
            return info;
        }
    }
    info.running = true;
    if let Ok(r) = c.get(format!("{url}/v1/models")).send().await {
        if let Ok(v) = r.json_value().await {
            info.models = v["data"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|m| m["id"].as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
        }
    }
    info
}

/// The short name of a model id, which is often a file path.
pub fn model_label(id: &str) -> String {
    let name = id.rsplit(['/', '\\']).next().unwrap_or(id);
    name.trim_end_matches(".gguf").to_string()
}

pub async fn status(url: &str) -> AgentStatus {
    let info = probe(url).await;
    AgentStatus {
        agent: Agent::Local,
        state: if info.running {
            AuthState::SignedIn
        } else {
            AuthState::SignedOut
        },
        version: info.models.first().map(|m| model_label(m)),
        account: Some(url.to_string()),
        source: None,
        checked: None,
        detail: info.error,
    }
}

pub async fn models(url: &str) -> Vec<ModelOption> {
    let info = probe(url).await;
    let mut v = vec![ModelOption {
        id: String::new(),
        label: "Default".into(),
        hint: Some("Whatever llama-server has loaded".into()),
    }];
    v.extend(info.models.iter().map(|m| ModelOption {
        id: m.clone(),
        label: model_label(m),
        hint: None,
    }));
    v
}

trait JsonValue {
    async fn json_value(self) -> Result<Value, ()>;
}
impl JsonValue for reqwest::Response {
    async fn json_value(self) -> Result<Value, ()> {
        let bytes = self.bytes().await.map_err(|_| ())?;
        serde_json::from_slice(&bytes).map_err(|_| ())
    }
}

const SESSION_PROMPT: &str = concat!("You are a local model running in ", env!("APP_NAME"), ", a desktop app where the user runs several AI sessions side by side. You have no tools and can't read or change files; answer from what you're given. Be direct and concise. The session's folder is: ");

const MAIN_PROMPT: &str = concat!(r#"You are the main session in "#, env!("APP_NAME"), r#", running on the user's local model through llama.cpp. You talk with the user and hand focused work to other sessions.

- Use the tools: list_sessions, start_session, send_to_session, read_session, stop_session. Sessions you start also run on the local model: they can't read or change files, so give them self-contained text tasks (drafting, summarising, planning, answering) and include everything they need in the brief.
- Messages that begin with [agent-rs] come from the app: a session you started finished a turn. Tell the user what matters in a line or two.
- Keep replies short."#);

/// Send `text` to a local session. Records `entry` and runs a turn, or
/// queues the turn after the one that's running.
pub fn send(app: &AppHandle, core: &Arc<Core>, task_id: &str, entry: Value) -> Result<(), String> {
    core.record(app, task_id, entry);
    core.update_task(app, task_id, true, |_| {});
    if let Some(run) = core.locals.lock().unwrap().get(task_id) {
        run.more.store(true, Ordering::SeqCst);
        return Ok(());
    }
    let run = LocalRun {
        cancel: Arc::new(AtomicBool::new(false)),
        more: Arc::new(AtomicBool::new(false)),
    };
    let (cancel, more) = (run.cancel.clone(), run.more.clone());
    core.locals.lock().unwrap().insert(task_id.to_string(), run);
    core.set_live(app, task_id, |l| {
        l.state = "running".into();
        l.error = None;
        l.auth_error = false;
    });
    let (app, core, id) = (app.clone(), core.clone(), task_id.to_string());
    tauri::async_runtime::spawn(async move {
        loop {
            let out = turn(&app, &core, &id, &cancel).await;
            if let Err(e) = &out {
                core.record(
                    &app,
                    &id,
                    json!({ "kind": "notice", "text": e, "tone": "err" }),
                );
            }
            let again = more.swap(false, Ordering::SeqCst) && !cancel.load(Ordering::SeqCst);
            if !again {
                core.locals.lock().unwrap().remove(&id);
                // A message can land between the swap and the removal.
                if more.swap(false, Ordering::SeqCst) {
                    core.locals.lock().unwrap().insert(
                        id.clone(),
                        LocalRun {
                            cancel: cancel.clone(),
                            more: more.clone(),
                        },
                    );
                    continue;
                }
                core.set_live(&app, &id, |l| {
                    l.state = if out.is_err() { "error" } else { "idle" }.into();
                    l.error = out.as_ref().err().cloned();
                });
                break;
            }
        }
    });
    Ok(())
}

pub fn interrupt(core: &Core, task_id: &str) -> bool {
    match core.locals.lock().unwrap().get(task_id) {
        Some(r) => {
            r.cancel.store(true, Ordering::SeqCst);
            r.more.store(false, Ordering::SeqCst);
            true
        }
        None => false,
    }
}

/// The conversation so far, from the task's log, in OpenAI's message format.
pub fn history(events: &[Value]) -> Vec<Value> {
    let from = events
        .iter()
        .rposition(|e| e["reset"] == true)
        .map(|i| i + 1)
        .unwrap_or(0);
    let mut out = Vec::new();
    for e in &events[from..] {
        match e["kind"].as_str().unwrap_or("") {
            "prompt" | "update" => {
                // `sent` is what actually went out when it differs (a 🙏 rode along).
                if let Some(t) = e["sent"].as_str().or(e["text"].as_str()) {
                    out.push(json!({ "role": "user", "content": t }));
                }
            }
            "reaction" if e["sent"] == true => {
                if let Some(t) = e["text"].as_str() {
                    out.push(json!({ "role": "user", "content": t }));
                }
            }
            "assistant" if e["parent"].is_null() && e["error"].is_null() => {
                let blocks = e["message"]["content"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let text: Vec<&str> = blocks
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .collect();
                let calls: Vec<Value> = blocks
                    .iter()
                    .filter(|b| b["type"] == "tool_use")
                    .map(|b| {
                        json!({
                            "id": b["id"],
                            "type": "function",
                            "function": {
                                "name": b["name"].as_str().unwrap_or("").trim_start_matches("mcp__agentrs__"),
                                "arguments": b["input"].to_string(),
                            }
                        })
                    })
                    .collect();
                let mut m = json!({ "role": "assistant", "content": text.join("\n") });
                if !calls.is_empty() {
                    m["tool_calls"] = Value::Array(calls);
                }
                out.push(m);
            }
            "tool_result" => {
                for b in e["message"]["content"].as_array().into_iter().flatten() {
                    if b["type"] == "tool_result" {
                        out.push(json!({
                            "role": "tool",
                            "tool_call_id": b["tool_use_id"],
                            "content": b["content"].as_str().unwrap_or(""),
                        }));
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn openai_tools() -> Value {
    Value::Array(
        crate::mcp::tools()
            .as_array()
            .into_iter()
            .flatten()
            // Methods run on Claude sessions, so a local model isn't offered them.
            .filter(|t| {
                !matches!(
                    t["name"].as_str(),
                    Some("list_methods" | "run_method" | "run_status" | "save_method")
                )
            })
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t["name"],
                        "description": t["description"],
                        "parameters": t["inputSchema"],
                    }
                })
            })
            .collect(),
    )
}

/// One streamed completion.
enum Wait<T> {
    Got(T),
    Cancelled,
    TimedOut,
}

/// Await `fut`, but stop when the user presses Stop or after `limit`.
/// llama-server sends nothing while it reads a long prompt, so the read
/// itself can't carry a timeout without cutting off slow machines.
async fn watch<T>(
    fut: impl std::future::Future<Output = T>,
    cancel: &AtomicBool,
    limit: Option<Duration>,
) -> Wait<T> {
    let started = Instant::now();
    tokio::pin!(fut);
    loop {
        tokio::select! {
            v = &mut fut => return Wait::Got(v),
            _ = tokio::time::sleep(Duration::from_millis(200)) => {
                if cancel.load(Ordering::SeqCst) {
                    return Wait::Cancelled;
                }
                if limit.is_some_and(|l| started.elapsed() >= l) {
                    return Wait::TimedOut;
                }
            }
        }
    }
}

/// How long a reply may go quiet between pieces before we call it stuck.
/// `AGENTRS_LOCAL_STALL_SECS` shortens it for tests.
fn stall() -> Duration {
    let secs = std::env::var("AGENTRS_LOCAL_STALL_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(90);
    Duration::from_secs(secs)
}

struct Reply {
    text: String,
    /// (id, name, arguments as JSON text)
    calls: Vec<(String, String, String)>,
    model: Option<String>,
}

async fn complete(
    app: &AppHandle,
    task_id: &str,
    url: &str,
    body: &Value,
    cancel: &AtomicBool,
) -> Result<Reply, String> {
    // llama-server restarting (or still binding its port) refuses for a
    // moment; try a few times before giving up.
    let mut tries = 0;
    let resp = loop {
        let req = client(None)
            .post(format!("{url}/v1/chat/completions"))
            .header("Content-Type", "application/json")
            .body(body.to_string())
            .send();
        // No limit here: the headers come only once the prompt is read.
        let r = match watch(req, cancel, None).await {
            Wait::Got(r) => r,
            _ => {
                return Ok(Reply {
                    text: String::new(),
                    calls: Vec::new(),
                    model: None,
                })
            }
        };
        match r {
            Ok(r) if r.status().as_u16() == 503 && tries < 10 => {
                // Loading its model.
                tries += 1;
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            Ok(r) => break r,
            Err(_) if tries < 2 && !cancel.load(Ordering::SeqCst) => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(1500)).await;
            }
            Err(_) => {
                return Err(format!("llama.cpp isn't answering at {url}. Start llama-server (or check the address in Connections), then send again."))
            }
        }
    };
    if !resp.status().is_success() {
        let code = resp.status();
        let text = String::from_utf8_lossy(&resp.bytes().await.unwrap_or_default()).to_string();
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(String::from))
            .unwrap_or(text);
        let msg = msg.trim();
        if code.as_u16() == 503 {
            return Err(
                "llama-server is still loading its model. Give it a moment, then send again."
                    .into(),
            );
        }
        if msg.contains("context") {
            return Err(format!(
                "This conversation no longer fits the local model's memory ({msg}). Start a new session, or restart llama-server with a bigger -c."
            ));
        }
        return Err(format!("llama-server answered {code}: {msg}"));
    }
    let mut resp = resp;
    // Bytes, not text: a chunk can end in the middle of a letter like "ë".
    let mut buf: Vec<u8> = Vec::new();
    let mut reply = Reply {
        text: String::new(),
        calls: Vec::new(),
        model: None,
    };
    let mut got_any = false;
    // llama-server ends a good reply with a finish_reason and [DONE]; a
    // stream that just stops was cut off.
    let mut finished = false;
    'read: loop {
        // The first piece can take as long as reading the prompt does.
        let limit = got_any.then(stall);
        let got = match watch(resp.chunk(), cancel, limit).await {
            Wait::Got(r) => r,
            Wait::Cancelled => break,
            Wait::TimedOut if !reply.text.is_empty() => {
                reply
                    .text
                    .push_str("\n\n*(The local model went quiet here, so I stopped waiting.)*");
                break;
            }
            Wait::TimedOut => {
                return Err(format!(
                    "The local model stopped sending for {} seconds. Check llama-server, then send again.",
                    stall().as_secs()
                ))
            }
        };
        let chunk = match got {
            Ok(Some(c)) => {
                got_any = true;
                c
            }
            Ok(None) if finished || cancel.load(Ordering::SeqCst) => break,
            Ok(None) | Err(_) if !reply.text.is_empty() => {
                reply
                    .text
                    .push_str("\n\n*(The local model stopped answering here.)*");
                break;
            }
            Ok(None) | Err(_) => {
                return Err(
                    "The local model stopped answering. Check llama-server, then send again."
                        .into(),
                )
            }
        };
        if cancel.load(Ordering::SeqCst) {
            break;
        }
        buf.extend_from_slice(&chunk);
        while let Some(i) = buf.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buf.drain(..=i).collect();
            let line = String::from_utf8_lossy(&line);
            let Some(data) = line.trim().strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                break 'read;
            }
            let Ok(v) = serde_json::from_str::<Value>(data) else {
                continue;
            };
            if let Some(m) = v["model"].as_str() {
                reply.model = Some(m.to_string());
            }
            if !v["choices"][0]["finish_reason"].is_null() {
                finished = true;
            }
            let delta = &v["choices"][0]["delta"];
            if let Some(t) = delta["content"].as_str() {
                if !t.is_empty() {
                    reply.text.push_str(t);
                    let _ = app.emit("task-delta", json!({ "taskId": task_id, "text": t }));
                }
            }
            for c in delta["tool_calls"].as_array().into_iter().flatten() {
                let idx = c["index"].as_u64().unwrap_or(reply.calls.len() as u64) as usize;
                while reply.calls.len() <= idx {
                    reply
                        .calls
                        .push((String::new(), String::new(), String::new()));
                }
                let slot = &mut reply.calls[idx];
                if let Some(id) = c["id"].as_str() {
                    slot.0 = id.to_string();
                }
                if let Some(n) = c["function"]["name"].as_str() {
                    slot.1.push_str(n);
                }
                if let Some(a) = c["function"]["arguments"].as_str() {
                    slot.2.push_str(a);
                }
            }
        }
    }
    for (i, c) in reply.calls.iter_mut().enumerate() {
        if c.0.is_empty() {
            c.0 = format!("call_{i}");
        }
    }
    Ok(reply)
}

/// One turn: ask the model, run any tool calls (main session only) and ask
/// again, then record the result.
async fn turn(
    app: &AppHandle,
    core: &Arc<Core>,
    task_id: &str,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let started = Instant::now();
    let task = core.task(task_id)?;
    let url = base_url(core);
    let main = task.role.as_deref() == Some("main");
    let mut use_tools = main;
    let mut rounds = 0usize;
    let mut interrupted = false;
    let mut last_text = String::new();
    let mut model = task.model.clone();
    loop {
        rounds += 1;
        let events = core
            .store
            .lock()
            .unwrap()
            .read_events(task_id, 4000)
            .map_err(|e| e.to_string())?;
        let style = crate::style::prompt(&core.settings());
        let system = if main {
            format!("{MAIN_PROMPT}\n\n{style}")
        } else {
            format!("{SESSION_PROMPT}{}\n\n{style}", task.cwd.display())
        };
        let mut messages = vec![json!({ "role": "system", "content": system })];
        messages.extend(history(&events));
        let mut body = json!({ "messages": messages, "stream": true });
        if let Some(m) = task.model.as_deref().filter(|m| !m.is_empty()) {
            body["model"] = json!(m);
        }
        if use_tools {
            body["tools"] = openai_tools();
        }
        let reply = match complete(app, task_id, &url, &body, cancel).await {
            Err(e) if use_tools && e.contains("jinja") => {
                // The server can't do tool calls; carry on as plain chat.
                use_tools = false;
                core.record(app, task_id, json!({ "kind": "notice", "text": "This llama-server can't call tools, so the main session can't start sessions. Start llama-server with --jinja to turn that on." }));
                rounds -= 1;
                continue;
            }
            r => r?,
        };
        let _ = app.emit("task-delta-reset", json!({ "taskId": task_id }));
        if reply.model.is_some() {
            model = reply.model.clone();
        }
        let mut content = Vec::new();
        if !reply.text.trim().is_empty() {
            content.push(json!({ "type": "text", "text": reply.text }));
        }
        let mut calls = Vec::new();
        for (id, name, args) in &reply.calls {
            let input: Value = serde_json::from_str(args).unwrap_or(json!({}));
            content.push(json!({ "type": "tool_use", "id": id, "name": format!("mcp__agentrs__{name}"), "input": input }));
            calls.push((id.clone(), name.clone(), input));
        }
        if !content.is_empty() {
            core.record(
                app,
                task_id,
                json!({ "kind": "assistant", "message": { "role": "assistant", "content": content, "model": model } }),
            );
        }
        last_text = if reply.text.trim().is_empty() {
            last_text
        } else {
            reply.text.clone()
        };
        if cancel.load(Ordering::SeqCst) {
            core.record(
                app,
                task_id,
                json!({ "kind": "notice", "text": "Interrupted." }),
            );
            interrupted = true;
            break;
        }
        if calls.is_empty() || !main || rounds >= MAX_ROUNDS {
            break;
        }
        let mut results = Vec::new();
        for (id, name, input) in calls {
            // The tools block (they probe the local server), so run them
            // off the async workers.
            let (a, c) = (app.clone(), core.clone());
            let out = tauri::async_runtime::spawn_blocking(move || {
                crate::mcp::call(&a, &c, &name, &input)
            })
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
            let (text, is_error) = match out {
                Ok(t) => (t, false),
                Err(e) => (e, true),
            };
            results.push(json!({ "type": "tool_result", "tool_use_id": id, "content": text, "is_error": is_error }));
        }
        core.record(
            app,
            task_id,
            json!({ "kind": "tool_result", "message": { "role": "user", "content": results } }),
        );
    }
    let r = TurnResult {
        subtype: if interrupted {
            "interrupted"
        } else {
            "success"
        }
        .into(),
        is_error: false,
        result: Some(last_text.clone()),
        session_id: None,
        total_cost_usd: None,
        duration_ms: Some(started.elapsed().as_millis() as u64),
        num_turns: Some(rounds as u64),
    };
    core.update_task(app, task_id, true, |t| {
        t.last_result = Some(crate::style::clean(&last_text).chars().take(280).collect());
    });
    core.record(
        app,
        task_id,
        json!({ "kind": "result", "result": r, "model": model }),
    );
    // Idle before telling the main session, so a reply to the report runs.
    core.set_live(app, task_id, |l| l.state = "idle".into());
    crate::mcp::report_to_main(app, core, task_id, &r);
    crate::methods::finished(app, core, task_id, &r, 0.0);
    Ok(())
}

#[tauri::command]
pub async fn local_info(core: CoreState<'_>) -> Result<LocalInfo, String> {
    let url = base_url(&core);
    Ok(probe(&url).await)
}

/// Is the local model ready to take work?
pub fn running_blocking(app: &AppHandle) -> LocalInfo {
    let core = app.state::<Arc<Core>>().inner().clone();
    let url = base_url(&core);
    // Called from the tools server's own thread, which may sit inside the
    // runtime's context: run the probe on the runtime and wait for it here.
    let (tx, rx) = std::sync::mpsc::channel();
    tauri::async_runtime::spawn(async move {
        let _ = tx.send(probe(&url).await);
    });
    rx.recv_timeout(Duration::from_secs(8))
        .unwrap_or_else(|_| LocalInfo {
            running: false,
            loading: false,
            models: Vec::new(),
            url: base_url(&core),
            error: Some("no answer within 8 seconds".into()),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_starts_after_a_reset_and_keeps_tool_calls() {
        let events = vec![
            json!({ "kind": "prompt", "text": "old" }),
            json!({ "kind": "notice", "text": "new conversation", "reset": true }),
            json!({ "kind": "prompt", "text": "hi" }),
            json!({ "kind": "assistant", "message": { "content": [
                { "type": "text", "text": "starting one" },
                { "type": "tool_use", "id": "c1", "name": "mcp__agentrs__start_session", "input": { "folder": "/x" } }
            ] } }),
            json!({ "kind": "tool_result", "message": { "content": [
                { "type": "tool_result", "tool_use_id": "c1", "content": "Started" }
            ] } }),
            json!({ "kind": "update", "text": "[agent-rs] done" }),
        ];
        let h = history(&events);
        assert_eq!(h.len(), 4);
        assert_eq!(h[0]["content"], "hi");
        assert_eq!(h[1]["tool_calls"][0]["function"]["name"], "start_session");
        assert_eq!(h[2]["role"], "tool");
        assert_eq!(h[3]["content"], "[agent-rs] done");
    }

    #[test]
    fn model_labels_drop_paths() {
        assert_eq!(
            model_label("../models/Qwen2.5-7B-Q4_K_M.gguf"),
            "Qwen2.5-7B-Q4_K_M"
        );
        assert_eq!(model_label("C:\\m\\a.gguf"), "a");
    }
}
