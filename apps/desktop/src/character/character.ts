// A drawn-style character as a small text file: how tall, which face, which
// hair and what it wears. The app turns those numbers into skin, cloth, bones
// and moves, so the file stays short enough to read and to change by hand.
import { colourOf, LIGHT, readScene, writeScene, type Light, type Move, type PartOf3D, type Three } from "../scene/scene.ts";

export const FRINGES = ["swept", "straight", "parted", "spiky", "long", "none"] as const;
export const BACKS = ["short", "bob", "long", "ponytail", "twintails", "bun", "none"] as const;
export const MOUTHS = ["smile", "flat", "open", "grin", "frown", "small"] as const;
export const EARS = ["round", "pointed", "none"] as const;
export const NECKS = ["round", "v", "high", "collar", "hood"] as const;
export const SHOES = ["shoes", "boots", "sneakers"] as const;
export const GARMENTS = ["top", "coat", "trousers", "skirt", "socks", "shoes", "gloves", "belt", "scarf"] as const;
export type Fringe = (typeof FRINGES)[number];
export type Back = (typeof BACKS)[number];
export type Mouth = (typeof MOUTHS)[number];
export type Garment = (typeof GARMENTS)[number];

/** 1 is the usual size of everything here, unless it says otherwise. */
export interface Body { build: number; shoulders: number; chest: number; waist: number; hips: number; arms: number; legs: number; bust: number }
export interface Face {
  /** wide, tall and gap: 1 is usual. tilt: degrees, outer corner up. lid: 0 open to 1 shut. */
  eyes: { wide: number; tall: number; tilt: number; gap: number; lid: number; lash: number };
  /** tilt: degrees, inner end down is above zero. high: 0 is usual. */
  brows: { thick: number; tilt: number; high: number };
  mouth: Mouth;
  /** How wide the mouth is. */
  wide: number;
  blush: number;
  /** How narrow the chin is. */
  chin: number;
  ears: (typeof EARS)[number];
  marks: { kind: "mole" | "freckles" | "line"; at: [number, number]; to?: [number, number]; color?: string }[];
}
/** One lock of hair. Lengths count in heads. */
export interface Lock {
  /** Where it grows: degrees around the head (0 in front, 90 on its left) and how high, 0 the chin and 1 the crown. */
  from: [number, number];
  long: number;
  wide: number;
  /** How far it stands off the head. */
  out: number;
  /** Bends the end: above zero turns it out, below zero in. */
  curl: number;
  /** Degrees it leans to its left. */
  lean: number;
  color?: string;
  mirror?: boolean;
}
export interface Hair {
  color: string;
  /** The colour the ends turn into. */
  tips?: string;
  fringe: Fringe;
  back: Back;
  /** How far down the longest hair reaches, in heads from the crown. */
  long: number;
  /** Two locks in front of the ears, in heads. 0 leaves them out. */
  sides: number;
  /** Degrees around where the hair parts. */
  part: number;
  full: number;
  messy: number;
  shine: number;
  locks: Lock[];
}
export interface Wear {
  kind: Garment;
  color: string;
  trim?: string;
  /** What shows on the inside of a coat, a skirt or a hood. */
  inside?: string;
  hide?: boolean;
  /** Each kind reads its own: see WEAR. */
  [key: string]: unknown;
}
export interface Character {
  name: string;
  tall: number;
  heads: number;
  colors: Record<string, string>;
  body: Body;
  face: Face;
  hair: Hair;
  wear: Wear[];
  /** Parts as in a 3D scene file, each `on` a bone. */
  extras: PartOf3D[];
  moves: Move[];
  light: Light;
  ground: string | null;
}

type Range = [usual: number, low: number, high: number, what: string];
/** What each garment can be told. Numbers have a usual value and limits, words a list. */
export const WEAR: Record<Garment, Record<string, Range | readonly string[]>> = {
  top: { sleeve: [0.35, 0, 1, "Sleeve"], loose: [0.3, 0, 1.5, "Loose"], long: [0.35, 0, 1, "Length"], flare: [0, 0, 1, "Wide cuffs"], band: [0, 0, 0.06, "Trim"], stripe: [0, 0, 6, "Stripes"], neck: NECKS },
  coat: { sleeve: [1, 0, 1, "Sleeve"], loose: [0.7, 0, 1.5, "Loose"], long: [0.5, 0, 1.6, "Length"], flare: [0.2, 0, 1, "Wide cuffs"], open: [0.09, 0, 0.3, "Open"], band: [0.012, 0, 0.06, "Trim"], neck: NECKS },
  trousers: { long: [1, 0.05, 1, "Length"], loose: [0.25, 0, 1.5, "Loose"], flare: [0, 0, 1, "Wide legs"], band: [0, 0, 0.06, "Trim"] },
  skirt: { long: [0.45, 0.1, 1.6, "Length"], flare: [0.6, 0, 1.5, "Flare"], pleats: [16, 0, 40, "Pleats"], high: [0.5, 0, 1, "Waist"], band: [0.01, 0, 0.08, "Trim"] },
  socks: { long: [0.5, 0.05, 1, "Length"], band: [0, 0, 0.06, "Trim"] },
  shoes: { high: [0.1, 0, 1, "Height"], sole: [0.02, 0.004, 0.08, "Sole"], style: SHOES },
  gloves: { long: [0.15, 0, 1, "Length"], loose: [0.05, 0, 1, "Loose"], band: [0, 0, 0.06, "Trim"] },
  belt: { high: [0.35, 0, 1, "Height"], wide: [0.035, 0.01, 0.12, "Width"] },
  scarf: { long: [0.4, 0, 1.2, "Ends"], loose: [0.5, 0, 1.5, "Loose"] },
};
export const isRange = (r: Range | readonly string[] | undefined): r is Range => !!r && typeof r[0] === "number";
export const wearNumber = (w: Wear, key: string): number => (typeof w[key] === "number" ? (w[key] as number) : (WEAR[w.kind][key] as Range)[0]);
export const wearWord = (w: Wear, key: string): string => (typeof w[key] === "string" ? (w[key] as string) : (WEAR[w.kind][key] as readonly string[])[0]);

export const BODY: Record<keyof Body, Range> = {
  build: [1, 0.7, 1.6, "Build"], shoulders: [1, 0.7, 1.5, "Shoulders"], chest: [1, 0.7, 1.5, "Chest"], waist: [1, 0.7, 1.8, "Waist"], hips: [1, 0.7, 1.5, "Hips"], arms: [1, 0.6, 2, "Arms"], legs: [1, 0.85, 1.15, "Leg length"], bust: [0.5, 0, 1.5, "Bust"],
};
export const EYES: Record<keyof Face["eyes"], Range> = {
  wide: [1, 0.6, 1.4, "Eye width"], tall: [1, 0.4, 1.5, "Eye height"], tilt: [4, -20, 25, "Eye tilt"], gap: [1, 0.7, 1.4, "Eye gap"], lid: [0, 0, 1, "Lids"], lash: [1, 0, 2, "Lashes"],
};
export const BROWS: Record<keyof Face["brows"], Range> = { thick: [1, 0, 3, "Brows"], tilt: [0, -25, 25, "Brow tilt"], high: [0, -1, 1, "Brow lift"] };
export const FACE = { wide: [1, 0.4, 2, "Mouth"], blush: [0.35, 0, 1, "Blush"], chin: [1, 0.7, 1.4, "Chin"] } satisfies Record<string, Range>;
export const HAIR = { long: [1.6, 0.3, 5, "Length"], sides: [0.7, 0, 4, "Side locks"], part: [18, -80, 80, "Parting"], full: [1, 0.6, 1.8, "Volume"], messy: [0.3, 0, 1, "Messy"], shine: [0.7, 0, 1, "Shine"] } satisfies Record<string, Range>;
const LOCK = { long: [0.8, 0.05, 5, "Length"], wide: [0.14, 0.02, 0.6, "Width"], out: [0, -0.5, 1, "Stands off"], curl: [0, -2, 2, "Curl"], lean: [0, -90, 90, "Lean"] } satisfies Record<string, Range>;
/** The usual light: from the front left, so a face has a lit side and a shaded one. */
export const PORTRAIT: Light = { ...LIGHT, from: 32, high: 38, color: "#fff8f0" };

const HEX = /^#[0-9a-f]{6}$/i;
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown>[] : []);

/** A file with mistakes still opens: what's wrong falls back to the usual and is named. */
export function readCharacter(source: string): { character: Character; problems: string[] } {
  const problems: string[] = [];
  const say = (s: string) => void (problems.length < 20 && problems.push(s));
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(source) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
  } catch (e) {
    throw new Error(`This isn't a character file yet: ${e instanceof Error && e.message ? e.message : "it should be one { … } block"}`);
  }
  for (const k of ["colors", "body", "face", "hair"]) if (raw[k] != null && (typeof raw[k] !== "object" || Array.isArray(raw[k]))) say(`${k} should be a { … } block.`);
  for (const k of ["wear", "extras", "moves"]) if (raw[k] != null && !Array.isArray(raw[k])) say(`${k} should be a [ … ] list.`);
  /** A word it doesn't know does nothing, and whoever wrote it should hear so. */
  const only = (o: Record<string, unknown>, known: string[], where: string) => {
    for (const k of Object.keys(o)) if (!known.includes(k)) say(`${where} has ${k}, which it doesn't know. It takes ${known.join(", ")}.`);
  };
  const num = (v: unknown, r: Range, where: string) => {
    if (v == null) return r[0];
    if (typeof v !== "number" || !Number.isFinite(v)) return say(`${where} should be a number from ${r[1]} to ${r[2]}.`), r[0];
    if (v < r[1] || v > r[2]) say(`${where} is ${v}; it goes from ${r[1]} to ${r[2]}.`);
    return Math.min(r[2], Math.max(r[1], v));
  };
  const word = <T extends string>(v: unknown, of: readonly T[], where: string): T => {
    if (v == null) return of[0];
    if (!of.includes(v as T)) return say(`${where} is ${String(v)}. It can be ${of.join(", ")}.`), of[0];
    return v as T;
  };
  const all = <K extends string>(v: unknown, of: Record<K, Range>, where: string): Record<K, number> => {
    const o = obj(v);
    if (v != null && !where.startsWith("Face") && !where.startsWith("Hair") && !where.startsWith("Lock")) only(o, Object.keys(of), where.replace(/:$/, ""));
    return Object.fromEntries(Object.entries<Range>(of).map(([k, r]) => [k, num(o[k], r, `${where} ${k}`)])) as Record<K, number>;
  };
  const colors: Record<string, string> = { skin: "#fbe3d6", hair: "#2f3a5f", eye: "#3f86d6" };
  for (const [k, v] of Object.entries(obj(raw.colors))) if (typeof v === "string" && HEX.test(v)) colors[k] = v.toLowerCase();
    else say(`The colour ${k} should look like #e08a3c.`);
  const colour = (v: unknown, or: string, where: string): string => {
    if (typeof v === "string" && (HEX.test(v) || colors[v])) return v;
    if (v != null) say(`${where} uses the colour ${String(v)}, which isn't in the list of colours.`);
    return or;
  };
  const maybe = (v: unknown, where: string) => (v == null ? undefined : colour(v, "", where) || undefined);

  const f = obj(raw.face);
  only(f, ["eyes", "brows", "mouth", "ears", "marks", ...Object.keys(FACE)], "The face");
  const face: Face = {
    eyes: all(f.eyes, EYES, "Eyes:"),
    brows: all(f.brows, BROWS, "Brows:"),
    mouth: word(f.mouth, MOUTHS, "The mouth"),
    ...all(f, FACE, "Face:"),
    ears: word(f.ears, EARS, "The ears"),
    marks: list(f.marks).slice(0, 30).flatMap((m) => {
      const pair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number") ? [v[0], v[1]] : null);
      const at = pair(m.at);
      if (!at) return say("A mark on the face needs an at, like [0.12, 0.3]."), [];
      const to = pair(m.to);
      return [{ kind: word(m.kind, ["mole", "freckles", "line"] as const, "A mark"), at, ...(to && { to }), ...(maybe(m.color, "A mark") && { color: maybe(m.color, "A mark") }) }];
    }),
  };
  const h = obj(raw.hair);
  only(h, ["color", "tips", "fringe", "back", "locks", ...Object.keys(HAIR)], "The hair");
  const hair: Hair = {
    color: colour(h.color, "hair", "The hair"),
    ...(maybe(h.tips, "The hair") && { tips: maybe(h.tips, "The hair") }),
    fringe: word(h.fringe, FRINGES, "The fringe"),
    back: word(h.back, BACKS, "The hair at the back"),
    ...all(h, HAIR, "Hair:"),
    locks: list(h.locks).slice(0, 80).flatMap((l, i) => {
      const from = Array.isArray(l.from) && l.from.length === 2 && l.from.every((n) => typeof n === "number") ? (l.from as [number, number]) : null;
      if (!from) return say(`Lock ${i + 1} needs a from, like [40, 0.9].`), [];
      return [{ from: [Math.max(-360, Math.min(360, from[0])), Math.max(0.05, Math.min(1, from[1]))] as [number, number], ...all(l, LOCK, `Lock ${i + 1}:`), ...(maybe(l.color, `Lock ${i + 1}`) && { color: maybe(l.color, `Lock ${i + 1}`) }), ...(l.mirror === true && { mirror: true }) }];
    }),
  };
  const wear: Wear[] = [];
  for (const w of list(raw.wear).slice(0, 30)) {
    const kind = w.kind as Garment;
    if (!GARMENTS.includes(kind)) {
      say(`Something it wears is a ${String(w.kind)}. It can be ${GARMENTS.join(", ")}.`);
      continue;
    }
    const out: Wear = { kind, color: colour(w.color, "#8a93a6", `The ${kind}`) };
    for (const k of ["trim", "inside"] as const) if (w[k] != null) out[k] = maybe(w[k], `The ${kind}`);
    if (w.hide === true) out.hide = true;
    for (const [k, r] of Object.entries(WEAR[kind])) if (w[k] != null) out[k] = isRange(r) ? num(w[k], r, `The ${kind}: ${k}`) : word(w[k], r, `The ${kind}: ${k}`);
    for (const k of Object.keys(w)) if (!(k in out) && !["kind", "color", "trim", "inside", "hide"].includes(k)) say(`The ${kind} has ${k}, which it doesn't know. It takes color, trim, inside, ${Object.keys(WEAR[kind]).join(", ")}.`);
    wear.push(out);
  }
  // Extras are parts of a scene, so the scene reader checks them. A bone stands in as a part they sit on.
  const bones = new Set(BONES);
  const extras: PartOf3D[] = [];
  if (Array.isArray(raw.extras) && raw.extras.length) {
    const on = new Map<string, string>();
    const parts = list(raw.extras).map((p, i) => {
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : `Extra ${i + 1}`;
      const to = typeof p.on === "string" ? p.on : "head";
      if (!bones.has(to) && !list(raw.extras).some((q) => q.name === to)) say(`${name} sits on ${to}. The bones are ${BONES.join(", ")}.`);
      on.set(name, bones.has(to) ? to : list(raw.extras).some((q) => q.name === to) ? to : "head");
      return { ...p, name, on: bones.has(to) ? undefined : p.on };
    });
    const read = readScene(JSON.stringify({ colors, parts }));
    for (const p of read.scene.parts) extras.push({ ...p, on: p.on ?? on.get(p.name) ?? "head" });
    read.problems.forEach(say);
  }
  const moves: Move[] = [];
  for (const m of list(raw.moves).slice(0, 20)) {
    const move: Move = { name: String(m.name ?? `Move ${moves.length + 1}`), long: num(m.long, [2, 0.1, 60, ""], "A move's length"), parts: {} };
    for (const [bone, keys] of Object.entries(obj(m.parts))) {
      if (!bones.has(bone)) {
        say(`The move ${move.name} moves ${bone}. The bones are ${BONES.join(", ")}.`);
        continue;
      }
      const three = (v: unknown): Three | undefined => (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number") ? (v as Three) : undefined);
      const ks = list(keys).map((k) => ({ t: num(k.t, [0, 0, move.long, ""], `${move.name}: t`), ...(three(k.turn) && { turn: three(k.turn) }), ...(three(k.at) && { at: three(k.at) }) }));
      if (ks.length) move.parts[bone] = ks.sort((a, b) => a.t - b.t);
    }
    if (Object.keys(move.parts).length) moves.push(move);
  }
  const l = obj(raw.light);
  const light: Light = {
    from: num(l.from, [PORTRAIT.from, -360, 360, ""], "Light: from"), high: num(l.high, [PORTRAIT.high, -10, 90, ""], "Light: high"),
    color: typeof l.color === "string" && HEX.test(l.color) ? l.color.toLowerCase() : PORTRAIT.color,
    strength: num(l.strength, [PORTRAIT.strength, 0, 12, ""], "Light: strength"), fill: num(l.fill, [PORTRAIT.fill, 0, 4, ""], "Light: fill"),
  };
  return {
    character: {
      name: typeof raw.name === "string" ? raw.name : "Character",
      tall: num(raw.tall, [1.65, 0.3, 4, ""], "tall"),
      heads: num(raw.heads, [6.5, 2.5, 9, ""], "heads"),
      colors, body: all(raw.body, BODY, "Body:"), face, hair, wear, extras, moves, light,
      ground: typeof raw.ground === "string" ? colour(raw.ground, "#e9e6e1", "The ground") : null,
    },
    problems,
  };
}

const flat = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (typeof x === "number" ? Math.round(x * 1e4) / 1e4 : x)).replace(/([,:])(?=\S)(?=(?:[^"]*"[^"]*")*[^"]*$)/g, "$1 ");
const changed = (o: object, of: Record<string, Range>) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !of[k] || v !== of[k][0]));

/** Back to text: one thing to a line, and only what isn't as usual. */
export function writeCharacter(c: Character): string {
  const { eyes, brows, marks, ...face } = c.face;
  const { locks, ...hair } = c.hair;
  const lines = (name: string, all: unknown[]) => (all.length ? `,\n  "${name}": [\n${all.map((x) => `    ${flat(x)}`).join(",\n")}\n  ]` : "");
  const scene = c.extras.length ? /"parts": (\[[\s\S]*\n {2}\])/.exec(writeScene({ name: "", colors: c.colors, ground: null, light: c.light, parts: c.extras, moves: [] }))?.[1] : null;
  const move = (m: Move) => `    {"name": ${JSON.stringify(m.name)}, "long": ${m.long}, "parts": {\n${Object.entries(m.parts).map(([k, v]) => `      ${JSON.stringify(k)}: ${flat(v)}`).join(",\n")}\n    }}`;
  return `{
  "character": 1,
  "name": ${JSON.stringify(c.name)},
  "tall": ${c.tall},
  "heads": ${c.heads},
  "colors": ${flat(c.colors)},${c.ground ? `\n  "ground": ${JSON.stringify(c.ground)},` : ""}
  "light": ${flat(c.light)},
  "body": ${flat(changed(c.body, BODY))},
  "face": ${flat({ eyes: changed(eyes, EYES), brows: changed(brows, BROWS), ...changed(face, FACE), ...(marks.length && { marks }) })},
  "hair": ${locks.length ? `${flat(changed(hair, HAIR)).slice(0, -1)}, "locks": [\n${locks.map((l) => `    ${flat(changed(l, LOCK))}`).join(",\n")}\n  ]}` : flat(changed(hair, HAIR))}${lines("wear", c.wear)}${scene ? `,\n  "extras": ${scene}` : ""}${c.moves.length ? `,\n  "moves": [\n${c.moves.map(move).join(",\n")}\n  ]` : ""}
}
`;
}

const SIDED = ["shoulder", "upper arm", "lower arm", "hand", "fingers", "thumb", "upper leg", "lower leg", "foot", "toes"];
/** The bones a move can turn and an extra can sit on. */
export const BONES: string[] = ["hips", "spine", "chest", "neck", "head", ...["left", "right"].flatMap((s) => SIDED.map((b) => `${s} ${b}`))];
export const paintOf = (c: Character, name: string) => colourOf({ colors: c.colors } as never, name);
export const withWear = (c: Character, i: number, change: Partial<Wear>): Character => ({ ...c, wear: c.wear.map((w, k) => (k === i ? ({ ...w, ...change } as Wear) : w)) });
