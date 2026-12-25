//! Map Claude Code tool calls onto the gate rules.
//!
//! Claude Code asks its host before running a tool it has no standing
//! permission for. These functions decide what the host does with that ask:
//! classify the call's [`Risk`], take the tighter of policy and the task's
//! own floor, and say whether a person has to look first. Pure functions, no IO.

use crate::{effective_gate, Gate, Level, Risk};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What the host does with a permission ask.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// Allow without asking.
    Allow,
    /// Allow without asking, but flag it for review afterwards.
    AllowAndFlag,
    /// Ask the person. They may tick "always allow" for this tool.
    Ask,
    /// Ask the person every time; "always allow" is not offered.
    AskEveryTime,
}

impl Verdict {
    pub fn from_gate(gate: Gate) -> Self {
        match gate {
            Gate::None => Verdict::Allow,
            Gate::ReviewAfter => Verdict::AllowAndFlag,
            Gate::ApproveBefore => Verdict::Ask,
            Gate::AlwaysHuman => Verdict::AskEveryTime,
        }
    }

    pub fn needs_person(self) -> bool {
        matches!(self, Verdict::Ask | Verdict::AskEveryTime)
    }
}

/// Built-in tools that only read.
const READ_TOOLS: &[&str] = &[
    "Read",
    "Glob",
    "Grep",
    "LS",
    "WebSearch",
    "WebFetch",
    "TodoWrite",
    "TodoRead",
    "NotebookRead",
    "Task",
    "Agent",
    "ExitPlanMode",
    "EnterPlanMode",
    "ListMcpResourcesTool",
    "ReadMcpResourceTool",
    "ToolSearch",
    "Skill",
    "TaskCreate",
    "TaskUpdate",
    "TaskGet",
    "TaskList",
    "BashOutput",
    "Monitor",
];

/// Built-in tools that change local files only (undoable with git).
const LOCAL_WRITE_TOOLS: &[&str] = &["Edit", "MultiEdit", "Write", "NotebookEdit"];

/// Shell commands (first word) that only read.
const READ_COMMANDS: &[&str] = &[
    "ls", "dir", "pwd", "cat", "head", "tail", "wc", "grep", "rg", "find", "fd", "tree", "echo",
    "which", "where", "type", "file", "stat", "du", "df", "date", "env", "printenv", "sort",
    "uniq", "diff", "less", "more", "jq",
];

/// Git subcommands that only read.
const GIT_READ: &[&str] = &[
    "status",
    "diff",
    "log",
    "show",
    "branch",
    "remote",
    "rev-parse",
    "blame",
    "ls-files",
    "describe",
    "shortlog",
    "config",
    "tag",
    "stash list",
];

/// Shell fragments that reach outside the machine.
const EXTERNAL_MARKERS: &[&str] = &[
    "git push",
    "gh pr create",
    "gh pr merge",
    "gh release",
    "gh issue",
    "gh api",
    "npm publish",
    "cargo publish",
    "curl ",
    "wget ",
    "Invoke-WebRequest",
    "iwr ",
    "scp ",
    "ssh ",
    "rsync ",
    "vercel",
    "docker push",
    "aws ",
    "gcloud ",
    "az ",
    "kubectl ",
];

/// Shell fragments that are hard or impossible to undo.
const IRREVERSIBLE_MARKERS: &[&str] = &[
    "rm -rf",
    "rm -fr",
    "rm -r ",
    "rmdir /s",
    "Remove-Item",
    "del /s",
    "rd /s",
    "git push --force",
    "git push -f",
    "--force-with-lease",
    "git reset --hard",
    "git clean -f",
    "git branch -D",
    "git checkout -- .",
    "git restore .",
    "drop table",
    "DROP TABLE",
    "drop database",
    "DROP DATABASE",
    "mkfs",
    "format ",
    "shutdown",
    "gh repo delete",
    "npm unpublish",
];

/// Classify one tool call.
pub fn tool_risk(tool_name: &str, input: &Value) -> Risk {
    if READ_TOOLS.contains(&tool_name) {
        return Risk::Read;
    }
    // agent-rs's own tools for the main session: they only look at or drive
    // sessions in this app, and those sessions still ask for their own tools.
    if let Some(t) = tool_name.strip_prefix("mcp__agentrs__") {
        return match t {
            "list_sessions" | "read_session" | "list_methods" | "run_status" => Risk::Read,
            _ => Risk::Reversible,
        };
    }
    if LOCAL_WRITE_TOOLS.contains(&tool_name) {
        return Risk::Reversible;
    }
    if tool_name == "Bash" || tool_name == "PowerShell" {
        let cmd = input.get("command").and_then(Value::as_str).unwrap_or("");
        return shell_risk(cmd);
    }
    if tool_name == "KillShell" || tool_name == "KillBash" {
        return Risk::Reversible;
    }
    // MCP tools and anything unknown can reach other systems.
    Risk::External
}

/// Classify a shell command. Compound commands take the riskiest part.
pub fn shell_risk(command: &str) -> Risk {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Risk::Read;
    }
    if IRREVERSIBLE_MARKERS.iter().any(|m| cmd.contains(m)) {
        return Risk::Irreversible;
    }
    if EXTERNAL_MARKERS.iter().any(|m| cmd.contains(m)) {
        return Risk::External;
    }
    // Redirects write files.
    let writes_file = cmd.contains('>');
    let parts = cmd
        .split(['|', ';', '&', '\n'])
        .map(str::trim)
        .filter(|p| !p.is_empty());
    let mut worst = Risk::Read;
    for part in parts {
        worst = worst.max(segment_risk(part));
    }
    if writes_file {
        worst = worst.max(Risk::Reversible);
    }
    worst
}

fn segment_risk(segment: &str) -> Risk {
    let mut words = segment.split_whitespace();
    let Some(first) = words.next() else {
        return Risk::Read;
    };
    // `cd dir` on its own changes nothing.
    if first == "cd" || first == "Set-Location" {
        return Risk::Read;
    }
    if READ_COMMANDS.contains(&first) {
        return Risk::Read;
    }
    if first == "git" {
        let rest: Vec<&str> = words.collect();
        let sub = rest.join(" ");
        if GIT_READ.iter().any(|g| sub.starts_with(g)) {
            return Risk::Read;
        }
        return Risk::Reversible;
    }
    // Build, test and local tooling: changes local state at most.
    Risk::Reversible
}

/// Decide what to do with a permission ask from Claude Code.
///
/// `floor` is the task's own minimum gate (the "plan gate"); `level` is the
/// task's trust level.
pub fn verdict(tool_name: &str, input: &Value, floor: Gate, level: Level) -> (Risk, Verdict) {
    let risk = tool_risk(tool_name, input);
    (risk, Verdict::from_gate(effective_gate(floor, risk, level)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn bash(cmd: &str) -> Risk {
        tool_risk("Bash", &json!({ "command": cmd }))
    }

    #[test]
    fn built_in_tools_map_to_expected_risk() {
        assert_eq!(tool_risk("Read", &json!({})), Risk::Read);
        assert_eq!(tool_risk("Grep", &json!({})), Risk::Read);
        assert_eq!(tool_risk("Edit", &json!({})), Risk::Reversible);
        assert_eq!(tool_risk("Write", &json!({})), Risk::Reversible);
        assert_eq!(
            tool_risk("mcp__github__create_issue", &json!({})),
            Risk::External
        );
        assert_eq!(tool_risk("SomethingNew", &json!({})), Risk::External);
        assert_eq!(
            tool_risk("mcp__agentrs__read_session", &json!({})),
            Risk::Read
        );
        assert_eq!(
            tool_risk("mcp__agentrs__list_methods", &json!({})),
            Risk::Read
        );
        assert_eq!(
            tool_risk("mcp__agentrs__run_method", &json!({})),
            Risk::Reversible
        );
        assert_eq!(
            tool_risk("mcp__agentrs__send_to_session", &json!({})),
            Risk::Reversible
        );
    }

    #[test]
    fn shell_commands_are_classified_by_their_riskiest_part() {
        assert_eq!(bash("ls -la"), Risk::Read);
        assert_eq!(bash("git status && git diff"), Risk::Read);
        assert_eq!(bash("cargo test"), Risk::Reversible);
        assert_eq!(bash("git commit -m x"), Risk::Reversible);
        assert_eq!(bash("echo hi > out.txt"), Risk::Reversible);
        assert_eq!(bash("cargo build && git push origin main"), Risk::External);
        assert_eq!(bash("curl https://example.com"), Risk::External);
        assert_eq!(bash("rm -rf target"), Risk::Irreversible);
        assert_eq!(bash("git push --force"), Risk::Irreversible);
        assert_eq!(bash("cd crates && ls"), Risk::Read);
    }

    #[test]
    fn verdict_follows_level_and_never_loosens_irreversible() {
        let edit = json!({});
        let (_, v) = verdict("Edit", &edit, Gate::None, Level::Ask);
        assert_eq!(v, Verdict::Ask);
        let (_, v) = verdict("Edit", &edit, Gate::None, Level::ActThenReport);
        assert_eq!(v, Verdict::AllowAndFlag);
        let (_, v) = verdict("Edit", &edit, Gate::None, Level::Autonomous);
        assert_eq!(v, Verdict::Allow);
        let (_, v) = verdict("Read", &edit, Gate::None, Level::Draft);
        assert_eq!(v, Verdict::Allow);
        let rm = json!({ "command": "rm -rf /" });
        for l in [
            Level::Draft,
            Level::Ask,
            Level::ActThenReport,
            Level::Autonomous,
        ] {
            assert_eq!(verdict("Bash", &rm, Gate::None, l).1, Verdict::AskEveryTime);
        }
        // A task floor tightens an otherwise free call.
        let (_, v) = verdict("Edit", &edit, Gate::ApproveBefore, Level::Autonomous);
        assert_eq!(v, Verdict::Ask);
    }
}
