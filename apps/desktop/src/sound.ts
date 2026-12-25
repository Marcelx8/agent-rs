// What a sound measures: loudness the way streaming services count it
// (ITU-R BS.1770, integrated, in LUFS), peaks, clipping and silence.

export interface SoundFacts {
  seconds: number;
  channels: number;
  /** Integrated loudness, or null for a sound too short or too quiet to have one. */
  lufs: number | null;
  /** The loudest sample, in dB below full. */
  peak: number;
  /** Where it hits the ceiling, in seconds, first ones first. */
  clips: number[];
  /** Half a second or more with nothing to hear, as [from, to]. */
  silences: [number, number][];
}

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** The two filters of the standard, worked out for any sample rate. */
export function weighting(rate: number): [Biquad, Biquad] {
  const shelf = (): Biquad => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const vh = 10 ** (3.999843853973347 / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const low = (): Biquad => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  return [shelf(), low()];
}

/** Integrated loudness: 400 ms blocks, each starting 100 ms after the last, with the quiet ones left out. */
export function loudness(channels: Float32Array[], rate: number): number | null {
  const hop = Math.round(rate / 10);
  const n = channels[0]?.length ?? 0;
  const hops = Math.floor(n / hop);
  if (hops < 4) return null;
  const power = new Float64Array(hops);
  const [f, g] = weighting(rate);
  for (const [c, x] of channels.entries()) {
    // The two channels behind you in 5.1 count for more; the bass one doesn't count.
    const weight = channels.length === 6 ? [1, 1, 1, 0, 1.41, 1.41][c] : 1;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let h = 0; h < hops; h++) {
      let sum = 0;
      for (let i = h * hop, end = i + hop; i < end; i++) {
        const v = x[i];
        const y = f[0] * v + f[1] * x1 + f[2] * x2 - f[3] * y1 - f[4] * y2;
        x2 = x1;
        x1 = v;
        const z = y - 2 * y1 + y2 - g[3] * z1 - g[4] * z2;
        y2 = y1;
        y1 = y;
        z2 = z1;
        z1 = z;
        sum += z * z;
      }
      power[h] += (weight * sum) / hop;
    }
  }
  const blocks: number[] = [];
  for (let h = 0; h + 4 <= hops; h++) blocks.push((power[h] + power[h + 1] + power[h + 2] + power[h + 3]) / 4);
  const level = (p: number) => -0.691 + 10 * Math.log10(p);
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
  const heard = blocks.filter((p) => level(p) > -70);
  if (!heard.length) return null;
  const gate = level(mean(heard)) - 10;
  return level(mean(heard.filter((p) => level(p) > gate)));
}

export function measure(channels: Float32Array[], rate: number): SoundFacts {
  const n = channels[0]?.length ?? 0;
  const step = Math.max(1, Math.round(rate / 100));
  let peak = 0;
  const clips: number[] = [];
  const silences: [number, number][] = [];
  let quietFrom = -1;
  let full = 0;
  const QUIET = 10 ** (-60 / 20);
  for (let i = 0; i < n; i += step) {
    let top = 0;
    let hit = false;
    const end = Math.min(n, i + step);
    for (const x of channels) {
      full = 0;
      for (let j = i; j < end; j++) {
        const v = Math.abs(x[j]);
        if (v > top) top = v;
        // Three in a row at the ceiling is a flattened wave, not one loud sample.
        full = v >= 0.999 ? full + 1 : 0;
        if (full >= 3) hit = true;
      }
    }
    if (top > peak) peak = top;
    const t = i / rate;
    if (hit && (!clips.length || t - clips[clips.length - 1] > 0.25)) clips.push(t);
    if (top < QUIET) {
      if (quietFrom < 0) quietFrom = i;
    } else if (quietFrom >= 0) {
      if (i - quietFrom >= rate / 2) silences.push([quietFrom / rate, i / rate]);
      quietFrom = -1;
    }
  }
  if (quietFrom >= 0 && n - quietFrom >= rate / 2) silences.push([quietFrom / rate, n / rate]);
  return { seconds: n / rate, channels: channels.length, lufs: loudness(channels, rate), peak: peak ? 20 * Math.log10(peak) : -Infinity, clips, silences };
}

const db = (v: number) => (Number.isFinite(v) ? v.toFixed(1).replace("-", "−").replace("−0.0", "0.0") : "−∞");
export const lufsText = (v: number | null) => (v == null ? "too short to measure" : `${db(v)} LUFS`);
export const peakText = (v: number) => `${db(v)} dB`;

/** The measurements in words, since a session can't hear the sound itself. */
export function soundNote(where: string, f: SoundFacts, clock: (s: number, tenths: boolean) => string): string {
  const list = [
    `${clock(f.seconds, true)} long, ${f.channels === 1 ? "mono" : f.channels === 2 ? "stereo" : `${f.channels} channels`}`,
    `loudness ${lufsText(f.lufs)}`,
    `peak ${peakText(f.peak)}`,
    f.clips.length ? `clips at ${f.clips.slice(0, 8).map((t) => clock(t, true)).join(", ")}${f.clips.length > 8 ? ` and ${f.clips.length - 8} more places` : ""}` : "no clipping",
    f.silences.length > 0 && `silent ${f.silences.slice(0, 6).map(([a, b]) => `${clock(a, true)} to ${clock(b, true)}`).join(", ")}`,
  ].filter(Boolean);
  return `\`${where.replace(/`/g, "'")}\` measures: ${list.join("; ")}. `;
}
