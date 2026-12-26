// Colours as numbers: reading what CSS can say, mixing, contrast, and moving
// lightness and colour the way the eye sees them (OKLCH).

/** Red, green, blue and alpha, each 0 to 1. */
export type Rgb = [number, number, number, number];
/** Lightness 0 to 1, chroma 0 to about 0.4, hue 0 to 360. */
export type Lch = [number, number, number];

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const toLinear = (v: number) => (Math.abs(v) <= 0.04045 ? v / 12.92 : Math.sign(v) * ((Math.abs(v) + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (Math.abs(v) <= 0.0031308 ? v * 12.92 : Math.sign(v) * (1.055 * Math.abs(v) ** (1 / 2.4) - 0.055));

type Three = [number, number, number];

export function toLab([r, g, b]: readonly number[]): Three {
  const [R, G, B] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function labToRgb([L, a, b]: Three): Three {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(fromLinear) as Three;
}
export function toLch(c: readonly number[]): Lch {
  const [L, a, b] = toLab(c);
  const C = Math.hypot(a, b);
  return [L, C, C < 0.002 ? 0 : (Math.atan2(b, a) * 180) / Math.PI + (b < 0 ? 360 : 0)];
}
/** The nearest colour a screen can show: same lightness and hue, less chroma where it has to be. */
export function fromLch([L, C, H]: Lch, alpha = 1): Rgb {
  const at = (c: number) => labToRgb([L, c * Math.cos((H * Math.PI) / 180), c * Math.sin((H * Math.PI) / 180)]);
  const fits = (v: Three) => v.every((x) => x >= -0.0005 && x <= 1.0005);
  let best = at(C);
  if (!fits(best)) {
    let [lo, hi] = [0, C];
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (fits(at(mid))) lo = mid;
      else hi = mid;
    }
    best = at(lo);
  }
  return [...best.map((v) => clamp(v)), alpha] as Rgb;
}

const two = (v: number) =>
  Math.round(clamp(v) * 255)
    .toString(16)
    .padStart(2, "0");
/** #rrggbb, with two more digits only when it lets something through. */
export const toHex = ([r, g, b, a]: Rgb) => `#${two(r)}${two(g)}${two(b)}${a < 0.998 ? two(a) : ""}`;

// The names people really write. The rest of CSS's 148 are rare enough to leave out.
const NAMED: Record<string, string> = {
  black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff", yellow: "ffff00", orange: "ffa500", purple: "800080", pink: "ffc0cb",
  gray: "808080", grey: "808080", silver: "c0c0c0", navy: "000080", teal: "008080", maroon: "800000", olive: "808000", lime: "00ff00", aqua: "00ffff",
  cyan: "00ffff", magenta: "ff00ff", fuchsia: "ff00ff", gold: "ffd700", crimson: "dc143c", tomato: "ff6347", coral: "ff7f50", salmon: "fa8072",
  indigo: "4b0082", violet: "ee82ee", brown: "a52a2a", beige: "f5f5dc", ivory: "fffff0", khaki: "f0e68c", lavender: "e6e6fa", tan: "d2b48c",
  whitesmoke: "f5f5f5", ghostwhite: "f8f8ff", aliceblue: "f0f8ff", snow: "fffafa", linen: "faf0e6", gainsboro: "dcdcdc", lightgray: "d3d3d3",
  lightgrey: "d3d3d3", darkgray: "a9a9a9", darkgrey: "a9a9a9", dimgray: "696969", dimgrey: "696969", slategray: "708090", slategrey: "708090",
  steelblue: "4682b4", royalblue: "4169e1", dodgerblue: "1e90ff", skyblue: "87ceeb", rebeccapurple: "663399", hotpink: "ff69b4", chocolate: "d2691e",
  darkblue: "00008b", darkgreen: "006400", darkred: "8b0000", seagreen: "2e8b57", forestgreen: "228b22", midnightblue: "191970", turquoise: "40e0d0",
};

function fromHex(h: string): Rgb | null {
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return null;
  const s = h.length < 6 ? [...h].map((c) => c + c).join("") : h;
  const v = [0, 2, 4, 6].map((i) => (s.length > i ? parseInt(s.slice(i, i + 2), 16) / 255 : 1));
  return v as Rgb;
}

/** Splits on `by` outside brackets and quotes. */
export function split(s: string, by: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (!depth && by.test(c)) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const num = (s: string | undefined, whole = 1): number => {
  if (!s || s === "none") return 0;
  const n = parseFloat(s);
  return s.endsWith("%") ? (n / 100) * whole : n;
};
const angle = (s: string | undefined) => {
  if (!s || s === "none") return 0;
  const n = parseFloat(s) * (s.endsWith("turn") ? 360 : s.endsWith("grad") ? 0.9 : s.endsWith("rad") ? 180 / Math.PI : 1);
  return ((n % 360) + 360) % 360;
};
function hsl(h: number, s: number, l: number, a: number): Rgb {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4), a];
}

/** A colour as CSS writes it, or null when it isn't one (or needs something this can't know). */
export function parseColor(text: string): Rgb | null {
  const s = text.trim().toLowerCase();
  if (!s || s.length > 400) return null;
  if (s[0] === "#") return fromHex(s.slice(1));
  if (s === "transparent") return [0, 0, 0, 0];
  if (NAMED[s]) return fromHex(NAMED[s]);
  // shadcn/ui's older themes keep only the numbers: `--primary: 222.2 47.4% 11.2%`.
  const bare = /^(-?[\d.]+)(?:deg)?\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+%?))?$/.exec(s);
  if (bare) return hsl(angle(bare[1]), +bare[2] / 100, +bare[3] / 100, bare[4] ? num(bare[4]) : 1);
  const m = /^([a-z-]+)\((.*)\)$/s.exec(s);
  if (!m) return null;
  const [, fn, inside] = m;
  if (fn === "color-mix") return mix(inside);
  const [body, slash] = split(inside, /\//);
  let v = body.includes(",") ? split(body, /,/) : split(body, /\s/);
  if (v[0] === "from") return null;
  if (fn === "color") {
    if (v[0] !== "srgb") return null;
    v = v.slice(1);
    return [num(v[0]), num(v[1]), num(v[2]), slash ? num(slash) : 1].map((x) => clamp(x)) as Rgb;
  }
  // hsl(222 47% 11% / 0.5) with the three numbers from a variable.
  const a = slash ?? v[3];
  const alpha = a == null ? 1 : clamp(num(a));
  if (v.length < 3 || v.slice(0, 3).some((x) => x !== "none" && !/^[-+]?(?:\d|\.)/.test(x))) return null;
  if (fn === "rgb" || fn === "rgba") return [...v.slice(0, 3).map((x) => clamp(num(x, 255) / 255)), alpha] as Rgb;
  if (fn === "hsl" || fn === "hsla") return hsl(angle(v[0]), clamp(num(v[1].includes("%") ? v[1] : `${v[1]}%`)), clamp(num(v[2].includes("%") ? v[2] : `${v[2]}%`)), alpha);
  if (fn === "oklch") return fromLch([num(v[0]), num(v[1], 0.4), angle(v[2])], alpha);
  if (fn === "oklab") {
    const [L, A, B] = [num(v[0]), num(v[1], 0.4), num(v[2], 0.4)];
    return fromLch([L, Math.hypot(A, B), (((Math.atan2(B, A) * 180) / Math.PI) % 360) + (B < 0 ? 360 : 0)], alpha);
  }
  return null;
}

function mix(inside: string): Rgb | null {
  const [how, one, other] = split(inside, /,/);
  if (!other) return null;
  const part = (s: string) => {
    const p = /\s([\d.]+)%$|^([\d.]+)%\s/.exec(s);
    return { c: parseColor(p ? s.replace(p[0], " ") : s), p: p ? +(p[1] ?? p[2]) / 100 : null };
  };
  const [a, b] = [part(one), part(other)];
  if (!a.c || !b.c) return null;
  let p = a.p ?? (b.p == null ? 0.5 : 1 - b.p);
  let q = b.p ?? 1 - p;
  const sum = p + q || 1;
  const fade = Math.min(1, sum);
  (p /= sum), (q /= sum);
  const alpha = a.c[3] * p + b.c[3] * q;
  if (!alpha) return [0, 0, 0, 0];
  // Colours that let something through count for as much as they show.
  const [wa, wb] = [(a.c[3] * p) / alpha, (b.c[3] * q) / alpha];
  const lab = /ok(?:lab|lch)/.test(how);
  const [x, y] = lab ? [toLab(a.c), toLab(b.c)] : [a.c, b.c];
  const m = [0, 1, 2].map((i) => x[i] * wa + y[i] * wb) as Three;
  return [...(lab ? labToRgb(m) : m).map((v) => clamp(v)), alpha * fade] as Rgb;
}

/** `top` laid over `under`, which lets nothing through. */
export const over = (top: Rgb, under: Rgb): Rgb => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgb;

export function luminance([r, g, b]: readonly number[]): number {
  const [R, G, B] = [r, g, b].map(toLinear);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}
/** WCAG 2 contrast, 1 to 21. */
export function contrast(text: Rgb, on: Rgb): number {
  const a = luminance(over(text, on));
  const b = luminance(on);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** How different two colours look: under about 0.03 they pass for the same. */
export function apart(a: readonly number[], b: readonly number[]): number {
  const [p, q] = [toLab(a), toLab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/**
 * The same colour, just light or dark enough to read on every one of `on`.
 * It moves as little as it can, whichever way is nearer. Null when no
 * lightness does it for all of them.
 */
export function readable(text: Rgb, on: Rgb[], need: number): Rgb | null {
  const [L, C, H] = toLch(text);
  // A hair more than needed, so rounding to whole steps doesn't undo it.
  const ok = (l: number) => {
    const c = parseColor(toHex(fromLch([l, C, H])))!;
    return on.every((o) => contrast(c, o) >= need) ? c : null;
  };
  for (let d = 0; d <= 1; d += 0.004)
    for (const l of [L - d, L + d]) {
      if (l < 0 || l > 1) continue;
      const c = ok(l);
      if (c) return c;
    }
  return null;
}

/** A plain word for a colour, for a name when nothing better is known. */
export function colorWord(c: Rgb): string {
  const [L, C, H] = toLch(c);
  if (C > 0.007 && C < 0.05 && H > 55 && H < 110 && L > 0.9) return "cream";
  if (C < 0.02 || L < 0.12 || L > 0.985) return L > 0.96 ? "white" : L < 0.2 ? "black" : "gray";
  const hues: [number, string][] = [[20, "pink"], [42, "red"], [72, "orange"], [105, "yellow"], [128, "lime"], [160, "green"], [195, "teal"], [235, "sky"], [275, "blue"], [300, "violet"], [330, "purple"], [361, "pink"]];
  const word = hues.find(([to]) => H < to)![1];
  return word === "orange" && L < 0.55 ? "brown" : word;
}
