import { api, type PastedImage, type WindowCapture } from "./api";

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

// ---- Pasted and captured images ----
//
// Each picture keeps its full-size source. What's sent is made from it: cropped
// if you cropped it, scaled so its longest side is the "max side" setting, and
// with numbered marks drawn on if those are on. Claude's cost for a picture
// goes by its pixels (about width x height / 750 tokens), so the smaller copy
// is usually far cheaper and still sharp enough to read.

/** What Claude takes; anything else is turned into a PNG. */
const READABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** Base64 cap for one image (the API's 5 MB, with room to spare). */
const MAX_B64 = 4.5 * 1024 * 1024;
/** The API turns away pictures with a side over this. */
const API_MAX_SIDE = 8000;
/** The API scales anything bigger than these down itself, so they bound the "was" figure too. */
const API_FIT_SIDE = 1568;
const API_FIT_PIXELS = 1_150_000;
const THUMB_SIDE = 160;
export const DEFAULT_MAX_SIDE = 1280;

/** A rectangle in the source picture's pixels. */
export type Rect = { x: number; y: number; w: number; h: number };

/** A numbered mark on a control in a captured window. */
export type Mark = { n: number; role: string; name: string; rect: Rect };

/** Text read from a picture on this computer. */
export type ReadText = {
  /** The text, in reading order. */
  body: string;
  /** "ocr" when read from the pixels, "window" when the app's own text. */
  source: "ocr" | "window";
  /** How much of the picture is text, 0-1 (share of its area under words). */
  coverage: number;
  words: number;
};

export type Attachment = PastedImage & {
  id: string;
  name: string;
  /** The full-size picture everything is made from. */
  source: { mediaType: string; data: string; w: number; h: number };
  /** The size of what's sent now. */
  w: number;
  h: number;
  crop?: Rect;
  /** Send the source (cropped, if cropped) instead of the smaller copy. */
  useOriginal: boolean;
  text?: ReadText;
  /** Send the read text without the picture. */
  textOnly: boolean;
  marks?: Mark[];
  showMarks: boolean;
  /** For a captured window: its title and program. */
  window?: { title: string; app: string };
};

/** Roughly what a picture of this size costs Claude, after the API's own scaling. */
export function tokensFor(w: number, h: number): number {
  if (!w || !h) return 0;
  const s = Math.min(1, API_FIT_SIDE / Math.max(w, h), Math.sqrt(API_FIT_PIXELS / (w * h)));
  return Math.ceil((Math.round(w * s) * Math.round(h * s)) / 750);
}

/** "≈ 790, was 2,750" for a picture's chip. */
export function costLabel(a: Attachment): { now: number; was: number } {
  const src = a.crop ?? { w: a.source.w, h: a.source.h };
  return { now: a.textOnly ? 0 : tokensFor(a.w, a.h), was: tokensFor(src.w, src.h) };
}

const dataOf = (url: string) => url.slice(url.indexOf(",") + 1);

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

const readAsDataUrl = (f: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });

async function bitmapOf(mediaType: string, data: string): Promise<ImageBitmap> {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type: mediaType }));
}

/** PNG keeps screenshots sharp; JPEG only when PNG would be over the size cap. */
function encode(c: HTMLCanvasElement): { mediaType: string; data: string } {
  let mediaType = "image/png";
  let data = dataOf(c.toDataURL("image/png"));
  for (let q = 0.9; data.length > MAX_B64 && q > 0.3; q -= 0.2) {
    mediaType = "image/jpeg";
    data = dataOf(c.toDataURL("image/jpeg", q));
  }
  if (data.length > MAX_B64) throw new Error("That image is too big to send.");
  return { mediaType, data };
}

/** Draw `marks` (in source pixels) onto a context that shows `area` at `scale`. */
function drawMarks(g: CanvasRenderingContext2D, marks: Mark[], area: Rect, scale: number) {
  const size = Math.max(12, Math.round(14 * Math.max(1, scale * 1.2)));
  g.font = `600 ${size}px system-ui, sans-serif`;
  g.textBaseline = "top";
  for (const m of marks) {
    const x = (m.rect.x - area.x) * scale;
    const y = (m.rect.y - area.y) * scale;
    const w = m.rect.w * scale;
    const h = m.rect.h * scale;
    if (x + w < 0 || y + h < 0 || x > area.w * scale || y > area.h * scale) continue;
    g.strokeStyle = "#e5484d";
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
    const label = String(m.n);
    const tw = g.measureText(label).width + 6;
    g.fillStyle = "#e5484d";
    g.fillRect(x, Math.max(0, y - size - 2), tw, size + 2);
    g.fillStyle = "#fff";
    g.fillText(label, x + 3, Math.max(0, y - size - 1));
  }
}

/**
 * Make what's sent from the source: crop, scale to `maxSide` (unless the
 * original is wanted), marks if shown. Also the chip's thumbnail.
 */
export async function render(a: Attachment, maxSide: number): Promise<Attachment> {
  const img = await bitmapOf(a.source.mediaType, a.source.data);
  try {
    const area = a.crop ?? { x: 0, y: 0, w: img.width, h: img.height };
    const limit = a.useOriginal ? API_MAX_SIDE : Math.max(256, maxSide);
    const scale = Math.min(1, limit / Math.max(area.w, area.h));
    const c = canvas(area.w * scale, area.h * scale);
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
    if (a.showMarks && a.marks?.length) drawMarks(g, a.marks, area, scale);
    // The untouched original goes as it came, when nothing was done to it.
    const untouched = a.useOriginal && !a.crop && !(a.showMarks && a.marks?.length) && scale === 1;
    const out =
      untouched && READABLE.has(a.source.mediaType) && a.source.data.length <= MAX_B64
        ? { mediaType: a.source.mediaType, data: a.source.data }
        : encode(c);
    const ts = Math.min(1, THUMB_SIDE / Math.max(c.width, c.height));
    const t = canvas(c.width * ts, c.height * ts);
    t.getContext("2d")!.drawImage(c, 0, 0, t.width, t.height);
    return { ...a, ...out, w: c.width, h: c.height, thumb: t.toDataURL("image/webp", 0.8) };
  } finally {
    img.close();
  }
}

/** A new picture from its full-size data, ready to send at `maxSide`. */
export async function attachment(
  source: { mediaType: string; data: string },
  name: string,
  maxSide: number,
  extra: Partial<Attachment> = {},
): Promise<Attachment> {
  const img = await bitmapOf(source.mediaType, source.data);
  const size = { w: img.width, h: img.height };
  img.close();
  let src = { ...source, ...size };
  if (!READABLE.has(src.mediaType) || Math.max(size.w, size.h) > API_MAX_SIDE) {
    // Keep a source Claude can take, even when the original is wanted.
    const b = await bitmapOf(source.mediaType, source.data);
    const s = Math.min(1, API_MAX_SIDE / Math.max(b.width, b.height));
    const c = canvas(b.width * s, b.height * s);
    c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height);
    b.close();
    src = { ...dataUrlParts(c.toDataURL("image/png")), w: c.width, h: c.height };
  }
  const a: Attachment = {
    id: crypto.randomUUID(),
    name,
    source: src,
    mediaType: src.mediaType,
    data: src.data,
    thumb: "",
    w: src.w,
    h: src.h,
    useOriginal: false,
    textOnly: false,
    showMarks: false,
    ...extra,
  };
  return render(a, maxSide);
}

function dataUrlParts(url: string): { mediaType: string; data: string } {
  return { mediaType: url.slice(5, url.indexOf(";")), data: dataOf(url) };
}

/** Read a pasted or dropped image file. */
export async function readImage(file: File, maxSide = DEFAULT_MAX_SIDE): Promise<Attachment> {
  const parts = dataUrlParts(await readAsDataUrl(file));
  return attachment({ mediaType: file.type || parts.mediaType, data: parts.data }, file.name || "Pasted image", maxSide);
}

/** Biggest side OCR is given; more is slower and reads no better. */
const OCR_SIDE = 2560;

/** Read the text in a picture with Windows' OCR. Null where there's none or no OCR. */
export async function readText(a: Attachment): Promise<ReadText | undefined> {
  const img = await bitmapOf(a.source.mediaType, a.source.data);
  try {
    const area = a.crop ?? { x: 0, y: 0, w: img.width, h: img.height };
    const s = Math.min(1, OCR_SIDE / Math.max(area.w, area.h));
    const c = canvas(area.w * s, area.h * s);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const t = await api.readImageText(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), c.width, c.height);
    return t ?? undefined;
  } finally {
    img.close();
  }
}

/** A captured window as a picture to send. */
export async function fromCapture(cap: WindowCapture, maxSide: number, opts: { textWhenEnough: boolean; marks: boolean }): Promise<Attachment> {
  const text = cap.text ?? undefined;
  return attachment({ mediaType: cap.mediaType, data: cap.data }, cap.title || cap.app || "Window", maxSide, {
    window: { title: cap.title, app: cap.app },
    text,
    textOnly: opts.textWhenEnough && textIsEnough(text),
    marks: cap.marks.length ? cap.marks : undefined,
    showMarks: opts.marks && cap.marks.length > 0,
  });
}

/**
 * The rule for sending only the text: the picture is mostly words, and there
 * are enough of them to stand on their own. A window's own text counts as
 * clean; OCR text needs more of the picture covered.
 */
export function textIsEnough(t: ReadText | undefined): boolean {
  if (!t || t.words < 15) return false;
  return t.source === "window" ? t.coverage >= 0.12 : t.coverage >= 0.2;
}

/**
 * The message text with each picture's read text (and marks key) after it,
 * labelled, so Claude knows where it came from.
 */
export function withPictureText(text: string, list: Attachment[]): string {
  const parts: string[] = [];
  list.forEach((a, i) => {
    const what = a.window ? `the "${a.window.title}" window (${a.window.app})` : a.name;
    const lines: string[] = [];
    if (a.text?.body.trim()) {
      const how = a.text.source === "window" ? "the window's own text" : "text read from the picture on this computer";
      const head = a.textOnly ? `Picture ${i + 1}, ${what}, sent as text only (${how}):` : `Picture ${i + 1}, ${what}, ${how}:`;
      lines.push(head, "```text", a.text.body.trim(), "```");
    }
    if (a.showMarks && a.marks?.length && !a.textOnly) {
      lines.push(`Numbered marks on picture ${i + 1}:`);
      for (const m of a.marks) lines.push(`${m.n}. ${m.role}${m.name ? ` "${m.name}"` : ""}`);
    }
    if (lines.length) parts.push(lines.join("\n"));
  });
  if (!parts.length) return text;
  return [text.trim(), ...parts].filter(Boolean).join("\n\n");
}

/** Images waiting to be sent, per session. Kept while the app runs; not saved with the draft. */
const waiting = new Map<string, Attachment[]>();
export const getImages = (taskId: string) => waiting.get(taskId) ?? [];
export const setImages = (taskId: string, list: Attachment[]) => (list.length ? waiting.set(taskId, list) : waiting.delete(taskId));
