//! One running headless Claude Code session.

use crate::launch::Launch;
use crate::protocol::{self, Incoming};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, Mutex};

/// Read one line, replacing bytes that aren't UTF-8 instead of stopping.
/// `lines()` gives up on the first bad byte (a Windows code page in stderr is
/// enough), and a reader that stops lets the pipe fill and hangs the process.
async fn next_line_lossy<R: tokio::io::AsyncBufRead + Unpin>(
    r: &mut R,
    buf: &mut Vec<u8>,
) -> Option<String> {
    buf.clear();
    match r.read_until(b'\n', buf).await {
        Ok(0) | Err(_) => None,
        Ok(_) => {
            while matches!(buf.last(), Some(b'\n' | b'\r')) {
                buf.pop();
            }
            Some(String::from_utf8_lossy(buf).into_owned())
        }
    }
}

/// What a session reports to its owner.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SessionEvent {
    Message(Incoming),
    /// A line Claude Code wrote to stderr.
    Stderr {
        line: String,
    },
    /// The process ended. `code` is None when it was killed.
    Exited {
        code: Option<i32>,
    },
}

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("couldn't start {program}: {source}")]
    Spawn {
        program: String,
        source: std::io::Error,
    },
    #[error("the session has ended")]
    Closed,
}

/// Handle to a running session. Cheap to clone. Dropping every handle does
/// not stop the process; call [`ChatSession::kill`] or [`ChatSession::close`].
#[derive(Clone)]
pub struct ChatSession {
    stdin: mpsc::UnboundedSender<Option<String>>,
    kill: Arc<Mutex<Option<oneshot::Sender<()>>>>,
    counter: Arc<AtomicU64>,
    pid: Option<u32>,
}

impl ChatSession {
    /// Start the process and the reader/writer tasks. Must run inside a tokio runtime.
    pub fn spawn(
        launch: &Launch,
    ) -> Result<(Self, mpsc::UnboundedReceiver<SessionEvent>), SessionError> {
        let mut cmd = Command::new(&launch.program);
        cmd.args(&launch.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(dir) = &launch.cwd {
            cmd.current_dir(dir);
        }
        // Run as from a fresh terminal: no variables from whatever Claude Code
        // session started the app, and (by default) only the saved /login.
        crate::env::apply(&mut cmd, crate::Agent::Claude);
        for (k, v) in &launch.env {
            cmd.env(k, v);
        }
        // wsl.exe only passes on the variables WSLENV names.
        if !launch.env.is_empty() && launch.cwd.is_none() {
            let names: Vec<&str> = launch.env.iter().map(|(k, _)| k.as_str()).collect();
            let mut wslenv = std::env::var("WSLENV").unwrap_or_default();
            for n in names {
                if !wslenv.is_empty() {
                    wslenv.push(':');
                }
                wslenv.push_str(n);
            }
            cmd.env("WSLENV", wslenv);
        }
        crate::job::prepare(&mut cmd);
        #[cfg(windows)]
        {
            // No console window flashing up for each session.
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn().map_err(|source| SessionError::Spawn {
            program: launch.program.display().to_string(),
            source,
        })?;
        let pid = child.id();
        if let Some(pid) = pid {
            crate::job::adopt(pid);
        }

        let (events_tx, events_rx) = mpsc::unbounded_channel();
        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<Option<String>>();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();

        // Writer: one JSON object per line. `None` closes stdin (end of input).
        let mut stdin = child.stdin.take().expect("piped stdin");
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                let Some(line) = line else { break };
                if stdin.write_all(line.as_bytes()).await.is_err()
                    || stdin.write_all(b"\n").await.is_err()
                    || stdin.flush().await.is_err()
                {
                    break;
                }
            }
            let _ = stdin.shutdown().await;
        });

        // Reader: stdout lines -> events.
        let stdout = child.stdout.take().expect("piped stdout");
        let tx = events_tx.clone();
        let reader = tokio::spawn(async move {
            let mut out = BufReader::new(stdout);
            let mut buf = Vec::new();
            while let Some(line) = next_line_lossy(&mut out, &mut buf).await {
                if line.trim().is_empty() {
                    continue;
                }
                let ev = match protocol::parse_line(&line) {
                    Some(m) => SessionEvent::Message(m),
                    None => SessionEvent::Stderr { line },
                };
                if tx.send(ev).is_err() {
                    break;
                }
            }
        });

        let stderr = child.stderr.take().expect("piped stderr");
        let tx = events_tx.clone();
        let err_reader = tokio::spawn(async move {
            let mut err = BufReader::new(stderr);
            let mut buf = Vec::new();
            while let Some(line) = next_line_lossy(&mut err, &mut buf).await {
                let _ = tx.send(SessionEvent::Stderr { line });
            }
        });

        // Waiter: owns the child; kills it on request; reports the exit last.
        tokio::spawn(async move {
            let code = tokio::select! {
                status = child.wait() => status.ok().and_then(|s| s.code()),
                _ = kill_rx => {
                    if let Some(pid) = pid {
                        crate::job::end(pid);
                    }
                    let _ = child.kill().await;
                    None
                }
            };
            // Anything it left running (tools, MCP servers) goes with it.
            if let Some(pid) = pid {
                crate::job::end(pid);
            }
            let _ = reader.await;
            let _ = err_reader.await;
            let _ = events_tx.send(SessionEvent::Exited { code });
        });

        let session = ChatSession {
            stdin: stdin_tx,
            kill: Arc::new(Mutex::new(Some(kill_tx))),
            counter: Arc::new(AtomicU64::new(0)),
            pid,
        };
        session.send_raw(&protocol::initialize(&session.next_id()))?;
        Ok((session, events_rx))
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    fn next_id(&self) -> String {
        format!("rs_{}", self.counter.fetch_add(1, Ordering::Relaxed))
    }

    pub fn send_raw(&self, v: &Value) -> Result<(), SessionError> {
        self.stdin
            .send(Some(v.to_string()))
            .map_err(|_| SessionError::Closed)
    }

    /// Send a prompt or follow-up. Claude Code queues it if a turn is running.
    pub fn send_prompt(&self, text: &str) -> Result<(), SessionError> {
        self.send_raw(&protocol::user_message(text))
    }

    /// Send a prompt with pasted images (Messages API image blocks).
    pub fn send_prompt_with_images(
        &self,
        text: &str,
        images: &[Value],
    ) -> Result<(), SessionError> {
        self.send_raw(&protocol::user_message_with_images(text, images))
    }

    pub fn allow(&self, request_id: &str, input: Value) -> Result<(), SessionError> {
        self.send_raw(&protocol::allow(request_id, input))
    }

    pub fn deny(
        &self,
        request_id: &str,
        message: &str,
        interrupt: bool,
    ) -> Result<(), SessionError> {
        self.send_raw(&protocol::deny(request_id, message, interrupt))
    }

    /// Stop the current turn. The session stays open for the next prompt.
    pub fn interrupt(&self) -> Result<(), SessionError> {
        self.send_raw(&protocol::interrupt(&self.next_id()))
    }

    /// Close stdin: Claude Code finishes the current turn and exits.
    pub fn close(&self) {
        let _ = self.stdin.send(None);
    }

    /// End the process now.
    pub async fn kill(&self) {
        if let Some(tx) = self.kill.lock().await.take() {
            let _ = tx.send(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::next_line_lossy;
    use tokio::io::BufReader;

    #[tokio::test]
    async fn bad_bytes_do_not_stop_the_reader() {
        let data: &[u8] = b"ok\r\nbad \xff\xfe here\nlast";
        let mut r = BufReader::new(data);
        let mut buf = Vec::new();
        assert_eq!(
            next_line_lossy(&mut r, &mut buf).await.as_deref(),
            Some("ok")
        );
        let bad = next_line_lossy(&mut r, &mut buf).await.unwrap();
        assert!(bad.starts_with("bad ") && bad.ends_with(" here"));
        assert_eq!(
            next_line_lossy(&mut r, &mut buf).await.as_deref(),
            Some("last")
        );
        assert_eq!(next_line_lossy(&mut r, &mut buf).await, None);
    }
}
