// The built-in sounds and the mix, worked out sample by sample. Playing and
// exporting use the same numbers, so the file sounds like what you heard, and
// all of it runs offline and without a graphics card.

import { isDrum, partOf, partTime, stepsOf, stepTime, type Beat, type Part, type Sound, type Track } from "./beat.ts";

export interface Stereo {
  l: Float32Array;
  r: Float32Array;
}
/** Sound files a track plays instead of a built-in sound, by path. */
export type Files = Record<string, Stereo>;

const TAU = Math.PI * 2;
/** How long a part may ring on after its last step. */
export const RING = 2.5;

/** The same noise every time, so a beat never changes by itself. */
function noise(seed: number) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s | 0) / 2147483648;
  };
}

/** A two-pole filter that stays steady while its cutoff moves. */
function filter(rate: number) {
  let a = 0;
  let b = 0;
  return (x: number, cutoff: number, ring: number, kind: "low" | "high" | "band") => {
    const g = Math.tan((Math.PI * Math.min(cutoff, rate * 0.45)) / rate);
    const k = 2 - 1.9 * ring;
    const v1 = (a + g * (x - b)) / (1 + g * (g + k));
    const v2 = b + g * v1;
    a = 2 * v1 - a;
    b = 2 * v2 - b;
    return kind === "low" ? v2 : kind === "band" ? v1 * k : x - k * v1 - v2;
  };
}

/** A saw or square wave without the harsh edge a plain one has. */
function wave(rate: number, start = 0) {
  let p = start;
  const smooth = (t: number, d: number) => (t < d ? ((t /= d), t + t - t * t - 1) : t > 1 - d ? ((t = (t - 1) / d), t * t + t + t + 1) : 0);
  return (hz: number, square = false) => {
    const d = hz / rate;
    p += d;
    if (p >= 1) p -= 1;
    if (!square) return 2 * p - 1 - smooth(p, d);
    return (p < 0.5 ? 1 : -1) + smooth(p, d) - smooth((p + 0.5) % 1, d);
  };
}

const hzOf = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const fall = (t: number, time: number) => Math.exp(-t / time);

/** One hit or one note. `held` is in seconds; the sound rings on after it. */
export function voice(sound: Sound, pitch: number | null, held: number, tone: number, tune: number, rate: number): Stereo {
  const bend = 2 ** (tune / 12);
  const bright = 2 ** ((tone - 0.5) * 3);
  const rnd = noise(sound.length * 7919 + (pitch ?? 0) * 31 + 7);
  const make = (long: number, at: (t: number, i: number) => number, other?: (t: number, i: number) => number): Stereo => {
    const n = Math.max(1, Math.round(long * rate));
    const l = new Float32Array(n);
    const r = other ? new Float32Array(n) : l;
    // The last few milliseconds go to nothing, so no sound ends with a click.
    const out = Math.min(n, Math.round(0.004 * rate));
    for (let i = 0; i < n; i++) {
      const end = i > n - out ? (n - i) / out : 1;
      l[i] = at(i / rate, i) * end;
      if (other) r[i] = other(i / rate, i) * end;
    }
    return { l, r };
  };

  switch (sound) {
    case "kick": {
      let p = 0;
      return make(0.5, (t) => {
        p += ((44 + 120 * fall(t, 0.028) + 260 * fall(t, 0.004)) * bend) / rate;
        return Math.tanh(1.7 * Math.sin(TAU * p) * Math.min(1, t / 0.001) * fall(t, 0.16)) * 0.95 + rnd() * 0.25 * bright * fall(t, 0.003);
      });
    }
    case "snare": {
      const f = filter(rate);
      const g = filter(rate);
      return make(0.32, (t) => {
        const body = Math.sin(TAU * (182 * t * bend + 1.1 * (1 - fall(t, 0.02)))) * fall(t, 0.07) + 0.5 * Math.sin(TAU * 331 * t * bend) * fall(t, 0.045);
        const wires = g(f(rnd(), 1500 * bright, 0.1, "high"), 9000, 0, "low") * fall(t, 0.085);
        return Math.tanh(0.75 * body + 1.05 * wires) * 0.8;
      });
    }
    case "clap": {
      const f = filter(rate);
      return make(0.35, (t) => {
        const bursts = [0, 0.011, 0.022].reduce((a, s) => a + (t >= s ? fall(t - s, 0.005) : 0), 0) * 0.6 + (t >= 0.031 ? fall(t - 0.031, 0.075) : 0);
        return f(rnd(), 1250 * bright * bend, 0.55, "band") * bursts * 1.9;
      });
    }
    case "hat":
    case "openhat": {
      const f = filter(rate);
      const metal = [2, 3, 4.16, 5.43, 6.79, 8.21].map((m) => ({ m, o: wave(rate, m % 1) }));
      const open = sound === "openhat";
      return make(open ? 0.5 : 0.09, (t) => {
        const ring = metal.reduce((a, { m, o }) => a + o(415 * m * bend, true), 0) / 6;
        return f(ring * 0.75 + rnd() * 0.55, 7200 * Math.sqrt(bright), 0.15, "high") * fall(t, open ? 0.14 : 0.022) * 0.75;
      });
    }
    case "rim":
      return make(0.08, (t) => Math.tanh(2 * (Math.sin(TAU * 1720 * bend * t) + Math.sin(TAU * 910 * bend * t)) * fall(t, 0.009)) * 0.6);
    case "tom": {
      let p = 0;
      return make(0.5, (t) => {
        p += ((98 + 60 * fall(t, 0.04)) * bend) / rate;
        return Math.tanh(1.4 * Math.sin(TAU * p) * fall(t, 0.15) + rnd() * 0.12 * fall(t, 0.02)) * 0.85;
      });
    }
    case "shaker": {
      const f = filter(rate);
      return make(0.12, (t) => f(rnd(), 6200 * bright * bend, 0.3, "band") * Math.min(1, t / 0.018) * fall(Math.max(0, t - 0.018), 0.028) * 1.1);
    }
    case "crash": {
      const f = filter(rate);
      const g = filter(rate);
      const metal = [2.1, 3.17, 4.33, 5.87, 7.41, 9.23].map((m) => wave(rate, m % 1));
      const hz = [2.1, 3.17, 4.33, 5.87, 7.41, 9.23];
      const at = (h: typeof f) => (t: number) => h((metal.reduce((a, o, i) => a + o(367 * hz[i] * bend, true), 0) / 9 + rnd() * 0.7) * fall(t, 0.55), 4200 * bright, 0, "high") * 0.6;
      return make(1.8, at(f), at(g));
    }
    case "cowbell": {
      const [a, b] = [wave(rate), wave(rate)];
      const f = filter(rate);
      return make(0.3, (t) => f((a(562 * bend, true) + b(845 * bend, true)) * 0.5, 2600 * bright, 0.4, "band") * (fall(t, 0.012) + 0.45 * fall(t, 0.09)) * 1.4);
    }
  }

  const hz = hzOf((pitch ?? 57) + tune);
  /** Up quickly, down to a level while held, then away. */
  const shape = (t: number, up: number, down: number, stay: number, away: number) => {
    const on = Math.min(1, t / up) * (stay + (1 - stay) * fall(Math.max(0, t - up), down));
    return t < held ? on : on * fall(t - held, away);
  };
  switch (sound) {
    case "bass": {
      const [a, b] = [wave(rate), wave(rate, 0.3)];
      const f = filter(rate);
      return make(held + 0.18, (t) => Math.tanh(1.5 * f(a(hz) * 0.7 + b(hz / 2, true) * 0.35, 120 + 1500 * bright * fall(t, 0.16) + hz * 1.6, 0.35, "low") * shape(t, 0.004, 0.3, 0.7, 0.045)) * 0.75);
    }
    case "sub":
      return make(held + 0.2, (t) => Math.tanh(1.3 * (Math.sin(TAU * hz * t) + 0.22 * bright * Math.sin(TAU * 2 * hz * t)) * shape(t, 0.008, 0.6, 0.8, 0.05)) * 0.8);
    case "keys": {
      const at = (turn: number) => (t: number) => {
        const wood = Math.sin(TAU * hz * 14 * t) * 0.25 * bright * fall(t, 0.05);
        const s = Math.sin(TAU * hz * t + Math.sin(TAU * hz * t) * 1.1 * bright * fall(t, 0.7) + wood);
        return s * shape(t, 0.003, 1.1, 0.28, 0.16) * (1 + 0.16 * Math.sin(TAU * 4.6 * t + turn)) * 0.5;
      };
      return make(held + 0.7, at(0), at(Math.PI));
    }
    case "piano": {
      const parts = Array.from({ length: 9 }, (_, i) => i + 1).filter((k) => hz * k < rate * 0.4);
      const stiff = 0.00035;
      const f = filter(rate);
      return make(Math.max(held, 0.1) + 0.5, (t) => {
        let s = 0;
        for (const k of parts) s += (Math.sin(TAU * hz * k * Math.sqrt(1 + stiff * k * k) * t) / k ** (1.9 - 0.6 * (bright - 1))) * fall(t, (2.4 / k ** 0.8) * (220 / Math.max(110, hz)) ** 0.5);
        return (s * 0.55 + f(rnd(), 900, 0.2, "band") * 0.35 * fall(t, 0.012)) * Math.min(1, t / 0.002) * (t < held ? 1 : fall(t - held, 0.11));
      });
    }
    case "pluck": {
      const [a, b] = [wave(rate), wave(rate, 0.5)];
      const [f, g] = [filter(rate), filter(rate)];
      const cut = (t: number) => hz * 1.5 + 5200 * bright * fall(t, 0.07);
      const env = (t: number) => shape(t, 0.002, 0.22, 0.12, 0.12) * 0.62;
      return make(held + 0.5, (t) => f(a(hz * 1.003), cut(t), 0.25, "low") * env(t), (t) => g(b(hz * 0.997), cut(t), 0.25, "low") * env(t));
    }
    case "pad":
    case "strings": {
      const pad = sound === "pad";
      const side = (off: number, start: number) => {
        const saws = [-1, 0, 1].map((k) => ({ o: wave(rate, (start + k * 0.31 + 1) % 1), k: 1 + (k * 0.0055 + off) }));
        const f = filter(rate);
        return (t: number) => {
          const s = saws.reduce((a, { o, k }) => a + o(hz * k * (pad ? 1 : 1 + 0.003 * Math.sin(TAU * 5.2 * t) * Math.min(1, t / 0.4))), 0) / 3;
          const cut = pad ? 700 * bright + hz * 1.2 + 350 * Math.sin(TAU * 0.23 * t + start * 6) : 2600 * bright + hz;
          return f(s, cut, 0.1, "low") * shape(t, pad ? 0.22 : 0.09, 2, 0.85, pad ? 0.45 : 0.2) * 0.62;
        };
      };
      return make(held + (pad ? 1.6 : 0.8), side(0.0012, 0.1), side(-0.0012, 0.6));
    }
    case "lead": {
      const [a, b] = [wave(rate), wave(rate, 0.4)];
      const f = filter(rate);
      return make(held + 0.25, (t) => {
        const w = 1 + 0.004 * Math.sin(TAU * 5.4 * t) * Math.min(1, Math.max(0, t - 0.15) / 0.2);
        return f(a(hz * w * 1.004) * 0.6 + b(hz * w * 0.996, true) * 0.4, 2400 * bright + hz * 2, 0.3, "low") * shape(t, 0.008, 0.4, 0.7, 0.06) * 0.55;
      });
    }
    case "bell":
      return make(Math.max(held, 0.2) + 1.6, (t) => (Math.sin(TAU * hz * t + 2.2 * bright * Math.sin(TAU * hz * 3.5 * t) * fall(t, 0.35)) * fall(t, 0.75) + 0.3 * Math.sin(TAU * hz * 2.76 * t) * fall(t, 0.3)) * Math.min(1, t / 0.002) * 0.42);
    default: {
      // organ
      const bars = [0.5, 1, 1.5, 2, 3, 4].map((k, i) => ({ k, v: [0.5, 1, 0.45, 0.55 * bright, 0.25 * bright, 0.18 * bright][i] }));
      const at = (turn: number) => (t: number) => bars.reduce((s, { k, v }) => s + Math.sin(TAU * hz * k * t + 0.35 * Math.sin(TAU * 6.3 * t + turn)) * v, 0) * shape(t, 0.006, 1, 1, 0.03) * 0.27;
      return make(held + 0.15, at(0), at(1.7));
    }
  }
}

/** Hits already worked out, since a hat plays the same sound hundreds of times. */
export class Voices {
  private made = new Map<string, Stereo>();
  readonly rate: number;
  constructor(rate: number) {
    this.rate = rate;
  }
  get(t: Track, pitch: number | null, held: number): Stereo {
    const key = `${t.sound}|${pitch}|${isDrum(t) ? 0 : Math.round(held * 1000)}|${t.tone}|${t.tune}`;
    let v = this.made.get(key);
    if (!v) {
      // Dragging a knob makes many of these: keep the newest few hundred.
      if (this.made.size > 400) for (const k of [...this.made.keys()].slice(0, 200)) this.made.delete(k);
      this.made.set(key, (v = voice(t.sound, pitch, held, t.tone, t.tune, this.rate)));
    }
    return v;
  }
}

/** When a step plays, in seconds: every second sixteenth waits a little when it swings. */
export const whenOf = (b: Beat, at: number) => (at + (at % 2 ? b.swing / 3 : 0)) * stepTime(b);

function add(to: Stereo, from: Stereo, at: number, left: number, right: number, step = 1, most = Infinity) {
  const start = Math.round(at);
  const n = Math.min(Math.floor((from.l.length - 1) / step), to.l.length - start, most);
  if (step === 1) {
    for (let i = 0; i < n; i++) {
      to.l[start + i] += from.l[i] * left;
      to.r[start + i] += from.r[i] * right;
    }
    return;
  }
  for (let i = 0; i < n; i++) {
    const p = i * step;
    const j = p | 0;
    const f = p - j;
    to.l[start + i] += (from.l[j] * (1 - f) + from.l[j + 1] * f) * left;
    to.r[start + i] += (from.r[j] * (1 - f) + from.r[j + 1] * f) * right;
  }
}

/** A room: eight combs into four all-passes, the way small software reverbs have worked since Freeverb. */
function room(send: Stereo, out: Stereo, rate: number) {
  const scale = rate / 44100;
  const side = (x: Float32Array, y: Float32Array, wide: number) => {
    const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((n) => ({ b: new Float32Array(Math.round((n + wide) * scale)), i: 0, s: 0 }));
    const passes = [556, 441, 341, 225].map((n) => ({ b: new Float32Array(Math.round((n + wide) * scale)), i: 0 }));
    for (let i = 0; i < x.length; i++) {
      const v = x[i] * 0.03;
      let s = 0;
      for (const c of combs) {
        const o = c.b[c.i];
        c.s = o * 0.72 + c.s * 0.28;
        c.b[c.i] = v + c.s * 0.84;
        if (++c.i === c.b.length) c.i = 0;
        s += o;
      }
      for (const p of passes) {
        const o = p.b[p.i];
        p.b[p.i] = s + o * 0.5;
        if (++p.i === p.b.length) p.i = 0;
        s = o - s;
      }
      y[i] += s;
    }
  };
  side(send.l, out.l, 0);
  side(send.r, out.r, 23);
}

/** Repeats a dotted eighth apart, each on the other side. */
function repeats(send: Stereo, out: Stereo, time: number, rate: number) {
  const d = Math.max(1, Math.round(time * rate));
  const [a, b] = [new Float32Array(d), new Float32Array(d)];
  for (let i = 0, k = 0; i < send.l.length; i++, k = k + 1 === d ? 0 : k + 1) {
    const [l, r] = [a[k], b[k]];
    out.l[i] += l * 0.7;
    out.r[i] += r * 0.7;
    a[k] = (send.l[i] + send.r[i]) * 0.5 + r * 0.42;
    b[k] = l * 0.72;
  }
}

const silent = (n: number): Stereo => ({ l: new Float32Array(n), r: new Float32Array(n) });

export interface Mix {
  /** Only these tracks, when any is on its own. */
  only?: ReadonlySet<string>;
  files?: Files;
}

/** One part, mixed, with everything that still rings after its last step. */
export function renderPart(b: Beat, p: Part, voices: Voices, { only, files = {} }: Mix = {}): Stereo {
  const { rate } = voices;
  const size = Math.ceil((partTime(b, p) + RING) * rate);
  const dry = silent(size);
  let wet: Stereo | null = null;
  let echo: Stereo | null = null;
  const step = stepTime(b);
  // The bass and chords make room for the kick, a little, as a mixer would.
  const kicks = b.tracks.filter((t) => t.sound === "kick" && !t.mute && (!only?.size || only.has(t.name))).flatMap((t) => (p.lines[t.name] ?? []).map((n) => whenOf(b, n.at) * rate));
  let duck: Float32Array | null = null;
  if (kicks.length) {
    duck = new Float32Array(size).fill(1);
    const n = Math.round(0.16 * rate);
    for (const k of kicks) for (let i = 0; i < n && Math.round(k) + i < size; i++) duck[Math.round(k) + i] = Math.min(duck[Math.round(k) + i], 1 - 0.38 * (1 - i / n));
  }
  for (const t of b.tracks) {
    const notes = p.lines[t.name];
    if (!notes?.length || t.mute || (only?.size && !only.has(t.name))) continue;
    const drum = isDrum(t);
    const own = drum || !duck ? dry : silent(size);
    const file = t.file ? files[t.file] : undefined;
    // Equal power, so moving a sound sideways doesn't make it quieter.
    const loud = t.level ** 1.6 * 0.62;
    const [left, right] = [Math.cos(((t.pan + 1) * Math.PI) / 4) * Math.SQRT2 * loud, Math.sin(((t.pan + 1) * Math.PI) / 4) * Math.SQRT2 * loud];
    const sends = [t.space > 0 && ((wet ??= silent(size)), wet), t.echo > 0 && ((echo ??= silent(size)), echo)] as const;
    for (const n of notes) {
      const at = whenOf(b, n.at) * rate;
      const held = Math.max(0.03, n.long * step - 0.012);
      const hard = Math.min(1.3, n.hard);
      const chord = drum ? 1 : 1 / Math.sqrt(notes.filter((o) => o.at === n.at).length);
      const v = file ?? voices.get(t, n.pitch, held);
      const speed = file ? 2 ** ((t.tune + (n.pitch == null ? 0 : n.pitch - 60)) / 12) : 1;
      const most = file && !drum ? Math.round((held + 0.05) * rate) : Infinity;
      const by = hard * chord;
      add(own, v, at, left * by, right * by, speed, most);
      if (sends[0]) add(sends[0], v, at, left * by * t.space, right * by * t.space, speed, most);
      if (sends[1]) add(sends[1], v, at, left * by * t.echo * 0.7, right * by * t.echo * 0.7, speed, most);
    }
    if (own !== dry && duck) for (let i = 0; i < size; i++) {
      dry.l[i] += own.l[i] * duck[i];
      dry.r[i] += own.r[i] * duck[i];
    }
  }
  if (echo) {
    repeats(echo, dry, step * 3, rate);
    if (wet) for (let i = 0; i < size; i++) (wet.l[i] += echo.l[i] * 0.2), (wet.r[i] += echo.r[i] * 0.2);
  }
  if (wet) room(wet, dry, rate);
  // Loud stays under the top without a hard edge. The ring fades out at the very end.
  const fade = Math.round(0.4 * rate);
  for (let i = 0; i < size; i++) {
    const end = i > size - fade ? (size - i) / fade : 1;
    dry.l[i] = soft(dry.l[i]) * end;
    dry.r[i] = soft(dry.r[i]) * end;
  }
  return dry;
}

/** Straight up to 0.6, then bending so it never passes 0.97. */
const soft = (x: number) => {
  const a = Math.abs(x);
  return a <= 0.6 ? x : Math.sign(x) * (0.6 + 0.37 * Math.tanh((a - 0.6) / 0.37));
};

/** The whole song. */
export function renderSong(b: Beat, voices: Voices, mix: Mix = {}, done?: (share: number) => void): Stereo {
  const made = new Map<string, Stereo>();
  const parts = b.song.map((n) => partOf(b, n)).filter((p): p is Part => !!p);
  const total = parts.reduce((t, p) => t + partTime(b, p), 0);
  const out = silent(Math.ceil((total + RING) * voices.rate));
  let at = 0;
  for (const [i, p] of parts.entries()) {
    let v = made.get(p.name);
    if (!v) made.set(p.name, (v = renderPart(b, p, voices, mix)));
    add(out, v, at * voices.rate, 1, 1);
    at += partTime(b, p);
    done?.((i + 1) / parts.length);
  }
  for (const c of [out.l, out.r]) for (let i = 0; i < c.length; i++) c[i] = soft(c[i]);
  return out;
}

/** 16-bit WAV, which everything opens. */
export function wav({ l, r }: Stereo, rate: number): Uint8Array<ArrayBuffer> {
  const n = l.length;
  const bytes = new Uint8Array(44 + n * 4);
  const v = new DataView(bytes.buffer);
  const say = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  say(0, "RIFF");
  v.setUint32(4, 36 + n * 4, true);
  say(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  say(36, "data");
  v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i])) * 32767, true);
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i])) * 32767, true);
  }
  return bytes;
}

/** A MIDI file, to carry on in FL Studio or any other music program. */
export function midi(b: Beat): Uint8Array<ArrayBuffer> {
  const TICKS = 480;
  const step = TICKS / 4;
  const HITS: Partial<Record<Sound, number>> = { kick: 36, snare: 38, clap: 39, hat: 42, openhat: 46, rim: 37, tom: 45, shaker: 70, crash: 49, cowbell: 56 };
  const PLAYS: Partial<Record<Sound, number>> = { bass: 38, sub: 39, keys: 4, piano: 0, pluck: 84, pad: 89, lead: 81, bell: 14, organ: 16, strings: 48 };
  const varLen = (n: number) => {
    const out = [n & 127];
    while ((n >>= 7)) out.unshift((n & 127) | 128);
    return out;
  };
  const words = (s: string) => [...new TextEncoder().encode(s)];
  const chunk = (id: string, data: number[]) => [...words(id), (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255, ...data];
  const tempo = Math.round(60e6 / b.bpm);
  const name = words(b.name);
  const chunks = [chunk("MTrk", [0, 0xff, 3, ...varLen(name.length), ...name, 0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x2f, 0])];
  let melodic = 0;
  for (const t of b.tracks) {
    const drum = isDrum(t);
    // Channel 10 is for drums, so the others go round it.
    const ch = drum ? 9 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15][melodic++ % 15];
    const events: [number, number, number[]][] = [];
    let from = 0;
    for (const n of b.song) {
      const p = partOf(b, n);
      if (!p) continue;
      for (const note of p.lines[t.name] ?? []) {
        const key = Math.round(Math.min(127, Math.max(0, drum ? HITS[t.sound]! : note.pitch! + t.tune)));
        const on = Math.round((from + note.at + (note.at % 2 ? b.swing / 3 : 0)) * step);
        events.push([on, 1, [0x90 | ch, key, Math.round(Math.min(127, 96 * note.hard))]], [Math.max(on + 10, Math.round((from + note.at + note.long) * step) - 6), 0, [0x80 | ch, key, 0]]);
      }
      from += stepsOf(p);
    }
    events.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const title = words(t.name);
    const data = [0, 0xff, 3, ...varLen(title.length), ...title];
    if (!drum) data.push(0, 0xc0 | ch, PLAYS[t.sound] ?? 0);
    data.push(0, 0xb0 | ch, 7, Math.round(t.level * 127), 0, 0xb0 | ch, 10, Math.round((t.pan + 1) * 63.5));
    let now = 0;
    for (const [at, , msg] of events) {
      data.push(...varLen(at - now), ...msg);
      now = at;
    }
    data.push(0, 0xff, 0x2f, 0);
    chunks.push(chunk("MTrk", data));
  }
  return new Uint8Array([...chunk("MThd", [0, 1, 0, chunks.length, TICKS >> 8, TICKS & 255]), ...chunks.flat()]);
}

