// A ComfyUI workflow in its API format, as the page changes it. What each
// node takes and what's missing is worked out in Rust (`flow.rs`); this is
// only the file, its values and where its nodes go on screen.

export interface FlowNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string; [k: string]: unknown };
}
export type Flow = Record<string, FlowNode>;
/** A value worth changing without looking at the nodes, and every place it stands. */
export interface Knob {
  name: string;
  at: [string, string][];
}

// ComfyUI's seeds can be larger than a page can count. They're kept as words
// while the file is open, and written back as the numbers they were.
const BIG = "#whole:";
const guard = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"|(?<![\d.])-?\d{16,}(?![\d.eE])/g, (m) => (m[0] === '"' ? m : `"${BIG}${m}"`));
const unguard = (text: string) => text.replace(new RegExp(`"${BIG}(-?\\d+)"`, "g"), "$1");
export const plainValue = (v: unknown) => (typeof v === "string" && v.startsWith(BIG) ? v.slice(BIG.length) : v);

/** A whole number as typed, kept whole when it's too large to count with. */
export function wholeNumber(text: string): unknown {
  const t = text.trim();
  if (!/^-?\d+$/.test(t)) return Number(t) || 0;
  return Number.isSafeInteger(Number(t)) ? Number(t) : BIG + t;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function readFlow(text: string): { flow: Flow | null; problems: string[] } {
  let v: unknown;
  try {
    v = JSON.parse(guard(text.replace(/^\uFEFF/, "")));
  } catch {
    return { flow: null, problems: ["This file isn't whole JSON."] };
  }
  if (isObject(v) && Array.isArray(v.nodes))
    return { flow: null, problems: ["This is how ComfyUI's own page saves a workflow, and only that page can run it. In ComfyUI, open it, choose Workflow, Export (API), and open that file here."] };
  if (isObject(v) && isObject(v.prompt) && !v.prompt.class_type) v = v.prompt;
  const nodes = isObject(v) ? Object.values(v) : [];
  if (!nodes.length || !nodes.every((n) => isObject(n) && typeof n.class_type === "string" && isObject(n.inputs)))
    return { flow: null, problems: ["This file isn't a ComfyUI workflow in API format."] };
  return { flow: v as Flow, problems: [] };
}
export const writeFlow = (flow: Flow) => `${unguard(JSON.stringify(flow, null, 2))}\n`;

export const titleOf = (n: FlowNode) => n._meta?.title || n.class_type;
/** `["4", 1]`: the value comes from output 1 of node 4. */
export const linkOf = (v: unknown): string | null => (Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "number" ? v[0] : null);

export const setInput = (f: Flow, node: string, input: string, value: unknown): Flow =>
  !f[node] || f[node].inputs[input] === value ? f : { ...f, [node]: { ...f[node], inputs: { ...f[node].inputs, [input]: value } } };

export const knob = (knobs: Knob[], name: string) => knobs.find((k) => k.name === name);
export function valueOf(f: Flow, knobs: Knob[], name: string): unknown {
  const at = knob(knobs, name)?.at[0];
  return at && f[at[0]]?.inputs[at[1]];
}
export const setKnob = (f: Flow, knobs: Knob[], name: string, value: unknown): Flow => (knob(knobs, name)?.at ?? []).reduce((a, [node, input]) => setInput(a, node, input, value), f);

/** Small enough to be typed over, large enough never to come twice. */
export const newSeed = () => Math.floor(Math.random() * 1e12);

/** The licence of these models asks for a line and a link where songs are made with them. */
export const usesAceMusic = (f: Flow) => Object.values(f).some((n) => n.class_type.includes("AceMusic"));

export interface Shape {
  name: string;
  w: number;
  h: number;
}
/** About a million pixels each, the size these models were taught on. */
export const SHAPES: Shape[] = [
  { name: "Tall", w: 768, h: 1344 },
  { name: "Portrait", w: 896, h: 1152 },
  { name: "Square", w: 1024, h: 1024 },
  { name: "Landscape", w: 1152, h: 896 },
  { name: "Wide", w: 1344, h: 768 },
];
/** The nearest shape, for stepping from it to the next one. */
export function shapeAt(w: number, h: number): number {
  const off = (s: Shape) => Math.abs(Math.log(s.w / s.h) - Math.log(w / h));
  return SHAPES.reduce((best, s, i) => (off(s) < off(SHAPES[best]) ? i : best), 0);
}

// Where the nodes go

export interface Line {
  from: string;
  to: string;
  input: string;
}
export interface Layout {
  spots: Record<string, { col: number; y: number }>;
  cols: number;
  /** The lowest row, counted from 0, plus one. */
  rows: number;
  lines: Line[];
}

/**
 * Left to right by what needs what. A node stands just before the first one
 * that uses it, so a loader sits beside its user and not at the far left.
 */
export function layout(f: Flow): Layout {
  const ids = Object.keys(f);
  const lines: Line[] = [];
  for (const to of ids)
    for (const [input, v] of Object.entries(f[to].inputs)) {
      const from = linkOf(v);
      if (from && f[from]) lines.push({ from, to, input });
    }
  const before = new Map<string, string[]>(ids.map((i) => [i, []]));
  const after = new Map<string, string[]>(ids.map((i) => [i, []]));
  for (const l of lines) (before.get(l.to)!.push(l.from), after.get(l.from)!.push(l.to));

  const col = new Map<string, number>();
  const open = new Set<string>();
  const place = (id: string): number => {
    const known = col.get(id);
    if (known != null) return known;
    // A file can hold a circle, though ComfyUI wouldn't run it.
    if (open.has(id)) return 0;
    open.add(id);
    const c = Math.max(-1, ...before.get(id)!.map(place)) + 1;
    open.delete(id);
    col.set(id, c);
    return c;
  };
  ids.forEach(place);
  for (const id of [...ids].sort((a, b) => col.get(b)! - col.get(a)!)) {
    const next = after.get(id)!.map((n) => col.get(n)!);
    if (next.length) col.set(id, Math.max(col.get(id)!, Math.min(...next) - 1));
  }

  const cols = Math.max(0, ...col.values()) + 1;
  const byCol = Array.from({ length: cols }, (_, c) => ids.filter((i) => col.get(i) === c));
  const y = new Map<string, number>(byCol.flatMap((list) => list.map((id, i): [string, number] => [id, i])));
  const middle = (list: string[]) => (list.length ? list.reduce((n, i) => n + y.get(i)!, 0) / list.length : null);
  const settle = (list: string[], near: Map<string, string[]>) => {
    const want = new Map(list.map((id) => [id, middle(near.get(id)!) ?? y.get(id)!]));
    let last = -1;
    for (const id of list.sort((a, b) => want.get(a)! - want.get(b)!)) y.set(id, (last = Math.max(last + 1, Math.round(want.get(id)! * 2) / 2)));
  };
  for (let round = 0; round < 3; round++) {
    for (const list of byCol) settle(list, before);
    for (const list of [...byCol].reverse()) settle(list, after);
  }
  const top = Math.min(...y.values());
  const spots = Object.fromEntries(ids.map((id) => [id, { col: col.get(id)!, y: y.get(id)! - top }]));
  return { spots, cols, rows: Math.max(...y.values()) - top + 1, lines };
}

/** Rarely what you look for on a card. */
const SKIP = new Set(["filename_prefix", "batch_size", "denoise", "cfg", "device"]);
/** What a node is set to, in a few words, for its card. */
export function brief(n: FlowNode): string {
  const { width, height } = n.inputs;
  if (typeof width === "number" && typeof height === "number") return `${width} × ${height}`;
  const said = Object.entries(n.inputs)
    .filter(([k, v]) => linkOf(v) == null && v !== "" && typeof v !== "boolean" && !SKIP.has(k))
    .map(([k, v]) => (typeof v === "string" && plainValue(v) === v ? v.replace(/^.*[\\/]/, "") : `${k.replace(/_/g, " ")} ${plainValue(v)}`));
  return said.slice(0, 2).join(", ");
}

/** What a run of `made` is called: the workflow's own name, or that with a number. */
export function madeBy(workflow: string, file: string): boolean {
  const stem = workflow.replace(/\.comfy\.json$/i, "").toLowerCase();
  const name = file.replace(/\.[^.]+$/, "").toLowerCase();
  return name === stem || (name.startsWith(`${stem} `) && /^\d+$/.test(name.slice(stem.length + 1)));
}
