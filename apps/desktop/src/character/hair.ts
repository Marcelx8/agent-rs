// Hair: a cap over the skull and pointed locks that follow the head, fall past
// it and rest on the shoulders. Long locks hang on their own bones.
import { paintOf, type Character, type Lock } from "./character.ts";
import type { Frame } from "./body.ts";
import { away, clip, cross, joined, lump, mix, net, onEach, smooth, unit, type Field, type Form, type Skin, type V3 } from "./form.ts";
import { headSkin, onBone, placed, type HeadParts } from "./head.ts";
import { blend, ink, Sheet, type Ink, type Point } from "./paint.ts";

export type Swing = "back" | "front" | "cloth" | "tail";
/** Bones that swing by themselves, one after another. */
export interface Chain { name: string; on: number; first: number; points: V3[]; swing: Swing }
/** Adds a chain of bones to the frame and says where it starts. */
export function hang(f: Frame, chains: Chain[], name: string, on: number, points: V3[], swing: Swing): Chain {
  const first = f.joints.length;
  points.slice(0, -1).forEach((at, i) => f.joints.push({ name: `${name} ${i + 1}`, at, on: i ? first + i - 1 : on }));
  const c = { name, on, first, points, swing };
  chains.push(c);
  return c;
}

interface Strand extends Lock {
  /** Strands of one group share their bones. */
  group?: string;
  swing?: Swing;
  /** Where a tail is tied, in heads from the chin, when it doesn't grow from the skull. */
  tie?: V3;
  /** Lies flat on the head from its root to the tie, and ends there. */
  combed?: boolean;
  thick?: number;
  blunt?: number;
}

const rad = Math.PI / 180;
/** How wide a lock still is on its way down: a leaf's point, or a cut end. */
const tip = (t: number, blunt: number) => {
  const x = Math.max(0, (t - 0.4) / 0.6);
  const end = Math.max(0, (t - 0.9) / 0.1);
  return mix(1 - x ** 1.7, (1 - 0.35 * x) * Math.sqrt(1 - end * end * 0.98), blunt);
};
/** The same numbers every time, so a file always gives the same hair. */
const chance = (seed: number) => {
  let s = seed * 7919 + 17;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s & 0xffffff) / 0xffffff;
  };
};

/** The locks a style is made of. Your own come on top. */
export function strandsOf(c: Character): Strand[] {
  const h = c.hair;
  const all: Strand[] = [];
  const rnd = chance(11);
  const wild = (n: number) => (rnd() * 2 - 1) * n * h.messy;
  const add = (s: Partial<Strand> & { from: [number, number]; long: number; wide: number }) => all.push({ ...s, out: s.out ?? 0, long: s.long * (1 + wild(0.22)), lean: (s.lean ?? 0) + wild(22), curl: (s.curl ?? 0) + wild(0.6) });
  const reach = Math.max(0.3, h.long);

  const back = (from: number, to: number, n: number, up: number, long: number, wide: number, more: Partial<Strand> = {}, groups = 0) => {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      add({ from: [mix(from, to, t), up], long: long * (1 - 0.1 * Math.abs(2 * t - 1) + (i % 2) * 0.06), wide, ...more, ...(groups && { group: `hair back ${Math.min(groups, 1 + Math.floor(t * groups))}`, swing: "back" as const }) });
    }
  };
  switch (h.back) {
    case "short":
      back(82, 278, 11, 0.9, 0.8 + 0.12 * reach, 0.3, { curl: 0.25 });
      back(92, 268, 10, 0.66, 0.58 + 0.12 * reach, 0.24, { curl: 0.55, out: 0.02 });
      back(108, 252, 8, 0.4, 0.4 + 0.1 * reach, 0.2, { curl: 0.35 });
      break;
    case "bob":
      back(96, 264, 9, 0.55, Math.min(1.5, reach) - 0.42, 0.3, { curl: -0.35, out: -0.03 });
      back(70, 290, 13, 0.93, Math.min(1.6, reach) - 0.08, 0.32, { curl: -0.5, out: 0.03, blunt: 0.5 });
      break;
    case "long":
      back(98, 262, 7, 0.5, reach - 0.42, 0.34, { out: -0.03 }, 5);
      back(74, 286, 13, 0.93, reach - 0.02, 0.36, { out: 0.03 }, 5);
      break;
    case "ponytail": {
      const tie: V3 = [0, 0.8, -0.54];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 360;
        add({ from: [180 + 34 * Math.sin(a * rad), 0.8 + 0.12 * Math.cos(a * rad)], long: reach * (0.9 + (i % 3) * 0.06), wide: 0.24, tie, out: 0.05, group: "ponytail", swing: "tail" });
      }
      // The rest is combed up into it from the hairline all around.
      for (let i = 0; i < 15; i++) {
        const a = 84 + i * (192 / 14);
        const low = Math.abs(a - 180) < 62 ? 0.25 : 0.25 + 0.36 * ((Math.abs(a - 180) - 62) / 34);
        add({ from: [a, low + (i % 2) * 0.03], long: 0.6, wide: 0.17, tie, combed: true, out: 0 });
      }
      break;
    }
    case "twintails":
      for (const s of [1, -1]) {
        const tie: V3 = [s * 0.41, 0.74, -0.12];
        // From the parting down the back of the head, each half is combed to its own side.
        for (let i = 0; i < 7; i++) add({ from: [180 - s * (i ? 3 : 7), 0.97 - i * 0.122], long: 0.6, wide: 0.2, tie, combed: true, thick: 0.2, out: 0 });
        add({ from: [s * 142, 0.21], long: 0.5, wide: 0.16, tie, combed: true, out: 0 });
        add({ from: [s * 116, 0.33], long: 0.5, wide: 0.15, tie, combed: true, out: 0 });
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * 360;
          add({ from: [s * (102 + 20 * Math.sin(a * rad)), 0.74 + 0.08 * Math.cos(a * rad)], long: reach * (0.9 + (i % 3) * 0.07), wide: 0.2, tie, out: 0.04, lean: s * 8, group: s > 0 ? "left tail" : "right tail", swing: "tail" });
        }
      }
      break;
    case "bun":
      back(110, 250, 7, 0.24, 0.16, 0.08, { curl: 0.2 });
      break;
    case "none":
  }
  if (h.sides > 0 && h.back !== "none") for (const s of [1, -1]) {
    const long = h.sides;
    add({ from: [s * 63, 0.88], long: long + 0.24, wide: 0.17, out: 0.03, curl: -0.12, lean: s * 6, ...(long > 0.6 && { group: s > 0 ? "hair left side" : "hair right side", swing: "front" as const }) });
    add({ from: [s * 80, 0.9], long: long * 0.86 + 0.3, wide: 0.2, out: 0.02, curl: 0.05, ...(long > 0.6 && { group: s > 0 ? "hair left side" : "hair right side", swing: "front" as const }) });
  }
  const p = h.part;
  // The fringe grows from the parting and lands in points over the brows.
  const row = (list: [around: number, long: number, wide: number, lean: number][], more: Partial<Strand> = {}) => list.forEach(([a, long, wide, lean]) => add({ from: [a, 0.945], long, wide, lean, out: 0.025, ...more }));
  switch (h.fringe) {
    case "swept":
      row([-52, -36, -20, -4, 12, 28, 44, 58].map((a, i) => [a, 0.6 + (i % 2) * 0.05 + Math.abs(a) * 0.001, 0.17, a < p ? -6 : 8]), { out: 0.012 });
      row([[p + 8, 0.6, 0.17, 16], [p + 24, 0.67, 0.18, 14], [p + 40, 0.76, 0.17, 8]], { out: 0.03 });
      row([[-56, 0.8, 0.17, -4], [-41, 0.7, 0.19, -10], [-25, 0.65, 0.2, -15], [-9, 0.67, 0.2, -18], [p - 11, 0.62, 0.19, -20]], { out: 0.045 });
      row([[-33, 0.6, 0.1, -8], [-1, 0.58, 0.1, -10], [p + 15, 0.56, 0.09, 6]], { out: 0.06 });
      break;
    case "straight":
      row([-58, -42, -27, -13, 1, 14, 28, 43, 58].map((a, i) => [a, 0.63 + Math.abs(a) * 0.0022 + (i % 2) * 0.025, 0.18, a * 0.06]), { blunt: 0.55 });
      row([-35, -6, 20].map((a) => [a, 0.6, 0.1, a * 0.05]), { out: 0.045, blunt: 0.3 });
      break;
    case "parted":
      row([[p + 7, 0.72, 0.18, 34], [p + 20, 0.82, 0.19, 26], [p + 38, 0.88, 0.18, 12], [p - 7, 0.72, 0.18, -34], [p - 20, 0.82, 0.19, -26], [p - 38, 0.88, 0.18, -12], [p - 56, 0.88, 0.17, -5]]);
      break;
    case "spiky":
      row([[-60, 0.72, 0.18, -10], [-44, 0.64, 0.2, -5], [-28, 0.7, 0.19, 8], [-11, 0.62, 0.19, -8], [5, 0.7, 0.19, 7], [21, 0.62, 0.19, -5], [38, 0.7, 0.2, 8], [57, 0.72, 0.18, 10]], { out: 0.04, curl: 0.12 });
      for (let i = 0; i < 9; i++) add({ from: [i * 40 + 12, 0.97], long: 0.36, wide: 0.17, out: 0.1, curl: 0.9 });
      break;
    case "long":
      row([[-56, 0.86, 0.17, -8], [-38, 0.8, 0.18, -10], [-20, 0.74, 0.18, -6], [-4, 0.76, 0.17, 4], [12, 0.66, 0.17, 10], [30, 0.76, 0.18, 12], [50, 0.86, 0.18, 10]]);
      row([[4, 0.7, 0.08, -10], [24, 0.66, 0.09, -8]], { out: 0.05 });
      break;
    case "none":
  }
  for (const [i, l] of h.locks.entries()) for (const s of l.mirror ? [1, -1] : [1]) all.push({ ...l, from: [l.from[0] * s, l.from[1]], lean: l.lean * s, ...(l.long > 0.95 && { group: `lock ${i + 1}${l.mirror ? (s > 0 ? " left" : " right") : ""}`, swing: "front" as const }) });
  return all;
}

/** Everything of the hair as one skin, with its own picture. */
export function buildHair(f: Frame, parts: HeadParts, chains: Chain[], outside: Field): { skin: Skin; sheet: Sheet; ties: Skin | null } | null {
  const c = f.c;
  const h = c.hair;
  const strands = strandsOf(c);
  if (h.back === "none" && h.fringe === "none" && !strands.length) return null;
  const H = f.head;
  const headBone = f.bone("head");
  const lift = 0.05 * h.full;
  const [cx, cy, cz] = [f.chin[0], f.chin[1] + 0.6 * H, f.chin[2] - 0.035 * H];
  const skull: Field = (x, y, z) => Math.min(away(parts.solid[0], x, y, z), away(parts.solid[1], x, y, z));
  const solid: Field = (x, y, z) => Math.min(skull(x, y, z), y < f.chin[1] + 0.15 * H ? outside(x, y, z) : 1e9);
  const slope = (at: Field, p: V3): V3 => {
    const e = 0.004 * H;
    return unit([at(p[0] + e, p[1], p[2]) - at(p[0] - e, p[1], p[2]), at(p[0], p[1] + e, p[2]) - at(p[0], p[1] - e, p[2]), at(p[0], p[1], p[2] + e) - at(p[0], p[1], p[2] - e)]);
  };
  const base = linear(ink(paintOf(c, h.color)));
  const shine = shineOf(c);
  const tips = h.tips ? linear(ink(paintOf(c, h.tips))) : null;
  const pieces: Skin[] = [];

  // The cap, from the head's own form: thin at the hairline, full at the crown.
  if (h.back !== "none") {
    const cap = headSkin(parts.shape);
    for (let v = 0; v < cap.p.length; v += 3) {
      const y = cap.p[v + 1];
      const by = 0.012 + (lift * 0.66 - 0.006) * smooth(0.25, 0.85, y);
      for (let k = 0; k < 3; k++) cap.p[v + k] += cap.n[v + k] * by;
    }
    const line = ([x, y, z]: V3) => {
      const a = Math.abs(Math.atan2(x, z + 0.03)) / rad;
      const edge = a < 60 ? 0.82 - 0.1 * (a / 60) ** 2 : a < 82 ? mix(0.72, 0.5, (a - 60) / 22) : a < 102 ? mix(0.5, 0.5, 0) : a < 125 ? mix(0.5, 0.16, (a - 102) / 23) : 0.16 - 0.02 * Math.min(1, (a - 125) / 40);
      return edge - y + 0.012 * Math.sin(a * 0.42) * smooth(100, 130, a);
    };
    const cut = clip(cap, (x, y, z) => line([x, y, z])).skin;
    // Both sides wear the same half of the picture, so it has no seam at the back.
    const u = onEach(cut, (x, y, z) => [0.5 + Math.abs(Math.atan2(x, z + 0.03)) / (Math.PI * 2), Math.max(0.004, Math.min(0.996, y / 1.15))]);
    pieces.push({ ...onBone(placed(f, cut), headBone), u, c: onEach(cut, () => base.map((q) => q / shine.floor)) });
  }

  // Each lock walks down from its root. Where the head or a shoulder is in the way, it slides over it.
  const groups = new Map<string, { chain: Chain; from: number; rest: number }>();
  const lines = strands.map((s) => {
    const a0 = s.from[0] * rad;
    const off = (lift * 0.62 + 0.012 + Math.max(-0.04, s.out) * 0.5) * H;
    // One that stands far off still grows from the head, not from the air beside it.
    const root = Math.min(off, (lift * 0.62 + 0.03) * H);
    const ring = Math.sqrt(Math.max(0, 1 - ((s.from[1] - 0.6) / 0.4) ** 2));
    let p: V3 = [cx + Math.sin(a0) * ring * 0.338 * H, cy + (s.from[1] - 0.6) * H, cz + Math.cos(a0) * ring * 0.408 * H];
    const g0 = slope(skull, p);
    p = [0, 1, 2].map((k) => p[k] + g0[k] * (s.tie ? off : root * 0.6)) as V3;
    const STEPS = Math.max(14, Math.min(46, Math.round(s.long * 17)));
    const ds = (s.long * H) / STEPS;
    const path: V3[] = [];
    if (s.tie && s.combed) {
      // Drawn tight over the head to the tie.
      const t: V3 = [cx + s.tie[0] * H, f.chin[1] + s.tie[1] * H, f.chin[2] + s.tie[2] * H];
      const flat = (lift * 0.66 + 0.004) * H;
      for (let i = 0; i <= 14; i++) {
        const u = i / 14;
        let q = [0, 1, 2].map((k) => mix(p[k], t[k], u)) as V3;
        for (let r = 0; r < 4; r++) {
          const g = slope(skull, q);
          const d = skull(...q) - flat;
          if (d > 0 && u > 0.8) break;
          q = [0, 1, 2].map((k) => q[k] - g[k] * d) as V3;
        }
        path.push(q);
      }
      return { s, path, ds };
    }
    if (s.tie) {
      // From the skull up to the tie, then out of it.
      const t: V3 = [cx + s.tie[0] * H, f.chin[1] + s.tie[1] * H, f.chin[2] + s.tie[2] * H];
      const spread = unit([Math.sin(a0), 0, Math.cos(a0)]);
      p = [t[0] + spread[0] * 0.012 * H + (p[0] - t[0]) * 0.12, t[1] + (p[1] - t[1]) * 0.25, t[2] + (p[2] - t[2]) * 0.05];
    }
    const outward: V3 = s.tie ? unit([s.tie[0] * 1.4, 0, s.tie[2] * 1.2]) : [Math.sin(a0), 0, Math.cos(a0)];
    const swept = s.lean * rad;
    const lead: V3 = s.tie ? outward : [Math.sin(a0 + swept), 0, Math.cos(a0 + swept)];
    // Leaning also bends the way it falls, not only where it sets out.
    const side: V3 = [Math.cos(a0) * Math.sin(swept), 0, -Math.sin(a0) * Math.sin(swept)];
    let dir: V3 = s.tie ? unit([outward[0], 0.75, outward[2]]) : unit([lead[0], -0.25, lead[2]]);
    // A lock that grows from the skull lies on it until the head turns under, then falls.
    const lies = (p: V3, t: number): V3 => {
      const high = (p[1] - f.chin[1]) / H;
      const g = slope(skull, p);
      const head = smooth(0.34, 0.6, high);
      const early = 1 - smooth(0.1, 0.45, t);
      const ref: V3 = [outward[0] * early, -1, outward[2] * early];
      const into = ref[0] * g[0] + ref[1] * g[1] + ref[2] * g[2];
      const down = unit([0, 1, 2].map((k) => ref[k] - into * g[k]) as V3);
      const across = cross(down, g);
      const by = swept * (1 - 0.75 * smooth(0.35, 1, t));
      const near = Math.max(-0.2, Math.min(0.6, (skull(...p) - off) / (0.1 * H)));
      const bend = s.curl * smooth(0.5, 1, t) * 1.1;
      const on = [0, 1, 2].map((k) => down[k] * Math.cos(by) + across[k] * Math.sin(by) * -1 - g[k] * near) as V3;
      const free: V3 = [side[0] * 0.5 * (1 - t), -1, side[2] * 0.5 * (1 - t)];
      return [0, 1, 2].map((k) => mix(free[k], on[k], head) + outward[k] * bend + (k === 1 ? Math.max(0, bend) * 0.45 : 0)) as V3;
    };
    for (let i = 0; i <= STEPS; i++) {
      path.push(p);
      const t = i / STEPS;
      const push = s.tie ? Math.max(0, 1 - t * 5) * 1.3 : 0.95 * (1 - smooth(0, 0.5, t));
      const bend = s.curl * smooth(0.55, 1, t) * 1.1;
      const lean = s.tie ? 0 : 0.8 * (1 - smooth(0.4, 1, t));
      const want: V3 = [lead[0] * push + outward[0] * bend + side[0] * lean, -1 + (s.tie && t < 0.08 ? 1.6 : 0) + Math.max(0, bend) * 0.45, lead[2] * push + outward[2] * bend + side[2] * lean];
      const w = unit(s.tie ? want : lies(p, t));
      dir = unit([0, 1, 2].map((k) => mix(dir[k], w[k], s.tie ? 0.34 : 0.4)) as V3);
      let q = [0, 1, 2].map((k) => p[k] + dir[k] * ds) as V3;
      const need = off * (s.tie ? 0.9 : mix(0.6, 1, smooth(0, 0.3, t)));
      for (let r = 0; r < 2; r++) {
        const d = solid(...q) - need;
        if (d >= 0) break;
        const g = slope(solid, q);
        q = [0, 1, 2].map((k) => q[k] - g[k] * d) as V3;
      }
      dir = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
      p = q;
    }
    return { s, path, ds };
  });
  for (const { s, path, ds } of lines) {
    if (!s.group || !s.swing) continue;
    const start = s.tie ? 1 : path.findIndex((p) => p[1] < f.chin[1] + 0.3 * H);
    if (start < 0 || start > path.length - 5) continue;
    const was = groups.get(s.group);
    const rest = (path.length - 1 - start) * ds;
    if (was && was.rest >= rest) continue;
    if (was) {
      // A longer one of the same group sets the bones.
      const n = was.chain.points.length - 1;
      was.chain.points = Array.from({ length: n + 1 }, (_, i) => path[start + Math.round((i / n) * (path.length - 1 - start))]);
      was.chain.points.slice(0, -1).forEach((at, i) => (f.joints[was.chain.first + i].at = at));
      (was.from = start * ds), (was.rest = rest);
      continue;
    }
    const n = Math.max(2, Math.min(5, Math.round(rest / (0.34 * H))));
    const points = Array.from({ length: n + 1 }, (_, i) => path[start + Math.round((i / n) * (path.length - 1 - start))]);
    groups.set(s.group, { chain: hang(f, chains, s.group, headBone, points, s.swing), from: start * ds, rest });
  }

  for (const { s, path, ds } of lines) {
    const colour = s.color ? linear(ink(paintOf(c, s.color))) : base;
    const g = s.group ? groups.get(s.group) : undefined;
    const skin: Skin = { p: [], n: [], i: [], u: [], b: [], w: [], c: [] };
    const N = 10;
    const wide = s.wide * H * (0.75 + 0.25 * h.full);
    const thick = wide * (s.thick ?? 0.34);
    const last = path.length - 1;
    const blunt = s.blunt ?? 0;
    const mid = Math.atan2(path[Math.min(3, last)][0] - cx, path[Math.min(3, last)][2] - cz);
    path.forEach((p, i) => {
      const t = i / last;
      const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(last, i + 1)]];
      const along = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const near = p[1] > f.chin[1] - 0.1 * H;
      const round = unit([p[0] - cx, 0, p[2] - (near ? cz : f.at("chest")[2])]);
      const onHead = near ? smooth(0.2, 0.5, (p[1] - f.chin[1]) / H) : 0;
      const g0 = onHead ? slope(skull, p) : round;
      const outwards = unit([0, 1, 2].map((k) => mix(round[k], g0[k], onHead)) as V3);
      const across = unit(cross(along, outwards));
      const up = cross(across, along);
      const size = (s.combed ? 0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.9)) : s.tie ? (0.22 + 0.78 * smooth(0.02, 0.36, t)) * tip(t, blunt) : (0.4 + 0.6 * smooth(0, 0.28, t)) * tip(t, blunt)) + 0.003;
      for (let k = 0; k < N; k++) {
        const q = (k / N) * Math.PI * 2;
        const [u, v] = [Math.cos(q) * size * wide * 0.5, Math.sin(q) * (0.35 + 0.65 * size) * Math.min(1, size * 2.4) * thick * (Math.sin(q) > 0 ? 0.62 : 0.3)];
        const at: V3 = [0, 1, 2].map((j) => p[j] + across[j] * u + up[j] * v) as V3;
        skin.p.push(...at);
        const n = unit([0, 1, 2].map((j) => across[j] * Math.cos(q) * 0.75 + up[j] * Math.sin(q) * 1.1 + outwards[j] * 0.25) as V3);
        // A shorter normal draws a thinner line, so a point ends in a point.
        const fine = Math.min(1, 0.05 + size * 3.2);
        skin.n.push(...n.map((q) => q * fine));
        let turn = Math.atan2(at[0] - cx, at[2] - cz);
        while (turn - mid > Math.PI) turn -= Math.PI * 2;
        while (turn - mid < -Math.PI) turn += Math.PI * 2;
        skin.u!.push(turn / (Math.PI * 2) + 0.5, Math.max(0.004, Math.min(0.996, (at[1] - f.chin[1]) / H / 1.15)));
        const far = tips ? smooth(0.45, 1, t) * (s.long > 0.75 ? 1 : 0.4) : 0;
        skin.c!.push(...colour.map((x, j) => (mix(x, tips?.[j] ?? x, far) * (1 - 0.1 * (1 - smooth(0, 0.15, t)))) / shine.floor));
        const here = g ? (i * ds - g.from) / g.rest : -1;
        if (!g || here < 0) (skin.b!.push(headBone, 0, 0, 0), skin.w!.push(1, 0, 0, 0));
        else {
          const count = g.chain.points.length - 1;
          const x = Math.min(count - 0.001, here * count);
          const j = Math.floor(x);
          const part = x - j;
          const before = j ? g.chain.first + j - 1 : headBone;
          const w = 0.5 * (1 - smooth(0, 0.5, part));
          skin.b!.push(g.chain.first + j, before, 0, 0);
          skin.w!.push(1 - w, w, 0, 0);
        }
      }
    });
    for (let i = 0; i < last; i++) for (let k = 0; k < N; k++) {
      const [a, b] = [i * N + k, i * N + ((k + 1) % N)];
      skin.i.push(a, b, b + N, a, b + N, a + N);
    }
    for (let k = 1; k < N - 1; k++) skin.i.push(0, k + 1, k, last * N, last * N + k, last * N + k + 1);
    pieces.push(facing(skin));
  }

  let ties: Skin | null = null;
  if (h.back === "bun" || h.back === "ponytail" || h.back === "twintails") {
    const lumps: [V3, V3][] = h.back === "bun" ? [[[0, 0.86, -0.5], [0.2 * h.full, 0.19 * h.full, 0.18 * h.full]]] : h.back === "ponytail" ? [[[0, 0.8, -0.52], [0.085, 0.085, 0.07]]] : [1, -1].map((s): [V3, V3] => [[s * 0.4, 0.745, -0.12], [0.05, 0.075, 0.075]]);
    const made = lumps.map(([at, half]) => {
      const l: Form = lump([cx + at[0] * H, f.chin[1] + at[1] * H, f.chin[2] + at[2] * H], half.map((x) => x * H) as V3, headBone);
      const r = Math.max(...half) * H * 1.3;
      const twist: Field = (x, y, z) => away(l, x, y, z) + (h.back === "bun" ? 0.012 * H * Math.sin(Math.atan2(y - l.from[1], x - l.from[0]) * 3 + Math.hypot(x - l.from[0], y - l.from[1]) * (22 / H)) : 0);
      const s = net(twist, l.from.map((q) => q - r) as V3, l.from.map((q) => q + r) as V3, 0.014 * H);
      return onBone(s, headBone);
    });
    if (h.back === "bun") for (const s of made) pieces.push({ ...s, u: onEach(s, (x, y) => [x * 3, Math.min(0.99, (y - f.chin[1]) / H / 1.15)]), c: onEach(s, () => base.map((q) => q / shine.floor)) });
    else ties = joined(made);
  }
  return { skin: joined(pieces), sheet: paintHair(c, shine), ties };
}

/** Turns the triangles so they look the way their normals do. */
function facing(s: Skin): Skin {
  for (let t = 0; t < s.i.length; t += 3) {
    const [a, b, c] = [s.i[t] * 3, s.i[t + 1] * 3, s.i[t + 2] * 3];
    const n = cross([s.p[b] - s.p[a], s.p[b + 1] - s.p[a + 1], s.p[b + 2] - s.p[a + 2]], [s.p[c] - s.p[a], s.p[c + 1] - s.p[a + 1], s.p[c + 2] - s.p[a + 2]]);
    if (n[0] * (s.n[a] + s.n[b] + s.n[c]) + n[1] * (s.n[a + 1] + s.n[b + 1] + s.n[c + 1]) + n[2] * (s.n[a + 2] + s.n[b + 2] + s.n[c + 2]) < 0) [s.i[t + 1], s.i[t + 2]] = [s.i[t + 2], s.i[t + 1]];
  }
  return s;
}

export const linear = (c: Ink): V3 => [c[0], c[1], c[2]].map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as V3;
const screen = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

interface Shine { floor: number; band: V3; soft: V3 }
/** The picture only holds how much lighter the shine is, so a lock of any colour can wear it. */
function shineOf(c: Character): Shine {
  const base = ink(paintOf(c, c.hair.color));
  const most_ = Math.max(0.05, base[0], base[1], base[2]);
  const glow: Ink = [base[0], base[1], base[2]].map((x) => 0.72 + (0.28 * x) / most_) as V3;
  const to = (t: number) => linear(blend(base, glow, t * c.hair.shine));
  const own = linear(base).map((x) => Math.max(0.004, x));
  const band = to(0.62).map((x, k) => x / own[k]) as V3;
  const soft = to(0.3).map((x, k) => x / own[k]) as V3;
  const most = Math.max(1, ...band);
  return { floor: 1 / most, band: band.map((x) => x / most) as V3, soft: soft.map((x) => x / most) as V3 };
}
function paintHair(c: Character, s: Shine): Sheet {
  const grey = (x: number): Ink => [screen(x), screen(x), screen(x)];
  const flat = grey(s.floor);
  const sheet = new Sheet(1024, 512, [0, 0, 1, 1.15], flat);
  const rnd = chance(5);
  // Strands: thin darker lines, more of them near the crown.
  for (let i = 0; i < 90; i++) {
    const x = (i + rnd()) / 90;
    const [top, long] = [0.98 - rnd() * 0.25, 0.25 + rnd() * 0.6];
    sheet.stroke([[x, top], [x + (rnd() - 0.5) * 0.008, top - long * 0.5], [x + (rnd() - 0.5) * 0.012, top - long]], (t) => 0.0021 * Math.sin(Math.PI * t), grey(s.floor * 0.55));
  }
  // The band of light around the crown, with a jagged edge like a brush leaves.
  if (c.hair.shine > 0.02) for (const [y, deep, col, seed] of [[0.785, 0.06, s.soft, 3], [0.79, 0.034, s.band, 8]] as const) {
    const r = chance(seed);
    const top: Point[] = [];
    const low: Point[] = [];
    const N = 46;
    for (let i = 0; i <= N; i++) {
      const x = i / N;
      const wave = 0.012 * Math.sin(x * Math.PI * 12);
      top.push([x, y + wave + deep * (0.35 + 0.65 * r()) * (i % 2 ? 1 : 0.45)]);
      low.push([x, y + wave - deep * (0.3 + 0.9 * r()) * (i % 2 ? 0.5 : 1.15)]);
    }
    top[N] = [1, top[0][1]];
    low[N] = [1, low[0][1]];
    sheet.fill([...top, ...low.reverse()], [screen(col[0]), screen(col[1]), screen(col[2])]);
  }
  return sheet;
}
