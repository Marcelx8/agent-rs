use agent_cc::{
    Agent, AuthState, Backend, ChatSession, ClaudePaths, Incoming, LaunchSpec, Mode, ProgramPaths,
    SessionEvent,
};
use agent_core::tools::{verdict, Verdict};
use agent_core::{Gate, Level};
use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand, ValueEnum};
use std::io::Write;
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, BufReader};

/// Personal plan-first agent with trust gates.
#[derive(Parser)]
#[command(name = "agent", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Clone, Copy, ValueEnum)]
enum LevelArg {
    Draft,
    Ask,
    ActThenReport,
    Autonomous,
}

impl From<LevelArg> for Level {
    fn from(l: LevelArg) -> Self {
        match l {
            LevelArg::Draft => Level::Draft,
            LevelArg::Ask => Level::Ask,
            LevelArg::ActThenReport => Level::ActThenReport,
            LevelArg::Autonomous => Level::Autonomous,
        }
    }
}

#[derive(Subcommand)]
enum Command {
    /// Run a Claude Code session in this terminal, on your Claude Code login,
    /// with permission asks checked against the gate rules.
    Cc {
        /// First prompt. Follow-ups are read from the terminal.
        prompt: String,
        /// Working folder (default: current folder).
        #[arg(long)]
        cwd: Option<PathBuf>,
        /// Run claude inside WSL instead of on this machine.
        #[arg(long)]
        wsl: bool,
        /// WSL distro (default distro if left out).
        #[arg(long)]
        distro: Option<String>,
        /// Path to the claude executable (default: found on PATH).
        #[arg(long)]
        claude: Option<PathBuf>,
        #[arg(long)]
        model: Option<String>,
        /// Continue a Claude Code session id.
        #[arg(long)]
        resume: Option<String>,
        /// Trust level for permission asks.
        #[arg(long, value_enum, default_value = "ask")]
        level: LevelArg,
    },
    /// Check which agent CLIs start and whether they are signed in.
    Doctor {
        #[arg(long)]
        wsl: bool,
        #[arg(long)]
        distro: Option<String>,
        #[arg(long)]
        claude: Option<PathBuf>,
    },
    /// M0: send one request to Claude and print the reply and usage.
    Ping,
    /// M1: turn an ask into a typed plan and store it.
    Plan { ask: String },
    /// M2: run a stored task step by step, with gates.
    Run { task: String },
    /// M3: show trust levels and outcome metrics.
    Ledger,
    /// M4: list pending approvals.
    Inbox,
    /// M4: approve a pending call, optionally editing it first.
    Approve {
        id: String,
        #[arg(long)]
        edit: bool,
    },
}

/// A relative --claude path would break once the session starts in another folder.
fn absolute(p: Option<PathBuf>) -> Option<PathBuf> {
    p.map(|p| std::fs::canonicalize(&p).unwrap_or(p))
}

fn backend(wsl: bool, distro: Option<String>) -> Backend {
    if wsl {
        Backend::Wsl { distro }
    } else {
        Backend::Native
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Cc {
            prompt,
            cwd,
            wsl,
            distro,
            claude,
            model,
            resume,
            level,
        } => {
            let cwd = match cwd {
                Some(c) => c,
                None => std::env::current_dir()?,
            };
            let spec = LaunchSpec {
                agent: Agent::Claude,
                backend: backend(wsl, distro),
                mode: Mode::Chat,
                cwd,
                model,
                resume,
                session_id: None,
                permission_mode: None,
            };
            let paths = ClaudePaths {
                native_program: absolute(claude),
                wsl_command: None,
            };
            run_cc(spec, paths, prompt, level.into()).await
        }
        Command::Doctor {
            wsl,
            distro,
            claude,
        } => {
            let paths = ClaudePaths {
                native_program: absolute(claude),
                wsl_command: None,
            };
            let backend = backend(wsl, distro);
            let mut any = false;
            for agent in Agent::ALL {
                let p = if agent == Agent::Claude {
                    paths.clone()
                } else {
                    ProgramPaths::default()
                };
                let s = agent_cc::probe_status(agent, &backend, &p).await;
                let state = match s.state {
                    AuthState::Missing => "not found",
                    AuthState::SignedOut => "signed out",
                    AuthState::SignedIn => "signed in",
                    AuthState::Rejected => "login rejected",
                    AuthState::Unknown => "sign-in unknown",
                };
                any |= s.state != AuthState::Missing;
                let extra = s.account.or(s.detail).unwrap_or_default();
                println!(
                    "{:<12} {:<16} {:<14} {}",
                    agent.label(),
                    state,
                    s.version.unwrap_or_default(),
                    extra
                );
            }
            if any {
                Ok(())
            } else {
                bail!("no agent CLI found")
            }
        }
        other => {
            let milestone = match other {
                Command::Ping => "M0",
                Command::Plan { .. } => "M1",
                Command::Run { .. } => "M2",
                Command::Ledger => "M3",
                _ => "M4",
            };
            bail!("not built yet: lands in {milestone} (see docs/PLAN.md)")
        }
    }
}

async fn run_cc(spec: LaunchSpec, paths: ClaudePaths, prompt: String, level: Level) -> Result<()> {
    let launch = agent_cc::launch::build(&spec, &paths)?;
    let (session, mut events) = ChatSession::spawn(&launch).context("starting claude")?;
    session.send_prompt(&prompt)?;
    let mut stdin = BufReader::new(tokio::io::stdin()).lines();
    let mut always: Vec<String> = Vec::new();
    let mut streamed = false;

    while let Some(ev) = events.recv().await {
        match ev {
            SessionEvent::Message(Incoming::Init {
                session_id, model, ..
            }) => {
                eprintln!("· session {session_id} ({})", model.unwrap_or_default());
            }
            SessionEvent::Message(Incoming::TextDelta {
                text,
                parent_tool_use_id: None,
            }) => {
                print!("{text}");
                std::io::stdout().flush().ok();
                streamed = true;
            }
            SessionEvent::Message(Incoming::Assistant {
                message,
                parent_tool_use_id: None,
                ..
            }) => {
                for block in message["content"].as_array().into_iter().flatten() {
                    match block["type"].as_str() {
                        Some("text") if !streamed => {
                            println!("{}", block["text"].as_str().unwrap_or(""))
                        }
                        Some("tool_use") => {
                            if streamed {
                                println!();
                                streamed = false;
                            }
                            println!(
                                "→ {} {}",
                                block["name"].as_str().unwrap_or("?"),
                                summarize(&block["input"])
                            );
                        }
                        _ => {}
                    }
                }
                if streamed {
                    println!();
                    streamed = false;
                }
            }
            SessionEvent::Message(Incoming::PermissionRequest(req)) => {
                let (risk, v) = verdict(&req.tool_name, &req.input, Gate::None, level);
                let allowed_before = always.contains(&req.tool_name) && v != Verdict::AskEveryTime;
                if !v.needs_person() || allowed_before {
                    if v == Verdict::AllowAndFlag {
                        eprintln!("· allowed {} ({risk:?}), flagged for review", req.tool_name);
                    }
                    session.allow(&req.request_id, req.input.clone())?;
                    continue;
                }
                let extra = if v == Verdict::Ask { "/a=always" } else { "" };
                print!(
                    "? Allow {} ({risk:?}) {} [y/n{extra}] ",
                    req.tool_name,
                    summarize(&req.input)
                );
                std::io::stdout().flush().ok();
                let answer = stdin.next_line().await?.unwrap_or_default();
                match answer.trim() {
                    "y" | "yes" => session.allow(&req.request_id, req.input.clone())?,
                    "a" if v == Verdict::Ask => {
                        always.push(req.tool_name.clone());
                        session.allow(&req.request_id, req.input.clone())?
                    }
                    other => session.deny(&req.request_id, other, false)?,
                }
            }
            SessionEvent::Message(Incoming::Result(r)) => {
                eprintln!(
                    "· {} · ${:.4} · session {}",
                    r.subtype,
                    r.total_cost_usd.unwrap_or(0.0),
                    r.session_id.unwrap_or_default()
                );
                print!("> ");
                std::io::stdout().flush().ok();
                match stdin.next_line().await? {
                    Some(l) if !l.trim().is_empty() => session.send_prompt(l.trim())?,
                    _ => session.close(),
                }
            }
            SessionEvent::Stderr { line } => eprintln!("! {line}"),
            SessionEvent::Exited { code } => {
                if code.unwrap_or(0) != 0 {
                    bail!("claude exited with {code:?}");
                }
                break;
            }
            SessionEvent::Message(_) => {}
        }
    }
    Ok(())
}

fn summarize(input: &serde_json::Value) -> String {
    let s = input
        .get("command")
        .or_else(|| input.get("file_path"))
        .or_else(|| input.get("pattern"))
        .or_else(|| input.get("url"))
        .and_then(|v| v.as_str())
        .map(String::from)
        .unwrap_or_else(|| input.to_string());
    if s.chars().count() > 120 {
        format!("{}…", s.chars().take(120).collect::<String>())
    } else {
        s
    }
}
