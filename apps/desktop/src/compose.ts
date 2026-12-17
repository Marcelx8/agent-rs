import type { PastedImage } from "./api";

// ---- Code in the message box: `inline` and ``` fenced blocks ----

const FENCE = /^\s*```/;

/** True when `caret` sits inside an open ``` block (after an odd number of fence lines). */
export function inFence(text: string, caret: number): boolean {
  const lines = text.slice(0, caret).split("\n");
  // The caret's own line doesn't count: typing on a fence line isn't "inside" yet.
  lines.pop();
  return lines.filter((l) => FENCE.test(l)).length % 2 === 1;
}

/** An edit to the box: the new text and where the caret goes. */
export type Edit = { text: string; caret: number };

/**
 * Enter in the box, when it means something for code. Returns null when Enter
 * should do what it normally does (send, or a plain new line).
 *
 * - On an opening ``` line (```, ```ts, ...) with the caret at its end: open the
 *   block, adding the closing ``` below unless one is already there.
 * - Inside a block: a new line, keeping the current line's indent.
 */
export function codeEnter(text: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const nl = text.indexOf("\n", start);
  const lineEnd = nl === -1 ? text.length : nl;
  const line = text.slice(lineStart, lineEnd);
  const inside = inFence(text, start);
  if (!inside && start === lineEnd && /^\s*```[\w+#.-]*\s*$/.test(line)) {
    const fences = text.split("\n").filter((l) => FENCE.test(l)).length;
    const indent = /^\s*/.exec(line)![0];
    // An odd count means this fence has no partner yet: close it.
    const close = fences % 2 === 1 ? `\n${indent}\`\`\`` : "";
    const next = text.slice(0, start) + "\n" + indent + close + text.slice(start);
    return { text: next, caret: start + 1 + indent.length };
  }
  // On the closing ``` line, Enter does what it usually does.
  if (inside && !FENCE.test(line)) {
    const indent = /^[ \t]*/.exec(text.slice(lineStart, start))![0];
    const next = text.slice(0, start) + "\n" + indent + text.slice(end);
    return { text: next, caret: start + 1 + indent.length };
  }
  return null;
}

/** Typing ` with text selected: `inline` for one line, a ``` block for several. */
export function wrapInCode(text: string, start: number, end: number): Edit | null {
  if (start === end) return null;
  const picked = text.slice(start, end);
  if (picked.includes("\n")) {
    const before = text.slice(0, start);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const body = picked.replace(/\n$/, "");
    const wrapped = `${lead}\`\`\`\n${body}\n\`\`\`\n`;
    return { text: before + wrapped + text.slice(end).replace(/^\n/, ""), caret: start + wrapped.length };
  }
  return { text: text.slice(0, start) + "`" + picked + "`" + text.slice(end), caret: end + 2 };
}

/** Tab inside a code block indents (two spaces) instead of leaving the box. */
export function codeTab(text: string, start: number, end: number, back: boolean): Edit | null {
  if (!inFence(text, start)) return null;
  if (back) {
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const n = /^ {1,2}/.exec(text.slice(lineStart))?.[0].length ?? 0;
    if (!n) return { text, caret: start };
    return { text: text.slice(0, lineStart) + text.slice(lineStart + n), caret: Math.max(lineStart, start - n) };
  }
  return { text: text.slice(0, start) + "  " + text.slice(end), caret: start + 2 };
}

/** A message split into plain text, `inline code` and ``` blocks, for showing it. */
export type Piece = { type: "text"; text: string } | { type: "code"; text: string } | { type: "block"; lang: string; code: string };

export function splitCode(message: string): Piece[] {
  const out: Piece[] = [];
  const plain: string[] = [];
  const flushPlain = () => {
    if (!plain.length) return;
    const t = plain.join("\n");
    plain.length = 0;
    // Inline `code`, never across lines.
    let last = 0;
    for (const m of t.matchAll(/`([^`\n]+)`/g)) {
      if (m.index! > last) out.push({ type: "text", text: t.slice(last, m.index) });
      out.push({ type: "code", text: m[1] });
      last = m.index! + m[0].length;
    }
    if (last < t.length) out.push({ type: "text", text: t.slice(last) });
  };
  const lines = message.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = /^\s*```([\w+#.-]*)/.exec(lines[i]);
    if (!open) {
      plain.push(lines[i]);
      continue;
    }
    flushPlain();
    const code: string[] = [];
    i++;
    while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
    out.push({ type: "block", lang: open[1].toLowerCase(), code: code.join("\n") });
    // Drop the line break that followed the closing fence.
    if (i + 1 < lines.length && lines[i + 1] === "") i++;
  }
  flushPlain();
  return out;
}

// ---- Pasted images ----

/** What Claude takes; anything else is turned into a PNG. */
const READABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** Base64 cap for one image (the API's 5 MB, with room to spare). */
const MAX_B64 = 4.5 * 1024 * 1024;
/** Longest side Claude gets any use from; bigger images are scaled down. */
const MAX_SIDE = 2000;
const THUMB_SIDE = 160;

export type Attachment = PastedImage & { id: string; name: string };

const dataOf = (url: string) => url.slice(url.indexOf(",") + 1);

function draw(img: ImageBitmap, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * scale));
  c.height = Math.max(1, Math.round(img.height * scale));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

const readAsDataUrl = (f: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });

/** Read a pasted or dropped image into what the message needs: Claude's copy and a thumbnail. */
export async function readImage(file: File): Promise<Attachment> {
  const img = await createImageBitmap(file);
  try {
    let mediaType = file.type;
    let data = "";
    const big = img.width > MAX_SIDE || img.height > MAX_SIDE;
    if (READABLE.has(mediaType) && !big) {
      data = dataOf(await readAsDataUrl(file));
    }
    if (!data || data.length > MAX_B64) {
      // Re-encode: PNG keeps screenshots sharp; fall back to JPEG if that's still too big.
      const c = draw(img, MAX_SIDE);
      mediaType = "image/png";
      data = dataOf(c.toDataURL("image/png"));
      for (let q = 0.9; data.length > MAX_B64 && q > 0.3; q -= 0.2) {
        mediaType = "image/jpeg";
        data = dataOf(c.toDataURL("image/jpeg", q));
      }
      if (data.length > MAX_B64) throw new Error("That image is too big to send.");
    }
    const thumb = draw(img, THUMB_SIDE).toDataURL("image/webp", 0.8);
    return { id: crypto.randomUUID(), name: file.name || "Pasted image", mediaType, data, thumb };
  } finally {
    img.close();
  }
}

/** Images waiting to be sent, per session. Kept while the app runs; not saved with the draft. */
const waiting = new Map<string, Attachment[]>();
export const getImages = (taskId: string) => waiting.get(taskId) ?? [];
export const setImages = (taskId: string, list: Attachment[]) => (list.length ? waiting.set(taskId, list) : waiting.delete(taskId));
