import type { Task } from "./api";

export const PALETTE_SIZE = 8;

/** The CSS colour of a session: the main session is always the accent blue. */
export function sessionColor(t?: Pick<Task, "role" | "color"> | null): string {
  if (!t) return "var(--c-muted)";
  if (t.role === "main") return "var(--c-accent)";
  return `var(--s${(t.color ?? 0) % PALETTE_SIZE})`;
}

/** Style that sets `--sc` for `.bubble`, `.swatch` and `.tint`. */
export const scVar = (t?: Pick<Task, "role" | "color"> | null) => ({ ["--sc" as string]: sessionColor(t) });

/** Does a reply need the whole width: a table, code, a picture or a diagram? */
export function isRich(md: string): boolean {
  return /```|^\s*\|.*\|\s*$|!\[[^\]]*\]\(|<(table|svg|img)\b/m.test(md);
}

const PREVIEWABLE = /\.(html?|svg)$/i;
export const canPreview = (path: string) => PREVIEWABLE.test(path);

/** "/models/qwen2.5-coder-7b-instruct-q4_k_m.gguf" → "qwen2.5-coder-7b-instruct-q4_k_m". */
export function localModelName(id: string) {
  return id.split(/[\\/]/).pop()!.replace(/\.gguf$/i, "");
}

/** A reply split into what the app shows and the lines meant for it: a leading `react: 👍` and a trailing `learn: …`. */
export function parseReply(text: string, streaming = false): { body: string; react: string | null; learn: string | null } {
  let lines = text.split("\n");
  while (lines.length && !lines[0].trim()) lines = lines.slice(1);
  let react: string | null = null;
  const first = lines[0]?.trim() ?? "";
  if (first.startsWith("react:")) {
    react = first.slice(6).trim().slice(0, 8) || null;
    lines = lines.slice(1);
  } else if (streaming && lines.length === 1 && first && "react:".startsWith(first)) {
    // Still streaming the reaction line.
    return { body: "", react: null, learn: null };
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines = lines.slice(0, -1);
  let learn: string | null = null;
  const last = lines[lines.length - 1]?.trim() ?? "";
  if (last.startsWith("learn:")) {
    learn = last.slice(6).trim() || null;
    lines = lines.slice(0, -1);
  }
  return { body: lines.join("\n").trim(), react, learn };
}

/** The reactions you can put on a reply, and what each tells the session. */
export const REACTIONS = [
  { emoji: "👍", label: "Yes, go ahead", short: "Go ahead" },
  { emoji: "🙏", label: "Thanks (goes with your next message)", short: "Thanks" },
  { emoji: "👎", label: "Not this: try another way", short: "Not this" },
  { emoji: "❓", label: "Explain that more plainly", short: "Explain" },
] as const;
