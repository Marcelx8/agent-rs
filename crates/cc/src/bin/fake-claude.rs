//! A stand-in for `claude -p --input-format stream-json ...`, for offline tests
//! and for trying the desktop app without spending anything.
//!
//! - Answers `initialize` and `interrupt` control requests.
//! - For each prompt: streams a little text, and if the prompt starts with
//!   `bash: <cmd>`, asks permission to run `<cmd>` and reports the answer.
//! - Exits when stdin closes.
//! - `auth status --json` says a stand-in account is signed in.
//! - While `~/.fake-claude-reject` exists, every request fails the way an
//!   expired login does (401); `auth login` removes the file.
//! - With `--mcp-config`, a prompt `delegate: <folder> | <brief>` calls the
//!   config's first server's `start_session` tool, like the main session.

use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::path::PathBuf;

const AUTH_ERROR: &str = "Failed to authenticate. API Error: 401 {\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"OAuth access token is invalid.\"}}";

fn reject_flag() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .unwrap_or_default();
    PathBuf::from(home).join(".fake-claude-reject")
}

fn rejected() -> bool {
    reject_flag().exists()
}

/// One JSON-RPC call to a streamable-HTTP MCP server, by hand.
fn mcp_call(config: &str, method: &str, params: Value) -> Result<Value, String> {
    let cfg: Value =
        serde_json::from_str(&std::fs::read_to_string(config).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let server = cfg["mcpServers"]
        .as_object()
        .and_then(|m| m.values().next())
        .ok_or("no server")?;
    let url = server["url"].as_str().ok_or("no url")?;
    let rest = url.strip_prefix("http://").ok_or("not http")?;
    let (host, path) = rest
        .split_once('/')
        .map(|(h, p)| (h, format!("/{p}")))
        .unwrap_or((rest, "/".into()));
    let body = json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}).to_string();
    let mut req = format!("POST {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
    if let Some(h) = server["headers"].as_object() {
        for (k, v) in h {
            req.push_str(&format!("{k}: {}\r\n", v.as_str().unwrap_or("")));
        }
    }
    req.push_str("\r\n");
    req.push_str(&body);
    let mut stream = std::net::TcpStream::connect(host).map_err(|e| e.to_string())?;
    stream
        .write_all(req.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut resp = String::new();
    stream
        .read_to_string(&mut resp)
        .map_err(|e| e.to_string())?;
    let (_, body) = resp.split_once("\r\n\r\n").ok_or("bad response")?;
    serde_json::from_str(body).map_err(|e| format!("{e}: {body}"))
}

fn out(v: Value) {
    let mut o = io::stdout().lock();
    writeln!(o, "{v}").unwrap();
    o.flush().unwrap();
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--version") {
        println!("0.0.0 (fake-claude)");
        return;
    }
    if args.first().map(String::as_str) == Some("auth") {
        // `auth status --json` reports a signed-in stand-in account; login and
        // logout just say what they would do.
        match args.get(1).map(String::as_str) {
            Some("status") => println!(
                r#"{{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"you@example.com","configDirectory":"~/.claude"}}"#
            ),
            Some("login") => {
                let _ = std::fs::remove_file(reject_flag());
                println!("fake-claude: signed in again.");
            }
            Some(other) => println!("fake-claude: auth {other} does nothing here."),
            None => {}
        }
        return;
    }
    // `claude -p "<prompt>" --output-format json`: one answer and exit, as the
    // app's login check uses it.
    if let Some(i) = args.iter().position(|a| a == "-p" || a == "--print") {
        if let Some(prompt) = args.get(i + 1).filter(|p| !p.starts_with("--")) {
            if rejected() {
                println!(
                    "{}",
                    json!({"type":"result","subtype":"success","is_error":true,"result":AUTH_ERROR,"session_id":"fake-check"})
                );
            } else {
                let _ = prompt;
                println!(
                    "{}",
                    json!({"type":"result","subtype":"success","is_error":false,"result":"OK","session_id":"fake-check","total_cost_usd":0.0})
                );
            }
            return;
        }
    }
    let mcp_config = args
        .iter()
        .position(|a| a == "--mcp-config")
        .and_then(|i| args.get(i + 1).cloned());
    let session_id = args
        .iter()
        .position(|a| a == "--resume" || a == "--session-id")
        .and_then(|i| args.get(i + 1).cloned())
        .unwrap_or_else(|| "fake-session-1".into());
    let cwd = std::env::current_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let mut started = false;
    let mut req = 0u32;

    while let Some(Ok(line)) = lines.next() {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match v["type"].as_str() {
            Some("control_request") => {
                let response = if v["request"]["subtype"] == "initialize" {
                    json!({
                        "commands": [
                            {"name":"review","description":"Review the current changes","argumentHint":""},
                            {"name":"hello","description":"(project skill) Say hello the house way","argumentHint":""},
                            {"name":"deploy-notes","description":"(project command) Draft release notes","argumentHint":"<version>"}
                        ],
                        "models": [
                            {"value":"default","displayName":"Default (recommended)","description":"Your plan's default model"},
                            {"value":"opus","displayName":"Opus","description":"Most capable for complex work"},
                            {"value":"sonnet","displayName":"Sonnet","description":"Fast and capable for everyday tasks"},
                            {"value":"haiku","displayName":"Haiku","description":"Fastest for quick answers"}
                        ],
                        "account": {"tokenSource":"claude.ai","apiProvider":"firstParty"}
                    })
                } else {
                    json!({})
                };
                out(
                    json!({"type":"control_response","response":{"subtype":"success","request_id":v["request_id"],"response":response}}),
                );
            }
            Some("user") => {
                let text = v["message"]["content"].as_str().unwrap_or("").to_string();
                if !started {
                    started = true;
                    out(
                        json!({"type":"system","subtype":"init","session_id":session_id,"model":"fake-model","cwd":cwd,"permissionMode":"default","fake_args":args}),
                    );
                }
                if rejected() {
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":AUTH_ERROR}]},"session_id":session_id,"parent_tool_use_id":null,"error":"authentication_failed"}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":true,"result":AUTH_ERROR,"session_id":session_id,"total_cost_usd":0.0,"duration_ms":5,"num_turns":1}),
                    );
                    continue;
                }
                if let (Some(rest), Some(cfg)) =
                    (text.strip_prefix("delegate:"), mcp_config.as_deref())
                {
                    let (folder, brief) = rest
                        .split_once('|')
                        .unwrap_or((rest, "Look around and report."));
                    let tu = "toolu_mcp_1";
                    let input =
                        json!({"folder":folder.trim(),"brief":brief.trim(),"name":"Delegated"});
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":tu,"name":"mcp__agentrs__start_session","input":input}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    let answer = mcp_call(
                        cfg,
                        "tools/call",
                        json!({"name":"start_session","arguments":input}),
                    )
                    .map(|r| {
                        r["result"]["content"][0]["text"]
                            .as_str()
                            .unwrap_or("")
                            .to_string()
                    })
                    .unwrap_or_else(|e| format!("MCP call failed: {e}"));
                    out(
                        json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":tu,"content":answer}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    let reply = format!("I handed that to a new session. {answer}");
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.0,"duration_ms":5,"num_turns":1}),
                    );
                    continue;
                }
                for chunk in ["Working ", "on it."] {
                    out(
                        json!({"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":chunk}},"session_id":session_id}),
                    );
                }
                out(
                    json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Working on it."}]},"session_id":session_id,"parent_tool_use_id":null}),
                );

                let mut reply = format!("You said: {text}");
                if let Some(cmd) = text.strip_prefix("bash:") {
                    let cmd = cmd.trim();
                    req += 1;
                    let rid = format!("fake_req_{req}");
                    let tu = format!("toolu_{req}");
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":tu,"name":"Bash","input":{"command":cmd}}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"control_request","request_id":rid,"request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":cmd},"tool_use_id":tu}}),
                    );
                    // Wait for our answer; answer other control requests meanwhile.
                    loop {
                        let Some(Ok(l)) = lines.next() else { return };
                        let Ok(a) = serde_json::from_str::<Value>(&l) else {
                            continue;
                        };
                        if a["type"] == "control_request" {
                            out(
                                json!({"type":"control_response","response":{"subtype":"success","request_id":a["request_id"],"response":{}}}),
                            );
                            continue;
                        }
                        if a["type"] == "control_response"
                            && a["response"]["request_id"] == rid.as_str()
                        {
                            let r = &a["response"]["response"];
                            if r["behavior"] == "allow" {
                                let ran = r["updatedInput"]["command"]
                                    .as_str()
                                    .unwrap_or(cmd)
                                    .to_string();
                                out(
                                    json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":tu,"content":format!("ran: {ran}")}]},"session_id":session_id,"parent_tool_use_id":null}),
                                );
                                reply = format!("Ran `{ran}`.");
                            } else {
                                let why = r["message"].as_str().unwrap_or("");
                                out(
                                    json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":tu,"content":why,"is_error":true}]},"session_id":session_id,"parent_tool_use_id":null}),
                                );
                                reply = format!("Denied: {why}");
                            }
                            break;
                        }
                    }
                }
                out(
                    json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                );
                out(
                    json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.0,"duration_ms":5,"num_turns":1}),
                );
            }
            _ => {}
        }
    }
}
