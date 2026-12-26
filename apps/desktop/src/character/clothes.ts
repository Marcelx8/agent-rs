// Clothes. What sits on the body is the body's own form, grown a little and
// cut along clean lines. What hangs free is a thin sheet on swinging bones.
import { wearNumber, wearWord, type Wear } from "./character.ts";
import type { Frame } from "./body.ts";
import { clip, follow, hem, joined, lump, melted, mix, net, smooth, tidy, under, unit, type Field, type Form, type Skin, type V3 } from "./form.ts";
import { hang, type Chain } from "./hair.ts";
import { normals } from "./head.ts";

export interface Piece {
  /** What it is, for the list of parts and for Blender. */
  name: string;
  skin: Skin;
  color: string;
  /** Which line of `wear` it came from. */
  from?: number;
}
type Hides = (x: number, y: number, z: number) => boolean;
export interface Dressed { pieces: Piece[]; hides: Hides[]; /** The body with everything on, for hair to rest on. */ outside: Field; lift: number }

/** A skin split in two where `at` crosses zero. */
function zones(s: Skin, at: Field): [below: Skin, above: Skin] {
  return [clip(s, at).skin, clip(s, (x, y, z) => -at(x, y, z)).skin];
}

export function dress(f: Frame, chains: Chain[]): Dressed {
  const { c, unit: U } = f;
  const pieces: Piece[] = [];
  const hides: { from: number; at: Hides }[] = [];
  const outer: Field[] = [f.skin];
  /** The trousers so far, which a coat's tails fall over. */
  const legwear: Field[] = [];
  /** The tops and coats so far. A tight one over a loose one still goes over it. */
  const tops: Field[] = [];
  /** What hangs free, as how far it stands out at each height. */
  const hung: ((h: number, a: number) => number)[] = [];
  const hangs = (h: number, a: number) => Math.max(0, ...hung.map((r) => r(h, a)));
  const HZ = -0.004 * U;
  const sheets: Field = (x, yy, z) => (hung.length ? Math.hypot(x, z - HZ) - hangs(yy, Math.atan2(x, z - HZ)) : 9);
  // A belt or a waistband further out pulls in what's under it.
  const belts = c.wear.flatMap((w, i) => {
    const h = w.hide ? 0 : w.kind === "belt" ? mix(0.86, 1.06, wearNumber(w, "high")) : w.kind === "skirt" ? mix(0.88, 1.03, wearNumber(w, "high")) : w.kind === "trousers" ? 0.975 : 0;
    return h ? [{ i, at: (h - 0.765) / 0.565, belt: w.kind === "belt" }] : [];
  });
  let lift = 0;
  const upperArm = [f.at("left upper arm"), f.at("right upper arm")];
  const armDir = [0, 1].map((s) => {
    const [a, b] = [upperArm[s], f.at(`${s ? "right" : "left"} hand`)];
    return unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  });
  const armLong = Math.hypot(...[0, 1, 2].map((k) => f.at("left hand")[k] - upperArm[0][k]));
  const y = (h: number) => f.up((h - 0.8) / 0.5);
  /** How far along an arm a point is, below zero while it's on the body's side of `cut`. */
  const pastArm = (cut: number, girth: number): Field => (x, yy, z) => {
    const s = x > 0 ? 0 : 1;
    const S = upperArm[s];
    const d = armDir[s];
    // A short cut stands upright like an armhole, a long one straight across the sleeve.
    const lean = smooth(0.14 * U, 0.03 * U, cut);
    const n = unit([mix(d[0], s ? -1 : 1, lean), mix(d[1], -0.12, lean), 0]);
    const [px, py, pz] = [x - S[0], yy - S[1], z - S[2]];
    const along = px * n[0] + py * n[1];
    const real = px * d[0] + py * d[1];
    const perp = Math.sqrt(Math.max(0, px * px + py * py + pz * pz - real * real));
    return Math.min(along - cut, girth - perp);
  };
  /** Small folds where cloth bunches: at a cuff, an elbow, a waist. */
  const fold = (x: number, yy: number, z: number, size: number) => (Math.sin((yy * 95 + x * 38 + z * 22) / U) * 0.6 + Math.sin((yy * 61 - x * 50 + z * 47) / U) * 0.4) * size * U;

  const put = (i: number, name: string, skin: Skin, color: string) => {
    if (skin.i.length) pieces.push({ name, skin, color, from: i });
  };
  /** Cloth from forms: grown, cut, hemmed, and following the same bones as the body under it. */
  const cloth = (w: Wear, i: number, name: string, follows: Form[], field: Field, keep: Field, box: [V3, V3], cell: number, band: number, stripes?: Field, edge = keep) => {
    const raw = net(field, box[0], box[1], cell * U);
    const cut = clip(raw, keep);
    outer.push((x, yy, z) => (keep(x, yy, z) < 0 ? field(x, yy, z) : 1e9));
    hides.push({ from: i, at: (x, yy, z) => keep(x, yy, z) < -0.014 * U && field(x, yy, z) < 0.001 });
    let main = cut.skin;
    hem(main, cut.edge, 0.012 * U);
    if (stripes) {
      const [on, off] = zones(main, stripes);
      put(i, `${name} stripes`, follow(on, follows), w.trim ?? w.color);
      main = off;
    }
    if (band > 0.001 && w.trim) {
      const [inner, rim] = zones(main, (x, yy, z) => edge(x, yy, z) + band * U);
      put(i, `${name} trim`, follow(rim, follows), w.trim);
      main = inner;
    }
    put(i, name, follow(tidy(main), follows), w.color);
  };

  const all = { torso: f.torso, arms: f.arms.flat(), legs: f.legs.flat() };
  /** Rings of cloth around the body, from a waist down or around a neck. */
  const sheet = (rows: ((a: number) => V3)[], turns: [number, number], cols: number, closed: boolean): Skin => {
    const s: Skin = { p: [], n: [], i: [] };
    const n = closed ? cols : cols + 1;
    for (const row of rows) for (let k = 0; k < n; k++) s.p.push(...row(mix(turns[0], turns[1], k / cols)));
    for (let r = 0; r < rows.length - 1; r++) for (let k = 0; k < cols; k++) {
      const [a, b] = [r * n + k, r * n + ((k + 1) % n)];
      s.i.push(a, a + n, b + n, a, b + n, b);
    }
    s.n = normals(s.p, s.i);
    return s;
  };
  /** The same sheet seen from inside, a little deeper. */
  const lining = (s: Skin, deep: number): Skin => {
    const i: number[] = [];
    for (let t = 0; t < s.i.length; t += 3) i.push(s.i[t], s.i[t + 2], s.i[t + 1]);
    return { ...s, p: s.p.map((x, k) => x - s.n[k] * deep), n: s.n.map((x) => -x), i };
  };
  /** The outline a sheet has to clear at one height: the tightest band around it. */
  const girth = (at: Field, height: number, pad: number, cz: number): ((a: number) => number) => {
    const N = 40;
    const hit = Array.from({ length: N }, (_, i) => {
      const a = (i / N) * Math.PI * 2;
      const [sx, sz] = [Math.sin(a), Math.cos(a)];
      let r = 0.6 * U;
      for (let k = 0; k < 60 && r > 0.02 * U; k++) {
        const d = at(sx * r, height, cz + sz * r) - pad;
        if (d < 0.0008) break;
        r -= Math.max(0.0008, d * 0.8);
      }
      return Math.max(0.02 * U, r);
    });
    const reach = hit.map((_, i) => Math.max(...hit.map((r, j) => r * Math.cos(((i - j) / N) * Math.PI * 2))));
    return (a) => Math.min(...reach.map((h, j) => { const q = Math.cos(a - (j / N) * Math.PI * 2); return q > 0.2 ? h / q : 9; }));
  };
  /** A skirt or the tails of a coat: falls from one height, clears the legs, swings on eight strings of bones. */
  const waiting: Piece[] = [];
  const falls = (w: Wear, i: number, name: string, from: number, long: number, pad: number, flare: number, pleats: number, gap: number, band: number, over: Field, led = false) => {
    const ROWS = Math.max(8, Math.round((long / U) * 26));
    const cz = HZ;
    const heights = Array.from({ length: ROWS + 1 }, (_, r) => from - (long * r) / ROWS);
    if (band > 0.001 && w.trim) heights.splice(ROWS, 0, from - long + Math.min(band * U, long * 0.4));
    const turns: [number, number] = gap > 0 ? [0, 1].map((k) => (k ? Math.PI * 2 - 1 : 1) * 1) as [number, number] : [0, Math.PI * 2];
    const cols = pleats ? pleats * 5 : 90;
    let was: ((a: number) => number) | null = null;
    const first = girth(over, from, pad, cz);
    const others = [...hung];
    // Over a skirt a coat opens as one straight slope, steep enough to clear it.
    const STEEP = 48;
    const steeps = new Array<number>(STEEP).fill(flare * 0.52);
    const steep = (a: number) => { const q = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * STEEP; const j = Math.floor(q); return mix(steeps[j % STEEP], steeps[(j + 1) % STEEP], q - j); };
    let past = 0;
    if (others.length) for (const h of heights.slice(1)) for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const r = Math.max(...others.map((o) => o(h, a)));
      if (r <= 0) continue;
      past = Math.max(past, from - h);
    }
    if (past) for (const h of heights) if (from - h > past * 0.7 && from - h <= past) for (let k = 0; k < STEEP; k++) {
      const a = (k / STEEP) * Math.PI * 2;
      steeps[k] = Math.max(steeps[k], (Math.max(...others.map((o) => o(h, a))) - first(a)) / (from - h));
    }
    const outline: { h: number; r: (a: number) => number }[] = [];
    const rows = heights.map((h) => {
      const t = (from - h) / long;
      const now = girth(over, h, pad + 0.004 * U * t, cz);
      const before = was;
      const fall = past ? Math.min(past, from - h) + 0.4 * Math.max(0, from - h - past) : from - h;
      const at = (a: number) => Math.max(now(a), before ? before(a) : 0, first(a) + fall * steep(a), others.length ? Math.max(...others.map((r) => r(h, a))) + (0.012 + 0.012 * t) * U : 0);
      const kept = Array.from({ length: 97 }, (_, k) => at((k / 96) * Math.PI * 2));
      was = (a) => { const q = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * 96; const j = Math.floor(q); return mix(kept[j], kept[Math.min(96, j + 1)], q - j); };
      const mine = was;
      outline.push({ h, r: mine });
      const start = gap > 0 ? Math.asin(Math.min(0.9, (gap * U * (1 + t * 0.5)) / 2 / mine(0))) : 0;
      return (a0: number): V3 => {
        const a = gap > 0 ? mix(start, Math.PI * 2 - start, (a0 - turns[0]) / (turns[1] - turns[0])) : a0;
        const s = pleats ? ((a / (Math.PI * 2)) * pleats) % 1 : 0;
        const wave = pleats ? (s < 0.72 ? s / 0.72 : (1 - s) / 0.28) - 0.35 : 0.5 * Math.sin(a * 6 + 0.6) + 0.35 * Math.sin(a * 11 + 2);
        const r = mine(a) + wave * U * (pleats ? 0.004 + 0.02 * t * (0.4 + flare) : 0.017 * t * (0.3 + flare));
        return [Math.sin(a) * r, h, cz + Math.cos(a) * r];
      };
    });
    const s = sheet(rows, turns, cols, gap <= 0);
    hung.push((h, a) => {
      if (h > from || h < from - long) return 0;
      let k = 1;
      while (k < outline.length - 1 && outline[k].h > h) k++;
      return mix(outline[k - 1].r(a), outline[k].r(a), Math.min(1, Math.max(0, (outline[k - 1].h - h) / Math.max(1e-6, outline[k - 1].h - outline[k].h)))) + 0.01 * U;
    });
    // Strings of bones, spread around, one in front of each leg. A coat has them beside its opening too.
    const N = gap > 0 ? 12 : 8;
    const beside = gap > 0 ? 0.5 : 0;
    const links = Math.max(2, Math.min(3, Math.round(long / (0.17 * U))));
    const strings = led ? [] : Array.from({ length: N }, (_, k) => {
      const a = ((k + beside) / N) * Math.PI * 2;
      const points = Array.from({ length: links + 1 }, (_, j): V3 => {
        const h = from - long * (j / links);
        const r = Math.max(first(a) + (from - h) * flare * 0.52, first(a));
        return [Math.sin(a) * r, h, cz + Math.cos(a) * r];
      });
      return hang(f, chains, `${name} ${k + 1}`, f.bone("hips"), points, "cloth");
    });
    const tie = (s: Skin) => {
      s.b = [];
      s.w = [];
      for (let v = 0; v < s.p.length; v += 3) {
        const a = ((Math.atan2(s.p[v], s.p[v + 2] - cz) / (Math.PI * 2) + 1) % 1) * N - beside;
        const lo = Math.floor(a);
        const side = smooth(0, 1, a - lo);
        const t = Math.min(0.9999, Math.max(0, (from - s.p[v + 1]) / long)) * links;
        const j = Math.floor(t);
        const near = 1 - 0.5 * (1 - smooth(0, 0.5, t - j));
        const loose = smooth(0, 0.35, t);
        const pair = (k: number, by: number): [number, number][] => {
          const q = strings[(k + N) % N];
          return [[q.first + j, by * near * loose], [j ? q.first + j - 1 : f.bone("hips"), by * (1 - near * loose)]];
        };
        const m = [...pair(lo, 1 - side), ...pair(lo + 1, side)];
        s.b.push(...m.map((x) => x[0]));
        s.w.push(...m.map((x) => x[1]));
      }
    };
    // What's under a coat swings along with it, so it never comes through.
    if (!led) {
      tie(s);
      for (const p of waiting.splice(0)) tie(p.skin);
    }
    const had = pieces.length;
    const line = lining(s, 0.004 * U);
    if (band > 0.001 && w.trim) {
      const hemmed: Field = (_, yy) => from - long + band * U - yy;
      const parts = (q: Skin): [Skin, Skin] => {
        const [a, b]: [number[], number[]] = [[], []];
        for (let t = 0; t < q.i.length; t += 3) {
          const mid = (q.p[q.i[t] * 3 + 1] + q.p[q.i[t + 1] * 3 + 1] + q.p[q.i[t + 2] * 3 + 1]) / 3;
          const side = gap > 0 && [0, cols - 1].includes(Math.floor(t / 6) % cols);
          (side || hemmed(0, mid, 0) > 0 ? b : a).push(q.i[t], q.i[t + 1], q.i[t + 2]);
        }
        return [tidy({ ...q, i: a }), tidy({ ...q, i: b })];
      };
      const [main, trim] = parts(s);
      put(i, name, main, w.color);
      put(i, `${name} trim`, trim, w.trim);
    } else put(i, name, s, w.color);
    put(i, `${name} lining`, line, w.inside ?? w.color);
    if (led) waiting.push(...pieces.slice(had));
  };
  /** Pushes a sheet's points out of what it lies on. */
  const rest = (p: V3, on: Field, off: number): V3 => {
    for (let k = 0; k < 6; k++) {
      const d = on(...p) - off;
      if (d >= 0) break;
      const e = 0.003 * U;
      const g = unit([on(p[0] + e, p[1], p[2]) - on(p[0] - e, p[1], p[2]), on(p[0], p[1] + e, p[2]) - on(p[0], p[1] - e, p[2]), on(p[0], p[1], p[2] + e) - on(p[0], p[1], p[2] - e)]);
      p = [p[0] - g[0] * d, p[1] - g[1] * d, p[2] - g[2] * d];
    }
    return p;
  };
  const NZ = -0.012 * U;
  const collar = (w: Wear, i: number, name: string, kind: string, over: Field, gap: number) => {
    const follows = [...f.torso];
    // [how far from the neck, height, how much further at the back]
    const rows: [number, number, number][] = kind === "hood"
      ? [[0.066, 1.302, 0], [0.076, 1.345, 0.006], [0.094, 1.375, 0.024], [0.118, 1.372, 0.05], [0.134, 1.34, 0.066], [0.132, 1.29, 0.06], [0.116, 1.25, 0.04]]
      : [];
    const open = kind === "hood" ? Math.max(0.1, gap * 3) : Math.max(0.16, gap * 3.2);
    const at = rows.map(([r, h, more], k) => (a: number): V3 => {
      const back = (1 - Math.cos(a)) / 2;
      const front = Math.max(0, Math.cos(a));
      // The front of a neck sits lower than its back, and a hood gathers to an edge there.
      const slim = smooth(0.15, 0.95, front);
      const [wide, high] = [mix(r + more * back, 0.072 + 0.005 * k, slim), mix(h, 1.335 - 0.008 * k, slim)];
      const p: V3 = [Math.sin(a) * wide * U, y(high) - front * 0.022 * U + back * 0.006 * U, NZ + Math.cos(a) * (wide + front * 0.012) * U];
      return k < 1 ? p : rest(p, over, 0.008 * U);
    });
    // A folded collar stands up along the neck, turns over, and lies down on the shoulders.
    const lies = (x: number, z: number, off: number) => {
      let h = y(1.36);
      for (let k = 0; k < 80 && h > y(1.12); k++) {
        const d = over(x, h, z) - off;
        if (d < 0.0004) break;
        h -= Math.max(0.0006, d * 0.7);
      }
      return h;
    };
    const fold = (a: number) => {
      const front = Math.max(0, Math.cos(a));
      const back = (1 - Math.cos(a)) / 2;
      return { front, back, top: y(1.352 + 0.014 * back) - front * 0.016 * U, r: (0.063 + 0.004 * back + 0.007 * front) * U };
    };
    if (kind !== "hood") {
      at.push((a) => { const q = fold(a); return [Math.sin(a) * q.r * 0.97, q.top - 0.034 * U, NZ + Math.cos(a) * q.r * 0.97]; }, (a) => { const q = fold(a); return [Math.sin(a) * q.r, q.top - 0.006 * U, NZ + Math.cos(a) * q.r]; });
      // Every string of points walks its own length outward and down, however steep the shoulder is there.
      const N = 7;
      const walked = new Map<number, V3[]>();
      const walk = (a: number) => {
        let row = walked.get(a);
        if (row) return row;
        const q = fold(a);
        const step = ((0.058 + 0.008 * q.back + 0.034 * q.front ** 4) * U) / N;
        let [r, h] = [q.r + 0.004 * U, q.top];
        const spot = (): V3 => [Math.sin(a) * r, h, NZ + Math.cos(a) * r];
        walked.set(a, (row = [spot()]));
        for (let k = 1; k <= N; k++) {
          let [lo, hi] = [0, step];
          const off = (0.008 + 0.004 * Math.sin((Math.PI * k) / N)) * U;
          const down = (dr: number) => h - Math.sqrt(Math.max(0, step * step - dr * dr));
          const floor = (dr: number) => lies(Math.sin(a) * (r + dr), NZ + Math.cos(a) * (r + dr), off);
          // As steep as it can fall without going into what's under it.
          for (let j = 0; j < 6; j++) {
            const mid = (lo + hi) / 2;
            if (down(mid) < floor(mid)) lo = mid;
            else hi = mid;
          }
          const dr = Math.max(hi, step * (k < 3 ? 0.55 : 0.12));
          h = Math.max(down(dr), floor(dr));
          r += dr;
          row.push(spot());
        }
        return row;
      };
      for (let k = 0; k <= N; k++) at.push((a) => walk(a)[k]);
    }
    const s = sheet(at, [open, Math.PI * 2 - open], 60, false);
    if (kind !== "hood" && w.trim && wearNumber(w, "band") > 0.001) {
      // Its edge carries the trim: the last row and both ends of the part that lies down.
      const cells = s.i.length / 6;
      const rim = (cell: number) => cell >= cells - 60 || (cell >= 120 && [0, 59].includes(cell % 60));
      const half = (want: boolean) => tidy({ ...s, i: s.i.filter((_, t) => rim(Math.floor(t / 6)) === want) });
      put(i, `${name} ${kind}`, follow(half(false), follows, 0.02 * U), w.color);
      put(i, `${name} ${kind} trim`, follow(half(true), follows, 0.02 * U), w.trim);
    } else put(i, `${name} ${kind}`, follow(s, follows, 0.02 * U), w.color);
    put(i, `${name} ${kind} inside`, follow(lining(s, 0.004 * U), follows, 0.02 * U), w.inside ?? w.color);
  };

  /** How high a shoe or a boot reaches. */
  const bootTop = (w: Wear) => mix(f.at("left foot")[1] - 0.012 * U, y(0.72), Math.max(wearNumber(w, "high"), wearWord(w, "style") === "boots" && w.high == null ? 0.42 : 0));

  // What's further in the list goes on top.
  let layer = 0;
  c.wear.forEach((w, i) => {
    if (w.hide) return;
    const n = (k: string) => wearNumber(w, k);
    const base = 0.0035 + layer * 0.0035;
    layer++;
    const X = 0.62 * U;
    switch (w.kind) {
      case "top":
      case "coat": {
        const coat = w.kind === "coat";
        const loose = n("loose");
        const long = n("long");
        const later = belts.filter((b) => b.i > i);
        const pinch = later.map((b) => b.at);
        const belted = later.find((b) => b.belt);
        const sleeve = n("sleeve") * armLong * 0.985;
        const neck = wearWord(w, "neck");
        const tails = coat && long > 0.4;
        // Tails start under the belt, or at the waist where a coat has its seam.
        const bottom = tails ? (belted ? belted.at * 0.565 + 0.765 : 0.985) : coat ? mix(0.985, 0.865, Math.min(1, long / 0.35)) : mix(1.06, 0.8, long);
        const low = y(bottom);
        const forms = [...all.torso, ...(sleeve > 0.02 * U ? all.arms : all.arms)];
        const arms0 = all.torso.length;
        const puff = n("flare");
        const extra = base + (coat ? 0.006 : 0);
        const blown = melted(forms, (0.03 + 0.03 * loose) * U, (k, t) => {
          if (k >= arms0) {
            const s = Math.min(1, (t * armLong) / Math.max(0.05 * U, sleeve));
            return U * (extra + loose * (0.005 + 0.009 * s) + puff * 0.045 * smooth(0.55, 1, s) ** 1.5);
          }
          if (k === 0) return U * (extra + loose * (1 - 0.95 * Math.max(0, ...pinch.map((at) => Math.exp(-(((t - at) / 0.09) ** 2))))) * (0.006 + 0.026 * Math.exp(-(((t - 0.36) / 0.22) ** 2)) + 0.012 * smooth(0.4, 0.1, t)));
          return k === 1 ? U * (neck === "high" ? extra + 0.002 : 0) : U * (extra + loose * 0.004);
        });
        const beneath = [...tops];
        // Cloth rests on the shoulders, however loose it is: it only stands off lower down.
        const ridge = f.at("left upper arm")[1];
        const own: Field = (x, yy, z) => {
          const d = blown(x, yy, z);
          const up = smooth(ridge - 0.09 * U, ridge + 0.012 * U, yy);
          return up <= 0 || d > 0.05 * U ? d : mix(d, Math.max(d, f.skin(x, yy, z) - U * (extra + 0.004 * loose)), up);
        };
        tops.push(own);
        const smoothField: Field = beneath.length ? (x, yy, z) => Math.min(own(x, yy, z), ...beneath.map((g) => g(x, yy, z) - 0.006 * U)) : own;
        const elbow = armLong * 0.53;
        const skirts = [...hung];
        const field: Field = (x, yy, z) => {
          const body = smoothField(x, yy, z);
          const d = skirts.length && yy < low + 0.12 * U ? Math.min(body, Math.hypot(x, z - HZ) - Math.max(0, ...skirts.map((r) => r(yy, Math.atan2(x, z - HZ)))) - 0.006 * U) : body;
          if (loose < 0.05 || d > 0.03 * U) return d;
          const S = upperArm[x > 0 ? 0 : 1];
          const D = armDir[x > 0 ? 0 : 1];
          const along = (x - S[0]) * D[0] + (yy - S[1]) * D[1];
          const onArm = smooth(0.13 * U, 0.17 * U, Math.abs(x));
          const at = onArm * (Math.exp(-(((along - elbow) / (0.05 * U)) ** 2)) + smooth(sleeve - 0.11 * U, sleeve, along)) + (1 - onArm) * (smooth(low + 0.14 * U, low + 0.02 * U, yy) + 0.25);
          return d + fold(x, yy, z, 0.0032 * Math.min(1.3, loose + 0.1)) * Math.min(1.2, at);
        };
        const cutArm = pastArm(sleeve, (0.078 + 0.03 * loose + 0.05 * puff) * U);
        const ring = (neck === "high" ? 0.05 : neck === "round" ? 0.071 : 0.064) * U * (0.6 + 0.4 * c.body.build);
        const vee = y(coat ? 1.12 : 1.19);
        const open = coat ? n("open") * U : 0;
        const edges: Field = (x, yy, z) => {
          let k = cutArm(x, yy, z);
          if (neck === "high") k = Math.max(k, yy - y(1.362));
          else k = Math.max(k, Math.min(ring + Math.max(0, z) * 0.12 - Math.hypot(x, z - NZ - 0.004 * U), yy - y(1.23)), yy - y(1.345) - Math.max(0, Math.abs(x) - ring * 1.1) * 2);
          if (neck === "v" && z > 0) k = Math.max(k, Math.min((yy - vee) * 0.52 - Math.abs(x), z));
          if (open > 0) k = Math.max(k, Math.min(Math.min(open / 2 + (coat && neck === "collar" ? Math.max(0, yy - vee) * 0.3 : 0), Math.max(open / 2, ring * 1.05)) - Math.abs(x), z));
          return k;
        };
        const wideArm = (0.085 + 0.03 * loose + 0.05 * puff) * U;
        // The lower edge only cuts the body: a hanging sleeve can reach below it.
        const offArm = (x: number, yy: number, z: number) => {
          const [S, D] = x > 0 ? [upperArm[0], armDir[0]] : [upperArm[1], armDir[1]];
          const [px, py, pz] = [x - S[0], yy - S[1], z - S[2]];
          return Math.sqrt(Math.max(0, px * px + py * py + pz * pz - (px * D[0] + py * D[1]) ** 2)) - wideArm;
        };
        const keep: Field = (x, yy, z) => Math.max(yy < low ? Math.min(low - yy, offArm(x, yy, z)) : low - yy, edges(x, yy, z));
        const stripes = !coat ? Math.round(n("stripe")) : 0;
        const [s0, s1] = [y(1.2), low + 0.03 * U];
        const striped: Field | undefined = stripes ? (_, yy) => {
          const q = ((s0 - yy) / (s0 - s1)) * stripes;
          return yy > s0 || yy < s1 ? 0.01 * U : ((Math.abs((q % 1) - 0.5) - 0.24) * (s0 - s1)) / stripes;
        } : undefined;
        cloth(w, i, coat ? "Coat" : "Top", forms, field, keep, [[-X, Math.min(low, f.at("left hand")[1] - 0.05 * U) - 0.02 * U, -0.24 * U], [X, y(1.38), 0.26 * U]], 0.012, n("band"), striped, tails ? edges : keep);
        const over: Field = (x, yy, z) => Math.min(field(x, yy, z), f.skin(x, yy, z));
        if (neck === "collar" || neck === "hood") collar(w, i, coat ? "Coat" : "Top", neck, over, open / U);
        if (tails) {
          const legs = melted([...all.torso, ...all.legs], 0.04 * U);
          const body: Field = (x, yy, z) => Math.min(Math.abs(x) < 0.24 * U ? field(x, Math.max(yy, low), z) + Math.max(0, low - yy) * 0.2 : 9, legs(x, yy, z) - 0.012 * U);
          const start = low + 0.012 * U;
          const reach = Math.min(start - y(0.865) + (long - 0.35) * 0.72 * U + 0.03 * U, start - 0.05 * U);
          // Only the body counts at the top, not the sleeves beside it.
          const hipsOnly = melted([...all.torso, ...all.legs], 0.04 * U, () => U * (extra + loose * 0.012));
          falls(w, i, "Coat tails", start, reach, 0.002 * U, 0.16 + 0.28 * loose, 0, Math.max(0.02, open / U), n("band"), (x, yy, z) => (Math.abs(x) < 0.23 * U ? Math.min(hipsOnly(x, yy, z), yy >= low ? body(x, yy, z) : 9, ...legwear.map((g) => g(x, yy, z) - 0.004 * U)) : Math.abs(x) - 0.22 * U));
        }
        break;
      }
      case "trousers": {
        const loose = n("loose");
        const wide = n("flare");
        const hip = f.at("left upper leg")[1];
        const ankle = f.at("left foot")[1];
        const low = mix(hip - 0.04 * U, ankle - 0.012 * U, n("long"));
        const high = y(0.985);
        const forms = [...all.torso.filter((_, k) => k !== 1), ...all.legs];
        const legs0 = forms.length - all.legs.length;
        // Boots over them: they narrow to go in.
        const boot = Math.max(0, ...c.wear.map((o, k) => (k > i && !o.hide && o.kind === "shoes" ? bootTop(o) : 0)));
        const into = boot > ankle + 0.05 * U ? (hip - boot) / (hip - ankle) : 9;
        const smoothField = melted(forms, 0.026 * U, (k, t) => (k < legs0 ? U * (base + 0.002 * loose) : U * (base + (loose * (0.006 + 0.022 * t) + wide * 0.06 * smooth(0.5, 1, t)) * smooth(into + 0.01, into - 0.14, t))));
        const knee = f.at("left lower leg")[1];
        const field: Field = (x, yy, z) => {
          const d = smoothField(x, yy, z);
          return loose < 0.05 || d > 0.03 * U ? d : d + fold(x, yy, z, 0.0032 * Math.min(1.3, loose)) * (Math.exp(-(((yy - knee) / (0.06 * U)) ** 2)) * 0.8 + (into < 9 ? 0 : smooth(low + 0.12 * U, low, yy)));
        };
        const keep: Field = (_, yy) => Math.max(low - yy, yy - high);
        const box: [V3, V3] = [[-0.3 * U, low - 0.02 * U, -0.24 * U], [0.3 * U, high + 0.02 * U, 0.24 * U]];
        cloth(w, i, "Trousers", forms, field, keep, box, 0.012, n("band"));
        legwear.push(field);
        break;
      }
      case "skirt": {
        const from = y(mix(0.88, 1.03, n("high")));
        const arms = f.at("left hand")[0] - 0.07 * U;
        // A long coat over it presses it flat.
        const pressed = c.wear.some((o, k) => k > i && !o.hide && o.kind === "coat" && wearNumber(o, "long") > 0.4);
        const long = Math.min(n("long") * 0.72 * U, from - 0.03 * U);
        const under = melted([...all.torso.filter((_, k) => k !== 1), ...all.legs], 0.03 * U, () => U * (base + 0.004));
        falls(w, i, "Skirt", from, long, 0.002 * U, n("flare") * (pressed ? 0.45 : 1), Math.round(n("pleats")), 0, n("band"), under, pressed);
        // Nobody sees the upper legs in there, and a raised knee can't come through.
        const dark = from - long * (long > 0.4 * U ? 0.72 : 0.45);
        hides.push({ from: i, at: (x, yy) => yy < from - 0.02 * U && yy > dark && Math.abs(x) < arms });
        const belt = 0.032 * U;
        const field = melted(all.torso.filter((_, k) => k !== 1), 0.03 * U, () => U * (base + 0.0085));
        // A belt at the same height is its waistband.
        const belted = belts.some((b) => b.belt && b.i > i && Math.abs(y(b.at * 0.565 + 0.765) - from) < 0.04 * U);
        if (!belted) cloth({ ...w, color: w.trim ?? w.color, trim: undefined }, i, "Skirt waistband", all.torso, field, (_, yy) => Math.max(from - belt * 0.22 - yy, yy - from - belt * 0.78), [[-0.22 * U, from - belt, -0.2 * U], [0.22 * U, from + belt, 0.2 * U]], 0.011, 0);
        break;
      }
      case "socks": {
        const top = mix(f.at("left foot")[1] + 0.02 * U, y(0.745), n("long"));
        const forms = [...all.legs, ...f.feet.flat()];
        const field = melted(forms, 0.012 * U, () => U * (0.0022 + layer * 0.0006));
        cloth(w, i, "Socks", forms, field, (_, yy) => yy - top, [[-0.24 * U, -0.01 * U, -0.16 * U], [0.24 * U, top + 0.02 * U, 0.2 * U]], 0.0115, n("band"));
        break;
      }
      case "shoes": {
        const style = wearWord(w, "style");
        const boot = style === "boots";
        const sole = Math.max(n("sole"), style === "sneakers" ? 0.026 : 0) * U;
        lift = Math.max(lift, sole);
        const top = bootTop(w);
        const forms = [...f.feet.flat(), ...all.legs];
        const feet = f.feet.flat().length;
        const fat = boot ? 0.0085 : style === "sneakers" ? 0.0085 : 0.0055;
        const field = melted(forms, 0.016 * U, (k, t) => U * (k < feet ? fat : 0.006 + (boot ? 0.004 + 0.006 * smooth(0.2, 0.9, t) : 0.0015)));
        const upper: Field = (x, yy, z) => (yy < 0.012 * U ? field(x, 0.012 * U, z) : field(x, yy, z));
        const box: [V3, V3] = [[-0.26 * U, -sole - 0.01 * U, -0.18 * U], [0.26 * U, top + 0.02 * U, 0.24 * U]];
        const line = 0.007 * U;
        cloth(w, i, boot ? "Boots" : "Shoes", forms, upper, (_, yy) => Math.max(yy - top, line - 0.002 * U - yy), box, 0.0095, n("high") > 0.12 || boot ? 0.012 : 0);
        const flatFoot = melted(f.feet.flat(), 0.016 * U, () => U * (fat + 0.004));
        const slab = net((x, yy, z) => Math.max(flatFoot(x, 0.016 * U, z), yy - line, -sole - yy), [box[0][0], -sole - 0.008 * U, box[0][2]], [box[1][0], line + 0.01 * U, box[1][2]], 0.0085 * U);
        put(i, "Soles", follow(slab, f.feet.flat()), w.trim ?? "#e9e7e4");
        break;
      }
      case "gloves": {
        const cut = armLong * (1 - 0.72 * n("long")) - 0.012 * U;
        const loose = n("loose");
        for (const s of [0, 1]) {
          const forms = [...f.hands[s], ...f.arms[s]];
          const field = melted(forms, 0.006 * U, (k, t) => U * (k < f.hands[s].length ? 0.0022 : 0.0035 + loose * 0.012 * (1 - t)));
          const S = upperArm[s];
          const D = armDir[s];
          const along = (x: number, yy: number) => (x - S[0]) * D[0] + (yy - S[1]) * D[1];
          const tip = f.at(`${s ? "right" : "left"} hand`);
          const from = [S[0] + D[0] * cut, S[1] + D[1] * cut];
          const lo: V3 = [Math.min(from[0], tip[0] + D[0] * 0.2 * U) - 0.05 * U, tip[1] + D[1] * 0.2 * U - 0.02 * U, -0.08 * U];
          const hi: V3 = [Math.max(from[0], tip[0] + D[0] * 0.2 * U) + 0.05 * U, from[1] + 0.05 * U, 0.1 * U];
          cloth(w, i, s ? "Right glove" : "Left glove", forms, field, (x, yy) => cut - along(x, yy), [lo, hi], 0.0046, n("band"));
        }
        break;
      }
      case "belt": {
        const mid = y(mix(0.86, 1.06, n("high")));
        const half = (n("wide") * U) / 2;
        const inner = outer.slice(1);
        const near = melted(all.torso.filter((_, k) => k !== 1), 0.03 * U, () => U * 0.006);
        const field: Field = (x, yy, z) => (Math.abs(x) > 0.2 * U ? 9 : Math.min(near(x, yy, z), ...inner.map((g) => g(x, yy, z) - 0.004 * U), sheets(x, yy, z) + 0.004 * U));
        cloth({ ...w, trim: undefined }, i, "Belt", all.torso, field, (_, yy) => Math.max(mid - half - yy, yy - mid - half), [[-0.21 * U, mid - half - 0.02 * U, -0.2 * U], [0.21 * U, mid + half + 0.02 * U, 0.2 * U]], 0.0095, 0);
        let z = 0.2 * U;
        while (z > 0 && field(0, mid, z) > 0) z -= 0.001 * U;
        const plate = lump([0, mid, z + 0.001 * U], [half * 1.15, half * 1.1, 0.0075 * U], f.bone("spine"));
        const square: Field = (x, yy, zz) => Math.max(Math.abs(x) - half * 1.1, Math.abs(yy - mid) - half * 1.05, Math.abs(zz - z) - 0.006 * U, -Math.max(Math.abs(x) - half * 0.62, Math.abs(yy - mid) - half * 0.6));
        put(i, "Buckle", follow(net(square, [-half * 1.5, mid - half * 1.5, z - 0.012 * U], [half * 1.5, mid + half * 1.5, z + 0.012 * U], 0.003 * U), [plate, ...all.torso]), w.trim ?? "#d9c48a");
        break;
      }
      case "scarf": {
        const fat = (0.02 + 0.018 * n("loose")) * U;
        const over: Field = (x, yy, z) => Math.min(...outer.map((g) => g(x, yy, z)));
        const ring: Field = (x, yy, z) => {
          const a = Math.atan2(x, z - NZ);
          const r = 0.063 * U + fat * 0.8;
          const h = y(1.322) - 0.016 * U * Math.cos(a) + 0.004 * U * Math.sin(a * 3);
          const q = Math.hypot(x, z - NZ - 0.004 * U) - r;
          const two = Math.min(Math.hypot(q, (yy - h - fat * 0.42) * 1.2), Math.hypot(q - fat * 0.3, (yy - h + fat * 0.5) * 1.2));
          return two - fat * 0.85 + 0.0016 * U * Math.sin(a * 17 + yy * (120 / U));
        };
        const R = 0.17 * U;
        put(i, "Scarf", follow(net(ring, [-R, y(1.322) - 0.09 * U, -R], [R, y(1.322) + 0.09 * U, R], 0.0065 * U), [f.torso[0], f.torso[1]], 0.03 * U), w.color);
        const long = n("long") * 0.75 * U;
        if (long > 0.03 * U) for (const s of [1, -1]) {
          const mine = long * (s > 0 ? 1 : 0.78);
          const N = 18;
          const path: V3[] = [];
          let p: V3 = [s * 0.03 * U, y(1.3), 0.09 * U + fat];
          for (let k = 0; k <= N; k++) {
            path.push(p);
            p = rest([p[0] + (s * 0.05 * mine) / N, p[1] - mine / N, p[2] - 0.0015 * U], over, 0.01 * U);
          }
          const wide = 0.036 * U;
          const skin = sheet(path.map((q, k) => (a: number): V3 => rest([q[0] + a * wide * (0.75 + (0.35 * k) / N), q[1], q[2] + (Math.cos(a * 5) * 0.004 - a * a * 0.008) * U], over, 0.007 * U)), [-1, 1], 8, false);
          const links = Math.max(2, Math.min(4, Math.round(mine / (0.12 * U))));
          const chain = hang(f, chains, s > 0 ? "scarf left" : "scarf right", f.bone("chest"), Array.from({ length: links + 1 }, (_, k) => path[Math.round((k / links) * N)]), "cloth");
          skin.b = [];
          skin.w = [];
          for (let v = 0; v < skin.p.length / 3; v++) {
            const t = Math.min(0.999, Math.floor(v / 9) / N) * links;
            const j = Math.floor(t);
            const k = 0.5 * (1 - smooth(0, 0.5, t - j));
            skin.b.push(chain.first + j, j ? chain.first + j - 1 : f.bone("chest"), 0, 0);
            skin.w.push(1 - k, k, 0, 0);
          }
          const back = lining(skin, 0.005 * U);
          put(i, `Scarf end ${s > 0 ? "left" : "right"}`, joined([skin, back]), w.color);
          if (w.trim) {
            // A stripe of the trim across the end.
            const rowsFrom = Math.round(N * 0.82);
            const pick = (q: Skin): Skin => tidy({ ...q, p: q.p.map((x, k) => x + q.n[k] * 0.0012 * U), i: q.i.filter((_, t) => { const r = Math.floor(q.i[t - (t % 3)] / 9); return r >= rowsFrom && r < N - 1; }) });
            put(i, `Scarf stripe ${s > 0 ? "left" : "right"}`, joined([pick(skin), pick(back)]), w.trim);
          }
        }
        break;
      }
    }
  });
  // An inner layer drops what an outer one hides.
  for (const p of pieces) {
    const over = hides.filter((h) => h.from > p.from!);
    if (over.length) p.skin = tidy(under(p.skin, (x, yy, z) => over.some((h) => h.at(x, yy, z))));
  }
  return { pieces, hides: hides.map((h) => h.at), outside: (x, yy, z) => Math.min(...outer.map((g) => g(x, yy, z)), sheets(x, yy, z)), lift };
}

/** The skin of the body, without what the clothes hide. */
export function bodySkin(f: Frame, hides: Hides[]): Skin {
  const U = f.unit;
  const hidden: Hides = (x, y, z) => hides.some((h) => h(x, y, z));
  const wrist = (s: 0 | 1) => {
    const [a, b] = [f.at(`${s ? "right" : "left"} lower arm`), f.at(`${s ? "right" : "left"} hand`)];
    const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    return (x: number, y: number, z: number) => (x - b[0]) * d[0] + (y - b[1]) * d[1] + (z - b[2]) * d[2] + 0.012 * U;
  };
  const cuts = [wrist(0), wrist(1)];
  const X = f.at("left hand")[0] + 0.06 * U;
  const low = f.at("left foot")[1];
  const main = net(f.skin, [-X, low - 0.03 * U, -0.2 * U], [X, f.chin[1] + 0.12 * f.head, 0.2 * U], 0.0135 * U);
  // Only the arm ends at the wrist, not the leg beside it.
  const arm = f.at("left hand")[0] - 0.12 * U;
  const trunk = clip(clip(main, (x, y, z) => (Math.abs(x) < arm ? -1 : cuts[x > 0 ? 0 : 1](x, y, z))).skin, (_, y) => low + 0.012 * U - y).skin;
  const forms = [...f.torso, ...f.arms.flat(), ...f.legs.flat()];
  const parts = [follow(under(trunk, hidden), forms, 0.014 * U, 0.05 * U)];
  for (const s of [0, 1] as const) {
    const at = melted([...f.arms[s], ...f.hands[s]], 0.007 * U);
    const w = f.at(`${s ? "right" : "left"} hand`);
    const t = f.at(`${s ? "right" : "left"} fingers`);
    const d = unit([t[0] - w[0], t[1] - w[1], 0]);
    const end = [w[0] + d[0] * 0.19 * U, w[1] + d[1] * 0.19 * U];
    const hand = net(at, [Math.min(w[0], end[0]) - 0.04 * U, end[1] - 0.02 * U, -0.07 * U], [Math.max(w[0], end[0]) + 0.04 * U, w[1] + 0.04 * U, 0.09 * U], 0.0043 * U);
    parts.push(follow(under(clip(hand, (x, y, z) => -cuts[s](x, y, z)).skin, hidden), [...f.arms[s], ...f.hands[s]], 0.005 * U, 0.02 * U));
    const foot = melted([...f.feet[s], ...f.legs[s]], 0.014 * U);
    const [fx] = f.at(`${s ? "right" : "left"} foot`);
    const bare = net((x, y, z) => Math.max(foot(x, y, z), 0.001 * U - y), [fx - 0.08 * U, -0.005 * U, -0.12 * U], [fx + 0.08 * U, low + 0.04 * U, 0.2 * U], 0.0085 * U);
    parts.push(follow(under(clip(bare, (_, y) => y - low - 0.012 * U).skin, hidden), [...f.feet[s], ...f.legs[s]], 0.01 * U, 0.03 * U));
  }
  return joined(parts);
}
