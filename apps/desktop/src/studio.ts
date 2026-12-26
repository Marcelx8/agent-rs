// What the Studio works out about files, changes and numbers, apart from any
// drawing, so it can be tested on its own.

export type Kind = "page" | "model" | "video" | "audio" | "image" | "table" | "data" | "doc" | "code" | "other" | "beat" | "scene" | "character" | "flow";

const KINDS: Record<string, Kind> = {};
for (const [kind, ends] of [
  ["page", "html htm"],
  ["model", "glb gltf fbx obj stl ply 3mf"],
  ["video", "mp4 m4v webm mov"],
  ["audio", "mp3 wav ogg oga opus flac m4a aac"],
  ["image", "png jpg jpeg gif webp avif svg bmp ico"],
  ["table", "csv tsv"],
  ["data", "json jsonl ndjson"],
  ["doc", "md markdown mdx"],
] as const)
  for (const e of ends.split(" ")) KINDS[e] = kind;

/** What a file is, going by its name. The app itself decides again when it opens it. */
export function kindOf(path: string): Kind {
  const made = /\.(beat|scene|character|comfy)\.json$/i.exec(path)?.[1].toLowerCase();
  if (made) return made === "comfy" ? "flow" : (made as Kind);
  return KINDS[/\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ?? "code";
}

/** Worth a "Preview" of its own next to a tool call: something to look at or hear, not code. */
export const isCreation = (path: string) => kindOf(path) !== "code";

/** The file a tool call writes, if it writes one. */
export function fileOf(tool: string, input: any): string | null {
  const path = tool === "NotebookEdit" ? input?.notebook_path : /^(Write|Edit|MultiEdit)$/.test(tool) ? input?.file_path : null;
  return typeof path === "string" && path ? path : null;
}

export const KIND_NAMES: Record<Kind, [string, string]> = {
  page: ["Page", "Pages"],
  model: ["3D", "3D"],
  video: ["Video", "Videos"],
  audio: ["Sound", "Sound"],
  image: ["Picture", "Pictures"],
  table: ["Table", "Data"],
  data: ["Data", "Data"],
  doc: ["Document", "Documents"],
  code: ["Code", "Code"],
  other: ["File", "Other"],
  beat: ["Beat", "Beats"],
  scene: ["3D scene", "Scenes"],
  character: ["Character", "Characters"],
  flow: ["Workflow", "Workflows"],
};
/** The kinds the Studio can change and save itself. */
export const isMade = (k: Kind) => ["beat", "scene", "character", "flow"].includes(k);

/** One button above the list of files. Tables and data share one, since both read "Data". */
export interface Filter {
  name: string;
  count: number;
}

/** The buttons for a list of files, the biggest first. */
export function filtersOf(files: { kind: Kind }[]): Filter[] {
  const n = new Map<string, number>();
  for (const f of files) n.set(KIND_NAMES[f.kind][1], (n.get(KIND_NAMES[f.kind][1]) ?? 0) + 1);
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** Only the files a button stands for. No button, or one whose last file has gone, shows them all. */
export function filterFiles<T extends { kind: Kind }>(files: T[], name: string | null | undefined): T[] {
  const some = name ? files.filter((f) => KIND_NAMES[f.kind][1] === name) : [];
  return some.length ? some : files;
}

export const nameOf = (path: string) => path.replace(/[\\/]+$/, "").replace(/^.*[\\/]/, "");
export const extOf = (path: string) => /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const folderOf = (path: string) => path.replace(/[\\/]?[^\\/]*$/, "");

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${Math.round(bytes / 1e3)} KB`;
  return bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`;
}

/** 75.32 → "1:15.3". Tenths matter when you point at a frame. */
export function clock(seconds: number, tenths = false): string {
  const v = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const t = tenths ? Math.floor(v * 10 + 1e-6) / 10 : Math.floor(v + 1e-6);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t - h * 3600 - m * 60;
  const ss = tenths ? s.toFixed(1).padStart(4, "0") : String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ---- What you point at, in words for the message box ----

const say = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const code = (s: string) => `\`${s.replace(/`/g, "'").replace(/\s+/g, " ").trim()}\``;

export interface PickedElement {
  selector: string;
  component?: string;
  text?: string;
  style?: string;
}

/** The start of a line about one element of a page. What to change comes after it. */
export function elementNote(where: string, p: PickedElement): string {
  const about = [p.component && `component ${code(p.component)}`, p.text && `“${say(p.text, 60)}”`, p.style && say(p.style, 120)].filter(Boolean);
  return `In ${code(where)}, ${code(p.selector)}${about.length ? ` (${about.join(", ")})` : ""}: `;
}

export const timeNote = (where: string, from: number, to?: number) =>
  to == null ? `In ${code(where)} at ${clock(from, true)}: ` : `In ${code(where)} from ${clock(from, true)} to ${clock(to, true)}: `;

export const pictureNote = (where: string, more = "") => `In ${code(where)}${more ? `, ${more}` : ""} (picture attached): `;

export interface PageError {
  text: string;
  where: string;
  count: number;
}

export function errorsNote(where: string, errors: PageError[]): string {
  const list = errors.slice(0, 8).map((e) => `- ${say(e.text, 300)}${e.where ? ` (${say(e.where, 80)})` : ""}${e.count > 1 ? `, ${e.count} times` : ""}`);
  return `${code(where)} has ${errors.length === 1 ? "an error" : `${errors.length} errors`} when it runs. Find the cause and fix it:\n${list.join("\n")}`;
}

// ---- Code changes ----

export interface DiffLine {
  kind: "same" | "add" | "del" | "note";
  text: string;
  old?: number;
  now?: number;
  /** The part that differs from the line it replaced, as [from, to). */
  part?: [number, number];
}
export interface Hunk {
  title: string;
  lines: DiffLine[];
}

/** Read one file's patch as git writes it. */
export function parseDiff(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let hunk: Hunk | null = null;
  let old = 0;
  let now = 0;
  const all = patch.split("\n");
  // The last line break ends the last line; it isn't an empty one.
  if (all[all.length - 1] === "") all.pop();
  for (const raw of all) {
    const line = raw.replace(/\r$/, "");
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (at) {
      old = Number(at[1]);
      now = Number(at[2]);
      hunks.push((hunk = { title: at[3], lines: [] }));
      continue;
    }
    if (!hunk) continue;
    const text = line.slice(1);
    if (line[0] === "+") hunk.lines.push({ kind: "add", text, now: now++ });
    else if (line[0] === "-") hunk.lines.push({ kind: "del", text, old: old++ });
    else if (line[0] === "\\") hunk.lines.push({ kind: "note", text: text.trim() });
    else hunk.lines.push({ kind: "same", text, old: old++, now: now++ });
  }
  for (const h of hunks) markParts(h.lines);
  return hunks;
}

/** Pair each removed line with the one that replaced it, and mark what differs. */
function markParts(lines: DiffLine[]) {
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== "del") {
      i++;
      continue;
    }
    let a = i;
    while (lines[a]?.kind === "del") a++;
    let b = a;
    while (lines[b]?.kind === "add") b++;
    const dels = lines.slice(i, a);
    const adds = lines.slice(a, b);
    // Only when they line up one to one: anything else is a rewrite.
    if (dels.length === adds.length)
      dels.forEach((d, k) => {
        const p = differs(d.text, adds[k].text);
        if (p) [d.part, adds[k].part] = p;
      });
    i = Math.max(b, i + 1);
  }
}

/** Where two lines differ, or null when they share too little to be the same line changed. */
function differs(a: string, b: string): [[number, number], [number, number]] | null {
  const most = Math.min(a.length, b.length);
  let from = 0;
  while (from < most && a[from] === b[from]) from++;
  let end = 0;
  while (end < most - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same = a.slice(0, from).trim().length + a.slice(a.length - end).trim().length;
  if (same < 3 || same < Math.max(a.trim().length, b.trim().length) * 0.3) return null;
  return [
    [from, a.length - end],
    [from, b.length - end],
  ];
}

export interface LineNote {
  path: string;
  /** The line's number now, or in the version before for a removed line. */
  line: number;
  removed: boolean;
  code: string;
  text: string;
}

/** Your notes on the changes, as one message. */
export function reviewText(notes: LineNote[]): string {
  const one = (n: LineNote) => `- \`${n.path}:${n.line}\`${n.removed ? " (removed line)" : ""} ${code(say(n.code, 100) || " ")}\n  ${n.text.trim().replace(/\n/g, "\n  ")}`;
  return `Notes on the changes. Go through each one, and tell me where you disagree instead of changing it:\n${notes.map(one).join("\n")}`;
}

// ---- Tables ----

export type ColumnKind = "number" | "date" | "text";
export interface Column {
  name: string;
  kind: ColumnKind;
  /** Rows with something in it, and how many different things. */
  filled: number;
  distinct: number;
  min?: number;
  max?: number;
  sum?: number;
  mean?: number;
  median?: number;
  /** Bars of a small histogram for a number, or the commonest words. */
  bars?: number[];
  top?: [string, number][];
  first?: string;
  last?: string;
}

/** "1,234.5", "R 45", "12%", "(300)" → a number; NaN when it isn't one. */
export function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return NaN;
  let s = v.trim();
  if (!s) return NaN;
  const minus = /^\(.*\)$/.test(s);
  if (minus) s = s.slice(1, -1);
  s = s.replace(/^[-+]?\s*(?:[$€£¥R]|ZAR|USD|EUR|GBP)\s*(?=[\d.-])/, (m) => (m.trim().startsWith("-") ? "-" : "")).replace(/\s*%$/, "");
  // Commas or spaces every three digits, but never a loose list of digits.
  if (/^[-+]?\d{1,3}(?:[, \u00a0]\d{3})+(?:\.\d+)?$/.test(s)) s = s.replace(/[, \u00a0]/g, "");
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s)) return NaN;
  const n = Number(s);
  return minus ? -n : n;
}

const DATE = /^\d{4}-\d{1,2}(?:-\d{1,2})?(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[-+]\d{2}:?\d{2})?)?$|^\d{4}\/\d{1,2}\/\d{1,2}$/;
export const isDate = (v: unknown) => typeof v === "string" && DATE.test(v.trim()) && Number.isFinite(Date.parse(v.trim().replace(" ", "T")) || Date.parse(v.trim()));

const BINS = 16;

export function describeColumn(name: string, values: unknown[]): Column {
  const filled = values.filter((v) => v != null && String(v).trim() !== "");
  const seen = new Map<string, number>();
  for (const v of filled) {
    const k = String(v).trim();
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const base = { name, filled: filled.length, distinct: seen.size };
  const nums = filled.map(toNumber).filter(Number.isFinite);
  // A few "n/a" among the numbers don't make it words.
  if (nums.length && nums.length >= filled.length * 0.9) {
    nums.sort((a, b) => a - b);
    const sum = nums.reduce((a, b) => a + b, 0);
    const [min, max] = [nums[0], nums[nums.length - 1]];
    const bars = Array<number>(max === min ? 1 : BINS).fill(0);
    for (const n of nums) bars[Math.min(bars.length - 1, Math.floor(((n - min) / (max - min || 1)) * bars.length))]++;
    const mid = nums.length >> 1;
    return { ...base, kind: "number", min, max, sum, mean: sum / nums.length, median: nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2, bars };
  }
  const dates = filled.filter(isDate).length;
  const isDates = !!filled.length && dates >= filled.length * 0.9;
  if (isDates) {
    const days = [...seen.keys()].filter(isDate).sort();
    return { ...base, kind: "date", first: days[0], last: days[days.length - 1] };
  }
  const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  return { ...base, kind: "text", top };
}

/** Rows in the order of one column; empty cells last either way. */
export function sortRows<T extends Record<string, unknown>>(rows: T[], by: string, down: boolean, kind: ColumnKind): T[] {
  const key = (r: T) => (kind === "number" ? toNumber(r[by]) : String(r[by] ?? "").trim());
  const none = (k: string | number) => k === "" || Number.isNaN(k);
  return rows
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => {
      if (none(a.k) || none(b.k)) return Number(none(a.k)) - Number(none(b.k));
      const d = typeof a.k === "number" ? a.k - (b.k as number) : a.k.localeCompare(String(b.k), undefined, { numeric: true });
      return down ? -d : d;
    })
    .map((x) => x.r);
}

export type Sum = "sum" | "mean" | "count";
export interface ChartPick {
  by: string;
  of: string[];
  how: Sum;
}

/** A first guess at what's worth drawing: numbers over the dates, or by the words. */
export function guessChart(cols: Column[]): ChartPick | null {
  const by =
    cols.find((c) => c.kind === "date") ??
    // Words that repeat or are few make groups; a name per row is only an axis.
    cols.filter((c) => c.kind === "text" && c.distinct > 1 && c.distinct <= 40).sort((a, b) => a.distinct - b.distinct)[0] ??
    cols.find((c) => /^(year|month|week|day|quarter)$/i.test(c.name));
  if (!by) return null;
  const nums = cols.filter((c) => c !== by && c.kind === "number" && !/(^|[\s_-])id$/i.test(c.name));
  if (!nums.length) return { by: by.name, of: [], how: "count" };
  // Two lines of very different size would flatten the smaller one.
  const like = nums.filter((c) => Math.abs(c.max ?? 0) <= Math.abs(nums[0].max ?? 0) * 8 && Math.abs(c.max ?? 0) * 8 >= Math.abs(nums[0].max ?? 0));
  return { by: by.name, of: like.slice(0, 3).map((c) => c.name), how: /rate|avg|average|mean|percent|%|price|score/i.test(nums[0].name) ? "mean" : "sum" };
}

/** Add rows up by a column's values. Dates keep their order, words go by size. */
export function group(rows: Record<string, unknown>[], pick: ChartPick, date: boolean, most = 40) {
  const at = new Map<string, { n: number; sums: number[]; seen: number[] }>();
  for (const r of rows) {
    const k = String(r[pick.by] ?? "").trim() || "(empty)";
    let g = at.get(k);
    if (!g) at.set(k, (g = { n: 0, sums: pick.of.map(() => 0), seen: pick.of.map(() => 0) }));
    g.n++;
    pick.of.forEach((c, i) => {
      const v = toNumber(r[c]);
      if (Number.isFinite(v)) (g!.sums[i] += v), g!.seen[i]++;
    });
  }
  const value = (g: { n: number; sums: number[]; seen: number[] }, i: number) => (pick.how === "count" ? g.n : pick.how === "sum" ? g.sums[i] : g.seen[i] ? g.sums[i] / g.seen[i] : NaN);
  let list = [...at.entries()];
  list = date ? list.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })) : list.sort((a, b) => value(b[1], 0) - value(a[1], 0));
  const left = Math.max(0, list.length - most);
  // Dates keep the newest, words the biggest.
  list = date ? list.slice(-most) : list.slice(0, most);
  const names = pick.how === "count" || !pick.of.length ? ["Rows"] : pick.of;
  return { labels: list.map(([k]) => k), series: names.map((name, i) => ({ name, data: list.map(([, g]) => (pick.of.length ? value(g, i) : g.n)) })), left };
}

/** Rows out of a JSON file, when it holds a list of like things somewhere near the top. */
export function rowsIn(v: unknown): Record<string, unknown>[] | null {
  const like = (a: unknown): a is Record<string, unknown>[] => Array.isArray(a) && a.length > 0 && a.slice(0, 20).every((x) => x && typeof x === "object" && !Array.isArray(x));
  if (like(v)) return v;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const lists = Object.values(v).filter(like);
    if (lists.length === 1) return lists[0];
  }
  return null;
}

/** What to tell a session about a table, so it needn't read the whole file to start. */
export function tableNote(where: string, rows: number, cols: Column[]): string {
  const n = (v?: number) => (v == null ? "" : String(+v.toFixed(2)));
  const one = (c: Column) =>
    c.kind === "number" ? `- ${c.name}: number, ${n(c.min)} to ${n(c.max)}, mean ${n(c.mean)}` : c.kind === "date" ? `- ${c.name}: dates, ${c.first} to ${c.last}` : `- ${c.name}: ${c.kind}, ${c.distinct} different${c.top?.length && c.distinct <= 40 ? `, such as ${c.top.slice(0, 3).map(([v]) => say(v, 24)).join(", ")}` : ""}`;
  return `About ${code(where)} (${rows} rows):\n${cols.slice(0, 20).map(one).join("\n")}\n`;
}

// ---- 3D ----

export interface ModelFacts {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  textures: number;
  /** The longest side of the largest texture, in pixels. */
  largest: number;
  clips: number;
  bones: number;
  size: [number, number, number];
  /** Meshes with a texture but nothing that says where it goes. */
  noUv: number;
}

/** 1284 → "1,284", 1284000 → "1.28M". */
export const count = (n: number) => (n < 1e6 ? Math.round(n).toLocaleString("en") : `${(n / 1e6).toFixed(2)}M`);

/** Only glTF says what one unit is: a metre. */
const inMetres = (ext: string) => ext === "glb" || ext === "gltf";

export function spanText(size: number[], ext: string): string {
  const longest = Math.max(...size);
  const [by, unit] = !inMetres(ext) ? [1, ""] : longest < 0.01 ? [1000, " mm"] : longest < 1 ? [100, " cm"] : [1, " m"];
  return size.map((v) => String(Number((v * by).toPrecision(3)))).join(" × ") + unit;
}

/** What would trip this model up on a web page or in a game. */
export function modelAdvice(f: ModelFacts, ext: string): string[] {
  const out: string[] = [];
  const longest = Math.max(...f.size);
  if (f.triangles > 500_000) out.push(`${count(f.triangles)} triangles is a lot for a web page or a phone. Aim for under 100,000.`);
  if (f.largest > 4096) out.push(`The largest texture is ${f.largest} pixels. 2048 is plenty for most screens.`);
  if (f.meshes > 200) out.push(`${count(f.meshes)} separate meshes are slow to draw. Join the ones that never move apart.`);
  if (f.noUv) out.push(`${f.noUv === 1 ? "A mesh has" : `${f.noUv} meshes have`} a texture but no UVs, so it can't show right.`);
  if (inMetres(ext) && (longest > 1000 || longest < 0.001)) out.push(`It is ${spanText(f.size, ext)} large, so its scale is probably off. One unit should be a metre.`);
  return out;
}

export const partNote = (where: string, name: string, material: string) =>
  `In ${code(where)}, the part ${name ? code(name) : "with no name"}${material ? ` (material ${code(material)})` : ""}: `;

/** Moments spread evenly over a piece, away from its very ends, where frames are often black. */
export function sheetTimes(from: number, to: number, n: number): number[] {
  const part = (to - from) / n;
  return Array.from({ length: n }, (_, i) => from + part * (i + 0.5));
}

/** Lines of a text file you point at. */
export const lineNote = (where: string, from: number, to: number, first: string) =>
  from === to ? `In ${code(`${where}:${from}`)}, ${code(say(first, 100) || " ")}: ` : `In ${code(`${where}:${from}-${to}`)}: `;

/** "5173", "localhost:5173/shop" or a whole address → an address on this computer, or null. */
export function siteAddress(typed: string): string | null {
  const t = typed.trim();
  if (/^\d{2,5}$/.test(t)) return Number(t) < 65536 ? `http://localhost:${t}/` : null;
  try {
    const u = new URL(/^https?:/i.test(t) ? t : `http://${t}`);
    return u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.port ? u.href : null;
  } catch {
    return null;
  }
}

/* What a reply points at with `show: …` lines. */

export type Shown = { site: string } | { path: string };

/** A `show:` line's place: a local address or a file. Anywhere else on the web is left out. */
export function shownAt(what: string): Shown | null {
  const site = siteAddress(what);
  if (site && /^https?:|:\d+/i.test(what)) return { site };
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(what)) return null;
  return what ? { path: what.replace(/^\.[\\/]/, "") } : null;
}

/** Can two of these stand next to each other and be judged by eye? */
export const comparable = (path: string) => ["page", "image", "video"].includes(kindOf(path));

const rank = (p: string) => {
  const kind = kindOf(p);
  const base = kind === "page" ? 0 : kind === "image" ? 20 : kind === "video" ? 10 : 99;
  return base + (/^index\.html?$/i.test(nameOf(p)) ? 0 : 1) + Math.min(p.split(/[\\/]/).length, 8);
};
/** Of the files one session changed: the one that shows its work best. */
export const bestOf = (paths: string[]): string | undefined => paths.filter(comparable).sort((a, b) => rank(a) - rank(b))[0];

const TAKE = /(?:^|[\\/])takes[\\/]([a-f])[\\/]/i;
/** From the files several copies made in `takes/a`, `takes/b`…: the one that shows each best. */
export function bestTakes(paths: string[]): string[] {
  const best = new Map<string, string>();
  for (const p of paths) {
    const letter = TAKE.exec(p)?.[1].toLowerCase();
    if (!letter || !comparable(p)) continue;
    const have = best.get(letter);
    if (!have || rank(p) < rank(have)) best.set(letter, p);
  }
  return [...best].sort(([a], [b]) => a.localeCompare(b)).map(([, p]) => p);
}
