import type { Live, Task } from "./api";
import { ago, folderName, took } from "./format";

export const BUSY = ["running", "waiting", "starting"];

/** One line on where a session stands and for how long, for the lists. */
export function sessionLine(t: Task, l: Live | undefined, now: number): string {
  const state = l?.state ?? "idle";
  const forHow = l?.since && now ? took(now - l.since) : "";
  if (l?.authError) return "Sign in again to carry on";
  if (state === "waiting") {
    const n = l?.pending.length ?? 0;
    return `Waiting on you${n > 1 ? ` (${n})` : ""}${forHow ? ` for ${forHow}` : ""}`;
  }
  if (l?.noting) return "Writing its notes, to carry on fresh";
  if (state === "starting") return "Starting";
  if (state === "running") {
    if (t.mode === "terminal") return `Terminal open, ${t.model ?? "default model"}`;
    // A step's own time reads truer than the whole turn's ("Running npm test, 12s").
    const step = l?.activity && l.stepSince && now ? took(now - l.stepSince) : forHow;
    const doing = l?.activity || "Working";
    return step ? `${doing}, ${step}` : doing;
  }
  if (state === "error") return `Stopped with an error, ${ago(l?.since || t.updatedAt)}`;
  if (state === "stopped") return `Ended, ${ago(l?.since || t.updatedAt)}`;
  return `${t.lastResult ? "Replied" : "Opened"} ${ago(t.updatedAt)}, ${folderName(t.cwd)}`;
}
