use anyhow::{bail, Result};
use clap::{Parser, Subcommand};

/// Personal plan-first agent with trust gates.
#[derive(Parser)]
#[command(name = "agent", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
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

fn main() -> Result<()> {
    let cli = Cli::parse();
    let milestone = match cli.command {
        Command::Ping => "M0",
        Command::Plan { .. } => "M1",
        Command::Run { .. } => "M2",
        Command::Ledger => "M3",
        Command::Inbox | Command::Approve { .. } => "M4",
    };
    bail!("not built yet: lands in {milestone} (see docs/PLAN.md)")
}
