import type { Level, Risk, Task } from "./api";

export const LEVELS: { value: Level; label: string; hint: string }[] = [
  { value: "draft", label: "Ask for every change", hint: "Every edit and command waits for you." },
  { value: "ask", label: "Ask before changes", hint: "Reads run; edits and commands wait for you. You can allow a tool for the rest of the task." },
  { value: "act_then_report", label: "Act, then flag", hint: "Edits and commands run and are marked for review." },
  { value: "autonomous", label: "Act freely", hint: "Runs on its own. Deleting, force-pushing and similar still wait for you." },
];

export const levelLabel = (l: Level) => LEVELS.find((x) => x.value === l)?.label ?? l;

export const RISK_LABEL: Record<Risk, string> = {
  read: "Reads only",
  reversible: "Changes local files",
  external: "Reaches outside this machine",
  irreversible: "Can't be undone",
};

/** One line that says what a tool call will do. */
export function toolSummary(tool: string, input: Record<string, any>): string {
  const i = input ?? {};
  switch (tool) {
    case "Bash":
    case "PowerShell":
      return i.command ?? "";
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "Read":
    case "NotebookEdit":
      return i.file_path ?? i.notebook_path ?? "";
    case "Glob":
    case "Grep":
      return [i.pattern, i.path].filter(Boolean).join(" in ");
    case "WebFetch":
      return i.url ?? "";
    case "WebSearch":
      return i.query ?? "";
    case "Task":
    case "Agent":
      return i.description ?? i.prompt ?? "";
    case "mcp__agentrs__start_session":
      return [i.folder, i.brief].filter(Boolean).join(": ");
    case "mcp__agentrs__send_to_session":
      return i.message ?? "";
    case "TodoWrite":
      return `${(i.todos ?? []).length} items`;
    case "BashOutput":
    case "TaskOutput":
      return i.bash_id ?? i.shell_id ?? i.task_id ?? "";
    case "KillShell":
    case "KillBash":
    case "TaskStop":
      return i.shell_id ?? i.bash_id ?? i.task_id ?? "";
    case "Skill":
      return i.skill ?? i.command ?? "";
    case "SlashCommand":
      return i.command ?? "";
    case "ExitPlanMode":
      return "Plan ready for review";
    default: {
      const first = Object.values(i).find((v) => typeof v === "string");
      return typeof first === "string" ? first : "";
    }
  }
}

const OWN_TOOLS: Record<string, string> = {
  list_sessions: "Looked at sessions",
  start_session: "Started a session",
  send_to_session: "Sent to a session",
  read_session: "Read a session",
  stop_session: "Interrupted a session",
  local_model_status: "Checked the local model",
};

const BUILTIN: Record<string, string> = {
  BashOutput: "Checked a background command",
  TaskOutput: "Checked a background task",
  KillShell: "Stopped a background command",
  KillBash: "Stopped a background command",
  TaskStop: "Stopped a background task",
  ExitPlanMode: "Plan",
  EnterPlanMode: "Plan mode",
  TodoWrite: "To-dos",
  WebFetch: "Fetched a page",
  WebSearch: "Searched the web",
  MultiEdit: "Edit",
};

export function toolTitle(tool: string): string {
  if (tool.startsWith("mcp__agentrs__")) return OWN_TOOLS[tool.slice(14)] ?? tool.slice(14);
  if (tool.startsWith("mcp__")) {
    const [, server, name] = tool.split("__");
    return `${name ?? tool} (${server})`;
  }
  return BUILTIN[tool] ?? tool;
}

export function folderName(p: string): string {
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function backendLabel(t: Pick<Task, "backend">): string {
  return t.backend.kind === "wsl" ? `WSL${t.backend.distro ? ` (${t.backend.distro})` : ""}` : "Native";
}

export function money(usd: number): string {
  if (!usd) return "";
  return usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;
}

export function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
