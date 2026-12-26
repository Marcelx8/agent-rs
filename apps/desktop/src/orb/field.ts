// The particles inside the companion orb: where each one is, for each state.
//
// Pure maths with no canvas, so it can be tested on its own (npm test). Every
// state is a formation, a function of time. When the state changes, each
// particle glides from where it is to its place in the new formation, a little
// apart from its neighbours, so one shape pours into the next.
//
// The space is a ball of radius 1 around the orb's centre: x right, y down,
// z towards you. Nothing goes further out than EDGE.

export type Phase =
  | "starting"
  | "listening"
  | "awake"
  | "hearing"
  | "thinking"
  | "speaking"
  | "asking"
  | "paused"
  | "stopped"
  | "error";

type Rgb = readonly [number, number, number];

/** The colours that follow the app's colour theme. The orb is dark glass in light themes too. */
export interface Tint {
  /** Waiting for the wake words. */
  idle: Rgb;
  /** Listening to you, and answering. */
  live: Rgb;
  think: Rgb;
  /** Starting, or paused. */
  rest: Rgb;
  /** The glass, from its lit side to its edge. */
  glass: readonly [Rgb, Rgb, Rgb];
}

interface Look {
  /** Particle and glow colour: the theme's, or one that is the same in every theme. */
  color: Rgb | Exclude<keyof Tint, "glass">;
  /** How strongly it lights up the glass and the air around it, 0-1. */
  glow: number;
  /** Frames a second. 0 is a still picture: drawn once it has settled, then nothing runs. */
  fps: number;
  /** Frames a second once it has been in this state for CALM_MS. */
  calmFps?: number;
}

const GREEN: Rgb = [92, 200, 176];
const AMBER: Rgb = [242, 184, 75];
const RED: Rgb = [229, 101, 91];

/** Switchboard's colours, until the page says otherwise. */
export const SWITCHBOARD: Tint = {
  idle: [150, 170, 214],
  live: [143, 179, 255],
  think: [179, 146, 240],
  rest: [138, 147, 168],
  glass: [
    [43, 51, 74],
    [23, 28, 43],
    [12, 15, 25],
  ],
};

/** Green hears you, amber needs you, red is wrong: the app's lamps, the same in every theme. */
export const LOOK: Record<Phase, Look> = {
  starting: { color: "rest", glow: 0.15, fps: 20 },
  listening: { color: "idle", glow: 0.22, fps: 20, calmFps: 10 },
  awake: { color: "live", glow: 0.65, fps: 30 },
  hearing: { color: GREEN, glow: 0.6, fps: 30 },
  thinking: { color: "think", glow: 0.6, fps: 30 },
  speaking: { color: "live", glow: 0.55, fps: 30 },
  asking: { color: AMBER, glow: 0.55, fps: 30, calmFps: 15 },
  paused: { color: "rest", glow: 0, fps: 0 },
  stopped: { color: RED, glow: 0.2, fps: 0 },
  error: { color: RED, glow: 0.3, fps: 0 },
};

export const COUNT = 170;
export const EDGE = 0.9;
/** After this long in one state the orb moves with fewer frames. */
export const CALM_MS = 60_000;
/** How long a particle takes to glide to its new place, and how far apart they set off. */
const GLIDE_S = 0.55;
const STAGGER_S = 0.3;
export const CHANGE_S = GLIDE_S + STAGGER_S;

const TAU = Math.PI * 2;
/** Fixed "random" numbers, so the orb looks the same every run. */
const rnd = (i: number, k: number) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** What never changes about a particle. */
interface Seed {
  /** A spot on a sphere, evenly spread. */
  sx: number;
  sy: number;
  sz: number;
  /** Two directions across that spot, spanning its orbit. */
  u: readonly [number, number, number];
  v: readonly [number, number, number];
  a: number;
  b: number;
  c: number;
}

const SEEDS: Seed[] = Array.from({ length: COUNT }, (_, i) => {
  const sy = 1 - (2 * (i + 0.5)) / COUNT;
  const ring = Math.sqrt(1 - sy * sy);
  const turn = i * 2.399963;
  const sx = Math.cos(turn) * ring;
  const sz = Math.sin(turn) * ring;
  const h = Math.hypot(sx, sz) || 1;
  const u = [sz / h, 0, -sx / h] as const;
  const v = [sy * u[2], sz * u[0] - sx * u[2], -sy * u[0]] as const;
  return { sx, sy, sz, u, v, a: rnd(i, 1), b: rnd(i, 2), c: rnd(i, 3) };
});

/** The double beat of the asking ring, 0-1, every 1.6 s. */
export function beat(t: number): number {
  const p = (t % 1.6) / 1.6;
  return Math.exp(-(((p - 0.12) / 0.05) ** 2)) + 0.6 * Math.exp(-(((p - 0.3) / 0.06) ** 2));
}

/** One particle's place in a state's formation: x, y, z and brightness into `o`. */
function place(phase: Phase, i: number, t: number, level: number, o: Float32Array) {
  const s = SEEDS[i];
  let x = 0;
  let y = 0;
  let z = 0;
  let bright = 0.8;
  switch (phase) {
    case "listening": {
      // Slow drift, each on an orbit of its own.
      const r = 0.24 + 0.58 * Math.sqrt(s.a);
      const w = s.b * TAU + t * (0.1 + 0.16 * s.c);
      const cu = Math.cos(w) * r;
      const cv = Math.sin(w) * r;
      x = s.u[0] * cu + s.v[0] * cv;
      y = s.u[1] * cu + s.v[1] * cv;
      z = s.u[2] * cu + s.v[2] * cv;
      bright = 0.35 + 0.45 * s.c;
      break;
    }
    case "awake":
    case "hearing": {
      // A shell that opens up; your voice pushes waves through it.
      const turn = t * 0.45;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const wave = Math.sin(s.sy * 5 + s.sx * 3 + t * 8);
      const r = phase === "awake" ? 0.7 + 0.03 * Math.sin(t * 2.4) : 0.52 + level * (0.2 + 0.16 * wave);
      x = (s.sx * cos + s.sz * sin) * r;
      z = (s.sz * cos - s.sx * sin) * r;
      y = s.sy * r;
      bright = 0.85;
      break;
    }
    case "thinking": {
      if (i % 9 === 0) {
        // A small busy core.
        const w = s.b * TAU + t * 3;
        const r = 0.05 + 0.12 * s.a;
        x = Math.cos(w) * r;
        y = s.sy * 0.12;
        z = Math.sin(w) * r;
        bright = 1;
        break;
      }
      // Three rings turning inside each other, like a gyroscope.
      const k = i % 3;
      const r = [0.82, 0.62, 0.42][k] + (s.a - 0.5) * 0.03;
      const w = (i / COUNT) * TAU + t * [2.1, -2.6, 3.2][k];
      const lean = [0.5, 1.7, 2.8][k] + t * [0.5, -0.38, 0.62][k];
      const px = Math.cos(w) * r;
      const pz = Math.sin(w) * r;
      // Tip each ring over by its own changing amount, then swing it round.
      const tip = [0.5, 0.95, 0.3][k] + 0.3 * Math.sin(t * [0.9, 0.7, 1.1][k]);
      const py = pz * Math.sin(tip);
      const qz = pz * Math.cos(tip);
      x = px * Math.cos(lean) - py * Math.sin(lean);
      y = px * Math.sin(lean) + py * Math.cos(lean);
      z = qz;
      bright = 0.55 + 0.45 * s.c;
      break;
    }
    case "speaking": {
      // Strands of a wave travelling through the glass, as tall as the voice is loud.
      const strand = (i % 5) - 2;
      x = -0.82 + (1.64 * i) / (COUNT - 1);
      const room = 1 - (x / 0.9) ** 2;
      const w = x * 4.4 - t * 5 + strand * 0.42;
      y = room * (Math.sin(w) * (0.12 + 0.42 * level) + strand * 0.05);
      z = room * Math.cos(w) * 0.4;
      bright = 0.95 - Math.abs(strand) * 0.17;
      break;
    }
    case "asking": {
      // One steady ring with a heartbeat.
      const b = beat(t);
      const w = (i / COUNT) * TAU + t * 0.2;
      const r = 0.64 + 0.09 * b + (s.a - 0.5) * 0.07;
      x = Math.cos(w) * r;
      y = Math.sin(w) * r;
      z = (s.b - 0.5) * 0.2;
      bright = 0.7 + 0.3 * b;
      break;
    }
    case "starting": {
      // Dust lifting off the floor.
      const p = (s.b + t * (0.14 + 0.12 * s.c)) % 1;
      y = 0.72 - 1.35 * p;
      const room = Math.sqrt(Math.max(0, 0.72 - y * y));
      x = (s.a * 2 - 1) * room * 0.8;
      z = s.sz * room * 0.6;
      bright = 0.7 * Math.sin(p * Math.PI);
      break;
    }
    case "paused": {
      // Settled at the bottom of the glass.
      x = (s.a + s.b - 1) * 0.7;
      z = s.sz * 0.3;
      const floor = Math.sqrt(0.86 * 0.86 - x * x - z * z);
      y = floor - s.c * s.c * 0.16 * (1 - Math.abs(x) / 0.75);
      bright = 0.22 + 0.26 * s.c;
      break;
    }
    case "stopped": {
      // Held together in the middle, still.
      const r = 0.36 + 0.06 * s.a;
      x = s.sx * r;
      y = s.sy * r;
      z = s.sz * r;
      bright = 0.6;
      break;
    }
    case "error": {
      // Flung out against the glass, still.
      const r = 0.6 + 0.26 * s.a;
      x = s.sx * r;
      y = s.sy * r;
      z = s.sz * r;
      bright = 0.3 + 0.5 * s.b;
      break;
    }
  }
  o[0] = x;
  o[1] = y;
  o[2] = z;
  o[3] = bright;
}

const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

export class Field {
  phase: Phase;
  /** x, y, z, brightness for each particle. */
  readonly now = new Float32Array(COUNT * 4);
  /** The same, one step earlier, for the streaks behind fast ones. */
  readonly before = new Float32Array(COUNT * 4);
  readonly color: [number, number, number];
  tint: Tint;
  glow: number;
  /** The loudness as drawn: it follows the reported one smoothly. */
  level = 0;
  private from = new Float32Array(COUNT * 4);
  /** The formation's own clock, in seconds. It stands still when the orb does. */
  time = 0;
  private changedAt = -CHANGE_S;
  private spot = new Float32Array(4);

  constructor(phase: Phase, tint: Tint = SWITCHBOARD) {
    this.phase = phase;
    this.tint = tint;
    this.color = [...this.target()];
    this.glow = LOOK[phase].glow;
    this.fill(this.now);
    this.before.set(this.now);
  }

  /** The colour of the state it's in. */
  private target(): Rgb {
    const { color } = LOOK[this.phase];
    return typeof color === "string" ? this.tint[color] : color;
  }

  /** Take on another theme's colours, at once. */
  dye(tint: Tint) {
    this.tint = tint;
    this.color.splice(0, 3, ...this.target());
  }

  /** Take on a new state from wherever the particles are now. */
  become(phase: Phase) {
    if (phase === this.phase) return;
    this.phase = phase;
    this.from.set(this.now);
    this.changedAt = this.time;
  }

  /** Straight to a state's still picture, for people who asked for less motion. */
  still(phase: Phase) {
    this.phase = phase;
    this.time = 0.6;
    this.changedAt = -CHANGE_S;
    this.level = 0.5;
    this.color.splice(0, 3, ...this.target());
    this.glow = LOOK[phase].glow;
    this.fill(this.now);
    this.before.set(this.now);
  }

  /** Whether particles are still on their way to a new formation. */
  get changing(): boolean {
    return this.time - this.changedAt < CHANGE_S;
  }

  /** Move on by `dt` seconds, with the voice at `level` (0-1). */
  step(dt: number, level: number) {
    // After a gap (a slow frame, a still state) carry on instead of jumping.
    dt = Math.min(dt, 0.12);
    this.time += dt;
    this.level += (Math.min(1, Math.max(0, level)) - this.level) * (1 - Math.exp(-dt * 11));
    const color = this.target();
    const k = this.changing ? 1 - Math.exp(-dt * 7) : 1;
    for (let c = 0; c < 3; c++) this.color[c] += (color[c] - this.color[c]) * k;
    this.glow += (LOOK[this.phase].glow - this.glow) * k;
    this.before.set(this.now);
    this.fill(this.now);
  }

  private fill(out: Float32Array) {
    const since = this.time - this.changedAt;
    const o = this.spot;
    for (let i = 0; i < COUNT; i++) {
      place(this.phase, i, this.time, this.level, o);
      const p = (since - SEEDS[i].b * STAGGER_S) / GLIDE_S;
      const e = p >= 1 ? 1 : p <= 0 ? 0 : ease(p);
      for (let c = 0; c < 4; c++) {
        const j = i * 4 + c;
        out[j] = e === 1 ? o[c] : this.from[j] + (o[c] - this.from[j]) * e;
      }
    }
  }
}

/** Frames a second for a field that has been in its state for `ms`; 0 means stop drawing. */
export function frameRate(field: Field, ms: number): number {
  if (field.changing) return 30;
  const look = LOOK[field.phase];
  return ms > CALM_MS ? (look.calmFps ?? look.fps) : look.fps;
}
