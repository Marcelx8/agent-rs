# agent-rs

Personal plan-first agent with trust gates, written in Rust. A single `agent` binary plans work with Claude, runs each step in a cold worker, and checks every tool call against a gate before it runs.

## Read first

- `docs/PLAN.md` is the source of truth: design, types, gate rules, milestones, verified API details. Don't change the design without asking.
- Work milestone by milestone (M0 → M6). Each milestone ends in a runnable command and one metric. Don't start the next milestone until the current one's metric is met.

## Where we are

- Done: workspace skeleton, `crates/core` types with `policy_gate` / `effective_gate` and tests, `crates/cli` with stubbed subcommands.
- Next: **M0, `agent ping`** — add `crates/llm` with a Messages API client (reqwest + serde), auth from `ANTHROPIC_API_KEY` (or a bearer token from `ant auth print-credentials --access-token`), print text + usage, plus an offline test against a recorded response.

## Conventions

- Rust 2021 workspace, crates under `crates/`. `core` has no IO and no async.
- `thiserror` in library crates, `anyhow` only in `crates/cli`.
- Keep API content blocks as raw `serde_json::Value` in stored history; never re-serialize them (preserved thinking).
- Model ids: `claude-opus-5-5` (planner, workers), `claude-haiku-5-5` (coordinator). Always set `output_config.effort`. Never send forced `tool_choice` or disabled thinking.
- Executors take `&Permit`; only the gate module constructs one.
- No raw shell tool for workers until M6. Every worker path is canonicalized inside its worktree.
- Tests: `cargo test` must pass offline. Live API calls only behind an explicit `--live` flag or ignored tests; they cost money.

## Commands

```sh
cargo build
cargo test
cargo clippy --all-targets -- -D warnings
cargo run -p agent-cli -- --help
```

## Small steps

Prefer small PR-sized changes with a test each. After each step, run `cargo test` and `cargo clippy` and report the milestone metric where one applies.
