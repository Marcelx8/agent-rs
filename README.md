# agent-rs

A personal, plan-first agent with trust gates, in Rust.

- Plans an ask into typed steps with Claude (`agent plan`).
- Runs each step in a cold worker with its own git worktree (`agent run`).
- Checks every tool call against a gate: the tighter of the plan's gate and the policy for the current trust level.
- Earns trust per action kind from a SQLite ledger of approvals, edits and reverts.

See [docs/PLAN.md](docs/PLAN.md) for the design and milestones, and [CLAUDE.md](CLAUDE.md) for how to work on it with Claude Code.

## Desktop app (agent tasks side by side)

`apps/desktop` runs several coding-agent sessions at once, each in its own folder, on each agent's own login (no API keys). It works with Claude Code, Codex and Gemini CLI.

- **Chat tasks (Claude Code):** Claude's messages in the app, and it asks you before changes. Every waiting ask from every task lands in one Needs you list.
- **Terminal tasks (any agent):** the agent's own screen, with its own approval prompts.
- **Models:** pick one per task when you create it, change it later from the task header (it applies from the next start and the conversation carries on), and set a default per agent in Agents.
- **Three panels:** sessions on the left (each with its own colour), the conversation in the middle, details on the right (to-dos, files changed, tools used, and for the main session the sessions it started). Both sides resize and collapse (Ctrl+B, Ctrl+I).
- **Close and reopen any time:** the session list, every conversation and the open session come back, and each Claude session resumes its saved conversation. If the app closed mid-reply, **Carry on** finishes it.
- **The Studio (Ctrl+O):** see and hear what a session made beside the chat: pages, 3D, video, sound, pictures, tables, documents, code changes and dev servers. Click or draw on what should change and it goes in your message.
- **Methods:** run an idea through a way of working (spec first, three takes, red team and more) with real sessions, your yes and independent checks. Write your own.
- **Rich replies:** tables, Mermaid diagrams and charts render in the conversation; mocks a session writes open in a preview window or your browser.
- **Local models:** point agent-rs at a running `llama-server` to use your own models, or turn on "Run everything locally" (off by default).
- **Guide:** the book icon at the bottom of the sidebar, also in `docs/GUIDE.md`.
- **Main session (Ctrl+M):** one Claude session that hands work to the others, watches them and keeps notes. Ask it "start a session in C:\code\shop and fix the failing test" and it starts and follows that session. Approvals still come to you.
- **Quick session (Ctrl+T):** a new Claude chat in the folder you used last, like a new terminal tab.
- **Your Claude Code setup applies:** your `/login`, settings, skills, slash commands (type `/`), hooks and MCP servers, as in a terminal.

### Agents and sign-in

Open **Agents** (bottom of the sidebar) to see which CLIs are installed and signed in. **Sign in** runs the CLI's own login and walks you through it: approve in your browser, and paste the code back if the page shows one. agent-rs never sees a password or key.

| Agent | Install | Sign-in it runs |
| --- | --- | --- |
| Claude Code | `npm install -g @anthropic-ai/claude-code` | `claude auth login` (browser) |
| Codex | `npm install -g @openai/codex` | `codex login` (browser), or `codex login --device-auth` with "Use a code" |
| Gemini CLI | `npm install -g @google/gemini-cli` | Opens `gemini` in an empty folder; choose Sign in with Google, then `/quit` |

Install commands are shown in the app but never run by it.

**If Claude says the login is invalid (401):** click **Sign in again** on the card, or run `claude auth login` in a fresh PowerShell window and press **Check now** in Agents. agent-rs checks the login on start and ignores `ANTHROPIC_API_KEY` and similar variables unless you turn off "Always use my /login" in Agents.

Limits: chat mode with in-app approvals is Claude Code only, because it's the only CLI with a permission hook the app can answer. Codex can't be started with a chosen session id, so a Codex task resumes the latest Codex conversation in its folder; two Codex tasks in one folder can pick up each other's conversation.

### Run it on Windows

You need Rust (MSVC toolchain), Node 20+, **LLVM** (`winget install LLVM.LLVM`), the WebView2 runtime (already on Windows 11) and at least one of the agents above. LLVM is only for building: the built-in voice engine (sherpa-onnx) is reached through `bindgen`, which needs `libclang`. If it's installed somewhere other than `C:\Program Files\LLVM`, set `LIBCLANG_PATH` to its `bin` folder.

```powershell
cd apps\desktop
npm install
npm run tauri dev      # run from source with hot reload
npm run tauri build    # installer in ..\..\target\release\bundle\nsis (and msi)
```

Both commands first run `scripts/voice-libs.mjs`, which builds the voice engine (`cargo build -p sherpa-rs-sys`) and creates `target\<profile>\deps` so its libraries are in place before the app is built; a clean build works the first time. You can run it on its own with `node scripts/voice-libs.mjs --release`.

It works the same from Git Bash. Only one copy runs at a time: starting it again brings the open window forward. Closing the window ends every session it started.

Check what the app can find first:

```powershell
cargo run -p agent-cli -- doctor          # each agent: installed, signed in, version
cargo run -p agent-cli -- cc "say hi"     # one Claude Code chat session in this terminal
```

**WSL:** in Agents, switch to WSL to see and sign in to the CLIs installed there; in the new-task form pick WSL and give a Linux path (`/home/you/project`) or a `\\wsl$\Ubuntu\...` path. Agents are started through a login shell. If one is installed with nvm and isn't found, open its row in Agents and give its full path (for example `/home/you/.nvm/versions/node/v22.0.0/bin/codex`).

Shortcuts: Ctrl+N new task, Ctrl+T quick session, Ctrl+M main session, Ctrl+1 to 9 switch task, Ctrl+Enter send, Ctrl+/ list them.

Tasks, settings and logs live in `%APPDATA%\dev.marcel.agent-rs`.

### Run it on a Mac

Apple silicon Macs. You need the Xcode command-line tools (`xcode-select --install`), Rust, Node 20+ and at least one agent. No LLVM install is needed.

```sh
cd apps/desktop
npm install
npm run tauri dev                          # run from source
npm run tauri build -- --bundles app,dmg   # app in ../../target/release/bundle/macos
```

Each push also builds an unsigned `.app` and `.dmg` on GitHub Actions (workflow **Desktop app**, artifact **agent-rs-macos-arm64**). The first time you open a downloaded copy, allow it in **System Settings > Privacy & Security > Open Anyway**. Shortcuts use ⌘ instead of Ctrl. Data lives in `~/Library/Application Support/dev.marcel.agent-rs`. More in `docs/GUIDE.md`, "On a Mac".

## Quick start (CLI)

```sh
cargo test
cargo run -p agent-cli -- --help
```

Status: the desktop app and `agent cc` work against Claude Code. The plan-first agent itself is still at M0 (`agent ping`); see docs/PLAN.md.
