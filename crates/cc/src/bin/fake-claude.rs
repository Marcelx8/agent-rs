//! A stand-in for `claude -p --input-format stream-json ...`, for offline tests
//! and for trying the desktop app without spending anything.
//!
//! - Answers `initialize` and `interrupt` control requests.
//! - For each prompt: streams a little text, and if the prompt starts with
//!   `bash: <cmd>`, asks permission to run `<cmd>` and reports the answer.
//! - Exits when stdin closes.
//! - `auth status --json` says a stand-in account is signed in.

use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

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
                r#"{{"loggedIn":true,"authMethod":"claude.ai","email":"you@example.com"}}"#
            ),
            Some(other) => println!("fake-claude: auth {other} does nothing here."),
            None => {}
        }
        return;
    }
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
                out(
                    json!({"type":"control_response","response":{"subtype":"success","request_id":v["request_id"],"response":{}}}),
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
