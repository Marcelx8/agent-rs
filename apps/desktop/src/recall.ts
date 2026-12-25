/**
 * Up in the message box brings back what you sent in this chat, like a
 * terminal. No React and no DOM, so scripts/recall.test.mjs can check it.
 */

/** Text agent-rs adds under a message for its pictures (`withPictureText`). */
const PICTURE_TEXT = /(?:^|\n\n)(?:Picture \d+, [^\n]*:\n```text\n|Numbered marks on picture \d+:\n)[\s\S]*$/;

/** What you sent, oldest first: not other sessions' briefs, and no repeats in a row. */
export function sentPrompts(log: { kind: string; text?: unknown; from?: unknown }[]): string[] {
  const out: string[] = [];
  for (const e of log) {
    if (e.kind !== "prompt" || e.from || typeof e.text !== "string") continue;
    const text = e.text.replace(PICTURE_TEXT, "").trim();
    if (text && text !== out[out.length - 1]) out.push(text);
  }
  return out;
}

/** Going through sent prompts: the list as it was at the first Up, where you are, and what you'd typed. */
export interface Recall {
  list: string[];
  at: number;
  draft: string;
}

/**
 * One Up (-1) or Down (1) with the cursor at the front of the box. Null means
 * the key does what it always does. `now` is null once Down is back at your
 * own text.
 */
export function step(
  now: Recall | null,
  by: -1 | 1,
  text: string,
  prompts: () => string[],
): { now: Recall | null; text: string } | null {
  // A recalled prompt you changed is your own text again.
  const r = now && now.list[now.at] === text ? now : null;
  if (!r) {
    if (by > 0) return null;
    const list = prompts();
    let at = list.length - 1;
    if (list[at] === text) at--;
    return at < 0 ? null : { now: { list, at, draft: text }, text: list[at] };
  }
  const at = r.at + by;
  if (at < 0) return null;
  if (at >= r.list.length) return { now: null, text: r.draft };
  return { now: { ...r, at }, text: r.list[at] };
}
