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

/** "/models/qwen2.5-coder-7b-instruct-q4_k_m.gguf" → "qwen2.5-coder-7b-instruct-q4_k_m". */
export function localModelName(id: string) {
  return id.split(/[\\/]/).pop()!.replace(/\.gguf$/i, "");
}

export interface Reply {
  body: string;
  react: string | null;
  learn: string | null;
  /** Files (or local addresses) the reply points at with `show: …` lines. */
  show: string[];
}

/** At most this many things under one reply. */
const SHOWS = 4;
const TAIL = ["show:", "learn:"];

/** A reply split into what the app shows and the lines meant for it: a leading `react: 👍`, and `show: …` and `learn: …` lines at the end. */
export function parseReply(text: string, streaming = false): Reply {
  let lines = text.split("\n");
  while (lines.length && !lines[0].trim()) lines = lines.slice(1);
  let react: string | null = null;
  const first = lines[0]?.trim() ?? "";
  if (first.startsWith("react:")) {
    react = first.slice(6).trim().slice(0, 8) || null;
    lines = lines.slice(1);
  } else if (streaming && lines.length === 1 && first && "react:".startsWith(first)) {
    // Still streaming the reaction line.
    return { body: "", react: null, learn: null, show: [] };
  }
  let learn: string | null = null;
  const show: string[] = [];
  for (;;) {
    const last = lines[lines.length - 1]?.trim();
    if (last === undefined) break;
    if (last.startsWith("learn:")) learn ??= last.slice(6).trim() || null;
    else if (last.startsWith("show:")) {
      const what = last.slice(5).trim().replace(/^[`"'<]+|[`"'>]+$/g, "").trim();
      if (what && !show.includes(what)) show.unshift(what);
    } else if (last && !(streaming && lines.length > 1 && TAIL.some((t) => t.startsWith(last)))) break;
    lines = lines.slice(0, -1);
  }
  return { body: lines.join("\n").trim(), react, learn, show: show.slice(0, SHOWS) };
}

/** What to read aloud from a piece of a reply still being written: not its
 *  marker lines (a reaction, files to show, a note learned). */
export function speakable(chunk: string): string {
  return chunk
    .split("\n")
    .filter((l) => !/^\s*(react|learn|show):/.test(l))
    .join("\n");
}

/** The reactions you can put on a reply, and what each tells the session. */
export const REACTIONS = [
  { emoji: "👍", label: "Yes, go ahead", short: "Go ahead" },
  { emoji: "🙏", label: "Thanks (goes with your next message)", short: "Thanks" },
  { emoji: "👎", label: "Not this: try another way", short: "Not this" },
  { emoji: "❓", label: "Explain that more plainly", short: "Explain" },
] as const;
