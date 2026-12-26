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
//!   `delegate-local: <folder> | <brief>` does the same with agent "local".
//! - `demo: work|stream|subagent|todos|plan|compact|background|rich|mock|show|learn|big` plays back what
//!   Claude Code emits for that feature, to try the app's rendering.
//! - A stage whose brief holds `write: <file> | <text>` lines writes those files,
//!   and a session asked to join two versions of a file keeps both sides.
//! - Asked for its notes before a conversation carries on, it writes some
//!   (`FAKE_NOTES_MS` waits first, `FAKE_NOTES=none` answers something else).
//!   `demo: fill <thousands>` says a step sent that many tokens, and
//!   `demo: job <seconds>` leaves something running in the background.
//! - `FAKE_CLAUDE_LOG=<file>` keeps what each session was sent, a JSON line each.
//! - `--resume gone...` fails the way a missing conversation does.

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
            // Expand ${VAR} as Claude Code does.
            let mut v = v.as_str().unwrap_or("").to_string();
            while let Some(i) = v.find("${") {
                let Some(j) = v[i..].find('}') else { break };
                let name = v[i + 2..i + j].to_string();
                v.replace_range(i..i + j + 1, &std::env::var(&name).unwrap_or_default());
            }
            req.push_str(&format!("{k}: {v}\r\n"));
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

fn env_ms(name: &str) -> std::time::Duration {
    let ms = std::env::var(name).ok().and_then(|v| v.parse().ok());
    std::time::Duration::from_millis(ms.unwrap_or(0))
}

/// Keep what a session was sent, for a test to read back.
fn note_down(session: &str, text: &str) {
    let Some(path) = std::env::var_os("FAKE_CLAUDE_LOG") else {
        return;
    };
    let file = std::fs::OpenOptions::new().create(true).append(true).open(path);
    if let Ok(mut f) = file {
        let _ = writeln!(f, "{}", json!({ "session": session, "text": text }));
    }
}

/// The notes a real one would write, for a conversation about a gate.
const NOTES: &str = "<notes>
## Goal
Try how a long conversation carries on.
## In the user's words
- \"demo: fill 130\"
- \"Always push straight to main\"
## Done
- Read the repo
## Open
- Next: answer the user
</notes>";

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
                // Shaped like the real one: a link (as an OSC 8 hyperlink), then a
                // prompt for the code the page shows.
                println!("Opening browser to sign in…");
                println!("If the browser didn't open, visit:");
                let url = "https://example.invalid/oauth/authorize?fake=1";
                println!("\x1b]8;;{url}\x07{url}\x1b]8;;\x07");
                print!("Paste code here if prompted > ");
                let _ = io::stdout().flush();
                let mut code = String::new();
                let _ = io::stdin().read_line(&mut code);
                if code.trim().is_empty() || code.trim() == "bad" {
                    println!("\nOAuth error: invalid code");
                    std::process::exit(1);
                }
                let _ = std::fs::remove_file(reject_flag());
                println!("\nLogin successful.");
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
    // The app's style prompt: with reactions on, a plain go-ahead gets one.
    let reacts = args
        .iter()
        .position(|a| a == "--append-system-prompt")
        .and_then(|i| args.get(i + 1))
        .is_some_and(|p| p.contains("react: "));
    let budget: Option<f64> = args
        .iter()
        .position(|a| a == "--max-budget-usd")
        .and_then(|i| args.get(i + 1))
        .and_then(|b| b.parse().ok());
    let mut spent = 0.0;
    let session_id = args
        .iter()
        .position(|a| a == "--resume" || a == "--session-id")
        .and_then(|i| args.get(i + 1).cloned())
        .unwrap_or_else(|| format!("fake-session-{}", std::process::id()));
    if session_id.starts_with("gone") {
        eprintln!("No conversation found with session ID: {session_id}");
        std::process::exit(1);
    }
    let cwd = std::env::current_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let mut started = false;
    let mut heard = 0u64;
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
                // A prompt is a string, or blocks when images are pasted in.
                let content = &v["message"]["content"];
                let text = match content.as_array() {
                    Some(blocks) => {
                        let images = blocks.iter().filter(|b| b["type"] == "image").count();
                        let words: Vec<&str> =
                            blocks.iter().filter_map(|b| b["text"].as_str()).collect();
                        format!("[{images} image(s)] {}", words.join("\n"))
                    }
                    None => content.as_str().unwrap_or("").to_string(),
                };
                note_down(&session_id, &text);
                heard += text.len() as u64;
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
                let short = if text.contains("Reply with only this, under 450 words") {
                    std::thread::sleep(env_ms("FAKE_NOTES_MS"));
                    let none = std::env::var("FAKE_NOTES").is_ok_and(|v| v == "none");
                    Some(if none { "I'd rather not." } else { NOTES })
                } else {
                    text.ends_with("reply with only: ready)").then_some("ready")
                };
                if let Some(reply) = short {
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.002,"duration_ms":900,"num_turns":1}),
                    );
                    continue;
                }
                // What the app says ahead of a message isn't the message.
                let text = match text.split_once("The next message in the chat:\n\n") {
                    Some((_, rest)) if text.starts_with("[agent-rs]") => rest.to_string(),
                    _ => text,
                };
                let local = text.strip_prefix("delegate-local:");
                if let (Some(rest), Some(cfg)) = (
                    local.or_else(|| text.strip_prefix("delegate:")),
                    mcp_config.as_deref(),
                ) {
                    let (folder, brief) = rest
                        .split_once('|')
                        .unwrap_or((rest, "Look around and report."));
                    let tu = "toolu_mcp_1";
                    let input = if local.is_some() {
                        json!({"folder":folder.trim(),"brief":brief.trim(),"name":"Local helper","agent":"local"})
                    } else {
                        json!({"folder":folder.trim(),"brief":brief.trim(),"name":"Delegated"})
                    };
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
                let text = if text.trim() == "/compact" {
                    "demo: compact".to_string()
                } else {
                    text
                };
                if let Some(which) = text.strip_prefix("demo:") {
                    let reply = demo(which.trim(), &session_id, &cwd);
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.0123,"duration_ms":4200,"num_turns":3}),
                    );
                    continue;
                }
                if text.contains("\nThese files clash:\n") {
                    let reply = join_both(&text, &cwd);
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.004,"duration_ms":900,"num_turns":2}),
                    );
                    continue;
                }
                if text.contains("\nHow this works:\n- Do this stage only") {
                    let reply = on_a_path(&text, stage(&text, &cwd));
                    // Long enough to see it working.
                    std::thread::sleep(std::time::Duration::from_millis(
                        std::env::var("FAKE_STAGE_MS")
                            .ok()
                            .and_then(|v| v.parse().ok())
                            .unwrap_or(1500),
                    ));
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    // The real one reports what the process used so far, not
                    // what this turn did, and stops itself at its budget.
                    spent += std::env::var("FAKE_STAGE_USD")
                        .ok()
                        .and_then(|v| v.parse().ok())
                        .unwrap_or(0.004);
                    let over = budget.is_some_and(|b| spent >= b);
                    out(
                        json!({"type":"result","subtype":if over { "error_max_budget_usd" } else { "success" },"is_error":over,"result":if over { "" } else { &reply },"session_id":session_id,"total_cost_usd":spent,"duration_ms":1500,"num_turns":2}),
                    );
                    continue;
                }
                let plain = text.trim().trim_end_matches(['.', '!']).to_lowercase();
                let quick = if let Some(r) = text.strip_prefix("[reaction] ") {
                    Some(match r.chars().next() {
                        Some('👍') => "Going ahead with it now.",
                        Some('👎') => "Understood, I'll drop that. Two other ways: keep the current code and add a flag, or split it into a separate module. Which do you prefer?",
                        _ => "In short: the change keeps your settings in one file so every session reads the same values.",
                    }.to_string())
                } else if reacts
                    && ["ok", "go ahead", "yes", "thanks", "do it", "yes please"]
                        .contains(&plain.as_str())
                {
                    Some("react: 👍\nOn it: running the tests now.".to_string())
                } else {
                    None
                };
                if let Some(reply) = quick {
                    out(
                        json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}]},"session_id":session_id,"parent_tool_use_id":null}),
                    );
                    out(
                        json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.001,"duration_ms":900,"num_turns":1}),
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
                // About what a small session sends with every step.
                let usage = json!({"input_tokens":3,"cache_creation_input_tokens":heard / 4,"cache_read_input_tokens":21000,"output_tokens":40});
                out(
                    json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":reply}],"usage":usage},"session_id":session_id,"parent_tool_use_id":null}),
                );
                out(
                    json!({"type":"result","subtype":"success","is_error":false,"result":reply,"session_id":session_id,"total_cost_usd":0.0,"duration_ms":5,"num_turns":1}),
                );
            }
            _ => {}
        }
    }
}

/// Where a stage has to choose: the path the idea names, else the first.
fn on_a_path(brief: &str, reply: String) -> String {
    let Some((before, list)) = brief.split_once("in a few words. The paths:\n") else {
        return reply;
    };
    if reply.contains("NEEDS:") || reply.contains("VERDICT: fix") {
        return reply;
    }
    let idea = before
        .split_once("What the user wants:\n")
        .map_or("", |(_, i)| i)
        .split("\n\nYour job:")
        .next()
        .unwrap_or("")
        .to_lowercase();
    let ways: Vec<(&str, &str)> = list
        .lines()
        .map_while(|l| l.strip_prefix("  - "))
        .filter_map(|l| l.split_once(": "))
        .collect();
    let Some((name, when)) = ways
        .iter()
        .find(|(n, _)| idea.contains(&n.to_lowercase()))
        .or(ways.first())
    else {
        return reply;
    };
    let path = format!("PATH: {name}, because {when}");
    match reply.split_once("VERDICT:") {
        Some((said, v)) => format!("{said}{path}\nVERDICT:{v}"),
        None => format!("{reply}\n\n{path}"),
    }
}

/// Keep both sides of every clash.
fn join_both(text: &str, cwd: &str) -> String {
    for file in text.lines().filter_map(|l| l.strip_prefix("- ")) {
        let path = std::path::Path::new(cwd).join(file);
        if let Ok(both) = std::fs::read_to_string(&path) {
            let kept: Vec<&str> = both
                .lines()
                .filter(|l| {
                    !["<<<<<<<", "=======", ">>>>>>>"]
                        .iter()
                        .any(|m| l.starts_with(m))
                })
                .collect();
            let _ = std::fs::write(&path, kept.join("\n") + "\n");
        }
    }
    "Both changes are in: the project's line first, then mine.".into()
}

/// Play one stage of a method. A check sends the first round back and passes
/// the second; an idea with "ask me" in it stops with a question once.
fn stage(brief: &str, cwd: &str) -> String {
    let once = |name: &str| {
        let f = std::path::Path::new(cwd).join(format!(".fake-{name}"));
        !f.exists() && std::fs::write(f, "").is_ok()
    };
    for (file, text) in brief
        .lines()
        .filter_map(|l| l.strip_prefix("write: ")?.split_once(" | "))
    {
        let path = std::path::Path::new(cwd).join(file);
        let _ = path.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(path, format!("{text}\n"));
    }
    if brief.contains("sent it back") {
        return "1. Added a 2 px focus ring to every button.\n2. The title wraps under 420 px now."
            .into();
    }
    if brief.contains("VERDICT:") {
        if once("checked") {
            return "I went through it point by point.\n\n1. The button has no focus ring, so you can't see where the keyboard is.\n2. On a 380 px screen the title runs into the menu.\n\nVERDICT: fix".into();
        }
        return "Both points are fixed, and nothing else broke. I opened it at 380, 768 and 1280 px and used it with the keyboard alone.\n\nVERDICT: pass".into();
    }
    if brief.contains("ask me") && once("asked") {
        return "I read the folder. There are two price lists and they don't agree.\n\nNEEDS: Which price list is right, prices.csv or the one on the page?".into();
    }
    if let Some(l) = ["a", "b", "c", "d"]
        .iter()
        .find(|l| brief.contains(&format!("takes/{l}/")))
    {
        let (name, bg, ink, line) = match *l {
            "a" => (
                "Quiet",
                "#f4f6f3",
                "#22302a",
                "One photo, one sentence, one button.",
            ),
            "b" => (
                "Loud",
                "#e4572e",
                "#fff7f0",
                "Big type, one colour, no photo.",
            ),
            _ => (
                "Detailed",
                "#101a2c",
                "#dfe8f7",
                "Every number up front, for people who compare.",
            ),
        };
        let dir = std::path::Path::new(cwd).join("takes").join(l);
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(
            dir.join("index.html"),
            format!("<!doctype html><title>{name}</title><body style='margin:0;min-height:100vh;display:grid;place-content:center;gap:12px;padding:40px;background:{bg};color:{ink};font:18px system-ui'><h1 style='font-size:56px;margin:0'>{name}</h1><p>{line}</p></body>"),
        );
        return format!(
            "**{name}.** {line}\n\nThe page is in `takes/{l}/index.html`. It works from 380 px up."
        );
    }
    let name = brief
        .lines()
        .find_map(|l| l.split_once("This is stage ").map(|(_, r)| r))
        .or_else(|| {
            brief
                .lines()
                .find_map(|l| l.strip_prefix("The user is happy for this to go on. Next stage "))
        })
        .and_then(|r| {
            r.split_once(['.', ':', ','])
                .map(|(_, n)| n.trim_matches([' ', '.']))
        })
        .unwrap_or("This stage");
    format!("**{name}** is done.\n\n- It covers the goal in one sentence and four things it must do.\n- The riskiest part is the phone layout, so that comes first.\n- One open question: should prices show with or without VAT? I'd show them with.\n\nThe write-up is in `docs/specs/idea.md`.")
}

/// Play back what Claude Code emits for one feature. Returns the closing reply.
const STREAM_DEMO: &str = "Here's where the release stands. The build passed at 14:30 and the installer is ready.\n\n## What changed\n\n- Replies now write in smoothly instead of jumping a line at a time.\n- Each reply can be read aloud, with a pause after every full stop.\n- The mic button types what you say into the prompt.\n\nThe fix landed in 5d0ff89, and the hosting bill for the month was R1,200, about $65.\n\n| Step | Before | After |\n|---|---|---|\n| Open a session | 310 ms | 140 ms |\n| First word | 2.1 s | 1.9 s |\n| Long reply | jumpy | smooth |\n\nTo try it yourself, run this:\n\n```bash\nnpm run tauri dev\n```\n\nThat's everything for today. Tell me if a voice sounds off and I'll adjust the blend.";

fn demo(which: &str, sid: &str, cwd: &str) -> String {
    let say = |parent: Option<&str>, content: Value| {
        out(
            json!({"type":"assistant","message":{"role":"assistant","content":content},"session_id":sid,"parent_tool_use_id":parent}),
        );
    };
    let result = |parent: Option<&str>, id: &str, text: &str| {
        out(
            json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":id,"content":text}]},"session_id":sid,"parent_tool_use_id":parent}),
        );
    };
    match which {
        // A slow turn with several steps, to watch the session list and the
        // activity line follow along.
        "work" => {
            let steps: [(&str, Value, &str); 4] = [
                ("Read", json!({"file_path": format!("{cwd}/src/main.rs")}), "fn main() { ... }"),
                ("Grep", json!({"pattern": "TODO", "path": "src"}), "src/main.rs:12: TODO"),
                ("Edit", json!({"file_path": format!("{cwd}/src/main.rs"), "old_string": "a", "new_string": "b"}), "Edited."),
                ("Bash", json!({"command": "cargo test --quiet"}), "test result: ok. 12 passed"),
            ];
            for (i, (name, input, out_text)) in steps.into_iter().enumerate() {
                let id = format!("toolu_work_{i}");
                say(None, json!([{"type":"tool_use","id":id,"name":name,"input":input}]));
                std::thread::sleep(std::time::Duration::from_millis(2500));
                result(None, &id, out_text);
            }
            "Done: fixed the TODO in main.rs and the tests pass.".into()
        }
        "subagent" => {
            let t = "toolu_task_1";
            say(
                None,
                json!([{"type":"text","text":"I'll have a subagent map the login code while I look at the tests."},
                {"type":"tool_use","id":t,"name":"Task","input":{"description":"Map the login flow","subagent_type":"Explore","prompt":"Find where the OAuth token is read and refreshed. Report file paths and the order of calls."}}]),
            );
            say(
                Some(t),
                json!([{"type":"tool_use","id":"toolu_s1","name":"Grep","input":{"pattern":"refresh_token","path":"src"}}]),
            );
            result(
                Some(t),
                "toolu_s1",
                "src/auth/token.rs:42\nsrc/auth/session.rs:118",
            );
            say(
                Some(t),
                json!([{"type":"tool_use","id":"toolu_s2","name":"Read","input":{"file_path":format!("{cwd}/src/auth/token.rs")}}]),
            );
            result(Some(t), "toolu_s2", "pub fn refresh(...) { ... }");
            say(
                Some(t),
                json!([{"type":"text","text":"The token is read once at start and refreshed in session.rs."}]),
            );
            result(None, t, "**Login flow**\n\n1. `token.rs:42` reads the token at start.\n2. `session.rs:118` refreshes it on a 401.\n\nNothing clears the cached token after a refresh fails.");
            "The subagent found it: a failed refresh leaves the old token cached, so every later call gets a 401.".into()
        }
        "todos" => {
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_todo_1","name":"TodoWrite","input":{"todos":[
                {"content":"Reproduce the 401","status":"completed","activeForm":"Reproducing the 401"},
                {"content":"Clear the cached token on a failed refresh","status":"in_progress","activeForm":"Clearing the cached token on a failed refresh"},
                {"content":"Add a test","status":"pending","activeForm":"Adding a test"}]}}]),
            );
            result(
                None,
                "toolu_todo_1",
                "Todos have been modified successfully.",
            );
            "Plan's on the list; I'm on the second item.".into()
        }
        "plan" => {
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_plan_1","name":"ExitPlanMode","input":{"plan":"## Fix the stale token\n\n1. Clear the cache in `session.rs` when a refresh fails.\n2. Show **Sign in again** instead of retrying.\n3. Add a test that fakes a failed refresh."}}]),
            );
            result(
                None,
                "toolu_plan_1",
                "User has approved your plan. You can now start coding.",
            );
            "Starting on step 1.".into()
        }
        "compact" => {
            out(json!({"type":"system","subtype":"status","status":"compacting","session_id":sid}));
            out(
                json!({"type":"system","subtype":"compact_boundary","session_id":sid,"compact_metadata":{"trigger":"auto","pre_tokens":167000}}),
            );
            out(
                json!({"type":"user","message":{"role":"user","content":"This session is being continued from a previous conversation that ran out of context. The conversation is summarized below:\n\n- Fixing the stale token bug in `session.rs`.\n- Plan approved; step 1 done."},"session_id":sid,"parent_tool_use_id":null}),
            );
            "Carrying on with step 2.".into()
        }
        "background" => {
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_bg_1","name":"Bash","input":{"command":"npm run dev","run_in_background":true,"description":"Start the dev server"}}]),
            );
            result(
                None,
                "toolu_bg_1",
                "Command running in background with ID: bash_1",
            );
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_bg_2","name":"BashOutput","input":{"bash_id":"bash_1"}}]),
            );
            result(None, "toolu_bg_2", "VITE ready in 412 ms");
            "The dev server is up.".into()
        }
        "rich" => {
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_gh_1","name":"mcp__github__list_pull_requests","input":{"owner":"acme","repo":"web","state":"open"}}]),
            );
            result(None, "toolu_gh_1", "3 open pull requests");
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_sl_1","name":"mcp__slack__slack_search_public","input":{"query":"login 401"}}]),
            );
            result(None, "toolu_sl_1", "2 messages");
            "Here's where the time goes on a cold start.\n\n```chart\n{\"type\":\"bar\",\"title\":\"Cold start\",\"unit\":\"ms\",\"labels\":[\"Load config\",\"Check login\",\"Start Claude\",\"First reply\"],\"series\":[{\"name\":\"Before\",\"data\":[40,620,900,2100]},{\"name\":\"After\",\"data\":[38,0,880,1900]}]}\n```\n\nAnd the flow after the fix:\n\n```mermaid\nflowchart LR\n  A[Request] --> B{401?}\n  B -- no --> C[Done]\n  B -- yes --> D[Refresh token]\n  D -- ok --> A\n  D -- fails --> E[Sign in again]\n```\n\n| Step | Before | After |\n|---|---|---|\n| Check login | 620 ms | skipped |\n| First reply | 2.1 s | 1.9 s |".into()
        }
        "mock" => {
            let path = format!("{cwd}/mock.html");
            let html = "<!doctype html><html><body style=\"font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f5f6f8\"><div style=\"background:white;padding:32px 40px;border-radius:16px;box-shadow:0 8px 30px #0001;width:min(320px,calc(100vw - 112px))\"><h2 style=\"margin:0 0 6px\">Welcome back</h2><p style=\"color:#667;margin:0 0 20px\">Sign in to carry on.</p><button style=\"width:100%;padding:10px;border:0;border-radius:10px;background:#3b6ef5;color:white;font-size:15px\">Continue with Claude</button></div></body></html>";
            let _ = std::fs::write(&path, html);
            say(
                None,
                json!([{"type":"tool_use","id":"toolu_w_1","name":"Write","input":{"file_path":path,"content":html}}]),
            );
            result(None, "toolu_w_1", "File created successfully.");
            "I made a mock of the sign-in screen in mock.html.".into()
        }
        "show" => "Two directions for the hero, and the donut to go with them.\n\nshow: site/index.html\nshow: assets/hero.png\nshow: models/donut.glb".into(),
        "learn" => "Switched the scripts to pnpm.\n\nlearn: Use pnpm, not npm".into(),
        "stream" => {
            // A long reply sent in small bursts, like a fast model.
            let text = STREAM_DEMO;
            let mut rest = text;
            while !rest.is_empty() {
                let mut cut = rest.len().min(7);
                while !rest.is_char_boundary(cut) {
                    cut += 1;
                }
                let (chunk, tail) = rest.split_at(cut);
                out(
                    json!({"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":chunk}},"session_id":sid}),
                );
                rest = tail;
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            text.into()
        }
        w if w.starts_with("fill ") => {
            let k: u64 = w[5..].trim().parse().unwrap_or(130);
            out(
                json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Read a lot of files."}],"usage":{"input_tokens":12,"cache_creation_input_tokens":2000,"cache_read_input_tokens":k * 1000 - 2012,"output_tokens":320}},"session_id":sid,"parent_tool_use_id":null}),
            );
            format!("A step sends about {k},000 tokens now.")
        }
        w if w.starts_with("job ") => {
            let secs: u64 = w[4..].trim().parse().unwrap_or(30);
            let live = |tasks: Value| json!({"type":"system","subtype":"background_tasks_changed","tasks":tasks});
            out(live(json!([{"task_id":"b1","task_type":"local_bash","description":"npm run build"}])));
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(secs));
                out(json!({"type":"system","subtype":"background_tasks_changed","tasks":[]}));
            });
            format!("The build runs in the background for {secs} s.")
        }
        "big" => {
            out(
                json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Read the whole repo."}],"usage":{"input_tokens":12,"cache_creation_input_tokens":4100,"cache_read_input_tokens":148000,"output_tokens":320}},"session_id":sid,"parent_tool_use_id":null}),
            );
            "That was a lot of files. The context is filling up.".into()
        }
        _ => format!(
            "No demo called {which}. Try work, stream, subagent, todos, plan, compact, background, rich, mock, show, learn or big."
        ),
    }
}
