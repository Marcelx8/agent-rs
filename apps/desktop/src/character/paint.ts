// A small painter for faces and hair: filled shapes and brush strokes with
// clean edges, onto a plain block of pixels. No canvas, so it runs the same
// in the app, in a test and in an export.

export type Point = [number, number];
export type Ink = [number, number, number, number?];
type Fill = Ink | ((x: number, y: number) => Ink);

export const ink = (hex: string, a = 1): Ink => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, a];
export const blend = (a: Ink, b: Ink, t: number): Ink => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, (a[3] ?? 1) + ((b[3] ?? 1) - (a[3] ?? 1)) * t];
export const times = (a: Ink, b: Ink | number): Ink => (typeof b === "number" ? [a[0] * b, a[1] * b, a[2] * b, a[3]] : [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3]]);

/** A picture whose points are counted in the drawing's own measure, y up. */
export class Sheet {
  readonly data: Uint8Array;
  readonly wide: number;
  readonly tall: number;
  /** Left, bottom, right and top edge, in the drawing's measure. */
  readonly area: [number, number, number, number];
  constructor(wide: number, tall: number, area: [number, number, number, number], ground: Ink) {
    this.wide = wide;
    this.tall = tall;
    this.area = area;
    this.data = new Uint8Array(wide * tall * 4);
    for (let i = 0; i < this.data.length; i += 4) for (let k = 0; k < 4; k++) this.data[i + k] = Math.round((ground[k] ?? 1) * 255);
  }
  private px = (x: number) => ((x - this.area[0]) / (this.area[2] - this.area[0])) * this.wide;
  private py = (y: number) => ((y - this.area[1]) / (this.area[3] - this.area[1])) * this.tall;

  /** How much of each pixel a shape covers, 0 to 1. */
  cover(shape: Point[]): { x0: number; y0: number; w: number; h: number; a: Float32Array } {
    const p = shape.map(([x, y]) => [this.px(x), this.py(y)]);
    const x0 = Math.max(0, Math.floor(Math.min(...p.map((q) => q[0]))));
    const x1 = Math.min(this.wide, Math.ceil(Math.max(...p.map((q) => q[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...p.map((q) => q[1]))));
    const y1 = Math.min(this.tall, Math.ceil(Math.max(...p.map((q) => q[1]))));
    const w = Math.max(0, x1 - x0);
    const h = Math.max(0, y1 - y0);
    const a = new Float32Array(w * h);
    const FOUR = 5;
    for (let y = 0; y < h; y++) for (let s = 0; s < FOUR; s++) {
      const at = y0 + y + (s + 0.5) / FOUR;
      const hits: [number, number][] = [];
      for (let i = 0; i < p.length; i++) {
        const [ax, ay] = p[i];
        const [bx, by] = p[(i + 1) % p.length];
        if (ay <= at === by <= at) continue;
        hits.push([ax + ((at - ay) / (by - ay)) * (bx - ax), by > ay ? 1 : -1]);
      }
      hits.sort((m, n) => m[0] - n[0]);
      let turns = 0;
      for (let i = 0; i < hits.length - 1; i++) {
        turns += hits[i][1];
        if (!turns) continue;
        const from = Math.max(0, hits[i][0] - x0);
        const to = Math.min(w, hits[i + 1][0] - x0);
        for (let x = Math.floor(from); x < to; x++) a[y * w + x] += Math.max(0, Math.min(x + 1, to) - Math.max(x, from)) / FOUR;
      }
    }
    return { x0, y0, w, h, a };
  }

  /** Fills a shape, only where `within` is too. */
  fill(shape: Point[], with_: Fill, within?: Point[]) {
    if (shape.length < 3) return;
    const c = this.cover(shape);
    const m = within && this.cover(within);
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
      let a = Math.min(1, c.a[y * c.w + x]);
      if (!a) continue;
      if (m) {
        const [mx, my] = [x + c.x0 - m.x0, y + c.y0 - m.y0];
        a *= mx < 0 || my < 0 || mx >= m.w || my >= m.h ? 0 : Math.min(1, m.a[my * m.w + mx]);
        if (!a) continue;
      }
      this.dot(x + c.x0, y + c.y0, with_, a);
    }
  }
  private dot(x: number, y: number, with_: Fill, a: number) {
    const c = typeof with_ === "function" ? with_(this.area[0] + ((x + 0.5) / this.wide) * (this.area[2] - this.area[0]), this.area[1] + ((y + 0.5) / this.tall) * (this.area[3] - this.area[1])) : with_;
    const up = a * (c[3] ?? 1);
    if (up <= 0) return;
    const i = (y * this.wide + x) * 4;
    const d = this.data;
    const under = d[i + 3] / 255;
    const out = up + under * (1 - up);
    for (let k = 0; k < 3; k++) d[i + k] = Math.round(((c[k]! * up + (d[i + k] / 255) * under * (1 - up)) / out) * 255);
    d[i + 3] = Math.round(out * 255);
  }
  /** A brush line that can be thin at one end and thick at the other. */
  stroke(line: Point[], width: (t: number) => number, with_: Fill, within?: Point[]) {
    this.fill(brush(line, width), with_, within);
  }
  /** Every pixel, from its place. */
  wash(with_: (x: number, y: number) => Ink) {
    for (let y = 0; y < this.tall; y++) for (let x = 0; x < this.wide; x++) this.dot(x, y, with_, 1);
  }
}

export function brush(line: Point[], width: (t: number) => number): Point[] {
  const left: Point[] = [];
  const right: Point[] = [];
  const n = line.length - 1;
  line.forEach(([x, y], i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(n, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const w = width(i / n) / 2;
    left.push([x - ((b[1] - a[1]) / l) * w, y + ((b[0] - a[0]) / l) * w]);
    right.push([x + ((b[1] - a[1]) / l) * w, y - ((b[0] - a[0]) / l) * w]);
  });
  return [...left, ...right.reverse()];
}
/** A smooth line through a few points. */
export function curve(p: Point[], steps = 10): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, d] = [p[i - 1] ?? p[i], p[i], p[i + 1], p[i + 2] ?? p[i + 1]];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const f = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  out.push(p[p.length - 1]);
  return out;
}
export const oval = (x: number, y: number, w: number, h: number, turn = 0): Point[] =>
  Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    const [u, v] = [Math.cos(a) * w, Math.sin(a) * h];
    return [x + u * Math.cos(turn) - v * Math.sin(turn), y + u * Math.sin(turn) + v * Math.cos(turn)];
  });
