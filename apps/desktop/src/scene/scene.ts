// A 3D scene or character as a small text file: named parts, named colours,
// a light and simple moves. A session writes it, the Studio draws and edits
// it, and it leaves as a .glb file for Blender or a game engine.

export const SHAPES = ["ball", "box", "can", "cone", "pill", "ring", "tube", "spin", "flat"] as const;
export type Shape = (typeof SHAPES)[number];
export const FINISHES = ["matte", "satin", "glossy", "metal", "glass", "glow", "cloth"] as const;
export type Finish = (typeof FINISHES)[number];
export type Three = [number, number, number];

/** One simple form. Sizes are the full width, height and depth, in metres; y is up and z points at you. */
export interface Form {
  shape: Shape;
  size: Three;
  at: Three;
  /** Degrees around x, y and z. */
  turn: Three;
  /** A name from the scene's colours, or #rrggbb. */
  color: string;
  /** How round a box's edges are; how thick a ring or tube is. */
  round?: number;
  /** How wide the top is beside the bottom, for a can or a pill. */
  top?: number;
  /** tube: points it runs through. spin: [radius, height] pairs. flat: [x, y] pairs of the outline. */
  points?: number[][];
  /** Carves this out of the clay instead of adding it. */
  cut?: boolean;
}
export interface PartOf3D extends Form {
  name: string;
  finish: Finish;
  /** The part it sits on and moves with. `at` counts from there. */
  on?: string;
  /** Makes a second one on the other side (x). */
  mirror?: boolean;
  /** This many of them in a circle around the up axis. */
  around?: number;
  /** Clay: these forms melt into one smooth shape, `soft` metres at the joins. */
  of?: Form[];
  soft?: number;
  /** The joint that turns go around, like a shoulder, counted from the part's middle. It moves nothing by itself:
   *  `at` stays the middle of a part that isn't turned, and what sits on the part counts from there too. */
  hinge?: Three;
  hide?: boolean;
}
export interface Move {
  name: string;
  /** Seconds, then it starts again. */
  long: number;
  /** Per part: what it does at which second. */
  parts: Record<string, { t: number; turn?: Three; at?: Three; size?: number }[]>;
}
export interface Light {
  /** Degrees around: 0 is in front, 90 is from the right. */
  from: number;
  /** Degrees up. */
  high: number;
  color: string;
  strength: number;
  /** Light from everywhere. */
  fill: number;
}
export interface Scene {
  name: string;
  colors: Record<string, string>;
  ground: string | null;
  light: Light;
  parts: PartOf3D[];
  moves: Move[];
}

export const LIGHT: Light = { from: 35, high: 45, color: "#fff4e6", strength: 1.9, fill: 0.45 };
/** Lights by name, for one press or one word. */
export const LIGHTS: Record<string, Light> = {
  Studio: LIGHT,
  Morning: { from: 70, high: 18, color: "#ffd9ae", strength: 2.8, fill: 0.45 },
  Noon: { from: 20, high: 78, color: "#ffffff", strength: 3, fill: 0.7 },
  Sunset: { from: -75, high: 10, color: "#ff9a5c", strength: 3.2, fill: 0.35 },
  Night: { from: -40, high: 40, color: "#8fb0ff", strength: 1.3, fill: 0.16 },
  Rim: { from: 160, high: 30, color: "#ffffff", strength: 4, fill: 0.2 },
  Flat: { from: 0, high: 60, color: "#ffffff", strength: 0.6, fill: 1.3 },
};

const HEX = /^#[0-9a-f]{6}$/i;
export const colourOf = (s: Scene, c: string) => (HEX.test(c) ? c : (s.colors[c] ?? "#b9bdc4"));
/** The parts this one really makes: a mirror gives two. */
export const madeNames = (p: PartOf3D): string[] => (p.mirror ? [`${p.name} left`, `${p.name} right`] : p.around ? Array.from({ length: p.around }, (_, i) => `${p.name} ${i + 1}`) : [p.name]);
/** Which part of the file a thing on the stage came from. */
export const sourceOf = (s: Scene, name: string) => s.parts.find((p) => p.name === name || madeNames(p).includes(name)) ?? null;

/** A file with mistakes still opens: what's wrong is left out and named. */
export function readScene(source: string): { scene: Scene; problems: string[] } {
  const problems: string[] = [];
  const say = (s: string) => void (problems.length < 20 && problems.push(s));
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(source) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
  } catch (e) {
    throw new Error(`This isn't a scene file yet: ${e instanceof Error && e.message ? e.message : "it should be one { … } block"}`);
  }
  const num = (v: unknown, or: number, low = -1000, high = 1000) => (typeof v === "number" && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : or);
  const three = (v: unknown, or: Three): Three => (typeof v === "number" ? [v, v, v] : Array.isArray(v) && v.length === 3 ? [num(v[0], or[0]), num(v[1], or[1]), num(v[2], or[2])] : or);
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);

  const colors: Record<string, string> = {};
  for (const [k, v] of Object.entries((raw.colors as object) ?? {})) if (typeof v === "string" && HEX.test(v)) colors[k] = v.toLowerCase();
    else say(`The colour ${k} should look like #e08a3c.`);
  const colour = (v: unknown, where: string) => {
    if (typeof v === "string" && (HEX.test(v) || colors[v])) return v;
    if (v != null) say(`${where} uses the colour ${String(v)}, which isn't in the list of colours.`);
    return Object.keys(colors)[0] ?? "#b9bdc4";
  };
  const form = (o: Record<string, unknown>, where: string, clay = false): Form | null => {
    let shape = o.shape as Shape;
    if (!SHAPES.includes(shape)) {
      if (!clay) say(`${where} has the shape ${String(o.shape)}. It can be ${SHAPES.join(", ")}.`);
      if (!clay) return null;
      shape = "ball";
    }
    const size = three(o.size, [1, 1, 1]).map((n) => Math.max(0.001, Math.abs(n))) as Three;
    const f: Form = { shape, size, at: three(o.at, [0, 0, 0]), turn: three(o.turn, [0, 0, 0]), color: colour(o.color, where) };
    if (o.round != null) f.round = num(o.round, 0, 0, 100);
    if (o.top != null) f.top = num(o.top, 1, 0, 10);
    if (o.cut === true) f.cut = true;
    if (Array.isArray(o.points)) f.points = (o.points as unknown[]).filter((p): p is number[] => Array.isArray(p) && p.length >= 2 && p.every((n) => typeof n === "number" && Number.isFinite(n))).slice(0, 400);
    const need = shape === "tube" || shape === "spin" ? 2 : shape === "flat" ? 3 : 0;
    if (need > (f.points?.length ?? 0)) return say(`${where} is a ${shape}, which needs at least ${need} points.`), null;
    return f;
  };

  const parts: PartOf3D[] = [];
  const names = new Set<string>();
  for (const [i, o] of list(raw.parts).slice(0, 600).entries()) {
    let name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : `Part ${i + 1}`;
    for (let n = 2; names.has(name); n++) name = `${name.replace(/ \d+$/, "")} ${n}`;
    const clay = Array.isArray(o.of);
    const f = form(o, name, clay);
    if (!f) continue;
    const p: PartOf3D = { name, ...f, finish: FINISHES.includes(o.finish as Finish) ? (o.finish as Finish) : "satin" };
    if (clay) {
      p.of = list(o.of).slice(0, 60).map((x) => form({ ...x, color: x.color ?? o.color }, name)).filter((x): x is Form => !!x && ["ball", "box", "pill", "can", "cone"].includes(x.shape));
      if (!p.of.some((x) => !x.cut)) {
        say(`${name} has nothing to melt together.`);
        continue;
      }
      p.soft = num(o.soft, 0.05, 0, 10);
      if (!("size" in o)) p.size = [1, 1, 1];
    }
    if (typeof o.on === "string") p.on = o.on;
    if (o.hinge != null) p.hinge = three(o.hinge, [0, 0, 0]);
    if (o.mirror === true) p.mirror = true;
    if (o.around != null) p.around = Math.round(num(o.around, 1, 1, 200));
    if (o.hide === true) p.hide = true;
    names.add(name);
    parts.push(p);
  }
  // What a part sits on has to exist, and can't in the end sit on itself.
  for (const p of parts) {
    if (!p.on) continue;
    const seen = new Set([p.name]);
    let on: string | undefined = p.on;
    while (on) {
      const next = parts.find((q) => q.name === on || madeNames(q).includes(on!));
      if (!next || seen.has(next.name)) {
        say(next ? `${p.name} ends up sitting on itself.` : `${p.name} sits on ${on}, which isn't there.`);
        delete p.on;
        break;
      }
      seen.add(next.name);
      on = next.on;
    }
  }

  const made = new Set(parts.flatMap(madeNames));
  const moves: Move[] = [];
  for (const o of list(raw.moves).slice(0, 40)) {
    const m: Move = { name: String(o.name ?? `Move ${moves.length + 1}`), long: num(o.long, 2, 0.05, 600), parts: {} };
    for (const [part, keys] of Object.entries((o.parts as object) ?? {})) {
      if (!made.has(part)) {
        say(`The move ${m.name} moves ${part}, which isn't there.`);
        continue;
      }
      const ks = list(keys).map((k) => ({
        t: num(k.t, 0, 0, m.long),
        ...(k.turn != null && { turn: three(k.turn, [0, 0, 0]) }),
        ...(k.at != null && { at: three(k.at, [0, 0, 0]) }),
        ...(k.size != null && { size: num(k.size, 1, 0.001, 100) }),
      }));
      if (ks.length) m.parts[part] = ks.sort((a, b) => a.t - b.t);
    }
    if (Object.keys(m.parts).length) moves.push(m);
  }
  const l = (raw.light ?? {}) as Record<string, unknown>;
  const light: Light = {
    from: num(l.from, LIGHT.from, -360, 360),
    high: num(l.high, LIGHT.high, -10, 90),
    color: typeof l.color === "string" && HEX.test(l.color) ? l.color.toLowerCase() : LIGHT.color,
    strength: num(l.strength, LIGHT.strength, 0, 12),
    fill: num(l.fill, LIGHT.fill, 0, 4),
  };
  if (!parts.length) say("There are no parts yet.");
  return { scene: { name: typeof raw.name === "string" ? raw.name : "Scene", colors, ground: typeof raw.ground === "string" ? colour(raw.ground, "The ground") : null, light, parts, moves }, problems };
}

const flat = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (typeof x === "number" ? Math.round(x * 1e4) / 1e4 : x)).replace(/([,:])(?=\S)(?=(?:[^"]*"[^"]*")*[^"]*$)/g, "$1 ");
const same = (a: Three, n: number) => a.every((x) => x === n);
const formOut = (f: Form, color?: string) => ({
  shape: f.shape,
  ...((!same(f.size, 1) || f.shape !== "ball") && { size: f.size }),
  ...(!same(f.at, 0) && { at: f.at }),
  ...(!same(f.turn, 0) && { turn: f.turn }),
  ...(f.color !== color && { color: f.color }),
  ...(f.round != null && { round: f.round }),
  ...(f.top != null && { top: f.top }),
  ...(f.points && { points: f.points }),
  ...(f.cut && { cut: true }),
});

/** Back to text, one part to a line, so it reads well and a change is a small one. */
export function writeScene(s: Scene): string {
  const part = (p: PartOf3D) => {
    const { shape, ...rest } = formOut(p);
    const o = {
      name: p.name,
      ...(p.of ? { ...rest, size: undefined, ...(!same(p.size, 1) && { size: p.size }) } : { shape, ...rest }),
      ...(p.finish !== "satin" && { finish: p.finish }),
      ...(p.on && { on: p.on }),
      ...(p.hinge && { hinge: p.hinge }),
      ...(p.mirror && { mirror: true }),
      ...(p.around && { around: p.around }),
      ...(p.hide && { hide: true }),
    };
    if (!p.of) return `    ${flat(o)}`;
    const head = flat({ ...o, soft: p.soft });
    return `    ${head.slice(0, -1)}, "of": [\n${p.of.map((f) => `      ${flat(formOut(f, p.color))}`).join(",\n")}\n    ]}`;
  };
  const move = (m: Move) => `    {"name": ${JSON.stringify(m.name)}, "long": ${m.long}, "parts": {\n${Object.entries(m.parts).map(([k, v]) => `      ${JSON.stringify(k)}: ${flat(v)}`).join(",\n")}\n    }}`;
  return `{
  "scene": 1,
  "name": ${JSON.stringify(s.name)},
  "colors": ${flat(s.colors)},${s.ground ? `\n  "ground": ${JSON.stringify(s.ground)},` : ""}
  "light": ${flat(s.light)},
  "parts": [
${s.parts.map(part).join(",\n")}
  ]${s.moves.length ? `,\n  "moves": [\n${s.moves.map(move).join(",\n")}\n  ]` : ""}
}
`;
}

export const withPart = (s: Scene, name: string, change: Partial<PartOf3D>): Scene => ({ ...s, parts: s.parts.map((p) => (p.name === name ? { ...p, ...change } : p)) });
/** Gives one part its own colour. On clay, that's every form that had the part's colour. */
export function paint(s: Scene, name: string, color: string): Scene {
  const p = s.parts.find((x) => x.name === name);
  return p ? withPart(s, name, { color, ...(p.of && { of: p.of.map((f) => (f.color === p.color ? { ...f, color } : f)) }) }) : s;
}
/** Changes a named colour, everywhere it's used. */
export const recolour = (s: Scene, key: string, color: string): Scene => ({ ...s, colors: { ...s.colors, [key]: color } });
export const dropPart = (s: Scene, name: string): Scene => {
  const gone = new Set([name]);
  for (let n = 0; n !== gone.size; ) {
    n = gone.size;
    for (const p of s.parts) {
      const on = p.on && sourceOf(s, p.on)?.name;
      if (on && gone.has(on)) gone.add(p.name);
    }
  }
  const made = new Set(s.parts.filter((p) => gone.has(p.name)).flatMap(madeNames));
  return { ...s, parts: s.parts.filter((p) => !gone.has(p.name)), moves: s.moves.map((m) => ({ ...m, parts: Object.fromEntries(Object.entries(m.parts).filter(([k]) => !made.has(k))) })).filter((m) => Object.keys(m.parts).length) };
};
