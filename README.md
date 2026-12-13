# agent-rs

A personal, plan-first agent with trust gates, in Rust.

- Plans an ask into typed steps with Claude (`agent plan`).
- Runs each step in a cold worker with its own git worktree (`agent run`).
- Checks every tool call against a gate: the tighter of the plan's gate and the policy for the current trust level.
- Earns trust per action kind from a SQLite ledger of approvals, edits and reverts.

See [docs/PLAN.md](docs/PLAN.md) for the design and milestones, and [CLAUDE.md](CLAUDE.md) for how to work on it with Claude Code.

## Desktop app (Claude Code tasks side by side)

`apps/desktop` runs several Claude Code sessions at once, each in its own folder, on your Claude Code login (no API key). Chat tasks show Claude's messages and ask you before changes, with every waiting ask from every task in one Needs you list. Terminal tasks show Claude Code's own screen. Sessions are resumed when you reopen the app.

### Run it on Windows

You need Rust (MSVC toolchain), Node 20+, the WebView2 runtime (already on Windows 11) and Claude Code signed in (`claude` works in a terminal).

```powershell
cd apps\desktop
npm install
npm run tauri dev      # run from source with hot reload
npm run tauri build    # installer in ..\..\target\release\bundle\nsis (and msi)
```

It works the same from Git Bash. Only one copy runs at a time: starting it again brings the open window forward. Closing the window ends every Claude Code session it started.

Check that the app can find Claude Code first:

```powershell
cargo run -p agent-cli -- doctor          # finds claude on Windows and in WSL
cargo run -p agent-cli -- cc "say hi"     # one chat session in this terminal
```

**WSL:** in the app's new-task form pick WSL, and give a Linux path (`/home/you/project`) or a `\\wsl$\Ubuntu\...` path. Claude Code is started through a login shell. If `claude` is installed with nvm and isn't found, put its full path in Settings (for example `/home/you/.nvm/versions/node/v22.0.0/bin/claude`) and press Test.

Tasks, settings and logs live in `%APPDATA%\dev.marcel.agent-rs`.

## Quick start (CLI)

```sh
cargo test
cargo run -p agent-cli -- --help
```

Status: the desktop app and `agent cc` work against Claude Code. The plan-first agent itself is still at M0 (`agent ping`); see docs/PLAN.md.
