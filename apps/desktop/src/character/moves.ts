// How a character moves. Legs are solved from where the feet should be, hair
// and loose cloth swing on springs, and all of it is written out as plain keys
// so Blender and every game engine play the same thing.
import { Quaternion as Q, Vector3 as V, Matrix4 } from "three";
import type { Frame, Joint } from "./body.ts";
import { HANG } from "./body.ts";
import type { Character } from "./character.ts";
import { smooth, type V3 } from "./form.ts";
import type { Chain, Swing } from "./hair.ts";

export interface Baked {
  name: string;
  long: number;
  /** Times shared by every bone. */
  times: number[];
  /** Four numbers a time, by bone. Bones that never turn are left out. */
  turns: Map<number, number[]>;
  /** Where the hips are, three numbers a time. */
  hips: number[];
  /** How shut the eyes are at their own times. */
  blink: { times: number[]; shut: number[] };
}

const X = new V(1, 0, 0);
const Y = new V(0, 1, 0);
const Z = new V(0, 0, 1);
const rad = Math.PI / 180;
const turn = (axis: V, a: number) => new Q().setFromAxisAngle(axis, a);
const FPS = 30;

/** One stance: how each bone sits against the one before it, and where the hips are. */
class Pose {
  local: Q[];
  world: Q[] = [];
  at: V[] = [];
  hips: V;
  joints: Joint[];
  constructor(joints: Joint[]) {
    this.joints = joints;
    this.local = joints.map(() => new Q());
    this.hips = new V(...joints[0].at);
  }
  solve(from = 0, to = this.joints.length) {
    for (let i = from; i < to; i++) {
      const j = this.joints[i];
      if (j.on < 0) {
        this.world[i] = this.local[i].clone();
        this.at[i] = this.hips.clone();
        continue;
      }
      const p = this.joints[j.on].at;
      this.world[i] = this.world[j.on].clone().multiply(this.local[i]);
      this.at[i] = new V(j.at[0] - p[0], j.at[1] - p[1], j.at[2] - p[2]).applyQuaternion(this.world[j.on]).add(this.at[j.on]);
    }
  }
}

/** Turns one line and its bend into another. */
function between(rest: V, restBend: V, now: V, nowBend: V): Q {
  const base = (a: V, b: V) => {
    const y = a.clone().normalize();
    const x = new V().crossVectors(b, y).normalize();
    return new Matrix4().makeBasis(x, y, new V().crossVectors(x, y));
  };
  return new Q().setFromRotationMatrix(base(now, nowBend).multiply(base(rest, restBend).invert()));
}

interface Foot { at: V; pitch: number; toes?: number; yaw?: number }

export class Mover {
  private n: (name: string) => number;
  private f: Frame;
  private chains: Chain[];
  /** The first bone that swings by itself. */
  private swinging: number;
  constructor(f: Frame, chains: Chain[], swinging: number) {
    this.n = f.bone;
    this.f = f;
    this.chains = chains;
    this.swinging = swinging;
  }
  /** Bends a leg so its foot lands where it should. */
  private step(p: Pose, side: "left" | "right", foot: Foot) {
    const [a, b, c, d] = ["upper leg", "lower leg", "foot", "toes"].map((x) => this.n(`${side} ${x}`));
    const at = (i: number) => new V(...p.joints[i].at);
    const [ra, rb] = [at(b).sub(at(a)), at(c).sub(at(b))];
    const [la, lb] = [ra.length(), rb.length()];
    const hip = p.at[a];
    const way = foot.at.clone().sub(hip);
    const far = Math.min(way.length(), (la + lb) * 0.9995);
    way.normalize();
    const yaw = turn(Y, foot.yaw ?? 0);
    const front = Z.clone().applyQuaternion(yaw);
    const bend = front.clone().addScaledVector(way, -front.dot(way)).normalize();
    const cos = Math.min(1, Math.max(-1, (la * la + far * far - lb * lb) / (2 * la * far)));
    const knee = hip.clone().addScaledVector(way, la * cos).addScaledVector(bend, la * Math.sqrt(1 - cos * cos));
    const end = hip.clone().addScaledVector(way, far);
    const thigh = between(ra, Z, knee.clone().sub(hip), front);
    const shin = between(rb, Z, end.clone().sub(knee), front);
    p.at[b] = knee;
    p.at[c] = end;
    p.world[a] = thigh;
    p.world[b] = shin;
    p.world[c] = yaw.clone().multiply(turn(X, foot.pitch));
    p.local[a] = p.world[p.joints[a].on].clone().invert().multiply(thigh);
    p.local[b] = thigh.clone().invert().multiply(shin);
    p.local[c] = shin.clone().invert().multiply(p.world[c]);
    p.local[d] = turn(X, foot.toes ?? 0);
  }
  /** An arm by how far it hangs from straight down, how far it swings forward and how much it bends. */
  private arm(p: Pose, side: "left" | "right", hang: number, swing: number, bend: number, more: { twist?: number; curl?: number; hand?: Q } = {}) {
    const s = side === "left" ? 1 : -1;
    const d = new V(s * Math.sin(HANG), -Math.cos(HANG), 0);
    const flex = new V().crossVectors(d, Z).normalize();
    p.local[this.n(`${side} upper arm`)] = turn(X, -swing).multiply(turn(Z, s * (hang * rad - HANG))).multiply(turn(d, s * (more.twist ?? 0)));
    p.local[this.n(`${side} lower arm`)] = turn(flex, bend);
    p.local[this.n(`${side} hand`)] = more.hand ?? new Q();
    p.local[this.n(`${side} fingers`)] = turn(Z, -s * (more.curl ?? 0.42));
    p.local[this.n(`${side} thumb`)] = turn(Z, -s * 0.18);
  }
  private set(p: Pose, bone: string, x: number, y: number, z: number) {
    p.local[this.n(bone)] = turn(Y, y).multiply(turn(X, x)).multiply(turn(Z, z));
  }
  private home(side: "left" | "right", out = 0, forward = 0): Foot {
    const at = this.f.joints[this.n(`${side} foot`)].at;
    const s = side === "left" ? 1 : -1;
    return { at: new V(at[0] + s * out, at[1], at[2] + forward), pitch: 0, yaw: s * 0.14 };
  }
  private feet(p: Pose, left: Foot, right: Foot) {
    p.solve();
    this.step(p, "left", left);
    this.step(p, "right", right);
  }

  /** Standing easy: weight on one leg, breathing. `t` goes 0 to 1 and round again. */
  stand(t: number): Pose {
    const p = new Pose(this.f.joints);
    const u = this.f.unit;
    const w = t * Math.PI * 2;
    const breath = Math.sin(w * 2);
    const sway = Math.sin(w);
    p.hips.add(new V((0.012 + 0.004 * sway) * u, (-0.0065 + 0.0014 * breath) * u, 0));
    this.set(p, "hips", 0, 0.05, 0.035 + 0.008 * sway);
    this.set(p, "spine", 0.015 + 0.008 * breath, -0.02, -0.028 - 0.006 * sway);
    this.set(p, "chest", -0.03 - 0.014 * breath, -0.03, -0.02);
    this.set(p, "neck", 0.03 + 0.006 * breath, 0.015 * sway, 0.012);
    this.set(p, "head", 0.01 - 0.004 * breath, 0.02 + 0.03 * Math.sin(w + 0.7), 0.025 + 0.012 * sway);
    for (const s of ["left", "right"] as const) this.arm(p, s, 12 + 0.7 * breath, 0.03 + 0.015 * breath, 0.24 + 0.012 * breath);
    this.feet(p, this.home("left", 0.012 * u, 0.012 * u), this.home("right", 0.018 * u, -0.004 * u));
    return p;
  }
  /** One step cycle. The ground moves back under the feet at `speed`, so it loops in place. */
  gait(t: number, kind: "Walk" | "Run"): Pose {
    const p = new Pose(this.f.joints);
    const u = this.f.unit * (0.5 + 0.5 * this.f.c.body.legs);
    const run = kind === "Run";
    const g = GAIT[kind];
    const half = (g.speed * g.cycle * g.stance * u) / 2;
    const w = t * Math.PI * 2;
    const foot = (side: "left" | "right"): Foot => {
      const s = side === "left" ? 1 : -1;
      const q = (t + (s > 0 ? 0 : 0.5)) % 1;
      const home = this.f.joints[this.n(`${side} foot`)].at;
      const x = home[0] * (run ? 0.42 : 0.6);
      if (q < g.stance) {
        const k = q / g.stance;
        // The heel lands first, the toes leave last.
        const up = run ? smooth(0.45, 1, k) * 0.75 : smooth(0.55, 1, k) * 0.62;
        const down = run ? -0.05 * (1 - smooth(0, 0.2, k)) : -0.3 * (1 - smooth(0, 0.18, k));
        const pitch = up + down;
        // Turning on the ball of the foot lifts the heel and carries it forward.
        const ball = 0.1 * u;
        const lift = up > 0 ? ball * Math.sin(up) : 0.035 * u * Math.sin(-down);
        return { at: new V(x, home[1] + lift, home[2] + half * (1 - 2 * k) + (up > 0 ? ball * (1 - Math.cos(up)) : 0)), pitch, toes: -up * 0.85, yaw: s * 0.06 };
      }
      const k = (q - g.stance) / (1 - g.stance);
      const e = smooth(0, 1, k) * 0.75 + k * 0.25;
      const start = run ? 0.75 : 0.62;
      const high = (run ? 0.3 * Math.sin(Math.PI * Math.min(1, k * 1.12) ** 0.8) : 0.085 * Math.sin(Math.PI * k ** 0.75)) * u;
      const pitch = run ? start * (1 - smooth(0, 1, k)) + 0.55 * Math.sin(Math.PI * k) * (1 - k) - 0.05 * smooth(0.6, 1, k) : start * (1 - smooth(0, 0.55, k)) - 0.3 * smooth(0.4, 0.95, k);
      const lift0 = 0.1 * u * Math.sin(start) * (1 - smooth(0, 0.6, k)) + 0.035 * u * Math.sin(run ? 0.05 : 0.3) * smooth(0.6, 1, k);
      return { at: new V(x, home[1] + high + lift0, home[2] - half + 2 * half * e + 0.02 * u * Math.sin(Math.PI * k)), pitch, toes: -start * 0.85 * (1 - smooth(0, 0.3, k)), yaw: s * 0.06 };
    };
    // Lowest just after a foot lands, highest in the middle of a step (or in the air).
    const bob = run ? 0.036 * -Math.cos(2 * w - 2 * Math.PI * g.stance * 0.95) : 0.017 * -Math.cos(2 * w - 0.55);
    const over = Math.sin(w + 0.35);
    p.hips.add(new V(over * (run ? 0.008 : 0.017) * u, (bob - (run ? 0.062 : 0.028)) * u, 0));
    const swing = Math.cos(w);
    this.set(p, "hips", run ? 0.1 : 0.02, -swing * (run ? 0.16 : 0.1), over * (run ? 0.03 : 0.045));
    this.set(p, "spine", run ? 0.07 : 0.01, swing * (run ? 0.12 : 0.07), -over * (run ? 0.03 : 0.045));
    this.set(p, "chest", run ? 0.06 : 0.0, swing * (run ? 0.2 : 0.1), -over * 0.015);
    this.set(p, "neck", run ? -0.1 : -0.01, -swing * (run ? 0.08 : 0.04), 0);
    this.set(p, "head", (run ? -0.1 : -0.01) + 0.012 * Math.cos(2 * w), -swing * (run ? 0.08 : 0.03), 0);
    for (const s of ["left", "right"] as const) {
      const d = s === "left" ? -1 : 1;
      const c = Math.cos(w - 0.12) * d;
      if (run) this.arm(p, s, 17, -0.05 + c * 0.75, 1.5 + c * 0.28, { twist: 0.35, curl: 1.05 });
      else this.arm(p, s, 10, 0.03 + c * 0.4, 0.26 + 0.2 * Math.max(0, c + 0.2));
    }
    this.feet(p, foot("left"), foot("right"));
    return p;
  }
  wave(t: number): Pose {
    const p = this.stand(t);
    const up = smooth(0.02, 0.2, t) * (1 - smooth(0.82, 0.99, t));
    const go = Math.sin((t - 0.2) * Math.PI * 2 * 5) * smooth(0.14, 0.24, t) * (1 - smooth(0.74, 0.84, t));
    const names = ["right upper arm", "right lower arm", "right hand", "right fingers", "right thumb"].map(this.n);
    const was = names.map((i) => p.local[i].clone());
    const d = new V(-Math.sin(HANG), -Math.cos(HANG), 0);
    const flex = new V().crossVectors(d, Z).normalize();
    // Out to the side, then the forearm goes up with the palm to the front.
    const raise = turn(Y, 0.2).multiply(turn(Z, -(66 * rad - HANG))).multiply(turn(d, 1.55));
    const to = [raise, turn(flex, 1.9 + go * 0.27), turn(Z, go * 0.16), turn(Z, 0.06), turn(Z, 0)];
    names.forEach((i, k) => (p.local[i] = was[k].slerp(to[k], up)));
    p.local[this.n("head")] = p.local[this.n("head")].clone().multiply(turn(Z, 0.09 * up)).multiply(turn(X, -0.03 * up));
    p.local[this.n("chest")] = p.local[this.n("chest")].clone().multiply(turn(Z, 0.045 * up));
    p.solve(0, this.n("left upper leg"));
    return p;
  }
  /** A move of their own: turns in degrees on top of standing. The feet stay put unless the legs are told to move. */
  own(m: Character["moves"][number], time: number): Pose {
    const p = this.stand(0);
    const legs = Object.keys(m.parts).some((k) => /leg|foot|toes/.test(k));
    for (const [bone, keys] of Object.entries(m.parts)) {
      const i = this.n(bone);
      const read = (of: "turn" | "at"): V3 | null => {
        const ks = keys.filter((k) => k[of]);
        if (!ks.length) return null;
        let k = 0;
        while (k < ks.length - 1 && ks[k + 1].t <= time) k++;
        const [a, b] = [ks[k], ks[Math.min(ks.length - 1, k + 1)]];
        const s = b.t > a.t ? smooth(a.t, b.t, time) : 0;
        return [0, 1, 2].map((j) => a[of]![j] + (b[of]![j] - a[of]![j]) * s) as V3;
      };
      const [r, at] = [read("turn"), read("at")];
      if (r) p.local[i] = turn(Y, r[1] * rad).multiply(turn(X, r[0] * rad)).multiply(turn(Z, r[2] * rad)).multiply(p.local[i]);
      if (at && !i) p.hips.add(new V(...at));
    }
    if (legs) p.solve();
    else this.feet(p, this.home("left", 0.012 * this.f.unit, 0.012 * this.f.unit), this.home("right", 0.018 * this.f.unit, -0.004 * this.f.unit));
    return p;
  }

  bakeAll(): Baked[] {
    const all = [this.bake("Idle", 5, (t) => this.stand(t), 0, [1.3, 4.1]), this.bake("Walk", GAIT.Walk.cycle, (t) => this.gait(t, "Walk"), GAIT.Walk.speed, []), this.bake("Run", GAIT.Run.cycle, (t) => this.gait(t, "Run"), GAIT.Run.speed, []), this.bake("Wave", 3.4, (t) => this.wave(t), 0, [0.35, 2.75])];
    for (const m of this.f.c.moves) all.push(this.bake(m.name, m.long, (t) => this.own(m, t * m.long), 0, m.long > 1.5 ? [m.long * 0.4] : []));
    return all;
  }
  /** Plays a move until the springs have settled into it, then writes one round of it down. */
  bake(name: string, long: number, pose: (t: number) => Pose, speed: number, blinks: number[]): Baked {
    const frames = Math.max(2, Math.round(long * FPS));
    const poses = Array.from({ length: frames }, (_, i) => pose(i / frames));
    const springs = new Springs(this.f, this.chains, poses[0]);
    const rounds = Math.max(2, Math.ceil(1.6 / long) + 1);
    const wind = new V(0, 0, -speed);
    const turns = new Map<number, number[]>();
    const hips: number[] = [];
    const count = this.f.joints.length;
    const kept: Q[][] = [];
    for (let r = 0; r < rounds; r++) for (let i = 0; i < frames; i++) {
      const next = poses[(i + 1) % frames];
      const last = r === rounds - 1;
      if (last) kept.push(springs.write(poses[i]));
      springs.go(poses[i], next, 1 / FPS, wind);
    }
    for (let i = 0; i <= frames; i++) {
      const p = poses[i % frames];
      hips.push(p.hips.x, p.hips.y, p.hips.z);
    }
    for (let j = 0; j < count; j++) {
      const row: number[] = [];
      let moved = false;
      let was: Q | null = null;
      for (let i = 0; i <= frames; i++) {
        const q: Q = (j < this.swinging ? poses[i % frames].local[j] : kept[i % frames][j - this.swinging]).clone();
        if (was && was.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        if (Math.abs(q.w) < 0.999999) moved = true;
        was = q;
        row.push(q.x, q.y, q.z, q.w);
      }
      if (moved) turns.set(j, row);
    }
    const b = { times: [0], shut: [0] };
    for (const at of blinks) for (const [d, s] of [[0, 0], [0.075, 1], [0.135, 1], [0.3, 0]]) if (at + d < long) (b.times.push(at + d), b.shut.push(s));
    if (b.times[b.times.length - 1] < long) (b.times.push(long), b.shut.push(0));
    return { name, long, times: Array.from({ length: frames + 1 }, (_, i) => (i / frames) * long), turns, hips, blink: b };
  }
}
const GAIT = { Walk: { speed: 1.12, cycle: 1, stance: 0.58 }, Run: { speed: 3.3, cycle: 0.633, stance: 0.33 } };

/** [how stiff, how damped, how much it keeps hanging down, how far a link may bend, how much air moves it] */
const SWING: Record<Swing, [number, number, number, number, number]> = {
  back: [15, 0.62, 0.6, 20, 1.1],
  front: [22, 0.7, 0.5, 13, 0.7],
  cloth: [16, 0.6, 0.25, 26, 0.9],
  tail: [12, 0.5, 0.7, 26, 1.3],
};
interface Link { bone: number; on: number; rest: V; long: number; tip: V; speed: V; swing: Swing; keep: [a: number, b: number, off: number, half: number][]; loose: number }

class Springs {
  private links: Link[] = [];
  private world = new Map<number, Q>();
  private first: number;
  constructor(f: Frame, chains: Chain[], start: Pose) {
    this.first = Math.min(f.joints.length, ...chains.map((c) => c.first));
    // What nothing may swing into: the legs for cloth, the body for hair.
    const lines = ["left", "right"].flatMap((s) => [[f.bone(`${s} upper leg`), f.bone(`${s} lower leg`)], [f.bone(`${s} lower leg`), f.bone(`${s} foot`)], [f.bone(`${s} upper arm`), f.bone(`${s} lower arm`)]]);
    lines.push([f.bone("spine"), f.bone("chest")], [f.bone("chest"), f.bone("neck")]);
    const p = (i: number) => new V(...f.joints[i].at);
    for (const c of chains) {
      const n = c.points.length - 1;
      for (let i = 0; i < n; i++) {
        const [a, b] = [new V(...f.joints[c.first + i].at), i < n - 1 ? new V(...f.joints[c.first + i + 1].at) : new V(...c.points[n])];
        const rest = b.clone().sub(a);
        const keep = lines.map(([u, v], k): Link["keep"][number] => {
          // Never further off than it hangs by itself.
          const off = (at: V) => Math.min(reach(at, p(u), p(v)) * 0.98, (k >= 6 ? 0.13 : k % 3 === 2 ? 0.05 : 0.15) * f.unit);
          return [u, v, off(b), Math.min(off(b) * 0.94, off(a.clone().lerp(b, 0.55)))];
        }).filter((_, k) => c.swing !== "cloth" || k % 3 !== 2 || k >= 6);
        this.links.push({ bone: c.first + i, on: i ? c.first + i - 1 : c.on, rest, long: rest.length(), tip: new V(), speed: new V(), swing: c.swing, keep, loose: n > 1 ? i / (n - 1) : 1 });
      }
    }
    this.place(start, true);
  }
  private root(l: Link, p: Pose): [V, Q] {
    const q = this.world.get(l.on) ?? p.world[l.on];
    const j = p.joints[l.bone].at;
    const o = p.joints[l.on].at;
    const base = this.at.get(l.on) ?? p.at[l.on];
    return [new V(j[0] - o[0], j[1] - o[1], j[2] - o[2]).applyQuaternion(q).add(base), q];
  }
  private at = new Map<number, V>();
  private place(p: Pose, fresh = false, dt = 0, wind?: V) {
    this.world.clear();
    this.at.clear();
    const still = new Q();
    for (const l of this.links) {
      const [from, q] = this.root(l, p);
      const [stiff, damp, hang, most, air] = SWING[l.swing];
      // Hair keeps falling straight down when the head tilts, more so towards its end.
      const want = q.clone().slerp(still, hang * (0.35 + 0.65 * l.loose) * (l.on < this.first ? 0.6 : 1));
      const goal = l.rest.clone().applyQuaternion(want).add(from);
      if (fresh) (l.tip.copy(goal), l.speed.set(0, 0, 0));
      else {
        const acc = goal.clone().sub(l.tip).multiplyScalar(stiff * stiff).addScaledVector(l.speed, -2 * damp * stiff);
        if (wind) acc.addScaledVector(wind, air * (0.5 + l.loose));
        l.speed.addScaledVector(acc, dt);
        const was = l.tip.clone();
        l.tip.addScaledVector(l.speed, dt);
        for (const [a, b, off, mid] of l.keep) {
          // Halfway along counts as well, so a knee can't come through between two joints.
          const half = from.clone().lerp(l.tip, 0.55);
          const had = half.clone();
          push(half, p.at[a], p.at[b], mid);
          l.tip.addScaledVector(half.sub(had), 1.5);
          push(l.tip, p.at[a], p.at[b], off);
        }
        // Same length as before, and no further round than it may bend.
        const way = l.tip.clone().sub(from).normalize();
        const line = goal.clone().sub(from).normalize();
        const angle = Math.acos(Math.min(1, Math.max(-1, way.dot(line))));
        const max = most * rad * 1.6;
        if (angle > max) way.lerp(line, 1 - max / angle).normalize();
        l.tip.copy(from).addScaledVector(way, l.long);
        l.speed.copy(l.tip).sub(was).divideScalar(dt);
      }
      const now = l.tip.clone().sub(from).normalize();
      const mine = new Q().setFromUnitVectors(l.rest.clone().normalize().applyQuaternion(q), now).multiply(q);
      this.world.set(l.bone, mine);
      this.at.set(l.bone, from);
    }
  }
  go(a: Pose, b: Pose, long: number, wind: V) {
    const STEPS = 5;
    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      const p = { joints: a.joints, world: a.world.map((q, k) => q.clone().slerp(b.world[k], t)), at: a.at.map((v, k) => v.clone().lerp(b.at[k], t)) } as unknown as Pose;
      this.place(p, false, long / STEPS, wind);
    }
  }
  /** How each swinging bone sits against the one it hangs on, right now. */
  write(p: Pose): Q[] {
    const out: Q[] = Array.from({ length: p.joints.length - this.first }, () => new Q());
    for (const l of this.links) out[l.bone - this.first] = (this.world.get(l.on) ?? p.world[l.on]).clone().invert().multiply(this.world.get(l.bone)!);
    return out;
  }
}
function near(p: V, a: V, b: V): V {
  const d = b.clone().sub(a);
  return a.clone().addScaledVector(d, Math.min(1, Math.max(0, p.clone().sub(a).dot(d) / d.lengthSq())));
}
const reach = (p: V, a: V, b: V) => p.distanceTo(near(p, a, b));
function push(p: V, a: V, b: V, off: number) {
  const q = near(p, a, b);
  const d = p.distanceTo(q);
  if (d < off && d > 1e-6) p.sub(q).multiplyScalar(off / d).add(q);
}
