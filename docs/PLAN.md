# Rust build plan: plan-first agent with trust gates

Source of truth for the design. Mirrors the Claude Doc "Rust build plan" and the Notion page of the same name.

## Summary

Build a single `agent` binary that owns its own tool loop on the Claude Messages API. The gate engine, trust ledger and approvals are plain Rust code.

- **Trade-off:** there is no official Rust SDK and the Claude Agent SDK is TypeScript/Python only, so we write a thin API client and the worker tools ourselves.
- **Gain:** gates enforced by the type system, one static binary, SQLite in-process, no Node runtime in the loop.
- **First build (M0–M2):** one CLI, two action kinds (`git.commit_branch`, `gh.open_pr`), a SQLite ledger, terminal approvals.
- **Later, optional (M6):** a Claude Code CLI worker backend, gated by the same Rust function through a `PreToolUse` hook.

## What inspired this plan

- **Work first.** I built something similar at work. Handling complex tasks from one session was tricky: I kept switching context, and one session had to hold everything.
- **How my assistant works.** My Claude assistant (Claude Duet) runs a coordinator that answers fast and hands heavy work to separate worker sessions that report back. It keeps short, dated notes instead of the full history, which keeps context and token use small and makes it clear what relates to what.
- **Speed versus thought.** A slow first responder feels laggy, so the quick reply and the deep thinking should come from different parts. That became the "Fast coordinator, slow workers" sketch.
- **The part I want to improve.** Decide in the plan, up front, where each step stops for my approval, then let trust grow from the output instead of setting it once. That became "Plan-first agent with trust gates", and this plan builds it as a personal app in Rust.

## Design (ported unchanged)

Coordinator → planner → gate engine → cold workers → approvals inbox → store.

### Core types

```text
Risk  = read | reversible | external | irreversible
Gate  = none | review_after | approve_before | always_human
Level = draft | ask | act_then_report | autonomous

Step   { id, title, action_kind, risk, gate, depends_on, done_when, rollback }
Plan   { goal, assumptions, steps, stop_if }
Brief  { task_id, ask (verbatim), goal, step, prior_reports, note_ids, approved_call }
Report { status: done | needs_approval | needs_replan | blocked,
         summary (<= 600 chars), artifacts, proposed, followups }
```

### Gate rules

- `effective_gate = max(plan_gate, policy_gate(risk, level))` (tighter wins).
- `policy_gate`: `read` → `none`; `irreversible` → `always_human`; otherwise by level (this per-level mapping is the starting default; check it against the "Plan-first agent with trust gates" page and adjust):
  - `draft` → `always_human`
  - `ask` → `approve_before`
  - `act_then_report` → `review_after`
  - `autonomous` → `none`
- A level never exceeds the action kind's ceiling.
- Unregistered tool, or a tool outside the step's `action_kind` → deny, step ends as `needs_replan`.

### Trust ladder

- Promotion, reviewed over the last 20 outcomes: ≥ 10 at current level, approval rate ≥ 0.9, median edit ratio ≤ 0.15, no revert in 30 days, stays ≤ ceiling, and the user approves the promotion.
- Demotion: reject with reason "wrong" → down one level; any revert → `draft`.
- Tables: `trust_event`, `trust_level`.

## Worker options

1. **Own tool loop on the Messages API (chosen for M0–M5).** Every `tool_use` goes through the gate before anything runs. Action kinds map one-to-one to registered tools. Transcript is persisted, so pause-for-approval and resume are simple.
2. **Claude Code CLI headless (optional, M6).** `claude -p --output-format stream-json` in the task worktree, with a `PreToolUse` hook command `agent gate` returning `permissionDecision` (`allow` / `deny` / `ask`).
3. **TS/Python Agent SDK sidecar.** Skip unless option 1 stalls.

## Verified API details

- `POST https://api.anthropic.com/v1/messages`; headers `x-api-key` (or `Authorization: Bearer` from `ant auth print-credentials --access-token`), `anthropic-version: 2026-10-21`, `content-type: application/json`.
- Models: `claude-opus-5-5` for planner and workers; `claude-haiku-5-5` for the coordinator.
- Opus 5.5 thinking is always on: never send `thinking: {type: "disabled"}` or `budget_tokens` (400). Effort defaults to `medium`; set `output_config.effort` explicitly.
- Forced `tool_choice` (`any` / `tool`) returns 400. Use `auto` with `strict: true` tools, or structured outputs.
- Structured outputs: `output_config.format = {"type":"json_schema","schema":...}`. Every object needs `additionalProperties: false`; no min/max length or range, no recursion. Enforce those in Rust after parsing.
- Preserved thinking: append the full `response.content` back unchanged. History is append-only; store blocks as raw `serde_json::Value`.
- Stop reasons: `end_turn`, `tool_use`, `max_tokens` (never run a truncated tool input), `refusal` (check before reading content; never run that turn's tools).
- Refusal fallback: beta header `server-side-fallback-2026-07-01` with `"fallbacks": "default"`.
- Tool errors go back as `tool_result` with `is_error: true`. Cache system prompt and tools with `cache_control`.
- Stream long outputs (SSE). Non-streaming `max_tokens` around 16000.

## Verified CLI details (M6 only)

- `--output-format json` returns `result`, `session_id`, `total_cost_usd`; `--json-schema` adds `structured_output`.
- `-p` starts in manual permission mode: unapproved calls are denied unless a hook or `--permission-prompt-tool` decides.
- `--resume <session_id>` continues after approval. `--max-budget-usd` caps spend.
- `--bare` skips hooks, so it can't be used with the gate hook. Without `--bare`, the repo's own hooks and `.mcp.json` servers also run: only point it at our own worktrees.
- Unverified: exact `ask` / `defer` behavior under `-p`.
- Host-driven sessions (checked against the claude-agent-sdk 0.2 source, used by the desktop app): `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio`. The host sends `{"type":"control_request","request":{"subtype":"initialize"}}`, then `{"type":"user","message":{"role":"user","content":...}}` lines. Claude Code asks with `control_request` subtype `can_use_tool` (`tool_name`, `input`, `tool_use_id`); the host answers `control_response` with `{"behavior":"allow","updatedInput":...}` or `{"behavior":"deny","message":...,"interrupt":bool}`. `control_request` subtype `interrupt` stops a turn. `--session-id <uuid>` fixes the id of a new session so it can be resumed later.

## Why Rust, and Electron vs Tauri

I already have a working version at work: Electron, xterm.js and the Claude CLI behind a UI wrapper. So the real question is whether to rewrite it in Rust.

- **Not a full rewrite.** Rust won't make the agent faster: nearly all the waiting is on the model and the Claude CLI, not on Electron.
- **What Rust gains:** one small binary and far less memory than Electron; trust and approval checks in typed, tested core code instead of UI glue; sturdier handling of PTYs, child sessions and cancellation.
- **What it costs:** the UI. A terminal plus chat UI is much slower to build in native Rust than with React and xterm.js.
- **Middle path: Tauri.** Keep the web UI and xterm.js, and move the coordinator, workers and gate checks into a Rust backend. agent-rs is that core library, wrapped in Tauri once `agent run` works in the terminal.
- **When a full rewrite makes sense:** only if the Electron app's memory use or startup time is actually a problem.

## Architecture

```text
agent plan "ask"  ──▶ planner (Opus, structured output) ──▶ Plan in SQLite
agent run <task>  ──▶ step runner ──▶ worker tool loop (one per step, own worktree)
                                         │ every tool_use
                                         ▼
                         gate: effective = tighter(plan gate, policy gate for level)
                          ├─ none / review_after ─▶ execute with Permit, log outcome
                          ├─ approve_before ─────▶ approvals table ─▶ y / n / e
                          └─ unregistered / wrong kind ─▶ deny, report needs_replan
```

### Workspace

```text
crates/
  core/       Plan, Step, Risk, Gate, Level, Brief, Report; effective_gate(); no IO
  llm/        Messages client, SSE, retries, tool loop, Model trait          (M0)
  registry/   action kinds: name, risk, ceiling, tool schema, executor       (M2)
  ledger/     sqlx + SQLite: tasks, steps, approvals, trust_event, trust_level (M1)
  engine/     planner, step runner, gate, worktrees, promotion review        (M1–M3)
  tools/      read.repo, git.commit_branch, gh.open_pr                       (M2)
  cli/        `agent` binary: ping, plan, run, inbox, approve, ledger
later: desktop/ (Tauri), tui/, notify/, cc-worker/
```

### Crates

- Runtime/HTTP: `tokio`, `reqwest` (rustls, json, stream), `eventsource-stream`.
- Types: `serde`, `serde_json`, `schemars` (+ a pass adding `additionalProperties: false`).
- Storage: `sqlx` (sqlite, migrations) or `rusqlite`.
- CLI/logs: `clap`, `tracing`, `thiserror` (libs), `anyhow` (bin).
- Edit ratio: `similar`, `strsim`.
- Later: `ratatui`, `axum`.

### Rules that matter

- `Risk`, `Gate`, `Level` derive `Ord` so "tighter" is `max`.
- Executors take `&Permit`; only the gate module can construct a `Permit`. Running a tool without a gate decision is a compile error.
- Gate flow per tool call:
  1. Registry lookup. Unknown or wrong kind → deny, `is_error` tool_result, step ends `needs_replan`.
  2. `effective_gate(step.gate, policy_gate(risk, level))`.
  3. `none` / `review_after` → mint Permit, execute, record. `approve_before` / `always_human` → write approval row, persist transcript, pause.
  4. Approve/edit → resume same transcript with (edited) input. Reject → record reason, demote per ladder.

### Isolation

- One `git worktree` per task under `~/.agent/worktrees/<task>`. Workers start cold with only the Brief.
- Canonicalize every path; refuse anything outside the worktree.
- `tokio::process` with timeouts for `git` and `gh`. No raw shell tool in M1–M3.
- Later: bubblewrap / landlock or a container.

### Approvals

- `approvals` table: id, task, step, kind, proposed_input, status, edited_input, created_at, decided_at.
- M2: inline `y / n / e` in the terminal; `e` opens `$EDITOR`.
- M4: `agent inbox`, `agent approve <id> [--edit]`, push via ntfy linking to a small axum page over Tailscale.

## Milestones

Each ends in something runnable with one metric.

| # | Run | Scope | Metric |
|---|---|---|---|
| M0 | `agent ping` | Messages client, auth, prints text + usage | Works live; recorded-response test passes offline |
| M1 | `agent plan "ask"` | Planner via structured outputs, Plan validated in Rust, stored in SQLite | ≥ 9/10 real asks give a valid plan first try |
| M2 | `agent run <task>` | Own tool loop, `git.commit_branch` + `gh.open_pr`, gate on every call, terminal y/n/e, outcomes in `trust_event` | 0 ungated tool calls; every outcome recorded |
| M3 | `agent ledger` | Trust levels, edit ratio, promotion/demotion; 2 weeks real use | Approval rate, median edit ratio, time to approve, approvals per task trending down |
| M4 | `agent inbox`, `agent approve` | Persisted pause/resume, push notification | Median request→approve time; 0 lost tasks across restarts |
| M5 | `agent` (coordinator) | Haiku 5.5 coordinator, daily digest, optional TUI | Asks handled without opening the plan |
| M6 | `--worker claude-code` | Claude Code CLI backend, `agent gate` as PreToolUse hook | Same gate decisions as native loop on a parity set |

Stop after M3 and decide from the numbers whether M4+ is worth it.

**Desktop app:** once `agent run` works in the terminal (M2 or later), wrap the core crates in a Tauri app that reuses your React and xterm.js UI. That makes the M5 TUI optional.

## Desktop app on Claude Code (D1, built ahead of M0)

Asked for on 2026-12-13: a Rust app that runs several Claude Code tasks side by side on the Claude Code login, so work no longer needs a Warp tab per task. This pulls the M6 idea (Claude Code as the worker) and the Tauri wrapper forward, without the planner or ledger. M0 to M5 are unchanged and still to do.

- **What it is:** `apps/desktop`, Tauri 2 + React + xterm.js + lucide icons. Each task is a folder plus one agent session (Claude Code first; Codex and Gemini CLI since round 2). Tasks run at the same time and survive app restarts (the session id is stored and resumed).
- **Two ways to show a task:**
  - *Chat:* headless stream-json (see Verified CLI details). Permission asks come to the app, go through `core::tools::verdict` (the same `effective_gate` rules, with the task's level and floor), and wait in one "Needs you" queue across tasks. Always-allow is per task and, for shell commands, per risk, so allowing `npm test` doesn't allow `git push`. Irreversible commands always ask.
  - *Terminal:* Claude Code's own screen in a PTY (portable-pty, ConPTY on Windows). Started with `--session-id <uuid>`, later `--resume <uuid>`. Claude Code's own permission prompts apply.
- **Crates:** `crates/cc` (launch native or WSL, stream-json protocol, `ChatSession`, Windows job object so sessions die with the app), `crates/store` (tasks, settings, per-task JSONL logs in the app data folder), `core::tools` (tool call → risk → verdict). `agent cc` and `agent doctor` in the CLI use the same crates.
- **Windows:** `claude` from PATH; an npm `.cmd` shim is run as `node cli.js` so arguments aren't re-parsed by cmd.exe. WSL runs `wsl.exe --cd <dir> --exec bash -lc 'exec "$0" "$@"' claude ...`, and `\\wsl$\Distro\...` folders are turned into Linux paths. Single-instance, no tray: closing the window ends every session.
- **Known gaps:** answers to permission asks that are waiting when the app closes are lost (Claude Code gets no answer; sending again resumes the conversation). Edited tool input isn't exposed in the UI yet. No cost cap per task yet (`--max-budget-usd` would fit). Gate decisions aren't written to a trust ledger yet; that waits for M3.
- **Other agents (round 2, 2026-12-13):** Marcel asked for in-app sign-in, a model picker and other agents. `crates/cc::agent::Agent` is `Claude | Codex | Gemini`, each run on its own CLI login:
  - Status: `claude auth status --json`; `codex login status` (exit code + "Logged in using ..."); Gemini has no status command, so its credential files and env vars are read (`~/.gemini/oauth_creds.json`, `google_accounts.json`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENAI_USE_VERTEXAI`).
  - Sign-in runs the CLI's own login in an app PTY (`login:<agent>` key): `claude auth login`, `codex login` or `codex login --device-auth`, and plain `gemini` in an empty folder for its auth picker. Sign-out: `claude auth logout`, `codex logout`; Gemini has none.
  - Models: `codex debug models` (JSON catalog) and `gemini --list-models` are read live; Claude Code has no list command, so its aliases (fable, opus, sonnet) are offered plus any name. Per task (`--model` / `-m`) and a default per agent in settings. Changing a chat task's model ends the idle session; the next message resumes on the new model.
  - Sessions: Claude and Gemini take `--session-id` then `--resume <id>`. Codex can't set an id at start, so it resumes with `codex resume --last` (latest in the folder).
  - Chat mode stays Claude-only: Codex and Gemini have no permission hook the app can answer, so they run as Terminal tasks with their own prompts. Codex's `app-server` or Gemini's `--acp` could give them chat mode later.
  - Settings moved to `agents.{claude,codex,gemini}` with paths and default model; old settings files are migrated on load.
- **Round 3 (2026-12-13): the real login, a main session, quick sessions.** Marcel's first Windows run of a Claude chat task failed with 401 "OAuth access token is invalid".
  - Cause: the app set `CLAUDE_CODE_ENTRYPOINT` and passed on every `CLAUDE_CODE_*` / `CLAUDECODE` variable from the shell that launched it (for example a Claude Code or Warp session), so the child CLI ran as a nested SDK session. Checked on the real CLI: with those variables it also skipped project hooks; with a clean environment hooks, skills and commands load. `crates/cc::env` now strips them for every agent run, sign-in and status check. With "Always use my /login" on (default), `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN` are removed too, so the CLI uses the `/login` saved in `~/.claude`.
  - No flags limit the CLI: no `--bare`, no `--setting-sources`, so user and project settings, skills, slash commands, hooks and MCP servers apply as in a terminal.
  - Login check: on start (setting "Check the login when agent-rs starts", default on) and after every sign-in, the app runs one tiny chat turn (`initialize` only, no model call) and records whether Claude accepted the login. A 401 in any chat task (`"error":"authentication_failed"` on an assistant line) marks Claude "Sign in again", shows a card in the task with Sign in again and Send again, and the lane says so. Sign in again runs `claude auth login` in the app.
  - `initialize` returns Claude's own slash commands (skills included) and model list; the composer's `/` menu and the model picker use them. Local commands: `/model`, `/login`, `/clear`.
  - Main session (Ctrl+M): a Claude chat task with role `main` in `<data dir>/main` (keeps NOTES.md). It gets an extra system prompt and an MCP server inside the app (`agentrs`, streamable HTTP on 127.0.0.1, random port, bearer token) with `list_sessions`, `start_session`, `send_to_session`, `read_session`, `stop_session`. Sessions it starts are its children; when a child finishes a turn or waits for an approval, main gets an `[agent-rs]` note. Approvals stay with Marcel in Needs you.
  - Ctrl+T: a new Claude chat in the folder of the most recent task, named like tabs ("shop-api 2").
  - Tested on `fake-claude` (401, sign-in, delegation round trip) and, signed out, on the real CLI 2.1.x (initialize payload, auth failure shape, hooks with a clean env). Not tested: a real signed-in run, Windows.
- **Round 4, part 1 (2026-12-13): look, sign-in, panels, restore.** Marcel's asks after his first signed-in Windows run. Order agreed with him: part 1 look and sign-in, part 2 local models and resilience, part 3 how the AI talks, then a speed pass with numbers.
  - Layout: three panels like Claude Duet. Left: main session card on top, then sessions (each with its own colour), agents and guide in the footer. Middle: the conversation. Right: details (agent, model, folder, colour, to-dos, files changed with previews, tools used; for main, the sessions it started and its shared notes; for a child, who started it and its brief). Both sides resize and collapse (Ctrl+B, Ctrl+I). The selected session is remembered.
  - Conversation: contained bubbles tinted with the session colour, full width only for tables, charts and diagrams. Mermaid (lazy-loaded) and ```chart JSON blocks render inline. Tool rows carry service icons and colours (simple-icons, CC0, `scripts/brands.mjs`). Claude Code features drawn as such: subagents (`parent_tool_use_id`) as nested cards, TodoWrite as a to-do card, plan mode, background commands, compaction dividers, permission asks.
  - Previews: HTML/SVG/images a session writes open in a modal with desktop/tablet/phone widths, or in the browser.
  - Sign-in: the bottom login terminal is replaced by three steps (start, approve in browser with Open/Copy link, paste code). The URL is read from the CLI's output (OSC 8 link or plain), the code goes to the PTY. The raw output stays one click away; it starts open for Gemini, whose login is a full-screen program.
  - Send with Enter (default) or Ctrl+Enter, in Settings. Guide in the app and in `docs/GUIDE.md`.
  - Local models: `llama-server` (OpenAI-compatible) as agent `local`, used only when it answers and a session or the main session picks it; local-only mode (off by default) runs the main session on it with the agentrs tools as function calls (needs `--jinja`). Connections panel (wifi icon): reach to each provider, local server state, the tools server. Not yet tried on a real llama-server.
  - Restore after closing (asked 2026-12-13): tasks, logs, colours and session ids were already saved. Opening a chat session resumes its CLI conversation (`--resume`). New: if the app closed mid-turn, the session offers Carry on; if the CLI can't open the saved conversation (exits before `init`), the log gets `resume_failed`, the stored session id is cleared and the next message starts a new conversation, with Send it in a new conversation when a message was on its way.
  - Tested on `fake-claude` (`demo: subagent|todos|plan|compact|background|rich|mock`, `--resume gone*`, `auth login` with a pasted code) in the real app under Xvfb. Not tested: the real CLI's resume failure text, Windows, a real llama-server.
- **Round 4, part 2 (2026-12-13): local models and resilience.**
  - Local turns: Interrupt works before llama-server answers; a "reading the conversation" timer shows until the first word; a reply that goes quiet stops after `AGENTRS_LOCAL_STALL_SECS` (default 90) and keeps its text; a stream that ends without `finish_reason`/`[DONE]` is marked cut off; 503 retries ~20 s then says "still loading"; a 400 about context explains `-c`; nothing listening says to start llama-server. Errors show in red with an icon.
  - Local sessions name the loaded model, hide the trust level and `/` commands. Connections shows a copyable `llama-server ... --jinja --port N` line when it isn't running, and re-checks after each local reply.
  - Fixed: the main session's tools server died when asked to start a local session (blocking inside the async runtime). The probe now runs on the runtime, and each tools call is isolated so one failure can't take the server down.
  - The window shows the error and a Reload button instead of going blank (`CrashGuard`).
  - Tested in the real app under Xvfb against a stand-in llama-server (`/v1/models`, streaming, slow, hang, drop, stall, 503, 400) and `fake-claude delegate-local:`. Not tested: a real llama-server or real model, tool calls from a real model in local-only mode.
- **Round 4, part 3 (2026-12-13): how the AI talks.**
  - Reactions on replies (👍 go ahead, 🙏 thanks, 👎 not this, ❓ explain). 👍/👎/❓ are sent at once as a short `[reaction]` message; 🙏 is held and prefixed to the next message so it costs no turn. Logged as `reaction` / `reaction_sent` entries.
  - Style prompt (`style.rs`) appended to every Claude and local session: don't restate, reply length, `react: <emoji>` first line for go-aheads/thanks (shown as a badge on the user's bubble, stripped from the text), pushback, `learn: <preference>` last line (shown as a Keep chip). Settings: `replyStyle`, `reactInsteadOfRepeating`, `pushback`, `learned[]` (text + date; older than 30 days asks "Still true"). Changing them restarts idle sessions. Codex/Gemini don't get it yet.
  - Context meter in the details panel from the latest reply's `usage` (200k, or 1M for `[1m]`), amber 70%, red 85%, **Compact now** sends `/compact`.
- **Round 4, security pass (2026-12-13).**
  - Main-session MCP server: 127.0.0.1 only, 32-byte random key per run from `getrandom`, passed only to the main process via `AGENTRS_MAIN_LINK` (config holds `Bearer ${AGENTRS_MAIN_LINK}`, literal key only if the CLI doesn't expand it), constant-time compare, Origin header and foreign Host refused, 2 MB body cap.
  - Session output fenced in `<session-output>` (inner tags and `[agent-rs]` neutralised); main prompt treats it as data. Reports clipped to 800 chars.
  - Store: data dir and logs 0700, private files 0600, secret-shaped tokens and PEM keys redacted before append.
  - Tauri: capabilities trimmed (dialog open, opener for http(s)/mailto only), CSP adds `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`; nav guard opens outside links in the browser. `freezePrototype` breaks mermaid, so it's off.
  - Audits: `cargo audit` clean (3 unmaintained Linux dbus crates from Tauri, no fix); `npm audit` clean after a katex override.
- **Round 4, main session like Duet.** Prompt: one session per separate ask, reuse for the same work, stay lean (goal/state/last reply from `list_sessions`, `read_session` on demand, a Sessions index in NOTES.md). `Task.goal` stored on start. **Start fresh** (`fresh_start`) replaces compaction for the main session.
- **Round 4, speed pass (2026-12-13).** Measured on a release build under Xvfb with software rendering (a real Windows machine with a GPU should be faster), with a 20,000-line, 4.9 MB session log.
  - History reads the log backwards (`tail_lines`) instead of parsing every line: opening that session went from 70 to 140 ms to read to 25 to 40 ms.
  - Start-up code split: xterm (terminal sessions and sign-in only), Settings, Agents, Guide and Preview load on first use. Main chunk 909 kB to 569 kB (272 to 184 kB gzipped).
  - Transcript draws the newest 60 items and loads more as you scroll up, keeping your place. Drawing the long session went from 210 to 350 ms to 160 to 280 ms.
  - Rows skip redrawing when a new log line arrives: tool results are cached per block, `ToolRow` is memoised, settled tool calls and entries compare by what they show. Transcript work per new entry went from about 57 ms to about 30 to 36 ms with 3,000 entries loaded.
  - Launch to ready: about 1.0 s warm on both builds (about 0.6 s of it is the window and web view starting).
  - `AGENTRS_PERF=1` prints these timings to stderr (`[perf] ...`); off by default.
  - Not done: incremental `analyse`/`itemize` (about 11 ms of the 30 ms per entry at 3,000 entries); first-token time is the CLI's, the app adds no wait once the session is warm.
- **Round 4, overnight review (2026-12-14).** Wrote a long explainer of the app, then reviewed it and the code.
  - Fixes: one lock around starting a session's process (two could start for one session); the CLI reader keeps going past bad UTF-8 instead of stopping and letting the pipe fill; **End session** is a normal stop, not a crash reported to the main session; **Start fresh** refused while an approval waits; archiving marks the session stopped and clears its approvals; a damaged `tasks.json` or `settings.json` is set aside as `.broken-<ms>` instead of stopping start-up; sessions are ended at the same time on exit; the main session hears only about turns it asked for; relaying pauses after 30 updates with no message from the user; log lines that arrive while a history loads are kept, and logs in memory are capped at 5,000 lines.
  - Additions: `Live.activity` and `Live.since` (what a session is doing, from its latest tool call, and since when); a status line per session row and under **Sessions it started**; a "… so far" line in the conversation during long steps; an **Activity** feed across sessions with an unseen dot; taskbar flash when a turn ends in the background; the main session's header no longer cut off; agents footer reads "x of 4 ready"; **Ask every time** renamed and the **Always** button explained.
  - Found by running the build: "Resumed the saved conversation" repeated once per app start (now once); the conversation didn't stay at the bottom when a reply grew after arriving (ResizeObserver); a session you ended yourself showed "The app was closed while this session was working" after a restart; opening a saved session added a false "Replied" line to Activity; the main session card now says when one of its sessions needs you.
  - `Live.stepSince`: rows and the conversation time the current step ("Running npm test, 12s"), and the conversation also shows the time into the turn.
  - `fake-claude` gained `demo: work`, a slow multi-step turn for checking the activity line.
- **Round 5, voice and smooth replies (2026-12-14).** Marcel's Windows run of the overnight build: "works great and is super fast".
  - Smooth replies: streamed text is revealed at an even pace (`useSmoothText`, about a fifth of a second behind at most, off under reduced motion); the reply is split into blocks at blank lines outside code fences and only the block being written redraws (`StreamMd`, `MdPart`); a table is held back until its divider line arrives and a half-written row is held back; diagrams and charts show a fixed-size placeholder until they're complete; the view glides after the text instead of jumping a line at a time, and scrolling up stops the follow.
  - Voice (`src-tauri/src/voice.rs`, `src/voice.ts`): Kokoro-FastAPI (`POST /v1/audio/speech`, WAV, `voice` as a weighted blend `af_heart(2)+bm_george(1)`, `speed`) and whisper.cpp `whisper-server` (`POST /inference`, multipart, `response_format=json`). Both addresses must be loopback. `tts_prepare` cleans a reply (no code, tables, links, commit ids, emoji; keeps times and amounts, rand spelled out) and splits sentences, with tests. Playback through Web Audio, one sentence at a time with two made ahead, pause after full stops, pause/carry on/replay/stop per reply, optional auto-read. Mic: Web Audio capture, 16 kHz mono 16-bit WAV made in the page, sent as raw bytes to `stt_transcribe`.
  - Settings: `voice` (kokoroUrl, voices, speed, pauseMs, autoRead, whisperUrl, whisperLanguage).
- **Round 6, voice built in (2026-12-14).** Marcel: "make sure that kokoro and whisper runs while the app runs as well instead of separate services."
  - Kokoro and Whisper run in-process through sherpa-onnx (`sherpa-rs` 0.6.8, prebuilt shared libraries that its build downloads and checks against their SHA-256; linked dynamically, since its static Windows build has no TTS). The DLLs sit next to the exe; `tauri.windows.conf.json` bundles them.
  - Models (`src-tauri/src/voice_engine.rs`): Kokoro multi-lang v1.0 full precision (350 MB; the int8 build sounded gritty), Whisper base.en int8 (209 MB) and base int8 (208 MB) for other languages, downloaded on first use from the sherpa-onnx GitHub releases, checked against SHA-256 values pinned in the code, unpacked with a path filter (only the model's own folder, no `..`, no links, test audio and fp32 files skipped), marked complete only after unpacking. Progress as `voice-download` events; cancel; remove.
  - Loaded lazily (first use; Whisper warms while the mic records; Kokoro warms when a turn starts with auto-read on) and let go after 15 minutes idle. Voice blends: a copy of `voices.bin` with speaker 0 replaced by the weighted average of the chosen styles, cached (4 kept). Whisper input resampled to 16 kHz and cut at quiet points into pieces under 28 s.
  - Model downloads use reqwest with Windows' own TLS there (SChannel) and rustls with ring elsewhere.
  - Settings: `voice.engine` = `builtin` (default) or `servers` (the round 5 path, unchanged).
- **Round 7, previews and drafts (2026-12-15).** Marcel: "i can view certain html mocks, but some of it doesnt work or even display properly. Also, when i type in the text area, then click on another task and come back, then the text is gone"
  - Cause: the mock frame was `sandbox=""` + `srcdoc`, so no scripts ran, the frame inherited the app's CSP (no CDN styles, fonts, scripts or remote images) and relative files had no base to resolve against.
  - Fix (`src-tauri/src/preview.rs`): a `preview` URI scheme (`preview://localhost/<token>/…`, `http://preview.localhost/…` on Windows). `preview_url` mints a 128-bit token per preview (24 kept, in memory). The page is served once; files beside it resolve inside the session's folder (canonicalised, no hidden components, page-asset types only, 20 MB cap). Response CSP allows https and inline/eval for scripts, styles, fonts, images and media; `connect-src` stays on the preview itself; `form-action 'none'`. Frame: `sandbox="allow-scripts allow-forms allow-modals"` (opaque origin, no popups, no top navigation). App CSP `frame-src` adds the preview origin; nav-guard allows it on macOS and Linux, whose navigation hook also sees frames. Tauri treats custom schemes as local for IPC, which is why the page is handed out only once and the frame stays opaque: it has no invoke key and its origin is `null`.
  - Drafts: `Task.draft` (saved, skipped when empty), `set_draft` saves without an event; `drafts.ts` keeps them in memory, saves after 600 ms of quiet and on switching away; a reply that lands after a switch clears only its own session's draft.
- Next: Marcel's Windows run of the previews and drafts.
- **Round 8, macOS (2026-12-16).** Marcel: "Make it for mac also, but keep the voice over with kokoro and whisper also. I'd probably clone it on my work mac and test it then", then "Then merge it to master/main". The app builds for Apple silicon Macs, voice included; Windows unchanged.
  - Agents found through the login shell's PATH (`crates/cc/src/path.rs`): read once at start from `$SHELL -i -l` (4 s limit), merged with the app's own PATH and the usual install folders; used for `which` and set as the child's `PATH` (chat sessions and terminals).
  - Process groups on Unix (`job.rs`): each chat session starts in its own group, `killpg` ends the group when the session stops, and every recorded group goes on app exit. Test: a grandchild dies with its session.
  - Voice libraries: `build.rs` copies the three sherpa-onnx `.dylib`s into `voice-libs/` and adds `@executable_path` and `@executable_path/../Frameworks` to the rpath; `tauri.macos.conf.json` puts them in `Contents/Frameworks`, signs ad hoc, no hardened runtime. `Info.plist` has the microphone text; `Entitlements.plist` the audio-input entitlement.
  - Shortcuts: `platform.ts`; on a Mac only Cmd triggers them (Ctrl stays for text editing) and hints show ⌘. A custom Mac menu drops Window > Minimize so ⌘M reaches the app.
  - CI: `.github/workflows/desktop.yml` builds the unsigned `.app` and `.dmg` on macos-14, checks the bundle's libraries, rpath and mic text, starts the app for 15 s, and runs tests and clippy on macOS and Windows.
- Next: Marcel's first run on his work Mac (sign-in, a session, the mic, read aloud).
- **Round 9, pictures, voice commands and a local router (2026-12-19), Windows first.** Marcel (Dec 17): an optimised image or capture sent rather than a full one, for pasting or "capture <app name>", with "certain hooks or logic" handled first before Claude; voice commands that don't pick up background noise and interrupt work ("Apps like zoom etc has good noise canceling"); Haiku for quick actions; built for his Windows machine first. Built on his paste commit 7650cc2.
  - Pictures (`src/compose.ts`, `components/Pictures.tsx`): scaled to `images.maxSide` (1280) before sending; cost shown as tokens ≈ w×h/750 after the API's own fit (1568 px, 1.15 MP); per-picture crop, original size, text only, marks; OCR text attached as a labelled text block; `textWhenEnough` rule (≥ 15 words and ≥ 12 % window-text or ≥ 20 % OCR coverage).
  - Capture (`src-tauri/src/capture.rs`, Windows only): EnumWindows list (visible, titled, unowned, not tool or cloaked, not ours); `PrintWindow` with full-content rendering, cropped to the DWM frame; text from UI Automation (control view, 800 elements, 1.5 s) or `Windows.Media.Ocr`, whichever found more; up to 60 marks on enabled interactive controls. Read-only.
  - Voice commands (`src-tauri/src/listen.rs`, `src/commands.ts`): global push-to-talk (`tauri-plugin-global-shortcut`, `voice.hotkey`); WebView2 mic with echo cancellation and noise suppression, streamed as f32 pieces; RNNoise (`nnnoiseless`) at 48 kHz, Silero VAD (sherpa-onnx, `vadThreshold` 0.6, `minSpeechMs` 300); each speech segment goes to Whisper as it ends. Key press stops playback; only the grammar tier's "cancel" stops a turn.
  - Router (`src-tauri/src/router.rs`): grammar with slots from live tasks and windows, word-level close match for slotless intents, llama-server JSON (1.5 s, never cancel), then Claude. Unit tests cover stop vs cancel, slots and fall-through.
  - Speed: `voice.follow` reads the reply sentence by sentence while it streams (cut at sentence ends outside code fences); "Quick questions" session on `voice.quickModel` (Haiku), warmed at start; warm sessions as before.
  - Not built: desktop control (a UI Automation "hands" tool with an approval gate). Next, if this round holds up.
- Next: Marcel's Windows run of capture, OCR, the hotkey and listening with noise.
- Dec 19 follow-up: Ctrl+Alt+Space clashed with the Claude desktop app on Windows. Default is now **Ctrl+Alt+V** (saved Ctrl+Alt+Space moves over in `Settings::migrate`; a picked key stays). A key another app holds now shows at start-up in the command pill with a Change key button, and in Settings on save, in plain words.
- Dec 19 follow-up: Kokoro asked to download again after his local build. The models folder was already per user and the same for every build (`app_local_data_dir()/voice-models`, identifier unchanged); the likely cause is an int8 Kokoro from before 516476c, whose fingerprint no longer matched, so `installed()` said missing. Now the int8 install counts as installed (it loads `model.int8.onnx`), Settings marks it outdated with **Get full model**, the loaded voice is let go before the folder is swapped (Windows locks open files), and each model row says why it needs a download. Settings shows the folder.
- Dec 19 follow-up, companion mode (Windows): a second, transparent, always-on-top, frameless window (`src-tauri/src/companion.rs`, label `companion`) shows only the orb and its caption; the main window minimises and keeps the mic, the router and Kokoro, so echo cancellation sees capture and playback in one page. Click-through: a thread polls the cursor every 40 ms against the orb's rect from the page and toggles `set_ignore_cursor_events`. Both windows share the same WebView2 switches (background throttling off; a test checks `tauri.conf.json` matches). Hands-free listening (`listen_start(handsFree)`) sends each VAD segment to a worker that runs Whisper and emits `heard`. Wake words are matched in the text (`src/wake.ts`, fuzzy on the name), not by a KWS model. While a reply is read, only the wake words, "stop", "pause" and "continue" count. Push-to-talk wakes the orb in this mode.
- Dec 19 fix, companion on Windows: the orb showed as a framed, empty window that only appeared once the main window closed. Cause: `companion_show` was a synchronous command, and on Windows building a window from one blocks the main thread that must create it. Both show and hide are async now. The orb has its own entry (`companion.html`, `src/companion-main.tsx`) so the main app never loads in it; it reports ready and errors to `companion.log` (app log folder), and Rust closes it with a message in the main window if it hasn't started in 10 s. Clicks only pass through once the page has said where the orb is.
- Dec 19 fix 2, companion: on Windows it listened but never answered. Added a line to companion.log at each hop (mic loudness, speech start/end, Whisper text and time, wake-word match and why a line was ignored, router intent, result, voice phase). Speech that begins while awake now counts as awake however long Whisper takes (it used to be judged when the text arrived, so a request said after "Hey Claude" could miss the 8 s window). Plain questions in companion mode go to the warm Quick questions session.
- Dec 19 fix 3, companion (from his Windows companion.log): (1) wake words alone were missed. sherpa-rs 0.6.8's Whisper has no initial-prompt field (the C struct has only encoder, decoder, language, task, tail_paddings; hotwords are transducer-only), so instead: 0.3 s pre-roll from a 20 s history buffer (`SpeechSegment.start` is an absolute sample index), never reaching into the previous stretch; hands-free min silence 0.9 s; the last 4 clips kept so `listen_join` can rejoin a short clip that did nothing (<1.2 s, gap <=1.5 s) with the next; `wakeLoose` in `wake.ts` matches a sound key on a short clip and only wakes the orb. (2) "open <app>": `apps.rs` reads `Get-StartApps` via hidden PowerShell (cached 10 min, warmed with companion), the router's `OpenApp` intent fuzzy-matches by name and by a consonant sound key (strict: same first sound, one edit only on keys of 5+), prefers an open window (focused with SetForegroundWindow), and answers "I didn't find an app called X" instead of falling back to Claude. (3) Quick questions moved to `app_data/quick` with role `quick`, `--tools ""`, `--strict-mcp-config` and a short-answer system prompt; an old Quick questions task is moved there with a notice (fresh conversation). (4) `follow()` reports `waiting`; the orb says and shows "It needs your OK in ...". (5) Peaks bent by a tanh soft knee at 0.7 at capture, each stretch levelled to peak 0.7 (gain 0.5-8) before Whisper, `mic-clipping` warning once per listen after 40 clipped blocks, browser AGC off when hands-free. (6) Kokoro warmed when companion starts and every 5 min while on. Untested on real Windows.
- Dec 19 fix 4, companion (his round-2 Windows test of 08420d8: Quick questions, spoken replies and the 7 s preload work): "Hey code" was ignored, so `wake.ts` takes code/cod/codes/claw/claws/clued as the name only after a greeting (no lower letter score, which would wake on "Hey, could you"). "open what's up this though" went to Claude because "this" is a joiner and the name had 4 words: `opens_app` now drops trailing filler (this, though, desktop, please, now, for me...), and a longer name with no request word (and, to, in, with, for, on, from, file, folder) tries its first 3, 2 and 1 words, going on to Claude if none fits; `app_score` also compares names with spaces and punctuation removed ("whatsup" vs "whatsapp", five letters or more, 0.75 or closer). Test: open_ignores_words_whisper_adds_after_the_name.
- Dec 19 fix 5, speech accuracy (his round-3 test: base.en heard "Take a open water", "a cloud open", "Hey code"; Haiku in Quick questions answered "I can't open apps"). (1) Whisper small.en and distil-small.en added as downloads, with **English speech model** in Settings (`whisperSize`: best, base, distil-small, small; default best = largest downloaded). Their sha256 pins are empty until the archives are hashed, so they show "Not in this build yet". Turbo (large-v3-turbo encoder, 32 layers) left out as too slow on CPU. (2) No prompt or prefix tokens: sherpa-onnx's Whisper config has none, even upstream. Upstream sherpa-onnx does have hotwords for NeMo transducers (Parakeet TDT) and zipformer, but not the 1.12.9 that sherpa-rs 0.6.8 bundles: a switch needs a newer sherpa-onnx or our own binding. Reported, not switched. (3) `apps::sounds_near` (same first letter, half sound key, half letters in order) asks "Open WhatsApp?" for a one-word name near only one app; a yes opens it and stores heard -> app in `heard-names.json` (store `remember_heard`), used before matching next time. (4) Bare "open" -> `Intent::OpenWhat`, "Open what?", and the next clip is read as "open <it>" without wake words. A word or two before "open" are skipped unless one is a negation or question word. In companion mode, `route_command(companion)` answers any failed "open ..." itself (`app_miss`) instead of Quick questions. Tests: a_misheard_name_is_asked_about, open_alone_asks_what, the_companion_never_sends_a_failed_open_on, near_names_for_a_question, heard_names_are_kept.
- Dec 19 fix 6, wake words and local turbo (his round-4 test: base.en and small.en both hear "Hey Claude" as "Take load / Take Lord / 8th floor" and "WhatsApp" as "water", small.en 3x slower). (1) Teaching: `wake_heard` + `wake_heard_for` in VoiceSettings; Settings > Companion > Teach wake words records 4 takes (`hearOnce`), keeps what Whisper typed if `teachable` (1 to 4 words, 6+ letters, a 4+ letter word); `taughtAt` matches exact words or the same `soundKey` (2+). Settings > Voice > Learnt app names lists `heard_names` with remove (`forget_heard_app`) and teaches by "open <name>" x3 (`rememberHeardApp`). (2) Wake presets Hey Claude / Hey Computer / Okay agent; 3 misses in 2 min -> one hint per mic run. (3) `whisper (<model id>)` on each log line. (4) `whisperSize` default back to base. (5) Wake-word spotter: sherpa-onnx KWS (zipformer gigaspeech 3.3M int8) through `sherpa_rs_sys` (sherpa-rs `sys` feature; sherpa-rs's own `KeywordSpot` calls InputFinished per chunk so it can't stream). `wake_spot.rs` cuts the phrase into BPE pieces with a Viterbi over `bpe.model` scores (protobuf read by hand), threshold 0.25, score 1.5, 1 trailing blank. Hands-free + wake mode only; a hit emits `wake-spotted` (awake, "I'm listening.") and marks the stretch `spotted`, so the companion takes what follows the misheard wake words as the request (`afterWake`: from the first command word, else drop the wake phrase's word count). KWS sha256/bytes empty until hashed, so not offered yet. (6) Whisper large-v3-turbo q8_0 through whisper-rs 0.15 (whisper.cpp), features `whisper-cpp` and `gpu-whisper` (CUDA). Single .bin from HF ggerganov/whisper.cpp, sha 317eb69c..., 874,188,075 B. Primed with `gpu_whisper::prompt(wake word, taught app names + Start-menu apps)` via `Engine::set_hints` at listen start. Chosen only when built, NVIDIA driver present (nvcuda.dll) and downloaded; a failed turbo clip falls back to base.en. build.rs copies cudart/cublas/cublasLt from CUDA_PATH (bin or bin\x64) to voice-libs/cuda and target/<profile>; `tauri.cuda.conf.json` bundles them. Untested on Windows: the CUDA build, the spotter, teaching, turbo speed.
- Dec 19 fix 7, GPU build on Windows (his first `gpu-whisper` build needed two workarounds): (1) CUDA 12.6's MSBuild extensions weren't in VS 2022 BuildTools `MSBuild\Microsoft\VC\v170\BuildCustomizations` ("No CUDA toolset found"); (2) whisper-rs-sys 0.14.1 (bindgen 0.71) with LLVM 23.1.7 made `whisper_full_params` a 1-byte opaque struct (size assert 296 failed); built with libclang 19.1.7. whisper-rs bundled bindings are Linux-only, so no fallback. Fix: whisper-rs 0.16 / whisper-rs-sys 0.15 (bindgen 0.72, untested with LLVM 23); `scripts/check-gpu-build.mjs` (CUDA_PATH + nvcc, `CUDA <ver>.props` in every VS install via vswhere unless CMAKE_GENERATOR is Ninja, libclang major from `lib\clang\<N>` or `clang --version`: >= 23 fails, 20 to 22 warns, `AGENT_RS_ALLOW_NEW_LIBCLANG=1` overrides) run by `npm run dev:gpu` / `build:gpu`; build.rs `check_libclang` panics on >= 23 as a backstop. GUIDE steps 4 and 5.
- Dec 19 fix 8, sound-alike apps (his turbo test: wake words worked in 299 ms, but "Hey Claude, open water." opened Weather with no question: `close_word` let water~weather (2 edits in 7) count as a full word match, so `find_app` was sure). Fix: `settle_open` after `find_app` in the open path: `word_fit` (worst spoken word vs label words, letter by letter) of 1.0 opens; otherwise the app plus `near_apps` sound-alikes become `Intent::ChooseApp { heardAs, options }` ("Weather or WhatsApp?", up to 3) when more than one; one app with fit < `WORD_SURE` 0.85 gets `confirm: true`. Options sorted by `apps::recently_opened()` (voice opens in the last 30 min, recorded by `open_app`'s new `name`). Taught/learnt names (`learnt_app`) still win first. Frontend: Ask kind `choose`, `picked()` takes the name, its start, its sound key or first/second/third; a pick is learnt via `rememberHeardApp`; a short non-answer asks again. Tests `a_name_near_two_apps_asks_which`, `word_fit_is_letter_by_letter`. "open whatsup" (2 letters out of 8) now asks once, then is learnt.
- Dec 19 follow-up, composer: the message box floats over the conversation (`--composer-h` padding), with one icon row (camera, picture picker, mic, hint line, Send); End session moved to the chat header. "Paste images" was only a hint before, never a button.
- Dec 20 clicks step, phase 1 (look only; plan Doc "agent-rs: the clicks step (UI Automation hands) plan"). New `hands.rs`: one hands actor thread (COM MTA, respawned if it dies, jobs under catch_unwind) owns the IUIAutomation, a cache request (Name, ControlType, BoundingRectangle, IsEnabled, IsOffscreen, IsPassword, HasKeyboardFocus, Value/Toggle/ExpandCollapse/SelectionItem/RangeValue) and the latest look's elements. `look(Target { window, within })`: ControlViewWalker *BuildCache walk, 1500 elements / 1.5 s / depth 30, 80 controls, 40 text lines (first 40 in tree order, not nearest the focus as the plan said; menus and popups not added yet), offscreen and disabled dropped, password values never read. Roles map to button/toggle/text field/checkbox/radio/dropdown/link/menu item/tab/slider/spinner/list item/tree item/row; state on/off/mixed, expanded/collapsed, selected, slider value; focus marked. State id `sN` bumps only when (window, within, list) changes; control numbers always refer to the list just shown. No window given: the foreground window, or the topmost other window when agent-rs is in front. Surfaces: Tauri `screen_look`; MCP `look_at_screen` (window by title/app words, `within`), refused unless `Settings.screen_reading` (default off), output in `<screen>` with a data-not-instructions line; voice `Intent::Look` ("what's on (my|the) screen", "read/look at the screen"); Screen reading panel (rail eye button, window picker, Look inside N). Also fixed: capture.rs read Edit/Document values without checking IsPassword. Gate: Dell tests 1 to 4 from the plan. Untested on Windows.
- Dec 20 clicks step, phase 1 tested on the Dell (dev build, CPU): all gate tests pass. Settings 97 to 162 ms, Bluetooth toggle on/off read right, state id steady with no change and moved on a flip; Explorer 200 files capped at 80 with the note, Look inside the file list works; Edge password field listed as `[password field]` with no value, and capture's text reading leaves it out too; Obsidian 14 controls with or without `--force-renderer-accessibility` (Slack and VS Code skipped); voice "what's on screen" opens the panel on the front window, or the one behind agent-rs; main session refused with the setting off, used look_at_screen with it on. Fixes from testing: (1) debug builds crashed at start (sherpa-rs-sys links msvcrtd while Tauri links the CRT statically; build.rs now turns Tauri's static CRT off in debug only); (2) lists, grids, trees and tables get a number so `within` has something to aim at; (3) Chromium builds a page's UIA tree only when first asked, so a look at a Chrome_WidgetWin_* window walks again every 100 ms for up to 1 s until a page with content shows (fresh Edge: 41 controls with, 20 and no page without); (4) a list row's Edit/Text children fold onto the row's line (`20 list item "file1.txt" — Date modified: "...", Type: "...", Size: "..."`), so Explorer fits its whole view (62 controls, was 80 capped at ~14 files); (5) controls scrolled out of view are walked after the screen (30 at most, 500 ms) and listed under `off screen` without numbers, left out of the state id; (6) invisible direction marks stripped from names. Looks now take 340 to 450 ms on Settings and Explorer.
- Phase 2 notes from testing: reaching an off-screen control needs scroll (ScrollItemPattern.ScrollIntoView on the element, else ScrollPattern on its container), then a fresh look; keep off-screen elements so that can work. Unnamed controls (Obsidian's task checkboxes are `checkbox ""`) need a name from nearby text before they can be clicked by name; duplicate names (Settings has 7 "Show more settings") are told apart only by number. Warp and games expose nothing.
- Dec 20 clicks step, phase 2 (safe actions). `hands.rs`: off-screen controls keep their elements and get o-numbers (`o3`, scroll only). `act(Act { action, target, state, direction, dry_run }, Who)`: `parse_step` (press/invoke/click, toggle, expand/open, collapse/close, select, focus, scroll; target `N`, `oN` or none = window, scroll only); the actor's `check` re-reads the target with `BuildUpdatedCache` (window alive, not minimised, same title, same name/role/state, enabled, and for on-screen ones not off screen and the same rect) and on any change returns a fresh look with "Not done: ... plan again" (`stale`). `prepare` refuses password fields (focus only) and controls without the pattern (lists what they can do), and marks `risky` from whole-word matches of the gate's word list (plus purchase, erase, reset, publish, log out) over name, help text and window title. Session clicks (press/toggle/expand/collapse/select) ask via event `screen-ask` and a card in the main window (`ScreenAsk.tsx`, 60 s, Esc or no answer = no, red and no Enter focus when risky); the main window is brought forward to ask and the target window put back with SetForegroundWindow before acting. Focus and scroll don't ask. Panel actions (`screen_act`) ask only when risky (`confirm`, then `confirmed: true`). Actions: SetFocus; Invoke else LegacyIAccessible DoDefaultAction; Toggle; ExpandCollapse; SelectionItem.Select; scroll: ScrollItemPattern.ScrollIntoView for `oN` (else LargeIncrement/Decrement of the nearest vertical scroller, up to 20 pages, until the element is on screen), the nearest scroller around a control, or the window's largest vertical scroller (found during the walk from cached ScrollPattern). After acting: 350 ms settle, fresh look, `changes(old, new)` as +/- lines (None, so the whole list, when a kept control's number changed, more than 40 lines changed, or the last look was a `within` look); a note when another window came to the front. Esc twice within 700 ms (GetAsyncKeyState thread `agentrs-esc`, armed for 5 min after each action) sets a stop that answers a waiting question no, emits `screen-stopped` and refuses session actions until the user's next message to the main session, the panel, or Go on. MCP `act_on_screen` needs `screen_reading` and new `screen_actions` (default off); the main prompt explains state ids, asking and Esc twice. Not done from the plan's phase 2 gate: mouse movement pausing a plan (no mouse is used yet), naming unnamed controls from nearby text. Known: the question card taking focus may close an app's open menu or popup. Untested on Windows (all runtime: patterns, scroll into view, stale check, focus return, Esc watcher, the card).
- Dec 20 clicks step, phase 2 tested on the Dell (dev build, CPU): all eight tests pass. (1) Panel Bluetooth toggle: dry run checked control 20 against s1 and did nothing, Do it turned it off, new list s2 (627 ms). (2) Main session "turn Bluetooth off in Settings": card asked, No left it on, Yes turned it off and "turn it back on" worked; the answer read the +/- changes. (3) About on Settings > System was off screen: scroll o-number, fresh list, press. (4) Scroll with no target moves Settings (About: 0% to 87%, then the bottom refused with "already as far as it goes") and Explorer's file list. (5) Stale state seen in (2): first act got "Not done" plus the fresh list and retried on the new number. (6) Esc twice closed the card as no and showed "Screen actions stopped" with Go on. (7) Delete in Explorer: card red with the warning, Enter doesn't answer it, No deleted nothing (all 200 files left). The panel's own risky confirm was not tried. (8) Edge GitHub login: focus on the password field works without a card; press is refused ("That's a password field..."). Fixes: Esc twice during a question now tells the session it was stopped rather than "the user said no" (it was offering to retry); the main prompt says to take the cheapest route (a known command, PowerShell, CLI or ms-settings: link, before looking and clicking; screen actions for apps with no command, or when the user asks for it on screen). Seen: in the first try at (2), with screen actions still off, the session turned Bluetooth off through PowerShell's WinRT Radio API, which is fine under that rule; nothing stops a session's shell from doing what a screen action would, short of Claude Code's own permission rules.
- Dec 20 clicks step, phase 3 (typing). `hands.rs`: `Act` gains `text` and `keys`; three verbs. `set N "text"` replaces a field's text through ValuePattern.SetValue (refused when read only; empty text clears it). `type N "text"` sends the text with SendInput (KEYEVENTF_UNICODE per UTF-16 unit, line break as Enter, tab as Tab) in batches of 16; before the first batch and between batches it checks that the window is in front, the focused element is the target or inside it and is not a password field, that Ctrl/Alt/Win are up, and that Esc twice hasn't stopped it, and on a stop it says how many characters went in. `key ctrl+s` presses one key with Ctrl/Alt/Shift into a control or the window (no target). Text: at most 1000 characters, no control characters but line break and tab; keys: named keys, letters, digits, F1-F24; the Windows key and Ctrl+Alt+Delete, Ctrl+Shift+Esc, Ctrl+Esc, Alt+Tab, Alt+Esc refused. Never: password fields (focus only, as before); set/type/key into terminals and shells (Windows Terminal, conhost, cmd, PowerShell, pwsh, WSL, mintty and others), the Run box and Start search; any action in UAC or Windows Security prompts; text that looks like a shell command into Explorer. The stale check also compares a field's text with the look's, so set/type on a field that changed is refused with a fresh list. Asking: the plan said set asks the first time per field and key only for a short list; built as: the main session's set, type and key ask every time, the card shows the exact text in a box, and Enter never answers a typing card. Risky (red; the panel asks too): the usual words, Enter, Delete, Alt+F4, Ctrl+W/Q/D, or typed text with a line break. MCP `act_on_screen` takes `text` and `keys`; the main prompt says type only what the user asked, never a password, never commands into a terminal or Run box (use the shell), and keeps the cheapest-route rule. Panel action row has set/type/key with a text box or key box. Not built: the voice grammar intents "click X", "type X", "scroll" (they overlap with action chains, which are on hold). Gate: Dell tests 6 (Notepad: type asks first, the stale retry is refused) and 7 (WhatsApp "Reply thanks to Mom", dry then live, stops at "Press Send in WhatsApp?"). Untested on Windows: everything at run time, including SetForegroundWindow from the hands thread, SendInput into Electron (WhatsApp), Win11 Notepad's focus, windows running as admin (UIPI may block the keys), other keyboard layouts and IMEs.
- Proposal, later phase (not started): action chains for voice. Goal: a voice prompt ("open About in Settings", "click Sign in on this page") is carried out quickly. Today each step is a model turn (look, act, diff): Bluetooth took 6 to 12 s over 2 to 4 calls, while one look takes 100 to 450 ms, so the round trips are the cost. Idea: one `act_on_screen` call carries a short chain of steps (e.g. scroll o3 into view, then press the control named "About" in the fresh list), matched by role and name after each fresh look rather than by number; asks once for the whole chain (red if any step is risky), stops at the first stale check, missing name or surprise and returns where it got to. Route choice stays: a known command (PowerShell, CLI, ms-settings: link) when one exists, since it costs fewer tokens; screen actions are for browsers and apps whose controls are unique and have no command. Pairs with the per-app map of where controls live (from looks) noted after phase 1.
- **Metric:** Marcel runs his daily agent work from it instead of Warp for a week.

## Testing

- `proptest`: `effective_gate` never looser than either input; `read` always `none`; `irreversible` always `always_human`.
- Registry table tests: kinds map to expected risk and ceiling; unknown tool denied.
- Tool loop with a scripted fake `Model`: unregistered tool → `needs_replan`; draft level → approval row; `refusal` / `max_tokens` → no tool runs; approve → resume same transcript.
- Request snapshots (`wiremock` + `insta`): thinking blocks echoed unchanged, `output_config.effort` set, `cache_control` placed, no forced `tool_choice`.
- Ledger: sqlx migrations on in-memory SQLite; promotion/demotion against hand-built histories.
- Tools: temp git repos as fixtures; `gh` behind a trait.
- Live eval: ~15 real asks through `agent plan`, run by hand (spends API credit), never in CI.

## Risks and open questions

- API drift with no official SDK → pin `anthropic-version`, snapshot requests, keep unknown fields as raw JSON.
- Preserved thinking → history append-only, never re-serialize stored blocks.
- Schema limits → validate the Plan in Rust.
- Own coding tools are a big job → keep M1–M3 to two action kinds; use the M6 backend before writing an edit tool.
- Claude Code backend caveats → no `--bare` with hooks; non-bare loads repo hooks/MCP.
- Cold-worker cost → cache system prompt and tools; watch `cache_read_input_tokens`.
- Scope creep → use M2 daily for two weeks before M4+.

Still to verify: community Rust crate quality; schemars output vs API schema limits; ntfy action buttons; `ask` / `defer` under `-p`.
