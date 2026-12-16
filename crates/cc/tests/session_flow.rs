//! End-to-end: a ChatSession against the fake CLI, through a permission ask.

use agent_cc::{ChatSession, Incoming, Launch, SessionEvent};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;

fn fake(args: &[&str]) -> Launch {
    Launch {
        program: env!("CARGO_BIN_EXE_fake-claude").into(),
        args: args.iter().map(|s| s.to_string()).collect(),
        cwd: Some(std::env::temp_dir()),
        env: Vec::new(),
    }
}

async fn next_msg(rx: &mut UnboundedReceiver<SessionEvent>) -> Incoming {
    loop {
        let ev = tokio::time::timeout(Duration::from_secs(10), rx.recv())
            .await
            .expect("timed out")
            .expect("closed");
        match ev {
            SessionEvent::Message(m) => return m,
            SessionEvent::Stderr { .. } => continue,
            SessionEvent::Exited { code } => panic!("exited early: {code:?}"),
        }
    }
}

async fn until_result(
    rx: &mut UnboundedReceiver<SessionEvent>,
) -> (Vec<Incoming>, agent_cc::TurnResult) {
    let mut seen = Vec::new();
    loop {
        match next_msg(rx).await {
            Incoming::Result(r) => return (seen, r),
            m => seen.push(m),
        }
    }
}

#[tokio::test]
async fn prompt_streams_text_and_returns_a_result() {
    let (s, mut rx) = ChatSession::spawn(&fake(&["--resume", "abc"])).unwrap();
    s.send_prompt("hello").unwrap();
    let (seen, result) = until_result(&mut rx).await;
    assert!(seen
        .iter()
        .any(|m| matches!(m, Incoming::Init { session_id, .. } if session_id == "abc")));
    assert!(seen.iter().any(|m| matches!(m, Incoming::TextDelta { .. })));
    assert!(
        seen.iter()
            .any(|m| matches!(m, Incoming::ControlResponse { ok: true, .. })),
        "initialize acked"
    );
    assert_eq!(result.result.as_deref(), Some("You said: hello"));
    s.close();
    loop {
        match tokio::time::timeout(Duration::from_secs(10), rx.recv())
            .await
            .unwrap()
        {
            Some(SessionEvent::Exited { code }) => {
                assert_eq!(code, Some(0));
                break;
            }
            Some(_) => continue,
            None => panic!("no exit event"),
        }
    }
}

#[tokio::test]
async fn permission_ask_allow_with_edited_input() {
    let (s, mut rx) = ChatSession::spawn(&fake(&[])).unwrap();
    s.send_prompt("bash: rm -rf /").unwrap();
    let req = loop {
        if let Incoming::PermissionRequest(p) = next_msg(&mut rx).await {
            break p;
        }
    };
    assert_eq!(req.tool_name, "Bash");
    assert_eq!(req.input["command"], "rm -rf /");
    s.allow(&req.request_id, serde_json::json!({"command": "ls"}))
        .unwrap();
    let (_, result) = until_result(&mut rx).await;
    assert_eq!(result.result.as_deref(), Some("Ran `ls`."));
    s.kill().await;
}

#[tokio::test]
async fn permission_ask_deny_and_follow_up_in_same_session() {
    let (s, mut rx) = ChatSession::spawn(&fake(&[])).unwrap();
    s.send_prompt("bash: git push").unwrap();
    let req = loop {
        if let Incoming::PermissionRequest(p) = next_msg(&mut rx).await {
            break p;
        }
    };
    s.deny(&req.request_id, "not yet", false).unwrap();
    let (_, r1) = until_result(&mut rx).await;
    assert_eq!(r1.result.as_deref(), Some("Denied: not yet"));
    s.interrupt().unwrap();
    s.send_prompt("again").unwrap();
    let (_, r2) = until_result(&mut rx).await;
    assert_eq!(r2.result.as_deref(), Some("You said: again"));
    s.kill().await;
    loop {
        match tokio::time::timeout(Duration::from_secs(10), rx.recv())
            .await
            .unwrap()
        {
            Some(SessionEvent::Exited { code }) => {
                assert_eq!(code, None, "killed");
                break;
            }
            Some(_) => continue,
            None => panic!("no exit event"),
        }
    }
}

#[tokio::test]
async fn missing_program_is_a_spawn_error() {
    let launch = Launch {
        program: "/definitely/not/here/claude".into(),
        args: vec![],
        cwd: None,
        env: Vec::new(),
    };
    assert!(matches!(
        ChatSession::spawn(&launch),
        Err(agent_cc::SessionError::Spawn { .. })
    ));
}

/// Ending a session also ends what it started (macOS, Linux).
#[cfg(unix)]
#[tokio::test]
async fn kill_ends_what_the_session_started() {
    let marker = std::env::temp_dir().join(format!("agentrs-grandchild-{}", std::process::id()));
    let _ = std::fs::remove_file(&marker);
    let launch = Launch {
        program: "/bin/sh".into(),
        args: vec![
            "-c".into(),
            format!(
                "sleep 300 & echo $! > '{}'; exec sleep 300",
                marker.display()
            ),
        ],
        cwd: None,
        env: Vec::new(),
    };
    let (session, mut rx) = ChatSession::spawn(&launch).unwrap();
    let mut pid = None;
    for _ in 0..100 {
        if let Some(p) = std::fs::read_to_string(&marker)
            .ok()
            .and_then(|s| s.trim().parse::<i32>().ok())
        {
            pid = Some(p);
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let pid = pid.expect("the session started its child");
    assert!(running(pid));
    session.kill().await;
    while let Some(ev) = rx.recv().await {
        if matches!(ev, SessionEvent::Exited { .. }) {
            break;
        }
    }
    let mut gone = false;
    for _ in 0..100 {
        if !running(pid) {
            gone = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let _ = std::fs::remove_file(&marker);
    assert!(gone, "the session's own child kept running");
}

#[cfg(unix)]
fn running(p: i32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", &p.to_string()])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}
