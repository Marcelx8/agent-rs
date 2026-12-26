# agent-rs

Personal plan-first agent with trust gates, written in Rust. A single `agent` binary plans work with Claude, runs each step in a cold worker, and checks every tool call against a gate before it runs.

The name people see or hear is `APP` in `apps/desktop/src/name.ts` and nowhere else: Rust reads it through `env!("APP_NAME")` / `crate::APP`, and docs/GUIDE.md writes `{app}`. The repository, crates, Tauri identifier, productName, exe, data folder, saved keys, the `agentrs` tools and the `[agent-rs]` marker stay as they are whatever the app is called, so sessions, settings and installs stay put.

## Read first

- `docs/PLAN.md` is the source of truth: design, types, gate rules, milestones, verified API details. Don't change the design without asking.
- Work milestone by milestone (M0 → M6). Each milestone ends in a runnable command and one metric. Don't start the next milestone until the current one's metric is met.

## Where we are

- Done: workspace skeleton, `crates/core` types with `policy_gate` / `effective_gate` and tests, `crates/cli` with stubbed subcommands.
- Done (D1, see PLAN.md): `core::tools` (Claude Code tool call → risk → verdict), `crates/cc` (drives the agent CLIs: Claude Code stream-json protocol, Claude/Codex/Gemini launch, status, sign-in and model lists in `agent.rs`, native/WSL launch, Windows job object, `fake-claude` test binary), `crates/store` (tasks, settings, JSONL logs), `agent cc` / `agent doctor`, and the Tauri desktop app in `apps/desktop` (round 3: `cc::env` cleans the child environment, login check, main session with an in-app MCP server in `src-tauri/src/mcp.rs`; round 4: three-panel UI, guided sign-in, llama.cpp in `local.rs`, connections in `conn.rs`, restore/resume, user guide in `docs/GUIDE.md` which the app embeds, so keep it current).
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
cd apps/desktop && npm install && npm run tauri dev   # desktop app
cd apps/desktop && npm run typecheck
```

- `cargo test` at the root skips the desktop crate (it needs WebView libraries); use `cargo test --workspace` where they're installed.
- Try UI features with `fake-claude`'s `demo: subagent|todos|plan|compact|background|rich|mock` prompts.
- Test against `target/debug/fake-claude` (set it as the Claude Code path in the app's Settings, or `agent cc --claude`), never the live CLI in tests.

## Small steps

Prefer small PR-sized changes with a test each. After each step, run `cargo test` and `cargo clippy` and report the milestone metric where one applies.
