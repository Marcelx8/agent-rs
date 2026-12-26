// What each session's Design tab has open: the system, the theme, and the
// changes made to it so far. Kept outside the tab, so it's still there after
// the app's theme changes or another tab is opened. Nothing here writes to a
// project.
import { useSyncExternalStore } from "react";
import tailwind from "tailwindcss/theme.css?raw";
import { api, type DesignFiles, type Task } from "../api";
import type { DesignAsk } from "../state";
import { parseColor, toHex } from "./color.ts";
import { alike, bake, carry, changesOf, digest } from "./out.ts";
import { readPicture, readSystem, type Raw, type Theme } from "./read.ts";
import { baseOf, look, type Edits, type Token, type View } from "./view.ts";
import { APP } from "../name";

export type Source =
  | { kind: "folder"; path?: string }
  | { kind: "page"; url: string }
  | { kind: "file"; name: string }
  | { kind: "picture"; name: string; blob: Blob }
  | { kind: "kept"; id: string };

export interface Sheet {
  source: Source | null;
  raw: Raw | null;
  /** Apps and packages in the folder that can be read on their own. */
  places: string[];
  /** The folder was too big to read all of it. */
  cut: boolean;
  theme: string;
  edits: Edits;
  past: Edits[];
  future: Edits[];
  busy: boolean;
  error: string | null;
  /** The value being changed: its kind and key. */
  pick: string | null;
  /** The page a voice command or a session wants read. The user presses Read. */
  address: string;
  /** Good news, for a moment. */
  said: string | null;
}

const EMPTY: Sheet = { source: null, raw: null, places: [], cut: false, theme: "", edits: {}, past: [], future: [], busy: false, error: null, pick: null, address: "", said: null };
const sheets = new Map<string, Sheet>();
const subs = new Set<() => void>();
export const sheetOf = (task: string): Sheet => sheets.get(task) ?? EMPTY;
export function put(task: string, part: Partial<Sheet>) {
  sheets.set(task, { ...sheetOf(task), ...part });
  subs.forEach((f) => f());
}
export const useSheet = (task: string) =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => subs.delete(cb)),
    () => sheetOf(task),
  );

export const themeOf = (s: Sheet): Theme => s.raw!.themes.find((t) => t.id === s.theme) ?? s.raw!.themes[0];
export const idOf = (t: Token) => `${t.kind} ${t.key}`;

const last = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
const files = (got: DesignFiles, from: string) => {
  const raw = readSystem(got.files, got.name, from, tailwind);
  const read = raw.decls.some((d) => d.file) || Object.keys(raw.uses).length;
  const titled = from === "a web page" && /<title[^>]*>([^<]{2,120})/i.exec(got.files[0]?.text ?? "")?.[1].split(/\s+[|\u2013\u2014:-]\s+/)[0].trim();
  if (titled && titled.length < 40 && !/&/.test(titled)) raw.name = titled;
  if (!read) throw new Error(from === "a web page" ? "That page has no styles that can be read. It may build itself with scripts: run it as a dev server, or give the session a picture of it." : "No colors, fonts or styles were found there.");
  return raw;
};

// Only the newest reading counts, however long an earlier one takes.
const turn = new Map<string, number>();
const next = (task: string) => (turn.set(task, (turn.get(task) ?? 0) + 1), turn.get(task)!);

function show(task: string, source: Source, raw: Raw, more: Partial<Sheet> = {}) {
  const dark = document.documentElement.dataset.theme !== "light";
  const theme = raw.themes.find((t) => t.mode === (dark ? "dark" : "light")) ?? raw.themes[0];
  put(task, { source, raw, theme: theme.id, edits: {}, past: [], future: [], busy: false, error: null, pick: null, address: "", places: [], cut: false, ...more });
}

/** Read a design system from one of the places it can come from. */
export async function open(task: string, source: Source, given?: File): Promise<void> {
  const mine = next(task);
  put(task, { busy: true, error: null, said: null });
  try {
    let raw: Raw;
    let more: Partial<Sheet> = {};
    if (source.kind === "folder") {
      const got = await api.designRead(task, source.path);
      raw = files(got, source.path || "this project");
      const was = sheetOf(task);
      // Reading one app of a project keeps the way back to the others.
      more = { cut: got.cut, places: source.path && was.source?.kind === "folder" ? was.places : got.places };
    } else if (source.kind === "page") raw = files(await api.designPage(source.url), "a web page");
    else if (source.kind === "kept") {
      raw = (await api.designOpen(source.id)) as Raw;
      if (!Array.isArray(raw?.decls) || !raw.themes?.length) throw new Error(`This one was kept by another version of ${APP} and can't be opened. Delete it and keep it again.`);
    }
    else if (source.kind === "picture") raw = readPicture(await pixels(source.blob), last(source.name).replace(/\.\w+$/, ""));
    else {
      if (!given) return;
      raw = files({ name: given.name.replace(/\.(?:tokens|resolver)?\.?\w+$/, "") || given.name, files: [{ path: given.name, text: await given.text() }], places: [], cut: false }, given.name);
    }
    if (turn.get(task) === mine) show(task, source, raw, more);
  } catch (e) {
    if (turn.get(task) === mine) put(task, { busy: false, error: String((e as Error)?.message ?? e) });
  }
}

/** Read the project again after a session worked in it. Changes that are in the files by now drop off. */
export async function reread(task: string) {
  const { source, raw } = sheetOf(task);
  if (source?.kind !== "folder" || !raw) return;
  const mine = next(task);
  try {
    const got = await api.designRead(task, source.path);
    const now = files(got, raw.from);
    const s = sheetOf(task);
    if (turn.get(task) !== mine || s.raw !== raw) return;
    const same = now.decls.length === raw.decls.length && now.decls.every((d, i) => d.id === raw.decls[i].id && d.value === raw.decls[i].value);
    const move = (e: Edits) => (same ? e : carry(raw, now, e));
    put(task, { raw: now, edits: move(s.edits), past: same ? s.past : s.past.map(move), future: same ? s.future : [] });
  } catch {
    /* what's shown is still how it last was */
  }
}

async function pixels(blob: Blob): Promise<Uint8ClampedArray> {
  const pic = await createImageBitmap(blob).catch(() => {
    throw new Error("That picture can't be opened.");
  });
  const by = Math.min(1, 320 / Math.max(pic.width, pic.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(pic.width * by));
  c.height = Math.max(1, Math.round(pic.height * by));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false; // smoothing makes colors that aren't in the picture
  g.drawImage(pic, 0, 0, c.width, c.height);
  pic.close();
  return g.getImageData(0, 0, c.width, c.height).data;
}

// ---- Changes ----

const drag = { key: "", at: 0 };
/** Change values. A drag, or typing in one box, is one step to undo: `one` names it. */
export function change(task: string, values: Edits, one = "") {
  const s = sheetOf(task);
  if (!s.raw) return;
  const edits = { ...s.edits };
  for (const [id, v] of Object.entries(values)) {
    const was = s.raw.decls.find((d) => d.id === id)?.value;
    if (was == null) continue;
    if (alike(was, v)) delete edits[id];
    else edits[id] = v;
  }
  const now = Date.now();
  const same = !!one && drag.key === `${task} ${one}` && now - drag.at < 1200;
  Object.assign(drag, { key: `${task} ${one}`, at: now });
  put(task, { edits, past: same ? s.past : [...s.past, s.edits].slice(-200), future: [], said: null });
}
export function undo(task: string) {
  const s = sheetOf(task);
  drag.key = "";
  if (s.past.length) put(task, { edits: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.edits, ...s.future], said: null });
}
export function redo(task: string) {
  const s = sheetOf(task);
  drag.key = "";
  if (s.future.length) put(task, { edits: s.future[0], past: [...s.past, s.edits], future: s.future.slice(1), said: null });
}
/** Back to how it was read. It can be undone too. */
export function discard(task: string) {
  const s = sheetOf(task);
  drag.key = "";
  put(task, { edits: {}, past: [...s.past, s.edits], future: [], said: null, error: null });
}

/** Keep it in the app under a name, with the changes in it. */
export async function keep(task: string, name: string) {
  const s = sheetOf(task);
  if (!s.raw) return;
  const raw = { ...bake(s.raw, s.edits), name };
  const v = look(raw, themeOf(s));
  // One of each kind first: the surfaces alone look the same in most systems.
  const solid = v.colors.filter((c) => c.group !== "more" && c.rgb[3] > 0.9);
  const firsts = solid.filter((c) => solid.find((x) => x.group === c.group) === c);
  const strip = [...new Set([...firsts, ...solid].map((c) => c.hex))].slice(0, 8);
  const got = await api.designKeep(name, s.raw.from, strip, raw);
  if (s.source?.kind === "kept" && s.source.id === got.id && sheetOf(task).raw === s.raw) put(task, { raw, edits: {}, past: [], future: [] });
  put(task, { said: `Kept in the app as ${got.name}.`, error: null });
}

/** What a session is told when it follows this system: the changes are simply part of it. */
export function followText(s: Sheet): string {
  const raw = bake(s.raw!, s.edits);
  return digest(raw, look(raw, themeOf(s)));
}

// ---- Asked from outside ----

const plain = (s: string) => s.toLowerCase().replace(/^--/, "").replace(/\b(?:color|colour|the|font)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
/** The value a name means: its variable, its short name, or the words for it. */
export function named(v: View, name: string): Token | undefined {
  const all: Token[] = [...v.colors, ...v.fonts, ...v.sizes, ...v.radii, ...v.spaceTokens, ...v.shadows, ...v.motion];
  const n = name.trim();
  const w = plain(n);
  return all.find((t) => t.name === n || t.also.includes(n)) ?? all.find((t) => t.key === n) ?? (w ? all.find((t) => plain(t.key) === w || plain(t.name) === w) : undefined) ?? (w === "background" ? baseOf(v.colors) : undefined);
}

/** Do what a voice command, a reply or the main session asked, and tell them what's shown. */
export async function answer(task: Task, ask: DesignAsk) {
  const id = task.id;
  const notes: string[] = [];
  try {
    if (sheetOf(id).error) put(id, { error: null });
    if (ask.address) {
      put(id, { address: ask.address });
      notes.push(`The address ${ask.address} is filled in. The user presses Read to open it.`);
    } else {
      const now = sheetOf(id);
      const at = now.source?.kind === "folder" ? (now.source.path ?? "") : null;
      const n = changed(now).length;
      // What's open stays open: reading it again would throw away the changes in it.
      if (now.raw && ask.path && at !== ask.path && n) {
        const why = `${ask.path} wasn't opened: ${now.raw.name} has ${n} change${n === 1 ? "" : "s"} that would be lost.`;
        put(id, { error: `${why} Keep or drop ${n === 1 ? "it" : "them"} first, then open it again.` });
        notes.push(`${why} The user can keep or drop them in the Design tab first. This is what's open:`);
      } else if (!now.raw || (ask.path && at !== ask.path)) await open(id, { kind: "folder", path: ask.path });
      else await reread(id);
    }
    const s = sheetOf(id);
    if (s.error && !notes.length) notes.push(s.error);
    else if (s.raw && !ask.address) {
      if (ask.theme) {
        const want = plain(ask.theme);
        const mode = /^(dark|light)$/.exec(want)?.[1];
        const at = themeOf(s).at;
        const got = mode
          ? (s.raw.themes.find((t) => t.mode === mode && Object.entries(at).every(([k, x]) => k === "mode" || t.at[k] === x)) ?? s.raw.themes.find((t) => t.mode === mode))
          : (s.raw.themes.find((t) => plain(t.name) === want) ?? s.raw.themes.find((t) => plain(t.name).startsWith(want) && t.mode === themeOf(s).mode) ?? s.raw.themes.find((t) => plain(t.name).startsWith(want)));
        if (got) put(id, { theme: got.id });
        else notes.push(`There is no theme called ${ask.theme}.`);
      }
      const values: Edits = {};
      const v = look(s.raw, themeOf(sheetOf(id)), s.edits);
      for (const c of ask.change ?? []) {
        const t = named(v, c.name);
        const color = parseColor(c.value);
        if (!t) notes.push(`Nothing here is called ${c.name}, so that wasn't changed.`);
        else if (t.kind === "color" && !color) notes.push(`${c.value} isn't a color, so ${t.key} wasn't changed.`);
        else {
          values[t.decl.id] = color && t.kind === "color" ? toHex(color) : c.value;
          put(id, { pick: idOf(t) });
        }
      }
      if (Object.keys(values).length) {
        change(id, values);
        notes.push("The changes are only shown in the Design tab. The project is not changed, and the user can undo them there.");
      }
      if (ask.then === "undo") undo(id);
      if (ask.then === "redo") redo(id);
      if (ask.then === "keep") {
        // Nobody is asked here, so one that's already kept is never written over.
        const taken = new Set((await api.designKept()).map((k) => k.name.toLowerCase()));
        let name = s.raw.name;
        for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${s.raw.name} ${i}`;
        await keep(id, name);
        notes.push(`Kept in the app as ${name}.`);
      }
    }
  } catch (e) {
    notes.push(String((e as Error)?.message ?? e));
  }
  const s = sheetOf(id);
  const text = s.raw && !ask.address ? digest(s.raw, look(s.raw, themeOf(s), s.edits), s.edits) : "";
  await api.designReport([...notes, text].filter(Boolean).join("\n")).catch(() => {});
}

export const changed = (s: Sheet) => (s.raw ? changesOf(s.raw, s.edits) : []);
