// Saving a change into a JSON file without touching the rest of it. The
// editors read a file, fill in what was left out and write their own layout.
// Written back whole, a change of one colour would show up as a new file in
// git, so here only the values that differ are put into the text that's there.

interface Node {
  start: number;
  end: number;
  items?: Node[];
  /** In the order they're written. */
  fields?: { key: string; at: number; value: Node }[];
}
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObject = (v: Json | undefined): v is { [k: string]: Json } => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: Json | undefined, b: Json | undefined) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Where everything stands in text that JSON.parse takes. */
function map(s: string): Node {
  let i = 0;
  const space = () => {
    while (" \t\n\r".includes(s[i]) && i < s.length) i++;
  };
  const word = () => {
    const from = i++;
    while (s[i] !== '"') i += s[i] === "\\" ? 2 : 1;
    return JSON.parse(s.slice(from, ++i)) as string;
  };
  const value = (): Node => {
    space();
    const start = i;
    if (s[i] === '"') word();
    else if (s[i] === "[") {
      const items: Node[] = [];
      for (i++, space(); s[i] !== "]"; space()) {
        if (s[i] === ",") i++;
        items.push(value());
      }
      return { start, end: ++i, items };
    } else if (s[i] === "{") {
      const fields: NonNullable<Node["fields"]> = [];
      for (i++, space(); s[i] !== "}"; space()) {
        if (s[i] === ",") i++, space();
        const at = i;
        const key = word();
        space();
        i++;
        fields.push({ key, at, value: value() });
      }
      return { start, end: ++i, fields };
    } else while (i < s.length && !" \t\n\r,]}".includes(s[i])) i++;
    return { start, end: i };
  };
  return value();
}

const line = (v: Json): string => {
  if (Array.isArray(v)) return `[${v.map(line).join(", ")}]`;
  if (isObject(v)) return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${line(x)}`).join(", ")}}`;
  return JSON.stringify(v);
};

/** `text` with the change from `before` to `after`, both as the editor writes them. */
function patch(text: string, before: Json, after: Json): string {
  const cuts: { from: number; to: number; put: string }[] = [];
  const swap = (n: Node, v: Json) => void cuts.push({ from: n.start, to: n.end, put: line(v) });
  /** The spaces and line ends in front of something, to put more like it. */
  const lead = (at: number) => /\s*$/.exec(text.slice(0, at))![0];

  /** Members of a list or a block: some go, some come after the ones that stay. */
  const members = (n: Node, spots: { from: number; to: number }[], gone: Set<number>, more: Map<number, string[]>) => {
    if (gone.size === spots.length || !spots.length) return false;
    const stay = spots.map((_, i) => i).filter((i) => !gone.has(i));
    for (const i of gone) {
      // With the comma after it, or the one before when it's the last to stay.
      const next = i < stay[stay.length - 1];
      cuts.push(next ? { from: spots[i].from, to: spots[i + 1].from, put: "" } : { from: spots[i - 1].to, to: spots[i].to, put: "" });
    }
    for (const [after, texts] of more) {
      const like = lead(spots[Math.max(after, 0)].from);
      if (after < 0) cuts.push({ from: spots[0].from, to: spots[0].from, put: texts.map((t) => `${t},${like || " "}`).join("") });
      else cuts.push({ from: spots[after].to, to: spots[after].to, put: texts.map((t) => `,${like || " "}${t}`).join("") });
    }
    return !!n;
  };

  const walk = (n: Node, a: Json | undefined, b: Json): void => {
    if (same(a, b)) return;
    if (n.fields && isObject(a) && isObject(b)) {
      const gone = new Set<number>();
      const fresh: string[] = [];
      n.fields.forEach((f, i) => f.key in a && !(f.key in b) && gone.add(i));
      for (const k of Object.keys(b)) {
        const f = n.fields.find((x) => x.key === k);
        if (f) walk(f.value, a[k], b[k]);
        else if (!same(a[k], b[k])) fresh.push(`${JSON.stringify(k)}: ${line(isObject(a[k]) && isObject(b[k]) ? changed(a[k], b[k]) : b[k])}`);
      }
      const last = n.fields.length - 1;
      if ((gone.size || fresh.length) && (gone.has(last) && fresh.length ? true : !members(n, n.fields.map((f) => ({ from: f.at, to: f.value.end })), gone, new Map(fresh.length ? [[last, fresh]] : [])))) throw new Error("whole");
      return;
    }
    if (n.items && Array.isArray(a) && Array.isArray(b) && n.items.length === a.length) {
      const items = n.items;
      if (a.length === b.length) return items.forEach((x, i) => walk(x, a[i], b[i]));
      const spots = items.map((x) => ({ from: x.start, to: x.end }));
      if (b.length < a.length) {
        const gone = new Set<number>();
        let j = 0;
        a.forEach((x, i) => (j < b.length && same(x, b[j]) ? j++ : gone.add(i)));
        if (j === b.length && members(n, spots, gone, new Map())) return;
      } else {
        const more = new Map<number, string[]>();
        let i = 0;
        for (const x of b)
          if (i < a.length && same(x, a[i])) i++;
          else more.set(i - 1, [...(more.get(i - 1) ?? []), line(x)]);
        if (i === a.length && members(n, spots, new Set(), more)) return;
      }
    }
    swap(n, b);
  };
  walk(map(text), before, after);
  cuts.sort((x, y) => x.from - y.from || x.to - y.to);
  let out = "";
  let at = 0;
  for (const c of cuts) {
    // Two neighbours that both go share an edge; anything else that overlaps is a mistake.
    if (c.from < at) {
      if (c.put) throw new Error("whole");
      at = Math.max(at, c.to);
      continue;
    }
    out += text.slice(at, c.from) + c.put;
    at = c.to;
  }
  return out + text.slice(at);
}
/** A block the file left out: only what isn't the default goes in. */
const changed = (a: { [k: string]: Json }, b: { [k: string]: Json }): Json => Object.fromEntries(Object.entries(b).filter(([k, v]) => !same(a[k], v)));

/**
 * The file `from`, with what's different in `to`. `norm` reads text and
 * writes it the editor's way; the outcome has to read as exactly `to`, or
 * the editor's own layout is used after all.
 */
export function keepText(from: string, to: string, norm: (text: string) => string | null): string {
  try {
    const was = norm(from);
    if (was === to) return from;
    if (was) {
      const text = patch(from, JSON.parse(was) as Json, JSON.parse(to) as Json);
      if (norm(text) === to) return text;
    }
  } catch {
    // Its own layout, then.
  }
  return from.includes("\r\n") ? to.replace(/\r?\n/g, "\r\n") : to;
}
