import { api } from "./api";
import { getState } from "./state";

/**
 * Unsent text per session. Kept here while the app runs, so switching
 * sessions is instant, and saved with the session (after a short pause in
 * typing) so it's still there after a restart.
 */
const drafts = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function getDraft(taskId: string): string {
  return drafts.get(taskId) ?? getState().tasks[taskId]?.draft ?? "";
}

export function setDraft(taskId: string, text: string) {
  if (drafts.get(taskId) === text) return;
  drafts.set(taskId, text);
  const t = timers.get(taskId);
  if (t) clearTimeout(t);
  timers.set(
    taskId,
    setTimeout(() => flushDraft(taskId), text ? 600 : 0),
  );
}

/** Save now, e.g. when leaving the session. */
export function flushDraft(taskId: string) {
  const t = timers.get(taskId);
  if (t) clearTimeout(t);
  timers.delete(taskId);
  const text = drafts.get(taskId);
  if (text === undefined) return;
  void api.setDraft(taskId, text).catch(() => {});
}

window.addEventListener("beforeunload", () => {
  for (const id of [...timers.keys()]) flushDraft(id);
});
