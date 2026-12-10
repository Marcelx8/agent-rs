# agent-rs

A personal, plan-first agent with trust gates, in Rust.

- Plans an ask into typed steps with Claude (`agent plan`).
- Runs each step in a cold worker with its own git worktree (`agent run`).
- Checks every tool call against a gate: the tighter of the plan's gate and the policy for the current trust level.
- Earns trust per action kind from a SQLite ledger of approvals, edits and reverts.

See [docs/PLAN.md](docs/PLAN.md) for the design and milestones, and [CLAUDE.md](CLAUDE.md) for how to work on it with Claude Code.

## Quick start

```sh
cargo test
cargo run -p agent-cli -- --help
```

Status: skeleton. Next milestone is M0 (`agent ping`).
