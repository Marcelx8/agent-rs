/**
 * What the message box does with what you type: code blocks, "/" commands,
 * pasting, speech, and what's left after a send. No React and no DOM, so
 * scripts/typing.test.mjs can check it.
 */

export const FENCE = /^\s*```/;

/** Where the line that holds `at` begins. */
const lineStart = (text: string, at: number) => (at > 0 ? text.lastIndexOf("\n", at - 1) + 1 : 0);

/** True when `caret` sits inside an open ``` block (after an odd number of fence lines). */
export function inFence(text: string, caret: number): boolean {
  const lines = text.slice(0, caret).split("\n");
  // The caret's own line doesn't count: typing on a fence line isn't "inside" yet.
  lines.pop();
  return lines.filter((l) => FENCE.test(l)).length % 2 === 1;
}

/** An edit to the box: the new text and where the caret goes, or what stays selected from `from` to it. */
export type Edit = { text: string; caret: number; from?: number };

/**
 * Enter in the box, when it means something for code. Returns null when Enter
 * should do what it normally does (send, or a plain new line).
 *
 * - On an opening ``` line (```, ```ts, ...) with the caret at its end: open the
 *   block, adding the closing ``` below unless one is already there.
 * - Inside a block: a new line, keeping the current line's indent. Selected
 *   text gives way to it, as it does anywhere else.
 */
export function codeEnter(text: string, start: number, end: number): Edit | null {
  const at = lineStart(text, start);
  const nl = text.indexOf("\n", start);
  const lineEnd = nl === -1 ? text.length : nl;
  const line = text.slice(at, lineEnd);
  const inside = inFence(text, start);
  if (!inside && start === end && start === lineEnd && /^\s*```[\w+#.-]*\s*$/.test(line)) {
    const fences = text.split("\n").filter((l) => FENCE.test(l)).length;
    const indent = /^\s*/.exec(line)![0];
    // An odd count means this fence has no partner yet: close it.
    const close = fences % 2 === 1 ? `\n${indent}\`\`\`` : "";
    const next = text.slice(0, start) + "\n" + indent + close + text.slice(start);
    return { text: next, caret: start + 1 + indent.length };
  }
  // On the closing ``` line, Enter does what it usually does.
  if (inside && !FENCE.test(line)) {
    const indent = /^[ \t]*/.exec(text.slice(at, start))![0];
    const next = text.slice(0, start) + "\n" + indent + text.slice(end);
    return { text: next, caret: start + 1 + indent.length };
  }
  return null;
}

/** Typing ` with text selected: `inline` for one line, a ``` block for several. In a block it's only ever a pair of `. */
export function wrapInCode(text: string, start: number, end: number): Edit | null {
  if (start === end) return null;
  const picked = text.slice(start, end);
  if (picked.includes("\n") && !inFence(text, start)) {
    const before = text.slice(0, start);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const body = picked.replace(/\n$/, "");
    const wrapped = `${lead}\`\`\`\n${body}\n\`\`\`\n`;
    return { text: before + wrapped + text.slice(end).replace(/^\n/, ""), caret: start + wrapped.length };
  }
  return { text: text.slice(0, start) + "`" + picked + "`" + text.slice(end), caret: end + 2 };
}

/**
 * Tab inside a code block indents (two spaces) instead of leaving the box, and
 * Shift+Tab takes that away. Over several lines it moves every one of them and
 * keeps them selected.
 */
export function codeTab(text: string, start: number, end: number, back: boolean): Edit | null {
  if (!inFence(text, start)) return null;
  const many = text.slice(start, end).includes("\n");
  if (!back && !many) return { text: text.slice(0, start) + "  " + text.slice(end), caret: start + 2 };
  const top = lineStart(text, start);
  // A selection that ends at the front of a line doesn't take that line along.
  const last = many && text[end - 1] === "\n" ? end - 1 : end;
  const nl = text.indexOf("\n", last);
  const bottom = nl === -1 ? text.length : nl;
  let at = top;
  let [from, caret] = [start, end];
  const lines = text.slice(top, bottom).split("\n").map((line) => {
    const by = back ? -/^ {0,2}/.exec(line)![0].length : line ? 2 : 0;
    // What's before the line's own text moves with it, but never onto the line above.
    const shift = (p: number) => (p < at ? 0 : by < 0 ? -Math.min(-by, p - at) : by);
    const [f, c] = [shift(start), shift(end)];
    from += f;
    caret += c;
    at += line.length + 1;
    return by < 0 ? line.slice(-by) : " ".repeat(by) + line;
  });
  const next = text.slice(0, top) + lines.join("\n") + text.slice(bottom);
  return start === end ? { text: next, caret } : { text: next, caret, from };
}

/** The one splice that turns `was` into `now`, so an edit can go in as typing does and Ctrl+Z can take it back. */
export function splice(was: string, now: string): { from: number; to: number; put: string } {
  let from = 0;
  while (from < was.length && from < now.length && was[from] === now[from]) from++;
  let back = 0;
  while (back < was.length - from && back < now.length - from && was[was.length - 1 - back] === now[now.length - 1 - back]) back++;
  return { from, to: was.length - back, put: now.slice(from, now.length - back) };
}

/** Speech goes in where the cursor is, or over what's selected, with a space either side as needed. */
export function speakInto(text: string, sel: readonly [number, number] | null, spoken: string): Edit {
  const at = Math.min(sel?.[0] ?? text.length, text.length);
  const end = Math.max(at, Math.min(sel?.[1] ?? text.length, text.length));
  const before = text.slice(0, at);
  const after = text.slice(end);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const tail = after && !/^\s/.test(after) ? " " : "";
  const upTo = before + lead + spoken;
  return { text: upTo + tail + after, caret: upTo.length };
}

/**
 * Whether a key sends: Ctrl+Enter (Cmd+Enter on a Mac) always, plain Enter
 * unless that's turned off. Shift+Enter is always a new line, and an Enter
 * that finishes a character (IME) is the keyboard's own.
 */
export function sends(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; nativeEvent: { isComposing: boolean } },
  withEnter: boolean,
): boolean {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return false;
  return e.ctrlKey || e.metaKey || (withEnter && !e.shiftKey && !e.altKey);
}

/** What stays in the box once `sent` has gone: whatever you typed on while it was going. */
export function leftAfter(sent: string, now: string): string {
  return now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now;
}

/** A command the app handles itself, or null. The name has to end there: /clear-cache is somebody else's. */
export function localCommand(raw: string): { name: "model" | "login" | "clear"; arg: string } | null {
  const m = /^\/(model|login|clear)(?:\s+([\s\S]*))?$/.exec(raw.trim());
  return m && { name: m[1] as "model" | "login" | "clear", arg: (m[2] ?? "").trim() };
}

/** Commands that fit what's typed after "/": the exact name first, then names that start with it, then the rest. */
export function matching<T extends { name: string }>(all: T[], query: string): T[] {
  const q = query.toLowerCase();
  const rank = (name: string) => (name === q ? 0 : name.startsWith(q) ? 1 : 2);
  return all
    .filter((c) => c.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a.name.toLowerCase()) - rank(b.name.toLowerCase()));
}

/**
 * Whether a paste that holds both words and a picture should go in as words.
 * Excel and Word put a picture of the cells or the text beside it. A copied
 * picture file or web picture brings only its own name or address.
 */
export function pasteIsText(plain: string, fileNames: string[]): boolean {
  const t = plain.trim();
  if (!t) return false;
  if (t.includes("\n")) return !t.split(/\r?\n/).every((l) => isNameOf(l.trim(), fileNames));
  return !isNameOf(t, fileNames);
}

const isNameOf = (line: string, fileNames: string[]) =>
  /^(?:https?|file|blob|data):\S+$/i.test(line) || fileNames.includes(line.split(/[\\/]/).pop()!);
