// The solid forms a character's body and clothes come from. A form runs along
// an axis and has a table of cuts: how wide and how deep it is at each place.
// Forms melt into one field, and the skin is drawn over it with surface nets
// that skip the empty space.

export type V3 = [number, number, number];
/** [where along the axis 0..1, half the width, depth in front, depth behind, how far the middle sits forward] */
export type Cut = [at: number, wide: number, front: number, back: number, mid?: number];

export interface Form {
  from: V3;
  /** Its axes: x across, y along, z to the front. */
  axes: [V3, V3, V3];
  long: number;
  /** How far the round ends reach past the first and the last cut. */
  caps: [number, number];
  table: Float32Array;
  /** Which bones it follows, by where along it. */
  bones: [at: number, bone: number][];
}
const FINE = 48;
const hyp = Math.hypot;
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const unit = (v: V3): V3 => {
  const l = hyp(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A soft line through a table's rows, with no overshoot between them. */
export function through(rows: number[][], x: number): number[] {
  let i = 0;
  while (i < rows.length - 2 && x > rows[i + 1][0]) i++;
  const [a, b] = [rows[i], rows[i + 1] ?? rows[i]];
  const h = b[0] - a[0] || 1;
  const t = Math.min(1, Math.max(0, (x - a[0]) / h));
  const [before, after] = [rows[i - 1] ?? a, rows[i + 2] ?? b];
  return a.slice(1).map((p, k) => {
    const q = b[k + 1] ?? 0;
    const d = (q - p) / h;
    const slope = (l: number[], r: number[], own: number) => {
      const w = (r[0] - l[0]) || 1;
      const s = ((r[k + 1] ?? 0) - (l[k + 1] ?? 0)) / w;
      return s * d <= 0 ? 0 : Math.sign(d) * Math.min(Math.abs(s), 3 * Math.abs(d), own);
    };
    const m0 = i ? slope(before, b, Infinity) : d;
    const m1 = rows[i + 2] ? slope(a, after, Infinity) : d;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p + (t3 - 2 * t2 + t) * h * m0 + (3 * t2 - 2 * t3) * q + (t3 - t2) * h * m1;
  });
}

export function form(from: V3, to: V3, cuts: Cut[], bones: [number, number][], caps: [number, number] = [0.01, 0.01], front: V3 = [0, 0, 1]): Form {
  const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const y = unit(d);
  const x = unit(cross(y, front));
  const z = cross(x, y);
  const table = new Float32Array((FINE + 1) * 4);
  const rows = cuts.map((c) => [c[0], c[1], c[2], c[3], c[4] ?? 0]);
  for (let i = 0; i <= FINE; i++) table.set(through(rows, i / FINE), i * 4);
  return { from, axes: [x, y, z], long: hyp(...d), caps, table, bones };
}
/** A plain round lump, for where a table is too much. */
export const lump = (at: V3, half: V3, bone: number): Form => ({
  from: [at[0], at[1] - half[1] * 0.02, at[2]], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], long: half[1] * 0.04, caps: [half[1] * 0.98, half[1] * 0.98],
  table: new Float32Array(Array.from({ length: FINE + 1 }, () => [half[0], half[2], half[2], 0]).flat()), bones: [[0, bone]],
});

/** Where along the form the last point asked about was. */
export let along = 0;
/** How far a point is from the form's surface; below zero is inside. */
export function away(f: Form, px: number, py: number, pz: number): number {
  const [X, Y, Z] = f.axes;
  const x0 = px - f.from[0];
  const y0 = py - f.from[1];
  const z0 = pz - f.from[2];
  const x = x0 * X[0] + y0 * X[1] + z0 * X[2];
  const y = x0 * Y[0] + y0 * Y[1] + z0 * Y[2];
  const z = x0 * Z[0] + y0 * Z[1] + z0 * Z[2];
  const t = Math.min(1, Math.max(0, y / f.long));
  along = t;
  const u = t * FINE;
  const i = Math.min(FINE - 1, u | 0);
  const g = u - i;
  const o = i * 4;
  const T = f.table;
  const w = T[o] + (T[o + 4] - T[o]) * g;
  const dz = z - (T[o + 3] + (T[o + 7] - T[o + 3]) * g);
  const k = dz > 0 ? 1 : 2;
  const d = T[o + k] + (T[o + k + 4] - T[o + k]) * g;
  const cap = y < 0 ? f.caps[0] : f.caps[1];
  const over = y < 0 ? -y / cap : y > f.long ? (y - f.long) / cap : 0;
  const a = x / w;
  const b = dz / d;
  const k0 = hyp(a, b, over);
  const k1 = hyp(a / w, b / d, over / cap);
  return k1 < 1e-6 ? -Math.min(w, d) : (k0 * (k0 - 1)) / k1;
}

export type Field = (x: number, y: number, z: number) => number;
/** Forms melted together, `soft` metres at the joins, each one first made `grow` thicker. */
export function melted(forms: Form[], soft: number, grow: (form: number, along: number) => number = () => 0): Field {
  // A form further off than the nearest one so far changes nothing, so most are skipped by the ball around them.
  const balls = forms.map((f) => {
    let r = 0;
    for (let i = 0; i <= FINE; i++) r = Math.max(r, hyp(f.table[i * 4], Math.max(f.table[i * 4 + 1], f.table[i * 4 + 2]) + Math.abs(f.table[i * 4 + 3]), Math.abs(i / FINE - 0.5) * f.long));
    return [...[0, 1, 2].map((k) => f.from[k] + (f.axes[1][k] * f.long) / 2), Math.max(r, f.long / 2 + Math.max(...f.caps)) + 0.07 + soft];
  });
  return (x, y, z) => {
    let d = 1e9;
    for (let i = 0; i < forms.length; i++) {
      const b = balls[i];
      const far = d + b[3];
      if (far < 9 && far > 0 && (x - b[0]) ** 2 + (y - b[1]) ** 2 + (z - b[2]) ** 2 > far * far) continue;
      const e0 = away(forms[i], x, y, z);
      const e = e0 - grow(i, along);
      const h = Math.max(soft - Math.abs(d - e), 0) / soft;
      d = Math.min(d, e) - h * h * soft * 0.25;
    }
    return d;
  };
}

/** A piece of skin. Everything drawn is one of these before it's a three.js shape. */
export interface Skin {
  p: number[];
  n: number[];
  i: number[];
  /** Two numbers a point: where on its picture. */
  u?: number[];
  /** Four bones and four weights a point. */
  b?: number[];
  w?: number[];
  /** A colour a point, in light and not in screen numbers. */
  c?: number[];
}
export const points = (s: Skin) => s.p.length / 3;

let grain = 1;
/** Everything `net` makes inside `run` comes from cells this much bigger. */
export function withGrain<T>(by: number, run: () => T): T {
  grain = by;
  try {
    return run();
  } finally {
    grain = 1;
  }
}
/** The surface of a field inside a box, one point per cell it crosses. */
export function net(at: Field, low: V3, high: V3, cell: number): Skin {
  cell *= grain;
  const [nx, ny, nz] = low.map((l, k) => Math.ceil((high[k] - l) / cell) + 3);
  const [ox, oy, oz] = low.map((l) => l - cell);
  const grid = new Float32Array(nx * ny * nz).fill(NaN);
  const B = 6;
  const reach = cell * (B * 0.5 * Math.sqrt(3) + 1) * 1.7;
  const live: [number, number, number][] = [];
  for (let bz = 0; bz < nz - 1; bz += B) for (let by = 0; by < ny - 1; by += B) for (let bx = 0; bx < nx - 1; bx += B) {
    const d = at(ox + (bx + B / 2) * cell, oy + (by + B / 2) * cell, oz + (bz + B / 2) * cell);
    if (Math.abs(d) > reach) continue;
    live.push([bx, by, bz]);
    for (let z = bz; z <= Math.min(nz - 1, bz + B); z++) for (let y = by; y <= Math.min(ny - 1, by + B); y++) for (let x = bx; x <= Math.min(nx - 1, bx + B); x++) {
      const i = x + nx * (y + ny * z);
      if (Number.isNaN(grid[i])) grid[i] = at(ox + x * cell, oy + y * cell, oz + z * cell);
    }
  }
  const own = new Map<number, number>();
  const p: number[] = [];
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  const each = (f: (x: number, y: number, z: number, i: number) => void) => {
    for (const [bx, by, bz] of live) for (let z = bz; z < Math.min(nz - 1, bz + B); z++) for (let y = by; y < Math.min(ny - 1, by + B); y++) for (let x = bx; x < Math.min(nx - 1, bx + B); x++) f(x, y, z, x + nx * (y + ny * z));
  };
  each((x, y, z, i) => {
    let mask = 0;
    for (let c = 0; c < 8; c++) if (grid[i + corner[c]] < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) return;
    let [sx, sy, sz, n] = [0, 0, 0, 0];
    for (let e = 0; e < 24; e += 2) {
      const [a, b] = [edges[e], edges[e + 1]];
      if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
      const [va, vb] = [grid[i + corner[a]], grid[i + corner[b]]];
      const t = va / (va - vb);
      sx += (a & 1) + t * ((b & 1) - (a & 1));
      sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
      sz += (a >> 2) + t * ((b >> 2) - (a >> 2));
      n++;
    }
    own.set(i, p.length / 3);
    p.push(ox + (x + sx / n) * cell, oy + (y + sy / n) * cell, oz + (z + sz / n) * cell);
  });
  const index: number[] = [];
  const step = [1, nx, nx * ny];
  each((x, y, z, i) => {
    if (!x || !y || !z) return;
    const inside = grid[i] < 0;
    for (let k = 0; k < 3; k++) {
      if (inside === grid[i + step[k]] < 0) continue;
      const [u, v] = [step[(k + 1) % 3], step[(k + 2) % 3]];
      const [a, b, c, d] = [own.get(i - u - v), own.get(i - v), own.get(i), own.get(i - u)];
      if (a == null || b == null || c == null || d == null) continue;
      if (inside) index.push(a, b, c, a, c, d);
      else index.push(a, c, b, a, d, c);
    }
  });
  // Two steps onto the real surface take the ripples out, and the slope there is the normal.
  const n: number[] = new Array(p.length);
  const e = cell * 0.4;
  for (let i = 0; i < p.length; i += 3) for (let round = 0; round < 3; round++) {
    const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
    const g: V3 = [at(x + e, y, z) - at(x - e, y, z), at(x, y + e, z) - at(x, y - e, z), at(x, y, z + e) - at(x, y, z - e)];
    const l = hyp(...g) || 1;
    if (round === 2) {
      n[i] = g[0] / l;
      n[i + 1] = g[1] / l;
      n[i + 2] = g[2] / l;
      break;
    }
    const d = Math.max(-cell / 2, Math.min(cell / 2, at(x, y, z) / Math.max(0.2, l / (2 * e))));
    p[i] = x - (g[0] / l) * d;
    p[i + 1] = y - (g[1] / l) * d;
    p[i + 2] = z - (g[2] / l) * d;
  }
  return { p, n, i: index };
}

/** Cuts a skin along a line: `keep` below zero stays. The edge is as clean as the line, not as coarse as the triangles. */
export function clip(s: Skin, keep: Field): { skin: Skin; edge: [number, number][] } {
  const total = points(s);
  const f = new Float32Array(total);
  for (let v = 0; v < total; v++) f[v] = keep(s.p[v * 3], s.p[v * 3 + 1], s.p[v * 3 + 2]);
  const out: Skin = { p: [], n: [], i: [], ...(s.u && { u: [] }) };
  const map = new Int32Array(total).fill(-1);
  const old = (v: number) => {
    if (map[v] < 0) {
      map[v] = points(out);
      out.p.push(s.p[v * 3], s.p[v * 3 + 1], s.p[v * 3 + 2]);
      out.n.push(s.n[v * 3], s.n[v * 3 + 1], s.n[v * 3 + 2]);
      if (s.u) out.u!.push(s.u[v * 2], s.u[v * 2 + 1]);
    }
    return map[v];
  };
  const cuts = new Map<number, number>();
  const between = (a: number, b: number) => {
    const key = a < b ? a * total + b : b * total + a;
    let at = cuts.get(key);
    if (at == null) {
      const t = f[a] / (f[a] - f[b]);
      at = points(out);
      cuts.set(key, at);
      for (let k = 0; k < 3; k++) out.p.push(mix(s.p[a * 3 + k], s.p[b * 3 + k], t));
      out.n.push(...unit([0, 1, 2].map((k) => mix(s.n[a * 3 + k], s.n[b * 3 + k], t)) as V3));
      if (s.u) out.u!.push(mix(s.u[a * 2], s.u[b * 2], t), mix(s.u[a * 2 + 1], s.u[b * 2 + 1], t));
    }
    return at;
  };
  const edge: [number, number][] = [];
  for (let t = 0; t < s.i.length; t += 3) {
    const v = [s.i[t], s.i[t + 1], s.i[t + 2]];
    const ins = v.filter((x) => f[x] < 0).length;
    if (!ins) continue;
    if (ins === 3) {
      out.i.push(old(v[0]), old(v[1]), old(v[2]));
      continue;
    }
    // Turn it so the odd one out comes first.
    const odd = v.findIndex((x) => f[x] < 0 === (ins === 1));
    const [a, b, c] = [v[odd], v[(odd + 1) % 3], v[(odd + 2) % 3]];
    const [ab, ac] = [between(a, b), between(a, c)];
    if (ins === 1) {
      out.i.push(old(a), ab, ac);
      edge.push([ab, ac]);
    } else {
      out.i.push(ab, old(b), old(c), ab, old(c), ac);
      edge.push([ac, ab]);
    }
  }
  return { skin: out, edge };
}

/** Turns the cut edge inward, so cloth looks as thick as cloth. */
export function hem(s: Skin, edge: [number, number][], thick: number) {
  const faces = new Map<number, V3>();
  for (const [a, b] of edge) {
    const d: V3 = [s.p[b * 3] - s.p[a * 3], s.p[b * 3 + 1] - s.p[a * 3 + 1], s.p[b * 3 + 2] - s.p[a * 3 + 2]];
    const c = cross(d, [s.n[a * 3], s.n[a * 3 + 1], s.n[a * 3 + 2]]);
    for (const v of [a, b]) {
      const was = faces.get(v) ?? [0, 0, 0];
      faces.set(v, [was[0] + c[0], was[1] + c[1], was[2] + c[2]]);
    }
  }
  const rim = new Map<number, number>();
  for (const [v, d] of faces) {
    const n = unit(d);
    rim.set(v, points(s));
    for (const by of [0, thick]) {
      for (let k = 0; k < 3; k++) s.p.push(s.p[v * 3 + k] - s.n[v * 3 + k] * by);
      s.n.push(...n);
      if (s.u) s.u.push(s.u[v * 2], s.u[v * 2 + 1]);
    }
  }
  for (const [a, b] of edge) {
    const [x, y] = [rim.get(a)!, rim.get(b)!];
    s.i.push(x, y + 1, y, x, x + 1, y + 1);
  }
}

/** Leaves out what another layer hides: every corner has to be well under it. */
export function under(s: Skin, hidden: (x: number, y: number, z: number) => boolean): Skin {
  const no = new Uint8Array(points(s));
  for (let v = 0; v < no.length; v++) no[v] = hidden(s.p[v * 3], s.p[v * 3 + 1], s.p[v * 3 + 2]) ? 1 : 0;
  const i: number[] = [];
  for (let t = 0; t < s.i.length; t += 3) if (!(no[s.i[t]] && no[s.i[t + 1]] && no[s.i[t + 2]])) i.push(s.i[t], s.i[t + 1], s.i[t + 2]);
  return tidy({ ...s, i });
}
/** Drops the points nothing uses any more. */
export function tidy(s: Skin): Skin {
  const map = new Int32Array(points(s)).fill(-1);
  const out: Skin = { p: [], n: [], i: [], ...(s.u && { u: [] }), ...(s.b && { b: [], w: [] }) };
  for (const v of s.i) {
    if (map[v] < 0) {
      map[v] = points(out);
      for (let k = 0; k < 3; k++) (out.p.push(s.p[v * 3 + k]), out.n.push(s.n[v * 3 + k]));
      if (s.u) out.u!.push(s.u[v * 2], s.u[v * 2 + 1]);
      if (s.b) for (let k = 0; k < 4; k++) (out.b!.push(s.b[v * 4 + k]), out.w!.push(s.w![v * 4 + k]));
    }
    out.i.push(map[v]);
  }
  return out;
}
export function joined(all: Skin[]): Skin {
  const out: Skin = { p: [], n: [], i: [], b: [], w: [], ...(all.some((s) => s.u) && { u: [] }), ...(all.some((s) => s.c) && { c: [] }) };
  for (const s of all) {
    const from = points(out);
    const put = (to: number[], x: number[]) => { for (const v of x) to.push(v); };
    put(out.p, s.p);
    put(out.n, s.n);
    if (out.u) put(out.u, s.u ?? new Array((s.p.length / 3) * 2).fill(0));
    if (out.c) put(out.c, s.c ?? new Array(s.p.length).fill(1));
    put(out.b!, s.b ?? new Array((s.p.length / 3) * 4).fill(0));
    put(out.w!, s.w ?? new Array((s.p.length / 3) * 4).fill(0));
    for (const v of s.i) out.i.push(v + from);
  }
  return out;
}

/** Which bones each point follows: the forms it lies closest to, blended over `soft` metres. */
export function follow(s: Skin, forms: Form[], soft = 0.014, blend = 0.05): Skin {
  s.b = [];
  s.w = [];
  const total = points(s);
  for (let v = 0; v < total; v++) {
    const d: number[] = [];
    const t: number[] = [];
    for (const f of forms) (d.push(away(f, s.p[v * 3], s.p[v * 3 + 1], s.p[v * 3 + 2])), t.push(along * f.long));
    const near = Math.min(...d);
    const all = new Map<number, number>();
    for (const [k, f] of forms.entries()) {
      const w = Math.exp(-(d[k] - near) / soft);
      if (w < 0.004) continue;
      // Along one form, a joint bends over `blend` metres to each side.
      let left = 1;
      for (let j = f.bones.length - 1; j >= 0; j--) {
        const here = j ? smooth(f.bones[j][0] * f.long - blend, f.bones[j][0] * f.long + blend, t[k]) * left : left;
        if (here > 0) all.set(f.bones[j][1], (all.get(f.bones[j][1]) ?? 0) + here * w);
        left -= here;
      }
    }
    put4(s, all);
  }
  return s;
}
export function put4(s: Skin, all: Map<number, number>) {
  const top = [...all].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((n, x) => n + x[1], 0) || 1;
  for (let k = 0; k < 4; k++) (s.b!.push(top[k]?.[0] ?? 0), s.w!.push((top[k]?.[1] ?? 0) / sum));
}
/** One value a point, from where the point is. */
export const onEach = (s: Skin, f: (x: number, y: number, z: number) => number[]): number[] => {
  const out: number[] = [];
  for (let v = 0; v < s.p.length; v += 3) out.push(...f(s.p[v], s.p[v + 1], s.p[v + 2]));
  return out;
};
