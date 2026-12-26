// The checklist of a longer screen task, in words for the pill and the orb.
// The planner keeps the list in the backend (checklist.rs).

export interface Part {
  text: string;
  state: "todo" | "done" | "blocked";
  /** Why it's blocked. */
  why: string;
}

/** Where the list is: the part being worked on, and the step it's at. */
export function progress(parts: Part[], line?: string): string {
  const at = parts.findIndex((p) => p.state === "todo");
  if (at < 0) return "Finishing up…";
  return `${at + 1} of ${parts.length}: ${parts[at].text}${line ? ` · ${line}` : ""}`;
}

/** The orb's line when the list changed. Null: nothing new, or it's all
 *  settled and the task's own last words follow. */
export function afterPart(before: Part[], now: Part[]): string | null {
  const left = now.filter((p) => p.state === "todo");
  if (!left.length) return null;
  if (!before.length) return `${now.length} parts. First: ${left[0].text}.`;
  const p = now.find((p) => p.state !== "todo" && before.find((b) => b.text === p.text)?.state === "todo");
  if (!p) return null;
  const how = p.state === "done" ? "done" : `blocked${p.why ? `, ${p.why}` : ""}`;
  return `${p.text}: ${how}. ${left.length} ${left.length === 1 ? "part" : "parts"} left.`;
}
