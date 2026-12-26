// Clay: simple forms melted into one smooth skin. Each form says how far away
// its surface is; where two are close, the distances are blended. The skin is
// then drawn with naive surface nets, one point per cell the surface crosses.

import type { Form } from "./scene.ts";

export interface Lump {
  shape: Form["shape"];
  /** Half the width, height and depth. */
  half: [number, number, number];
  round: number;
  top: number;
  cut: boolean;
  /** World to form, as three.js stores a matrix. */
  into: ArrayLike<number>;
  color: [number, number, number];
}
export interface Skin {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  index: Uint32Array;
}

const len = Math.hypot;

/** How far a point is from a form's surface; below zero is inside. */
function away(f: Lump, wx: number, wy: number, wz: number): number {
  const m = f.into;
  const x = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
  const y = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
  const z = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
  const [a, b, c] = f.half;
  switch (f.shape) {
    case "box": {
      const r = f.round;
      const [p, q, s] = [Math.abs(x) - a + r, Math.abs(y) - b + r, Math.abs(z) - c + r];
      return len(Math.max(p, 0), Math.max(q, 0), Math.max(s, 0)) + Math.min(Math.max(p, q, s), 0) - r;
    }
    case "pill": {
      // A round cone standing up: one ball at each end, joined.
      const depth = c / a;
      const r1 = a;
      const r2 = a * f.top;
      const h = Math.max(1e-4, 2 * b - r1 - r2);
      const qx = len(x, z / depth);
      const qy = y + b - r1;
      const k = (r1 - r2) / h;
      const g = Math.sqrt(Math.max(0, 1 - k * k));
      const d = qy * g - qx * k;
      const e = qx * g + qy * k;
      const flat = Math.min(1, depth);
      if (d < 0) return (len(qx, qy) - r1) * flat;
      if (d > g * h) return (len(qx, qy - h) - r2) * flat;
      return (e - r1) * flat;
    }
    case "can":
    case "cone": {
      const depth = c / a;
      const t = Math.min(1, Math.max(0, (y + b) / (2 * b)));
      const r = a * (1 + ((f.shape === "cone" ? 0.02 : f.top) - 1) * t);
      const e = f.round;
      const [p, q] = [(len(x, z / depth) - r) * Math.min(1, depth) + e, Math.abs(y) - b + e];
      return len(Math.max(p, 0), Math.max(q, 0)) + Math.min(Math.max(p, q), 0) - e;
    }
    default: {
      const k0 = len(x / a, y / b, z / c);
      const k1 = len(x / (a * a), y / (b * b), z / (c * c));
      return k1 < 1e-9 ? -Math.min(a, b, c) : (k0 * (k0 - 1)) / k1;
    }
  }
}

/** `low` and `high` are the box to look in, `fine` the number of cells along its longest side. */
export function melt(forms: Lump[], soft: number, low: number[], high: number[], fine = 56): Skin {
  const k = Math.max(1e-5, soft);
  const adds = forms.filter((f) => !f.cut);
  const cuts = forms.filter((f) => f.cut);
  const at = (x: number, y: number, z: number) => {
    let d = away(adds[0], x, y, z);
    for (let i = 1; i < adds.length; i++) {
      const e = away(adds[i], x, y, z);
      const h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    for (const c of cuts) {
      const e = -away(c, x, y, z);
      const h = Math.max(k * 0.4 - Math.abs(d - e), 0) / (k * 0.4);
      d = Math.max(d, e) + h * h * k * 0.1;
    }
    return d;
  };
  // Paint blends over a shorter way than the shape, so a white belly has an edge.
  const paint = (x: number, y: number, z: number): [number, number, number] => {
    let [r, g, b, all] = [0, 0, 0, 0];
    const ds = adds.map((f) => away(f, x, y, z));
    const near = Math.min(...ds);
    for (const [i, f] of adds.entries()) {
      const w = Math.exp((-(ds[i] - near) / k) * 14);
      r += f.color[0] * w;
      g += f.color[1] * w;
      b += f.color[2] * w;
      all += w;
    }
    return [r / all, g / all, b / all];
  };

  const span = [high[0] - low[0], high[1] - low[1], high[2] - low[2]];
  const cell = Math.max(...span) / fine;
  const [nx, ny, nz] = span.map((s) => Math.ceil(s / cell) + 3);
  const [ox, oy, oz] = low.map((l) => l - cell);
  const grid = new Float32Array(nx * ny * nz);
  for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) grid[i++] = at(ox + x * cell, oy + y * cell, oz + z * cell);

  const points: number[] = [];
  const own = new Int32Array(nx * ny * nz).fill(-1);
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const i = x + nx * (y + ny * z);
    let mask = 0;
    for (let c = 0; c < 8; c++) if (grid[i + corner[c]] < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) continue;
    let [sx, sy, sz, n] = [0, 0, 0, 0];
    for (let e = 0; e < 24; e += 2) {
      const [p, q] = [edges[e], edges[e + 1]];
      if (((mask >> p) & 1) === ((mask >> q) & 1)) continue;
      const [a, b] = [grid[i + corner[p]], grid[i + corner[q]]];
      const t = a / (a - b);
      sx += (p & 1) + t * ((q & 1) - (p & 1));
      sy += ((p >> 1) & 1) + t * (((q >> 1) & 1) - ((p >> 1) & 1));
      sz += (p >> 2) + t * ((q >> 2) - (p >> 2));
      n++;
    }
    own[i] = points.length / 3;
    points.push(ox + (x + sx / n) * cell, oy + (y + sy / n) * cell, oz + (z + sz / n) * cell);
  }
  const index: number[] = [];
  const step = [1, nx, nx * ny];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const i = x + nx * (y + ny * z);
    const inside = grid[i] < 0;
    for (let axis = 0; axis < 3; axis++) {
      if (inside === grid[i + step[axis]] < 0) continue;
      const [u, v] = [step[(axis + 1) % 3], step[(axis + 2) % 3]];
      const [a, b, c, d] = [own[i - u - v], own[i - v], own[i], own[i - u]];
      if (inside) index.push(a, b, c, a, c, d);
      else index.push(a, c, b, a, d, c);
    }
  }

  const n = points.length / 3;
  const skin: Skin = { position: new Float32Array(points), normal: new Float32Array(n * 3), color: new Float32Array(n * 3), index: new Uint32Array(index) };
  const e = cell * 0.5;
  for (let i = 0; i < n; i++) {
    let [x, y, z] = points.slice(i * 3, i * 3 + 3);
    const slope = (): [number, number, number] => [at(x + e, y, z) - at(x - e, y, z), at(x, y + e, z) - at(x, y - e, z), at(x, y, z + e) - at(x, y, z - e)];
    let g = slope();
    let l = len(...g) || 1;
    // One step onto the real surface takes the last ripples out.
    const d = at(x, y, z) / Math.max(0.2, l / (2 * e));
    const move = Math.max(-cell / 2, Math.min(cell / 2, d));
    [x, y, z] = [x - (g[0] / l) * move, y - (g[1] / l) * move, z - (g[2] / l) * move];
    g = slope();
    l = len(...g) || 1;
    skin.position.set([x, y, z], i * 3);
    skin.normal.set([g[0] / l, g[1] / l, g[2] / l], i * 3);
    skin.color.set(paint(x, y, z), i * 3);
  }
  return skin;
}
