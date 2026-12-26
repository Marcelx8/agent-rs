// How much a conversation sends with every step, and when it carries on in a
// fresh session.
import type { LogEntry, Settings, Task } from "./api";

export interface ContextUse {
  /** Tokens in the conversation after Claude's latest reply. */
  used: number;
  /** What the latest step sent. */
  sent: number;
  /** How much of that came from the cache, 0 to 1. */
  cached: number;
  window: number;
  compacted: boolean;
  share: number;
}

/** From the token counts on Claude's latest reply, or nothing before the first one. */
export function contextUse(entries: LogEntry[], model: string | null | undefined): ContextUse | null {
  let found: { used: number; sent: number; cached: number } | null = null;
  let window = /\[1m\]/i.test(model ?? "") ? 1_000_000 : 200_000;
  let compacted = false;
  let replied = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "init" && typeof e.model === "string" && /\[1m\]/i.test(e.model)) window = 1_000_000;
    if (found) continue;
    if (e.kind === "notice" && e.reset) return null; // a new conversation, no counts yet
    if (e.kind === "carry") {
      if (!e.back || !e.tokens) return null; // a fresh session, no counts yet
      found = { used: e.tokens, sent: e.tokens, cached: 0 };
      continue;
    }
    if (e.kind === "system" && e.subtype === "compact_boundary") {
      if (replied) return null; // replies since, but none carried counts
      compacted = true;
      found = { used: 0, sent: 0, cached: 0 };
      continue;
    }
    const top = e.kind === "assistant" && !e.parent;
    const u = top ? e.message?.usage : null;
    if (top && !u) replied = true;
    if (u) {
      const read = u.cache_read_input_tokens ?? 0;
      const sent = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + read;
      found = { sent, used: sent + (u.output_tokens ?? 0), cached: sent ? read / sent : 0 };
    }
  }
  if (!found) return null;
  // More than fits in the smaller window: it's the larger one.
  if (found.used > window) window = 1_000_000;
  return { ...found, window, compacted, share: Math.min(1, found.used / window) };
}

/** The sessions that can carry on: Claude's chats, except a method's own stages. */
export function canCarry(task: Task): boolean {
  return task.agent === "claude" && task.mode === "chat" && !task.run && task.role !== "quick";
}

/** Tokens at which this conversation counts as long. A new one always gets some
 * room above what it starts with, and so does one you went back to. */
export function longAt(task: Task, settings: Settings): number {
  return Math.max(settings.carryAt * 1000, task.carryAfter ?? 0);
}

/** Tokens at which this conversation carries on by itself, or null when it doesn't. */
export function carryLimit(task: Task, settings: Settings | null | undefined): number | null {
  return settings?.carry === "auto" && canCarry(task) ? longAt(task, settings) : null;
}

export function tokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}
