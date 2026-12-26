import { useEffect, useState, type ReactNode } from "react";
import {
  Bot,
  FilePen,
  FileSearch,
  FileText,
  Globe,
  Hash,
  ListChecks,
  Map as MapIcon,
  Sparkles,
  Timer,
  Network,
  Plug,
  Search,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { BRANDS } from "./brands";
import { APP } from "./name";

/** What a tool call talks to, for its icon and colour. */
export interface Service {
  key: string;
  label: string;
  /** CSS colour; brand colours too dark for a dark panel use the text colour. */
  color: string;
  icon: ReactNode;
}

// The drawings are the largest text in the app, so they come in after start-up.
let marks: Record<string, string> | null = null;
let coming: Promise<void> | null = null;

function Mark({ of }: { of: string }) {
  const [, here] = useState(marks !== null);
  useEffect(() => {
    if (marks) return here(true);
    let gone = false;
    coming ??= import("./brandMarks").then((m) => void (marks = m.MARKS));
    void coming.then(() => !gone && here(true));
    return () => void (gone = true);
  }, []);
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      {marks && <path d={marks[of]} />}
    </svg>
  );
}

function brand(key: string, label?: string): Service {
  const b = BRANDS[key];
  return {
    key,
    label: label ?? b.title,
    color: b.dark ? "var(--c-text)" : b.hex,
    icon: <Mark of={key} />,
  };
}

const plain = (key: string, label: string, icon: ReactNode, color = "var(--c-muted)"): Service => ({ key, label, color, icon });

// MCP server names, as people usually name them, to a brand.
const SERVERS: [RegExp, () => Service][] = [
  [/github/i, () => brand("github")],
  [/gitlab/i, () => brand("gitlab")],
  [/notion/i, () => brand("notion")],
  // Slack's mark isn't in simple-icons; its aubergine-pink with a hash.
  [/slack/i, () => plain("slack", "Slack", <Hash />, "#E01E5A")],
  [/linear/i, () => brand("linear")],
  [/jira/i, () => brand("jira")],
  [/atlassian|confluence|rovo/i, () => brand("atlassian")],
  [/figma/i, () => brand("figma")],
  [/vercel/i, () => brand("vercel")],
  [/supabase/i, () => brand("supabase")],
  [/sentry/i, () => brand("sentry")],
  [/stripe/i, () => brand("stripe")],
  [/gmail|mail/i, () => brand("gmail")],
  [/drive/i, () => brand("drive", "Google Drive")],
  [/calendar/i, () => brand("calendar", "Google Calendar")],
  [/airtable/i, () => brand("airtable")],
  [/miro/i, () => brand("miro")],
  [/hugging/i, () => brand("huggingface")],
  [/hubspot/i, () => brand("hubspot")],
  [/trello/i, () => brand("trello")],
  [/asana/i, () => brand("asana")],
  [/discord/i, () => brand("discord")],
  [/cloudflare/i, () => brand("cloudflare")],
  [/postgres|neon/i, () => brand("postgres")],
  [/docker/i, () => brand("docker")],
  [/terraform/i, () => brand("terraform")],
  [/mermaid/i, () => brand("mermaid")],
];

// The first word of a shell command, to a brand.
const COMMANDS: Record<string, string> = {
  gh: "github",
  git: "git",
  glab: "gitlab",
  npm: "npm",
  npx: "npm",
  pnpm: "pnpm",
  yarn: "yarn",
  bun: "bun",
  bunx: "bun",
  node: "node",
  deno: "deno",
  cargo: "rust",
  rustc: "rust",
  rustup: "rust",
  python: "python",
  python3: "python",
  pip: "python",
  pip3: "python",
  uv: "python",
  docker: "docker",
  "docker-compose": "docker",
  vercel: "vercel",
  supabase: "supabase",
  wrangler: "cloudflare",
  psql: "postgres",
  terraform: "terraform",
  gcloud: "gcloud",
  stripe: "stripe",
  ollama: "ollama",
};

function firstWord(cmd: string): string {
  // Skip `cd x &&`, env assignments and sudo.
  const parts = cmd.split(/&&|\|\||;|\|/).map((p) => p.trim());
  for (const p of parts) {
    const words = p.split(/\s+/).filter((w) => !/^\w+=/.test(w) && w !== "sudo");
    const w = (words[0] ?? "").replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
    if (w && w !== "cd") return w;
  }
  return "";
}

/** The service behind a tool call. */
export function serviceFor(tool: string, input: Record<string, any> | undefined): Service {
  if (tool.startsWith("mcp__agentrs__")) return plain("agentrs", APP, <Network />, "var(--c-accent)");
  if (tool.startsWith("mcp__")) {
    const server = tool.split("__")[1] ?? "";
    for (const [re, make] of SERVERS) if (re.test(server)) return make();
    return plain("mcp", server, <Plug />);
  }
  switch (tool) {
    case "Bash":
    case "PowerShell": {
      const b = COMMANDS[firstWord(String(input?.command ?? ""))];
      return b ? brand(b) : plain("shell", "Shell", <SquareTerminal />);
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit":
      return plain("edit", "Files", <FilePen />);
    case "Read":
      return plain("read", "Files", <FileText />);
    case "Glob":
    case "Grep":
      return plain("search", "Search", <FileSearch />);
    case "WebFetch":
      return plain("web", "Web", <Globe />);
    case "WebSearch":
      return plain("websearch", "Web search", <Search />);
    case "Task":
    case "Agent":
      return plain("agent", "Subagent", <Bot />);
    case "TodoWrite":
      return plain("todo", "To-dos", <ListChecks />);
    case "BashOutput":
    case "KillShell":
    case "KillBash":
    case "TaskOutput":
    case "TaskStop":
      return plain("background", "Background work", <Timer />);
    case "ExitPlanMode":
    case "EnterPlanMode":
      return plain("plan", "Plan", <MapIcon />, "var(--c-accent)");
    case "Skill":
    case "SlashCommand":
      return plain("skill", "Skill", <Sparkles />);
    default:
      return plain("tool", tool, <Wrench />);
  }
}

/** A small round tile with the service's mark in its colour. */
export function ServiceIcon({ service, size = 22 }: { service: Service; size?: number }) {
  return (
    <span
      className="inline-grid place-items-center shrink-0 rounded-[7px] [&_svg]:size-[60%]"
      style={{
        width: size,
        height: size,
        color: service.color,
        background: `color-mix(in srgb, ${service.color} 14%, transparent)`,
      }}
      title={service.label}
      aria-hidden
    >
      {service.icon}
    </span>
  );
}
