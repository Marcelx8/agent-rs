// How the Files tab shows what sessions made: the view you chose, the order,
// the groups, and the words that change them. No drawing here, so it can be
// tested on its own.

import { useSyncExternalStore } from "react";
import type { Creation } from "./api.ts";
import { plain } from "./controls.ts";
import { folderOf, KIND_NAMES, type Kind } from "./studio.ts";

export const VIEWS = ["list", "tiles", "thumbs"] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = { list: "List", tiles: "Tiles", thumbs: "Thumbnails" };

export interface FilesLook {
  view: View;
  /** Files of one folder together. */
  folders: boolean;
  /** A collection by name, in place of the session's own files. */
  collection: string | null;
}

const KEY = "agentrs.files";
function remembered(): FilesLook {
  const first: FilesLook = { view: "list", folders: false, collection: null };
  try {
    const was = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<FilesLook>;
    return { ...first, view: VIEWS.includes(was.view as View) ? was.view! : "list", folders: was.folders === true };
  } catch {
    return first;
  }
}
let look: FilesLook = remembered();
const watchers = new Set<() => void>();
export const filesLook = () => look;
export function setFilesLook(change: Partial<FilesLook>) {
  look = { ...look, ...change };
  // The view and the grouping are a habit; a filter is only for now.
  if ("view" in change || "folders" in change) localStorage.setItem(KEY, JSON.stringify({ view: look.view, folders: look.folders }));
  for (const w of watchers) w();
}
export const useFilesLook = () => useSyncExternalStore((w) => (watchers.add(w), () => void watchers.delete(w)), filesLook);

export type Found = Creation & { from?: string | null; gone?: boolean };
export const idOf = (c: Pick<Found, "taskId" | "path">) => `${c.taskId ?? ""}\n${c.path}`;

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
/** Newest first; files written in the same moment go by name. */
export const newest = (a: Found, b: Found) => b.modified - a.modified || byName(a.name, b.name);

/** Where the end of a long name starts, at a whole word: "wet_ground" and "_normal_1k.png". */
export function endOf(name: string): number {
  for (let i = Math.max(1, name.length - 15); i < name.length - 6; i++) if (/[-_ .]/.test(name[i])) return i;
  return name.length - 11;
}

export interface Group {
  /** Empty for the session's own folder. */
  folder: string;
  from: string | null;
  files: Found[];
}
/** One group per folder, the one with the newest file first, files by name. */
export function groupFiles(files: Found[]): Group[] {
  const groups = new Map<string, Group>();
  for (const f of [...files].sort(newest)) {
    const folder = f.taskId == null && f.from == null ? "" : folderOf(f.path).replace(/\\/g, "/");
    const key = `${f.from ?? ""}\n${folder}`;
    const g = groups.get(key) ?? { folder, from: f.from ?? null, files: [] };
    g.files.push(f);
    groups.set(key, g);
  }
  for (const g of groups.values()) g.files.sort((a, b) => byName(a.name, b.name));
  return [...groups.values()];
}

/** Where an arrow key goes from one box to another: the nearest one that way, straight on before slanting. */
export function arrowTo(boxes: { x: number; y: number; w: number; h: number }[], at: number, key: string): number {
  const mid = (b: { x: number; y: number; w: number; h: number }) => [b.x + b.w / 2, b.y + b.h / 2];
  if (key === "Home") return 0;
  if (key === "End") return boxes.length - 1;
  if (key === "ArrowLeft") return Math.max(0, at - 1);
  if (key === "ArrowRight") return Math.min(boxes.length - 1, at + 1);
  const down = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
  if (!down || !boxes[at]) return at;
  const [x, y] = mid(boxes[at]);
  let best = at;
  let least = Infinity;
  boxes.forEach((b, i) => {
    const [bx, by] = mid(b);
    const away = (by - y) * down;
    if (away < Math.min(b.h, boxes[at].h) / 2) return;
    const cost = away * 4 + Math.abs(bx - x);
    if (cost < least) [best, least] = [i, cost];
  });
  return best;
}

export const FILES_SAYS = ["show them as thumbnails", "tile view", "list view", "group by folder", "only the pictures", "show everything", "open the newest one"];

const VIEW_WORDS: [RegExp, View][] = [
  [/\b(thumbnails?|thumbs|big pictures|previews)\b/, "thumbs"],
  [/\b(tiles?|grid)\b/, "tiles"],
  [/\b(list|rows)\b/, "list"],
];
const KIND_WORDS: [RegExp, Kind][] = [
  [/\b(pictures?|images?|photos?|textures?)\b/, "image"],
  [/\b(videos?|clips?)\b/, "video"],
  [/\b(sounds?|audio)\b/, "audio"],
  [/\b(beats?)\b/, "beat"],
  [/\b(scenes?)\b/, "scene"],
  [/\b(characters?)\b/, "character"],
  [/\b(models?|3d)\b/, "model"],
  [/\b(pages?|web ?pages?|html)\b/, "page"],
  [/\b(documents?|docs|notes)\b/, "doc"],
  [/\b(data|json)\b/, "data"],
  [/\b(tables?|spreadsheets?)\b/, "table"],
  [/\b(workflows?)\b/, "flow"],
];

export interface FilesAsk {
  say: string;
  look?: Partial<FilesLook>;
  /** The button above the list, or none of them. */
  filter?: string | null;
  open?: Found;
}
const FILLER = new Set("a all an and as be by change files file folder have i in into it like made make me my of on only our see set show shown sort studio switch them these things this to use using view want with creations everything display".split(" "));
/** Every word left over is one we don't know, so the sentence was about something else. */
const nothingElse = (t: string, known: RegExp) => t.replace(new RegExp(known, "g"), " ").split(" ").every((w) => !w || w === "the" || FILLER.has(w));
const NOT = /\b(stop|no|not|ungroup|don't|dont|without|off)\b/;

/**
 * What words about the files ask for. `here` is what's listed while the tab
 * is open; without it only a sentence that names the files counts.
 */
export function hearFiles(text: string, here: { files: Found[]; collections: string[] } | null): FilesAsk | null {
  const t = plain(text);
  if (!t || (!here && !/\b(files|creations|studio)\b/.test(t))) return null;
  const view = VIEW_WORDS.find(([re]) => re.test(t) && nothingElse(t, re))?.[1];
  // "Make a list" on its own asks Claude for one.
  if (view && !/^make (a|me a|an)\b/.test(t)) return { say: `Shown as ${view === "list" ? "a list" : VIEW_NAMES[view].toLowerCase()}.`, look: { view } };
  if (/\b(group|grouped|grouping|groups|ungroup)\b/.test(t) && nothingElse(t, /\b(groups?|grouped|grouping|ungroup|folders?|stop|no|not|don't|dont|without|off|turn)\b/)) {
    const folders = !NOT.test(t);
    return { say: folders ? "Grouped by folder." : "No groups now, newest first.", look: { folders } };
  }
  if (!here) return null;
  if (/^(show |open )?(me )?(everything|all|all files|all of them|all the files)$/.test(t)) return { say: "Everything.", look: { collection: null }, filter: null };
  if (/^(open|show)( me)? (the )?(newest|latest|last)( one| file)?$/.test(t)) {
    const first = [...here.files].sort(newest)[0];
    return first ? { say: `Opening ${first.name}.`, open: first } : { say: "There's nothing here yet." };
  }
  // `plain` takes "just" away, so the first word is read from what was said.
  if (/^\W*(only|just|show|filter)\b/i.test(text)) {
    const words = t.replace(/^(only|show|filter)( me)?( only)?( by)?( the| my)?( files in)? /, "").replace(/ (files|collection|only)$/, "");
    const collection = here.collections.find((c) => c.toLowerCase() === words);
    if (collection) return { say: `${collection}.`, look: { collection }, filter: null };
    const kind = KIND_WORDS.find(([re]) => re.test(words) && !words.replace(re, "").trim())?.[1];
    if (kind) return here.files.some((f) => f.kind === kind) ? { say: `Only ${KIND_NAMES[kind][1].toLowerCase()}.`, filter: KIND_NAMES[kind][1] } : { say: `There are no ${KIND_NAMES[kind][1].toLowerCase()} here.` };
  }
  if (/^(open|show)\b/.test(t)) {
    const asked = t.replace(/^(open|show)( me)?( the)? /, "").replace(/[-_]/g, " ");
    const spoken = (f: Found) => f.name.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/\.(beat|scene|character|comfy)$/, "").replace(/[-_.]+/g, " ").trim();
    const hit = here.files.filter((f) => spoken(f) === asked);
    if (hit.length) return { say: `Opening ${hit[0].name}.`, open: hit.sort(newest)[0] };
  }
  return null;
}
