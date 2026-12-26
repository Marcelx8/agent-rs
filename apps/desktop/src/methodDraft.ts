import type { Method } from "./api.ts";

/** A method half changed: kept as you work, so closing the window loses nothing. */
export interface Draft {
  method: Method;
  /** The id of the one it changes, or null for a new one. */
  was: string | null;
  graph: boolean;
}

const KEY = "agentrs.methodDraft";

export function keepDraft(d: Draft | null) {
  try {
    if (d) localStorage.setItem(KEY, JSON.stringify(d));
    else localStorage.removeItem(KEY);
  } catch {
    // Full or switched off: the editor works without it.
  }
}

export function readDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null") as Draft | null;
    const good = !!d && Array.isArray(d.method?.stages) && d.method.stages.length > 0 && d.method.stages.every((s) => typeof s?.id === "string" && Array.isArray(s.angles));
    return good ? d : null;
  } catch {
    return null;
  }
}
