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
