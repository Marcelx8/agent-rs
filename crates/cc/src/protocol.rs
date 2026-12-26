//! The stream-json wire format of `claude -p --input-format stream-json
//! --output-format stream-json`, as used by the official Agent SDKs.
//!
//! Every line is one JSON object. We classify the lines we act on and keep
//! the rest as raw JSON, so new fields and message kinds pass through.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// A permission ask from Claude Code (`control_request`, subtype `can_use_tool`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub request_id: String,
    pub tool_name: String,
    pub input: Value,
    #[serde(default)]
    pub tool_use_id: Option<String>,
    /// Short human text Claude Code offers for the ask, when it sends one.
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub decision_reason: Option<Value>,
    #[serde(default)]
    pub blocked_path: Option<String>,
}

/// The final line of a turn (`type: "result"`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnResult {
    pub subtype: String,
    pub is_error: bool,
    pub result: Option<String>,
    pub session_id: Option<String>,
    pub total_cost_usd: Option<f64>,
    pub duration_ms: Option<u64>,
    pub num_turns: Option<u64>,
}

/// One classified line from Claude Code's stdout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Incoming {
    /// `system/init`: the session started (or resumed).
    Init {
        session_id: String,
        model: Option<String>,
        cwd: Option<String>,
        permission_mode: Option<String>,
    },
    /// A complete assistant message (text, thinking, tool_use blocks).
    Assistant {
        message: Value,
        parent_tool_use_id: Option<String>,
        /// Set when the turn failed before the model answered
        /// (e.g. `authentication_failed`, `rate_limit`).
        error: Option<String>,
    },
    /// A user-role message from Claude Code: tool results.
    User {
        message: Value,
        parent_tool_use_id: Option<String>,
    },
    /// Streaming text as it is written (`--include-partial-messages`).
    TextDelta {
        text: String,
        parent_tool_use_id: Option<String>,
    },
    PermissionRequest(PermissionRequest),
    /// Claude Code no longer needs an answer to this request.
    ControlCancel {
        request_id: String,
    },
    /// Answer to a control request we sent.
    ControlResponse {
        request_id: String,
        ok: bool,
        error: Option<String>,
        /// The payload (for `initialize`: commands, models, account).
        response: Value,
    },
    Result(TurnResult),
    /// Anything else (status, hooks, compaction, ...), unchanged.
    Other(Value),
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(String::from)
}

/// Classify one stdout line. Lines that aren't JSON come back as `None`.
pub fn parse_line(line: &str) -> Option<Incoming> {
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    Some(classify(v))
}

pub fn classify(v: Value) -> Incoming {
    let ty = v.get("type").and_then(Value::as_str).unwrap_or("");
    match ty {
        "system" if v.get("subtype").and_then(Value::as_str) == Some("init") => Incoming::Init {
            session_id: s(&v, "session_id").unwrap_or_default(),
            model: s(&v, "model"),
            cwd: s(&v, "cwd"),
            permission_mode: s(&v, "permissionMode"),
        },
        "assistant" => Incoming::Assistant {
            message: v.get("message").cloned().unwrap_or(Value::Null),
            parent_tool_use_id: s(&v, "parent_tool_use_id"),
            error: s(&v, "error"),
        },
        "user" => Incoming::User {
            message: v.get("message").cloned().unwrap_or(Value::Null),
            parent_tool_use_id: s(&v, "parent_tool_use_id"),
        },
        "stream_event" => {
            let ev = v.get("event").unwrap_or(&Value::Null);
            let delta = ev.get("delta").unwrap_or(&Value::Null);
            if ev.get("type").and_then(Value::as_str) == Some("content_block_delta")
                && delta.get("type").and_then(Value::as_str) == Some("text_delta")
            {
                Incoming::TextDelta {
                    text: s(delta, "text").unwrap_or_default(),
                    parent_tool_use_id: s(&v, "parent_tool_use_id"),
                }
            } else {
                Incoming::Other(v)
            }
        }
        "control_request" => {
            let req = v.get("request").unwrap_or(&Value::Null);
            if req.get("subtype").and_then(Value::as_str) == Some("can_use_tool") {
                Incoming::PermissionRequest(PermissionRequest {
                    request_id: s(&v, "request_id").unwrap_or_default(),
                    tool_name: s(req, "tool_name").unwrap_or_default(),
                    input: req.get("input").cloned().unwrap_or(json!({})),
                    tool_use_id: s(req, "tool_use_id"),
                    title: s(req, "title"),
                    description: s(req, "description"),
                    decision_reason: req.get("decision_reason").cloned(),
                    blocked_path: s(req, "blocked_path"),
                })
            } else {
                Incoming::Other(v)
            }
        }
        "control_cancel_request" => Incoming::ControlCancel {
            request_id: s(&v, "request_id").unwrap_or_default(),
        },
        "control_response" => {
            let r = v.get("response").unwrap_or(&Value::Null);
            Incoming::ControlResponse {
                request_id: s(r, "request_id").unwrap_or_default(),
                ok: r.get("subtype").and_then(Value::as_str) == Some("success"),
                error: s(r, "error"),
                response: r.get("response").cloned().unwrap_or(Value::Null),
            }
        }
        "result" => Incoming::Result(TurnResult {
            subtype: s(&v, "subtype").unwrap_or_default(),
            is_error: v.get("is_error").and_then(Value::as_bool).unwrap_or(false),
            result: s(&v, "result"),
            session_id: s(&v, "session_id"),
            total_cost_usd: v.get("total_cost_usd").and_then(Value::as_f64),
            duration_ms: v.get("duration_ms").and_then(Value::as_u64),
            num_turns: v.get("num_turns").and_then(Value::as_u64),
        }),
        _ => Incoming::Other(v),
    }
}

/// A slash command or skill the session offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlashCommand {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub argument_hint: String,
}

/// What Claude Code reports in its answer to `initialize`: the commands and
/// skills it loaded (user, project and plugin), its model list and which
/// credentials it is using. No API call is made to get this.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub commands: Vec<SlashCommand>,
    pub models: Vec<crate::ModelOption>,
    /// Where the credentials come from (`tokenSource`, `apiKeySource`, ...).
    pub account: Value,
}

/// Read an `initialize` response payload. `None` if it isn't one.
pub fn capabilities(response: &Value) -> Option<Capabilities> {
    let cmds = response.get("commands")?.as_array()?;
    let commands = cmds
        .iter()
        .filter_map(|c| {
            Some(SlashCommand {
                name: s(c, "name")?,
                description: s(c, "description").unwrap_or_default(),
                argument_hint: s(c, "argumentHint").unwrap_or_default(),
            })
        })
        .collect();
    let models = response
        .get("models")
        .and_then(Value::as_array)
        .map(|ms| {
            ms.iter()
                .filter_map(|m| {
                    let value = s(m, "value")?;
                    Some(crate::ModelOption {
                        // "default" means: pass no --model.
                        id: if value == "default" {
                            String::new()
                        } else {
                            value
                        },
                        label: s(m, "displayName").unwrap_or_default(),
                        hint: s(m, "description"),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Some(Capabilities {
        commands,
        models,
        account: response.get("account").cloned().unwrap_or(Value::Null),
    })
}

/// Does this failed turn mean the login was rejected or is missing?
pub fn is_auth_failure(error: Option<&str>, text: &str) -> bool {
    if matches!(
        error,
        Some("authentication_failed" | "oauth_org_not_allowed")
    ) {
        return true;
    }
    let t = text.to_ascii_lowercase();
    t.contains("failed to authenticate")
        || t.contains("oauth access token")
        || t.contains("oauth token")
        || t.contains("invalid api key")
        || t.contains("not logged in")
        || t.contains("please run /login")
        || (t.contains("401") && (t.contains("auth") || t.contains("token")))
}

/// Did a turn fail because the network or the API was unreachable or
/// overloaded, rather than because of the request? Such a turn is worth
/// sending again once the connection is back.
pub fn is_network_failure(text: &str) -> bool {
    let t = text.to_ascii_lowercase();
    [
        "connection error",
        "econnreset",
        "econnrefused",
        "etimedout",
        "enotfound",
        "eai_again",
        "socket hang up",
        "fetch failed",
        "network error",
        "request timed out",
        "overloaded",
        "529",
        "503 service",
        "502 bad gateway",
        "unable to connect",
    ]
    .iter()
    .any(|k| t.contains(k))
}

/// A user prompt line.
pub fn user_message(text: &str) -> Value {
    json!({
        "type": "user",
        "session_id": "",
        "message": { "role": "user", "content": text },
        "parent_tool_use_id": null
    })
}

/// A user prompt with pasted images: `images` are Messages API image blocks
/// (`{"type":"image","source":{...}}`), sent before the text as the API
/// recommends. With no images it's the same as [`user_message`].
pub fn user_message_with_images(text: &str, images: &[Value]) -> Value {
    if images.is_empty() {
        return user_message(text);
    }
    let mut content: Vec<Value> = images.to_vec();
    if !text.trim().is_empty() {
        content.push(json!({ "type": "text", "text": text }));
    }
    let mut v = user_message(text);
    v["message"]["content"] = Value::Array(content);
    v
}

/// A control request we send (initialize, interrupt, ...).
pub fn control_request(request_id: &str, request: Value) -> Value {
    json!({ "type": "control_request", "request_id": request_id, "request": request })
}

pub fn initialize(request_id: &str) -> Value {
    control_request(
        request_id,
        json!({ "subtype": "initialize", "hooks": null }),
    )
}

pub fn interrupt(request_id: &str) -> Value {
    control_request(request_id, json!({ "subtype": "interrupt" }))
}

/// Allow a tool call, optionally with edited input.
pub fn allow(request_id: &str, updated_input: Value) -> Value {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": { "behavior": "allow", "updatedInput": updated_input }
        }
    })
}

/// Deny a tool call. `interrupt` also stops the turn.
pub fn deny(request_id: &str, message: &str, interrupt: bool) -> Value {
    // The API refuses an empty tool_result, so never send an empty reason.
    let message = if message.trim().is_empty() {
        "The user denied this tool call."
    } else {
        message
    };
    let mut response = json!({ "behavior": "deny", "message": message });
    if interrupt {
        response["interrupt"] = json!(true);
    }
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": response }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spots_network_failures() {
        assert!(is_network_failure("API Error: Connection error."));
        assert!(is_network_failure(
            "API Error: 529 {\"type\":\"overloaded_error\"}"
        ));
        assert!(is_network_failure(
            "request to https://api.anthropic.com failed, reason: getaddrinfo ENOTFOUND"
        ));
        assert!(!is_network_failure("I fixed the failing test."));
        assert!(!is_network_failure("Invalid API key"));
    }

    #[test]
    fn classifies_permission_requests() {
        let line = r#"{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"},"tool_use_id":"tu1"}}"#;
        match parse_line(line).unwrap() {
            Incoming::PermissionRequest(p) => {
                assert_eq!(p.request_id, "r1");
                assert_eq!(p.tool_name, "Bash");
                assert_eq!(p.input["command"], "ls");
                assert_eq!(p.tool_use_id.as_deref(), Some("tu1"));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn classifies_init_result_and_deltas() {
        let init = r#"{"type":"system","subtype":"init","session_id":"abc","model":"claude-opus-5-5","cwd":"/x"}"#;
        assert!(
            matches!(parse_line(init), Some(Incoming::Init { session_id, .. }) if session_id == "abc")
        );
        let delta = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}}"#;
        assert!(
            matches!(parse_line(delta), Some(Incoming::TextDelta { text, .. }) if text == "Hi")
        );
        let result = r#"{"type":"result","subtype":"success","is_error":false,"result":"done","session_id":"abc","total_cost_usd":0.01}"#;
        match parse_line(result) {
            Some(Incoming::Result(r)) => {
                assert_eq!(r.result.as_deref(), Some("done"));
                assert_eq!(r.total_cost_usd, Some(0.01));
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(
            parse_line(r#"{"type":"system","subtype":"status"}"#),
            Some(Incoming::Other(_))
        ));
        assert!(parse_line("not json").is_none());
    }

    #[test]
    fn reads_initialize_and_auth_failures() {
        let line = r#"{"type":"control_response","response":{"subtype":"success","request_id":"rs_0","response":{"commands":[{"name":"hello","description":"Say hi (project)","argumentHint":""}],"models":[{"value":"default","displayName":"Default"},{"value":"opus","displayName":"Opus","description":"Opus 5.5"}],"account":{"tokenSource":"claude.ai"}}}}"#;
        let Some(Incoming::ControlResponse { ok, response, .. }) = parse_line(line) else {
            panic!()
        };
        assert!(ok);
        let caps = capabilities(&response).unwrap();
        assert_eq!(caps.commands[0].name, "hello");
        assert_eq!(caps.models[0].id, "");
        assert_eq!(caps.models[1].id, "opus");
        assert_eq!(caps.account["tokenSource"], "claude.ai");

        let a = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Not logged in"}]},"error":"authentication_failed"}"#;
        assert!(
            matches!(parse_line(a), Some(Incoming::Assistant { error: Some(e), .. }) if e == "authentication_failed")
        );
        assert!(is_auth_failure(
            None,
            "Failed to authenticate. API Error: 401 OAuth access token is invalid."
        ));
        assert!(!is_auth_failure(None, "Done. 3 files changed."));
    }

    #[test]
    fn responses_match_the_sdk_wire_format() {
        let a = allow("r1", json!({"command":"ls"}));
        assert_eq!(a["response"]["response"]["behavior"], "allow");
        assert_eq!(a["response"]["response"]["updatedInput"]["command"], "ls");
        assert_eq!(a["response"]["request_id"], "r1");
        let d = deny("r2", "  ", true);
        assert_eq!(d["response"]["response"]["behavior"], "deny");
        assert_eq!(d["response"]["response"]["interrupt"], true);
        assert!(!d["response"]["response"]["message"]
            .as_str()
            .unwrap()
            .is_empty());
        assert_eq!(user_message("hi")["message"]["content"], "hi");
    }

    #[test]
    fn prompt_with_images_puts_images_first() {
        assert_eq!(
            user_message_with_images("hi", &[])["message"]["content"],
            "hi"
        );
        let img = json!({"type":"image","source":{"type":"base64","media_type":"image/png","data":"AAAA"}});
        let v = user_message_with_images("look", std::slice::from_ref(&img));
        assert_eq!(v["type"], "user");
        assert_eq!(
            v["message"]["content"],
            json!([img, {"type":"text","text":"look"}])
        );
        // An image on its own needs no empty text block.
        let only = user_message_with_images("  ", std::slice::from_ref(&img));
        assert_eq!(only["message"]["content"], json!([img]));
    }
}
