// The head: a smooth form from a table of rings, a face painted on its front,
// and two eyes on their own thin patches so they can blink.
import { paintOf, type Character } from "./character.ts";
import { away, follow, lump, mix, net, smooth, through, type Form, type Skin, type V3 } from "./form.ts";
import type { Frame } from "./body.ts";
import { blend, brush, curve, ink, oval, Sheet, times, type Ink, type Point } from "./paint.ts";

// Everything here counts in heads: 0 is the chin, 1 the crown.
// [row, front height, back height, half width, front, back, where it's widest]
const RINGS = [
  [0, 0, 0.12, 0.112, 0.312, 0.0, 0.13],
  [1, 0.03, 0.14, 0.17, 0.33, -0.07, 0.1],
  [2, 0.08, 0.16, 0.218, 0.34, -0.15, 0.07],
  [3, 0.135, 0.19, 0.255, 0.345, -0.21, 0.05],
  [4, 0.2, 0.235, 0.284, 0.346, -0.27, 0.03],
  [5, 0.26, 0.285, 0.304, 0.342, -0.32, 0.01],
  [6, 0.38, 0.385, 0.325, 0.336, -0.39, 0.0],
  [7, 0.5, 0.5, 0.338, 0.354, -0.435, -0.02],
  [8, 0.62, 0.62, 0.345, 0.358, -0.45, -0.03],
  [9, 0.74, 0.74, 0.333, 0.332, -0.432, -0.03],
  [10, 0.84, 0.84, 0.292, 0.27, -0.378, -0.03],
  [11, 0.92, 0.92, 0.222, 0.19, -0.285, -0.03],
  [12, 0.97, 0.97, 0.139, 0.108, -0.185, -0.03],
  [12.6, 0.992, 0.992, 0.072, 0.042, -0.106, -0.03],
  [13, 1, 1, 0.0, -0.03, -0.03, -0.03],
];
const LAST = RINGS.length - 1;

export class Head {
  readonly chin: number;
  constructor(chin: number) {
    this.chin = chin;
  }
  /** A point on the head: which ring, and which way around (0 front, a quarter turn is its left). */
  at(ring: number, around: number): V3 {
    const [yf, yb, w0, zf, zb, zm] = through(RINGS, ring);
    // A narrower chin only pulls in the lower face.
    const w = w0 * mix(1, this.chin, 1 - smooth(1, 6.5, ring));
    const [s, c] = [Math.sin(around), Math.cos(around)];
    // The front is flatter than a circle, and turns away at the cheeks.
    const e = c > 0 ? 2 / 2.25 : 1;
    const x = Math.sign(s) * Math.abs(s) ** e * w;
    const y = yf + ((yb - yf) * (1 - c)) / 2;
    const z = zm + (c > 0 ? c ** e * (zf - zm) : -(Math.abs(c) ** e) * (zm - zb));
    return [x, y, z + this.nose(x, y, z)];
  }
  private nose(x: number, y: number, z: number): number {
    if (z < 0.2 || Math.abs(x) > 0.09) return 0;
    const wide = Math.exp(-((x / 0.02) ** 2));
    const along = y > 0.262 ? 1 - smooth(0.262, 0.4, y) : smooth(0.222, 0.258, y);
    return 0.052 * along * wide;
  }
  /** How far forward the face is at a place on it, without the nose. */
  front(x: number, y: number): V3 {
    let ring = 6;
    let c = 1;
    for (let round = 0; round < 14; round++) {
      const [yf, yb, w0] = through(RINGS, ring);
      const w = w0 * mix(1, this.chin, 1 - smooth(1, 6.5, ring));
      const s = Math.min(0.999, Math.abs(x) / w) ** (2.25 / 2);
      c = Math.sqrt(1 - s * s);
      const here = yf + ((yb - yf) * (1 - c)) / 2;
      ring = Math.min(LAST, Math.max(0, ring + (y - here) * 9));
    }
    const [, , , zf, , zm] = through(RINGS, ring);
    return [x, y, zm + c ** (2 / 2.25) * (zf - zm)];
  }
}
/** Pictures cover this much of the front of the head. */
export const FACE_AREA: [number, number, number, number] = [-0.36, -0.04, 0.36, 0.68];
/** Where on the picture there's nothing but skin. */
const PLAIN: Point = [0.02, 0.97];

/** The head as seen from its own chin, in heads. */
export function headSkin(h: Head): Skin {
  const COLS = 104;
  const rows: number[] = [];
  for (let r = 0; r <= LAST - 0.001; r += r < 1 ? 0.2 : r < 7 ? 0.09 : r > 11 ? 0.14 : 0.2) rows.push(r);
  const p: number[] = [];
  const i: number[] = [];
  // More columns in front, where the nose is.
  const turn = (k: number) => {
    const t = (k / COLS) * 2 - 1;
    return Math.PI * Math.sign(t) * Math.abs(t) ** 1.35;
  };
  for (const r of rows) for (let k = 0; k < COLS; k++) p.push(...h.at(r, turn(k)));
  for (let r = 0; r < rows.length - 1; r++) for (let k = 0; k < COLS; k++) {
    const [a, b] = [r * COLS + k, r * COLS + ((k + 1) % COLS)];
    i.push(a, b, b + COLS, a, b + COLS, a + COLS);
  }
  const [top, low] = [p.length / 3, p.length / 3 + 1];
  p.push(0, 1, -0.03, 0, 0.1, 0.13);
  const last = (rows.length - 1) * COLS;
  for (let k = 0; k < COLS; k++) {
    const n = (k + 1) % COLS;
    i.push(last + k, last + n, top, n, k, low);
  }
  return { p, n: normals(p, i), i };
}
export function normals(p: number[], i: number[]): number[] {
  const n = new Array<number>(p.length).fill(0);
  for (let t = 0; t < i.length; t += 3) {
    const [a, b, c] = [i[t] * 3, i[t + 1] * 3, i[t + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const v of [a, b, c]) (n[v] += x, n[v + 1] += y, n[v + 2] += z);
  }
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1;
    (n[v] /= l, n[v + 1] /= l, n[v + 2] /= l);
  }
  return n;
}

/** From heads to metres, on this body. */
export const placed = (f: Frame, s: Skin): Skin => {
  for (let v = 0; v < s.p.length; v += 3) for (let k = 0; k < 3; k++) s.p[v + k] = s.p[v + k] * f.head + f.chin[k];
  return s;
};
export const onBone = (s: Skin, bone: number): Skin => ({ ...s, b: Array.from({ length: s.p.length / 3 }, () => [bone, 0, 0, 0]).flat(), w: Array.from({ length: s.p.length / 3 }, () => [1, 0, 0, 0]).flat() });

const spot = (x: number, y: number): Point => [(x - FACE_AREA[0]) / (FACE_AREA[2] - FACE_AREA[0]), (y - FACE_AREA[1]) / (FACE_AREA[3] - FACE_AREA[1])];

export interface Eye { skin: Skin; shut: number[] }
export interface HeadParts { head: Skin; ears: Skin | null; eyes: Eye[]; face: Sheet; eye: Sheet; solid: Form[]; shape: Head }

/** Half the size of the eye patch, in eye widths. */
const PATCH: [number, number, number, number] = [-0.72, -0.62, 0.86, 0.66];

export function buildHead(f: Frame): HeadParts {
  const c = f.c;
  const shape = new Head(c.face.chin);
  const head = headSkin(shape);
  head.u = [];
  for (let v = 0; v < head.p.length; v += 3) {
    const [x, y, z] = [head.p[v], head.p[v + 1], head.p[v + 2]];
    // The picture only belongs to the front: the rest reads plain skin.
    const flatOn = z > 0.02 && y < 0.62;
    head.u.push(...(flatOn ? spot(x, y) : ([PLAIN[0] + (x + 0.4) * 0.001, PLAIN[1]] as Point)));
  }
  const e = eyeOf(c);
  const eyes = [1, -1].map((side): Eye => {
    const [U, V] = [20, 16];
    const s: Skin = { p: [], n: [], i: [], u: [] };
    const shut: number[] = [];
    const [cs, sn] = [Math.cos(e.tilt), Math.sin(e.tilt)];
    const line = -e.high * 0.36;
    for (let v = 0; v <= V; v++) for (let u = 0; u <= U; u++) {
      const [px, py] = [mix(PATCH[0], PATCH[2], u / U) * e.wide, mix(PATCH[1], PATCH[3], v / V) * e.wide];
      const put = (y0: number, lift: number): V3 => {
        const [x, y] = [e.x + px * cs - y0 * sn, e.y + px * sn + y0 * cs];
        const q = shape.front(x, y);
        return [side * q[0], q[1], q[2] + lift];
      };
      const open = put(py, 0.006);
      // Shut, the whole eye folds down onto the line where the lids meet.
      const bent = line * e.wide - 0.05 * e.wide * (1 - Math.min(1, (px / (e.wide * 0.5)) ** 2));
      const closed = put(bent + (py - line * e.wide) * 0.13, 0.0075);
      s.p.push(...open);
      shut.push(closed[0] - open[0], closed[1] - open[1], closed[2] - open[2]);
      s.u!.push(u / U, v / V);
    }
    for (let v = 0; v < V; v++) for (let u = 0; u < U; u++) {
      const a = v * (U + 1) + u;
      const q = [a, a + 1, a + U + 2, a, a + U + 2, a + U + 1];
      s.i.push(...(side > 0 ? q : [q[0], q[2], q[1], q[3], q[5], q[4]]));
    }
    s.n = normals(s.p, s.i);
    for (let k = 0; k < shut.length; k++) shut[k] *= f.head;
    return { skin: onBone(placed(f, s), f.bone("head")), shut };
  });
  const at = (x: number, y: number, z: number): V3 => [x * f.head + f.chin[0], y * f.head + f.chin[1], z * f.head + f.chin[2]];
  const by = (x: number, y: number, z: number): V3 => [x * f.head, y * f.head, z * f.head];
  const bone = f.bone("head");
  let ears: Skin | null = null;
  if (c.face.ears !== "none") {
    const long = c.face.ears === "pointed";
    const both = [1, -1].map((s) => {
      const forms: Form[] = [lump(at(s * 0.33, 0.365, -0.035), by(0.028, 0.092, 0.052), bone), lump(at(s * 0.322, 0.32, -0.012), by(0.026, 0.06, 0.036), bone)];
      if (long) for (let i = 1; i < 9; i++) forms.push(lump(at(s * (0.332 + i * 0.024), 0.39 + i * 0.019, -0.045 - i * 0.012), by(0.022 - i * 0.0016, 0.062 - i * 0.0065, 0.036 - i * 0.0035), bone));
      const dish = lump(at(s * 0.36, 0.365, -0.02), by(0.024, 0.062, 0.03), bone);
      const far = long ? 0.58 : 0.36;
      const field = (x: number, y: number, z: number) => {
        let d = 1e9;
        const soft = 0.02 * f.head;
        for (const g of forms) {
          const q = away(g, x, y, z);
          const k = Math.max(soft - Math.abs(d - q), 0) / soft;
          d = Math.min(d, q) - k * k * soft * 0.25;
        }
        return Math.max(d, -away(dish, x, y, z));
      };
      const [a, b] = [at(s > 0 ? 0.26 : -far, 0.22, -0.2), at(s > 0 ? far : -0.26, 0.64, 0.08)];
      return follow(net(field, a, b, 0.0115 * f.head), forms);
    });
    ears = { p: [], n: [], i: [], b: [], w: [], u: [] };
    for (const q of both) {
      const from = ears.p.length / 3;
      (ears.p.push(...q.p), ears.n.push(...q.n), ears.b!.push(...q.b!), ears.w!.push(...q.w!), ears.i.push(...q.i.map((v) => v + from)));
    }
    ears.u = Array.from({ length: ears.p.length / 3 }, () => PLAIN).flat();
  }
  // What hair and cloth have to stay outside of.
  const solid = [lump(at(0, 0.6, -0.035), by(0.338, 0.4, 0.408), bone), lump(at(0, 0.3, 0.06), by(0.262, 0.28, 0.28), bone)];
  return { head: onBone(placed(f, head), bone), ears, eyes, face: paintFace(c), eye: paintEye(c), solid, shape };
}

interface EyeShape { x: number; y: number; wide: number; high: number; tilt: number }
export function eyeOf(c: Character): EyeShape {
  const e = c.face.eyes;
  const wide = 0.2 * e.wide;
  return { x: 0.152 * (0.55 + 0.45 * e.gap) * (0.72 + 0.28 * e.wide), y: 0.36, wide, high: 0.76 * e.tall, tilt: (e.tilt * Math.PI) / 180 };
}
/** The lids' two lines over one eye width, x from -0.5 at the nose to 0.5. */
function lids(c: Character): { top: Point[]; low: Point[] } {
  const h = eyeOf(c).high;
  const open = 1 - c.face.eyes.lid * 0.92;
  const low: Point[] = curve([[-0.44, -0.12 * h], [-0.33, -0.36 * h], [-0.08, -0.47 * h], [0.2, -0.43 * h], [0.41, -0.2 * h], [0.49, 0.06 * h]]);
  const top: Point[] = curve([[-0.47, -0.06 * h], [-0.4, 0.2 * h], [-0.2, 0.44 * h], [0.08, 0.52 * h], [0.33, 0.38 * h], [0.5, 0.06 * h]]);
  const line = -0.36 * h;
  return { top: top.map(([x, y]) => [x, line + (y - line) * open + (1 - open) * -0.06 * (1 - 4 * x * x)]), low };
}

/** One eye, drawn as its left one: the outer corner on the right. */
export function paintEye(c: Character): Sheet {
  const S = 512;
  const colour = ink(paintOf(c, "eye"));
  const skin = ink(paintOf(c, "skin"));
  const hair = ink(paintOf(c, c.hair.color));
  const line = blend([0.09, 0.07, 0.11], times(hair, 0.35), 0.4);
  const sheet = new Sheet(S, Math.round((S * (PATCH[3] - PATCH[1])) / (PATCH[2] - PATCH[0])), PATCH, [...(line.slice(0, 3) as [number, number, number]), 0]);
  const { top, low } = lids(c);
  const h = eyeOf(c).high;
  const e = c.face.eyes;
  const white: Point[] = [...top, ...[...low].reverse()];
  sheet.fill(white, (_, y) => blend([0.8, 0.83, 0.92], [0.985, 0.985, 1], smooth(0.42 * h, 0.12 * h, y)));
  // The iris is a tall oval, cut by the upper lid.
  const [ix, iy, iw, ih] = [-0.005, -0.005 * h, 0.3 * Math.min(1.12, 0.6 + 0.4 / e.wide), 0.47 * h];
  const iris = oval(ix, iy, iw, ih);
  const dark = times(colour, 0.32);
  const light = blend(colour, [1, 1, 1], 0.42);
  sheet.fill(iris, dark, white);
  sheet.fill(oval(ix, iy - ih * 0.02, iw * 0.89, ih * 0.92), (_, y) => {
    const t = (y - (iy - ih)) / (2 * ih);
    return t < 0.42 ? blend(light, colour, t / 0.42) : blend(colour, times(colour, 0.4), smooth(0.42, 0.86, t));
  }, white);
  sheet.fill(oval(ix, iy - ih * 0.55, iw * 0.55, ih * 0.27), [...(blend(colour, [1, 1, 1], 0.68).slice(0, 3) as [number, number, number]), 0.75], white);
  sheet.fill(oval(ix, iy + ih * 0.02, iw * 0.4, ih * 0.42), times(colour, 0.13), white);
  // The lid throws a shadow on the eye.
  sheet.fill([...top, ...[...top].reverse().map(([x, y]): Point => [x, y - 0.085 * h - 0.02])], [0.2, 0.18, 0.36, 0.3], white);
  sheet.fill(oval(ix - iw * 0.42, iy + ih * 0.42, iw * 0.33, ih * 0.27, 0.25), [1, 1, 1], white);
  sheet.fill(oval(ix + iw * 0.45, iy - ih * 0.36, iw * 0.16, ih * 0.13), [1, 1, 1, 0.95], white);
  // Lashes: thin at the nose, thick over the pupil, and past the outer corner.
  const l = e.lash;
  const end = top[top.length - 1];
  const upper: Point[] = [...top.slice(0, -2), ...curve([top[top.length - 2], [end[0] + 0.03, end[1] - 0.01], [end[0] + 0.085, end[1] - 0.005 + 0.02 * l]], 6)];
  sheet.stroke(upper, (t) => (0.028 + 0.062 * smooth(0, 0.5, t) * (0.45 + 0.55 * l)) * (1 - smooth(0.86, 1, t) * 0.92), line);
  if (l > 0.05) for (const [t, long, lean] of [[0.8, 0.12, 0.62], [0.9, 0.13, 0.86]] as const) {
    const [x, y] = top[Math.round(t * (top.length - 1))];
    sheet.fill(brush(curve([[x - 0.03, y], [x + long * lean * 0.6 * l, y + long * 0.35 * l], [x + long * lean * 1.25 * l, y + long * 0.95 * l]], 6), (q) => 0.055 * (1 - q)), line);
  }
  const under = low.slice(Math.round(low.length * 0.45));
  sheet.stroke(under, (t) => 0.012 + 0.02 * smooth(0, 0.8, t) * (0.5 + 0.5 * l), [...(line.slice(0, 3) as [number, number, number]), 0.9]);
  if (l > 0.3) {
    const [x, y] = low[Math.round(low.length * 0.84)];
    sheet.fill(brush([[x - 0.01, y + 0.01], [x + 0.05, y - 0.035], [x + 0.085, y - 0.05]], (q) => 0.028 * (1 - q)), line);
  }
  // The fold above the lid.
  const fold = top.slice(Math.round(top.length * 0.18), Math.round(top.length * 0.93)).map(([x, y]): Point => [x * 1.02, y + 0.072 + 0.03 * h]);
  sheet.stroke(fold, (t) => 0.014 * Math.sin(Math.PI * Math.min(1, t * 1.02)) + 0.002, [...(blend(times(skin, 0.55), line, 0.35).slice(0, 3) as [number, number, number]), 0.75]);
  return sheet;
}

/** Everything on the face but the eyes. */
export function paintFace(c: Character): Sheet {
  const skin = ink(paintOf(c, "skin"));
  const hair = ink(paintOf(c, c.hair.color));
  const sheet = new Sheet(1024, 1024, FACE_AREA, skin);
  const e = eyeOf(c);
  const line = blend(times(skin, [0.42, 0.24, 0.24]), times(hair, 0.4), 0.25);
  const f = c.face;
  if (f.blush > 0) for (const s of [1, -1]) {
    const [x, y] = [s * (e.x + 0.03), 0.262];
    sheet.fill(oval(x, y, 0.1, 0.055), (px, py) => [...(blend(skin, [0.97, 0.42, 0.42], 0.75).slice(0, 3) as [number, number, number]), 0.62 * f.blush * Math.max(0, 1 - Math.hypot((px - x) / 0.1, (py - y) / 0.055)) ** 0.8]);
  }
  // Brows follow the eyes, a little darker than the hair.
  const brow = blend(times(hair, 0.62), line, 0.25);
  if (f.brows.thick > 0) for (const s of [1, -1]) {
    const y = e.y + e.wide * (0.52 * e.high + 0.3) + f.brows.high * 0.03;
    const t = (-f.brows.tilt * Math.PI) / 180;
    const p = curve([[-0.56, -0.02], [-0.2, 0.07], [0.2, 0.09], [0.62, -0.05]] as Point[]).map(([u, v]): Point => {
      const [a, b] = [u * e.wide, v * e.wide];
      return [s * (e.x + 0.004 + a * Math.cos(t) - b * Math.sin(t) * -1), y - a * Math.sin(t) + b * Math.cos(t)];
    });
    sheet.stroke(p, (q) => 0.0165 * f.brows.thick * (0.55 + 0.45 * smooth(0, 0.25, q)) * (1 - smooth(0.45, 1, q) * 0.9), brow);
  }
  // The nose is one small shadow; its shape does the rest.
  sheet.fill(curve([[0.002, 0.244], [0.013, 0.24], [0.02, 0.247], [0.008, 0.2515], [0.002, 0.244]], 6), [...(blend(times(skin, [0.8, 0.58, 0.56]), line, 0.2).slice(0, 3) as [number, number, number]), 0.9]);
  mouth(sheet, c, skin, line);
  for (const m of f.marks) {
    const col = m.color ? ink(paintOf(c, m.color)) : m.kind === "freckles" ? times(skin, [0.82, 0.62, 0.54]) : times(skin, [0.35, 0.22, 0.2]);
    if (m.kind === "mole") sheet.fill(oval(m.at[0], m.at[1], 0.0065, 0.0065), col);
    else if (m.kind === "line") sheet.stroke([m.at, m.to ?? [m.at[0] + 0.05, m.at[1] + 0.03]], (q) => 0.009 * Math.sin(Math.PI * (0.08 + q * 0.84)), col);
    else for (const s of [1, -1]) for (let i = 0; i < 9; i++) {
      const r = (k: number) => (Math.sin(i * 91.7 + k * 37.3 + s) * 43758.5) % 1;
      sheet.fill(oval(s * m.at[0] + r(1) * 0.055, m.at[1] + r(2) * 0.028, 0.0034, 0.003), [...(col.slice(0, 3) as [number, number, number]), 0.75]);
    }
  }
  return sheet;
}

function mouth(sheet: Sheet, c: Character, skin: Ink, line: Ink) {
  const y = 0.137;
  const w = 0.052 * c.face.wide;
  const shape = c.face.mouth;
  const lip = [...(blend(skin, [0.86, 0.45, 0.45], 0.45).slice(0, 3) as [number, number, number]), 0.55] as Ink;
  if (shape === "open" || shape === "grin") {
    const deep = shape === "open" ? 0.052 * (0.6 + 0.4 * c.face.wide) : 0.03 * c.face.wide;
    const top = curve([[-w, y + 0.014], [-w * 0.4, y + 0.006], [0, y + 0.004], [w * 0.4, y + 0.006], [w, y + 0.014]]);
    const low = curve([[w, y + 0.014], [w * 0.72, y - deep * 0.55], [0, y - deep], [-w * 0.72, y - deep * 0.55], [-w, y + 0.014]]);
    const hole = [...top, ...low];
    sheet.fill(hole, [0.45, 0.13, 0.17]);
    if (shape === "open") {
      sheet.fill(oval(0, y - deep * 0.98, w * 0.72, deep * 0.55), [0.9, 0.45, 0.47], hole);
      sheet.fill([[-w, y + 0.03], [w, y + 0.03], [w * 0.8, y - 0.004], [-w * 0.8, y - 0.004]], [0.99, 0.98, 0.98], hole);
    } else {
      sheet.fill(hole, [0.99, 0.98, 0.98]);
      sheet.stroke([[-w * 0.85, y - deep * 0.3], [0, y - deep * 0.42], [w * 0.85, y - deep * 0.3]], () => 0.0028, [0.7, 0.62, 0.66, 0.7], hole);
    }
    sheet.stroke(top, (t) => 0.0068 - 0.003 * Math.sin(Math.PI * t), line);
    sheet.stroke(low, (t) => 0.0045 * (0.6 + 0.4 * Math.sin(Math.PI * t)), line);
    return;
  }
  const ends = { smile: 0.0145, flat: 0.001, frown: -0.0135, small: 0.003 }[shape];
  const half = shape === "small" ? w * 0.5 : w;
  const p = curve([[-half, y + ends], [-half * 0.45, y + ends * 0.18], [0, y + (shape === "flat" ? 0 : 0.0015)], [half * 0.45, y + ends * 0.18], [half, y + ends]]);
  sheet.stroke(p, (t) => 0.0062 * (0.55 + 0.45 * Math.abs(2 * t - 1)), line);
  sheet.stroke([[-half * 0.4, y - 0.026], [0, y - 0.0285], [half * 0.4, y - 0.026]], (t) => 0.0055 * Math.sin(Math.PI * t) + 0.0005, lip);
}
