// What the Design tab shows: the values of one theme with their names, jobs,
// uses and places, worked out again each time something is changed.
import { apart, contrast, over, parseColor, readable, split, toHex, toLch, type Rgb } from "./color.ts";
import { expand, TEXT_SIZES, toPx, varsFor, type Decl, type Raw, type State, type Theme, type Uses, type Variant, type Vars } from "./read.ts";

export type Group = "surface" | "text" | "line" | "accent" | "state" | "more";
export type Kind = "color" | "font" | "size" | "weight" | "leading" | "tracking" | "space" | "radius" | "shadow" | "time" | "ease";

export interface Token {
  /** Its name without the punctuation: "accent", "md". Unique within its kind. */
  key: string;
  kind: Kind;
  /** The variable, and the others that only point at it. */
  name: string;
  also: string[];
  /** As written, and with everything filled in. */
  written: string;
  value: string;
  /** Where it's written, for a change. Points at the value itself, not at a variable that passes it on. */
  decl: Decl;
  uses: number;
  px?: number;
}
export interface Color extends Token {
  rgb: Rgb;
  hex: string;
  group: Group;
  use: Uses;
  /** How its job is known. */
  why: "its name" | "its uses";
}
export interface Size extends Token {
  px: number;
  leading?: string;
  tracking?: string;
  weight?: string;
}
export interface Check {
  text: Color;
  on: Color;
  /** How much of `on` shows, 0 to 1. */
  alpha: number;
  back: Rgb;
  ratio: number;
  /** Seen together this often on the screens. 0: nobody wrote the two together, but the text sits on it somewhere. */
  uses: number;
}
export interface View {
  theme: Theme;
  vars: Vars;
  colors: Color[];
  fonts: Token[];
  sizes: Size[];
  /** Sizes, corners and gaps written by hand, with no variable. */
  loose: { sizes: [number, number][]; radii: [number, number][] };
  weights: [number, number][];
  spaces: [number, number][];
  spaceTokens: Token[];
  radii: Token[];
  shadows: Token[];
  motion: Token[];
  checks: Check[];
  body: { font: string; size: string; leading: string };
  mono: string | null;
}

const PREFIX: [RegExp, Kind][] = [
  [/^--(?:color|clr|colour|c)-/, "color"], [/^--font-weight-|^--weight-|^--fw-/, "weight"], [/^--(?:font-size|text|fs|size-text)-/, "size"], [/^--(?:font-family|font|ff|family)-/, "font"],
  [/^--(?:line-height|leading|lh)-/, "leading"], [/^--(?:letter-spacing|tracking|ls)-/, "tracking"], [/^--(?:spacing|space|gap|size|sp)-/, "space"],
  [/^--(?:border-radius|radius|rounded|corner)-/, "radius"], [/^--(?:box-shadow|drop-shadow|inset-shadow|shadow|elevation)-/, "shadow"], [/^--(?:duration|transition-duration|time)-/, "time"], [/^--(?:ease|easing|transition-timing-function)-/, "ease"],
];
const LENGTH = /^-?[\d.]+(?:px|rem|em)$|^calc\(/;

function kindOf(name: string, value: string): Kind | null {
  const n = name.slice(2).toLowerCase();
  if (parseColor(value)) return /(?:radius|spacing|size|duration)/.test(n) ? null : "color";
  if (/--/.test(n)) return null; // goes with another: --text-sm--line-height
  if (/shadow|elevation/.test(n) || (/^(?:inset\s+)?-?[\d.]+(?:px|rem)?\s+-?[\d.]+(?:px|rem)?\s/.test(value) && /#|rgb|hsl|ok|color/.test(value))) return /none/.test(value) ? null : "shadow";
  if (/weight|^fw-/.test(n) && /^\d{3}$/.test(value)) return "weight";
  if (/^cubic-bezier\(|^linear\(|^(?:ease|ease-in|ease-out|ease-in-out)$/.test(value)) return "ease";
  if (/^[\d.]+m?s$/.test(value)) return "time";
  if (/^(?:font|ff|family)(?:-|$)|-font$|font-family/.test(n) && !LENGTH.test(value) && /[a-z]/i.test(value) && !/^\d/.test(value)) return "font";
  if (/radius|rounded|corner/.test(n)) return LENGTH.test(value) ? "radius" : null;
  if (/line-height|leading/.test(n)) return "leading";
  if (/letter-spacing|tracking/.test(n)) return "tracking";
  if (!LENGTH.test(value)) return null;
  if (/^(?:text|fs)-|font-?size|^size-text/.test(n)) return "size";
  if (/^(?:spac|space|gap|sp-)|spacing/.test(n)) return "space";
  return null;
}
export function keyOf(name: string, kind: Kind): string {
  for (const [re, k] of PREFIX) if (k === kind && re.test(name)) return name.replace(re, "");
  const n = name.slice(2).replace(/^(?:c|clr|color)-(?=shadow|radius)/, "");
  // A variable called just --radius is the one and only.
  return /^(?:radius|shadow|spacing|font|text)$/.test(n) ? "default" : n;
}

const last = (re: string) => new RegExp(`(?:^|-)(?:${re})(?:-?\\d{1,3})?$`);
const JOBS: [Group, RegExp][] = [
  ["text", last("text|ink|fg|foreground|muted-foreground|faint|heading|headline|title|copy|caption|label|link|on-[a-z-]+|content")],
  ["line", last("line|lines|border|borders|input|ring|divider|stroke|outline|separator|hairline|rule")],
  ["state", last("ok|good|success|positive|run|running|warn|warning|caution|wait|err|error|danger|destructive|negative|critical|info|notice")],
  ["surface", last("base|bg|background|canvas|page|body|panel|card|popover|raised|surface|paper|sheet|sunken|overlay|elevated|inset|sidebar|well|surface-[a-z-]+")],
  ["accent", last("accent|primary|brand|secondary|tertiary|action|interactive|highlight|cta")],
];
const NEUTRAL = /(?:^|-)(?:muted|subtle|dim|soft|quiet)$/;

function groupOf(key: string, use: Uses, names: Set<string>, rgb: Rgb): [Group, Color["why"]] {
  // shadcn/ui keeps a surface and its text as `card` and `card-foreground`.
  if (names.has(`${key}-foreground`) && !/^(?:primary|secondary|accent|brand|destructive)$/.test(key)) return ["surface", "its name"];
  for (const [g, re] of JOBS) if (re.test(key)) return [g, "its name"];
  if (/-wash$|-tint$/.test(key)) return ["state", "its name"];
  if (NEUTRAL.test(key)) return [use.bg > use.text ? "surface" : "text", use.bg + use.text ? "its uses" : "its name"];
  if (/^(?:chart|code|syntax|orb|graph|series|s\d|gray|grey|slate|zinc|neutral|stone)/.test(key)) return ["more", "its name"];
  const most = Math.max(use.text, use.bg, use.line);
  // A lively color behind something, where none is called the accent, is the accent.
  if (use.bg && toLch(rgb)[1] > 0.07 && rgb[3] > 0.9 && ![...names].some((n) => JOBS[4][1].test(n))) return ["accent", "its uses"];
  if (most < 2) return ["more", "its uses"];
  return [most === use.text ? "text" : most === use.bg ? "surface" : "line", "its uses"];
}

/** For a colour nobody named: what it's used for, with the lively ones as accents. */
function jobOf(c: Rgb, use: Uses): [Group, Color["why"]] {
  const most = Math.max(use.text, use.bg, use.line);
  if (toLch(c)[1] > 0.09 && c[3] > 0.5) return ["accent", "its uses"];
  return [!most ? "more" : most === use.text ? "text" : most === use.bg ? "surface" : "line", "its uses"];
}

const none: Uses = { text: 0, bg: 0, line: 0 };
const total = (u: Uses) => u.text + u.bg + u.line;

export type Edits = Record<string, string>;

export function look(raw: Raw, theme: Theme, edits: Edits = {}): View {
  const vars = varsFor(raw.decls, theme, edits);
  const full = (v: string) => expand(v, vars);

  // A variable that only passes another one on is the same token by another name.
  const root = (name: string): string => {
    for (let i = 0; i < 12; i++) {
      const m = /^var\((--[\w-]+)\)$/.exec(vars.get(name)?.value ?? "");
      if (!m || !vars.has(m[1])) return name;
      name = m[1];
    }
    return name;
  };
  const same = new Map<string, string[]>();
  for (const n of vars.keys()) {
    const r = root(n);
    same.set(r, [...(same.get(r) ?? []), n]);
  }

  const tokens: Token[] = [];
  const keys = new Set<string>();
  for (const [r, names] of same) {
    const { value: written, decl } = vars.get(r)!;
    const value = full(written);
    // The name people write in classes says the most about it.
    const main = names.find((n) => /^--(?:color|font|text|radius|shadow|spacing|ease)-/.test(n)) ?? r;
    const kind = kindOf(main, value) ?? kindOf(r, value);
    if (!kind) continue;
    let key = keyOf(main, kind);
    if (keys.has(`${kind} ${key}`)) key = main.slice(2);
    keys.add(`${kind} ${key}`);
    tokens.push({ key, kind, name: main, also: names.filter((n) => n !== main), written, value, decl, uses: 0, px: toPx(value) ?? undefined });
  }
  const of = (k: Kind) => tokens.filter((t) => t.kind === k);

  const colorTokens = of("color");
  const names = new Set(colorTokens.map((t) => t.key));
  const colors: Color[] = colorTokens.map((t) => {
    const use = { ...none };
    for (const n of [t.name, ...t.also]) {
      const u = raw.uses[n];
      if (u) for (const k of ["text", "bg", "line"] as const) use[k] += u[k];
    }
    const rgb = parseColor(t.value)!;
    const [group, why] = t.decl.file ? groupOf(t.key, use, names, rgb) : jobOf(rgb, use);
    return { ...t, rgb, hex: toHex(rgb), use, uses: total(use), group, why };
  });
  arrange(colors, theme);

  const sizes: Size[] = [];
  const loose = new Map<number, number>();
  const sizeTokens = of("size");
  for (const [k, n] of Object.entries(raw.sizes)) {
    const t = sizeTokens.find((s) => s.name === `--text-${k}` || k === `var(${s.name})`);
    if (t) t.uses += n;
    else {
      const p = toPx(k);
      if (p) loose.set(p, (loose.get(p) ?? 0) + n);
    }
  }
  for (const t of sizeTokens) {
    if (!t.px) continue;
    const with_ = (s: string) => (vars.has(`${t.name}--${s}`) ? full(vars.get(`${t.name}--${s}`)!.value) : undefined);
    sizes.push({ ...t, px: t.px, leading: with_("line-height"), tracking: with_("letter-spacing"), weight: with_("font-weight") });
  }
  sizes.sort((a, b) => b.px - a.px);

  const radii = of("radius");
  const looseRadii = new Map<number, number>();
  for (const [k, n] of Object.entries(raw.radii)) {
    const t = radii.find((r) => r.key === (k === "DEFAULT" ? "default" : k));
    if (t) t.uses += n;
    else {
      const p = toPx(k);
      if (p && p < 100) looseRadii.set(p, (looseRadii.get(p) ?? 0) + n);
    }
  }
  radii.sort((a, b) => (a.px ?? 0) - (b.px ?? 0));
  const shadows = of("shadow").filter((s) => !parseColor(s.value));
  for (const s of shadows) s.uses = raw.shadows[s.key === "default" ? "DEFAULT" : s.key] ?? 0;

  const fonts = of("font");
  const mono = fonts.find((f) => /mono|code/.test(f.key) || /monospace/.test(f.value)) ?? null;
  const main = fonts.find((f) => /^(?:sans|body|base|default|text)$/.test(f.key)) ?? fonts.find((f) => f !== mono) ?? fonts[0];
  const used = [...loose].sort((a, b) => b[1] - a[1])[0]?.[0];
  const md = sizes.find((s) => /^(?:body|base|md|body-md)$/.test(s.key)) ?? [...sizes].sort((a, b) => b.uses - a.uses)[0];

  return {
    theme,
    vars,
    colors,
    fonts,
    sizes,
    loose: { sizes: [...loose].sort((a, b) => b[0] - a[0]), radii: [...looseRadii].sort((a, b) => a[0] - b[0]) },
    weights: Object.entries(raw.weights).map(([w, n]): [number, number] => [+w, n]).sort((a, b) => a[0] - b[0]),
    spaces: Object.entries(raw.spaces).map(([p, n]): [number, number] => [+p, n]).sort((a, b) => a[0] - b[0]),
    spaceTokens: of("space").sort((a, b) => (a.px ?? 0) - (b.px ?? 0)),
    radii,
    shadows,
    motion: [...of("time"), ...of("ease")],
    checks: checksOf(raw, colors),
    body: { font: main?.value ?? "system-ui, sans-serif", size: md?.value ?? (used ? `${used}px` : "15px"), leading: md?.leading ?? "1.5" },
    mono: mono?.value ?? null,
  };
}

const ORDER: Group[] = ["surface", "text", "line", "accent", "state", "more"];

/** Surfaces from the back to the front, text from the strongest to the faintest. */
function arrange(colors: Color[], theme: Theme) {
  const light = (c: Color) => toLch(c.rgb)[0];
  const back = colors.filter((c) => c.group === "surface" && c.rgb[3] > 0.9);
  const base = back.find((c) => /^(?:base|background|bg|canvas|page|body)$/.test(c.key)) ?? [...back].sort((a, b) => b.use.bg - a.use.bg)[0];
  const at = base ? light(base) : theme.mode === "dark" ? 0 : 1;
  const rank = (c: Color) => {
    if (c.group === "surface") return c === base ? -1 : c.rgb[3] < 0.9 ? 9 : Math.abs(light(c) - at);
    if (c.group === "text") return -contrastOf(c.rgb, base?.rgb ?? (theme.mode === "dark" ? [0, 0, 0, 1] : [1, 1, 1, 1]));
    return 0;
  };
  const was = new Map(colors.map((c, i) => [c, i]));
  colors.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || rank(a) - rank(b) || (a.group === "accent" || a.group === "line" ? b.uses - a.uses : 0) || was.get(a)! - was.get(b)!);
}
const contrastOf = (a: Rgb, b: Rgb) => contrast(a, b[3] < 1 ? over(b, [1, 1, 1, 1]) : b);

/** The surface everything else sits on. */
export const baseOf = (colors: Color[]): Color | undefined => colors.find((c) => c.group === "surface" && c.rgb[3] > 0.9);

/** What the text really sits on, and how well it reads there, the worst first. */
function checksOf(raw: Raw, colors: Color[]): Check[] {
  const by = new Map<string, Color>();
  for (const c of colors) for (const n of [c.name, ...c.also]) by.set(n, c);
  const base = baseOf(colors);
  const out = new Map<string, Check>();
  const add = (text: Color | undefined, on: Color | undefined, alpha: number, uses: number) => {
    if (!text || !on || text.rgb[3] < 0.5 || (text === on && alpha === 1)) return;
    const k = `${text.key} ${on.key} ${alpha}`;
    const was = out.get(k);
    if (was) {
      was.uses += uses;
      return;
    }
    const under: Rgb = base && base !== on ? base.rgb : [1, 1, 1, 1];
    const back = on.rgb[3] * alpha < 1 ? over([on.rgb[0], on.rgb[1], on.rgb[2], on.rgb[3] * alpha], under) : on.rgb;
    out.set(k, { text, on, alpha, back, ratio: contrast(text.rgb, back), uses });
  };
  for (const p of raw.pairs) {
    const [bg, a] = p.bg.split("/");
    add(by.get(p.text), by.get(bg), a ? +a / 100 : 1, p.uses);
  }
  for (const c of colors) {
    const own = /^(.*)-foreground$/.exec(c.key)?.[1] ?? /^on-(.*)$/.exec(c.key)?.[1];
    if (own) add(c, colors.find((x) => x.key === own), 1, 0);
  }
  // Every text colour on the surfaces it can land on. Text made for one surface stays on it.
  const surfaces = colors.filter((c) => c.group === "surface" && c.rgb[3] > 0.9).slice(0, 3);
  for (const t of colors) {
    const free = t.group === "text" && !/^on-|-foreground$/.test(t.key);
    if (free || /^(?:muted-)?foreground$/.test(t.key) || ((t.group === "accent" || t.group === "state") && t.use.text > 0)) for (const s of surfaces) add(t, s, 1, 0);
  }
  return [...out.values()].sort((a, b) => a.ratio - b.ratio);
}

export type Level = "good" | "large" | "poor";
/** WCAG 2: 4.5 for words, 3 for words from 24 px, or 19 px in bold. */
export const levelOf = (ratio: number): Level => (ratio >= 4.5 ? "good" : ratio >= 3 ? "large" : "poor");

/** The nearest colour that reads on everything this text sits on. */
export function fixFor(checks: Check[], text: Color): string | null {
  const on = checks.filter((c) => c.text.key === text.key).map((c) => c.back);
  const c = readable(text.rgb, on, 4.5);
  return c && toHex(c);
}

/** The themes in which this one value is what you see. */
export function alsoIn(raw: Raw, decl: Decl): Theme[] {
  return raw.themes.filter((t) => varsFor(raw.decls, t).get(decl.name)?.decl.id === decl.id);
}

// ---- Tailwind classes as styles, for drawing a component as it really is ----

type Style = Record<string, string | number>;
const SIDES: Record<string, string[]> = { "": [""], x: ["Left", "Right"], y: ["Top", "Bottom"], t: ["Top"], r: ["Right"], b: ["Bottom"], l: ["Left"], s: ["Left"], e: ["Right"] };
const FIXED: Record<string, Style> = {
  flex: { display: "flex" }, "inline-flex": { display: "inline-flex" }, "inline-grid": { display: "inline-grid" }, grid: { display: "grid" }, block: { display: "block" }, "inline-block": { display: "inline-block" },
  "items-center": { alignItems: "center" }, "justify-center": { justifyContent: "center" }, "justify-between": { justifyContent: "space-between" }, "place-items-center": { placeItems: "center" },
  uppercase: { textTransform: "uppercase" }, capitalize: { textTransform: "capitalize" }, italic: { fontStyle: "italic" }, underline: { textDecorationLine: "underline" }, "no-underline": { textDecorationLine: "none" },
  "whitespace-nowrap": { whiteSpace: "nowrap" }, "outline-none": { outline: "none" }, "w-full": { width: "100%" }, "text-center": { textAlign: "center" }, "text-left": { textAlign: "left" }, "flex-col": { flexDirection: "column" },
  "border-dashed": { borderStyle: "dashed" }, "border-none": { borderStyle: "none" }, "font-mono": { fontFamily: "monospace" },
};
const WHEN: Record<string, State> = { hover: "hover", "not-disabled:hover": "hover", "enabled:hover": "hover", focus: "focus", "focus-visible": "focus", "focus-within": "focus", active: "active", disabled: "disabled" };

function lengthOf(v: string): string | null {
  const own = /^\[(.+)\]$/.exec(v);
  if (own) return own[1].replace(/_/g, " ");
  if (v === "px") return "1px";
  return /^[\d.]+$/.test(v) ? `${+v * 4}px` : null;
}

/** How a list of classes looks in a state, with this theme's own values. */
export function styleOf(classes: string, state: State, view: View): Style {
  const { vars, theme } = view;
  const known = (n: string) => vars.has(n);
  const val = (n: string) => expand(`var(${n})`, vars);
  const color = (name: string): string | null => {
    const [n, a] = split(name, /\//);
    const alpha = a ? (a[0] === "[" ? parseFloat(a.slice(1)) : parseFloat(a) / 100) : 1;
    let v: string | null = null;
    const own = /^\[(?:color:)?(.+)\]$/.exec(n) ?? /^\((?:color:)?(--.+)\)$/.exec(n);
    if (own) v = own[1].startsWith("--") ? val(own[1]) : expand(own[1].replace(/_/g, " "), vars);
    else if (known(`--color-${n}`)) v = val(`--color-${n}`);
    else if (/^(?:transparent|current)$/.test(n)) return n === "current" ? "currentColor" : n;
    else if (n === "white" || n === "black") v = n;
    const c = v && parseColor(v);
    return c ? toHex([c[0], c[1], c[2], c[3] * alpha]) : null;
  };
  const out: Style = { borderStyle: "solid", borderWidth: 0 };
  const layers: Style[] = [];
  const order: State[] = ["base", ...(state === "base" ? [] : [state])];
  let ring = "";
  let ringColor = "currentColor";
  let shadow = "";
  for (const step of order) {
    const s: Style = {};
    for (const whole of classes.split(/\s+/)) {
      let c = whole;
      let when: State = "base";
      let skip = false;
      // Peel the states off the front: `hover:`, `dark:`, `disabled:`.
      for (let m; (m = /^((?:[a-z-]+|\[[^\]]*\])(?:\/[\w-]+)?):/.exec(c)); c = c.slice(m[0].length)) {
        if (m[1] === "dark" || m[1] === "light") skip ||= m[1] !== theme.mode;
        else if (WHEN[m[1]]) when = WHEN[m[1]];
        else if (m[1] !== "enabled" && m[1] !== "not-disabled") skip = true;
      }
      if (skip || when !== step) continue;
      c = c.replace(/^!|!$/g, "");
      if (FIXED[c]) {
        Object.assign(s, FIXED[c]);
        if (c === "font-mono" && view.mono) s.fontFamily = view.mono;
        continue;
      }
      const at = c.search(/-(?![^[]*\])/);
      const [head, tail] = at < 0 ? [c, ""] : [c.slice(0, at), c.slice(at + 1)];
      const pad = /^p([xytrblse]?)$/.exec(head);
      const len = lengthOf(tail);
      if (pad && len) for (const side of SIDES[pad[1]]) s[`padding${side}`] = len;
      else if (head === "gap" && len) s.gap = len;
      else if (head === "h" && len) s.height = len;
      else if (head === "w" && len) s.width = len;
      else if (head === "size" && len) (s.width = len), (s.height = len);
      else if (head === "min" && /^[hw]-/.test(tail) && lengthOf(tail.slice(2))) s[tail[0] === "h" ? "minHeight" : "minWidth"] = lengthOf(tail.slice(2))!;
      else if (head === "opacity") s.opacity = tail[0] === "[" ? +tail.slice(1, -1) : +tail / 100;
      else if (head === "leading") s.lineHeight = tail === "none" ? 1 : tail === "tight" ? 1.25 : tail === "snug" ? 1.375 : tail === "relaxed" ? 1.625 : /^\d+$/.test(tail) ? `${+tail * 4}px` : (lengthOf(tail) ?? 1.5);
      else if (head === "tracking") s.letterSpacing = { tighter: "-0.05em", tight: "-0.025em", wide: "0.025em", wider: "0.05em", widest: "0.1em" }[tail] ?? lengthOf(tail) ?? "normal";
      else if (head === "font") {
        const w = { thin: 100, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }[tail];
        if (w) s.fontWeight = w;
        else if (known(`--font-${tail}`)) s.fontFamily = val(`--font-${tail}`);
      } else if (head === "brightness") s.filter = `brightness(${tail[0] === "[" ? tail.slice(1, -1) : +tail / 100})`;
      else if (head === "text") {
        const c2 = color(tail);
        if (c2) s.color = c2;
        else if (/^\[[\d.]+(?:px|rem|em)\]$/.test(tail)) s.fontSize = tail.slice(1, -1);
        else if (known(`--text-${tail}`)) {
          s.fontSize = val(`--text-${tail}`);
          if (known(`--text-${tail}--line-height`)) s.lineHeight = val(`--text-${tail}--line-height`);
        } else if (TEXT_SIZES.test(tail)) s.fontSize = { xs: "12px", sm: "14px", base: "16px", lg: "18px", xl: "20px" }[tail] ?? "24px";
      } else if (head === "bg") {
        const b = color(tail);
        if (b) s.backgroundColor = b;
      } else if (head === "border") {
        const side = /^([xytrbl])(?:-(.*))?$/.exec(tail);
        const what = side ? (side[2] ?? "") : tail;
        const w = what === "" ? "1px" : /^\d+$/.test(what) ? `${what}px` : null;
        const sides = SIDES[side?.[1] ?? ""];
        if (w) for (const x of sides) s[`border${x}Width`] = w;
        else {
          const b = color(what);
          if (b) for (const x of sides) s[`border${x}Color`] = b;
        }
      } else if (head === "rounded") {
        const own = /^\[(.+)\]$/.exec(tail);
        const n = tail ? `--radius-${tail}` : "--radius";
        s.borderRadius = own ? own[1] : tail === "full" ? "9999px" : tail === "none" ? 0 : known(n) ? val(n) : "4px";
      } else if (head === "shadow") {
        const n = tail ? `--shadow-${tail}` : "--shadow";
        shadow = tail === "none" ? "" : known(n) ? val(n) : shadow;
      } else if (head === "ring") {
        const r = color(tail);
        if (r) ringColor = r;
        else if (tail === "" || /^\d+$/.test(tail)) ring = `${tail || 1}px`;
        else if (/^\[[\d.]+px\]$/.test(tail)) ring = tail.slice(1, -1);
      } else if (head === "outline") {
        const o = color(tail);
        if (o) s.outlineColor = o;
        else if (/^\d+$/.test(tail)) (s.outlineWidth = `${tail}px`), (s.outlineStyle = "solid");
        else if (/^offset-\d+$/.test(tail)) s.outlineOffset = `${tail.slice(7)}px`;
      }
    }
    layers.push(s);
  }
  Object.assign(out, ...layers);
  const box = [ring && ring !== "0px" ? `0 0 0 ${ring} ${ringColor}` : "", shadow].filter(Boolean).join(", ");
  if (box) out.boxShadow = box;
  return out;
}

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const DRAWN = /^(?:color|background(?:-color|-image)?|border(?:-.*)?|padding(?:-.*)?|font(?:-.*)?|line-height|letter-spacing|box-shadow|opacity|gap|display|align-items|justify-content|height|min-height|min-width|width|text-(?:transform|decoration)|outline(?:-.*)?|filter)$/;

/** The look of one variant in one state. */
export function lookOf(v: Variant, state: State, view: View): Style {
  if (v.classes != null) return styleOf(v.classes, state, view);
  const all = { ...v.css?.base, ...(state === "base" ? {} : v.css?.[state]) };
  const out: Style = {};
  for (const [k, x] of Object.entries(all)) {
    if (!DRAWN.test(k)) continue;
    const v2 = expand(x, view.vars);
    out[k === "background" && parseColor(v2) ? "backgroundColor" : camel(k)] = v2;
  }
  return out;
}
/** The states this variant says something about, beyond how it usually looks. */
export function statesOf(v: Variant): State[] {
  const has = (s: State) => (v.classes != null ? new RegExp(`(?:^|[\\s:])${s === "focus" ? "focus(?:-visible|-within)?" : s}:`).test(v.classes) : !!Object.keys(v.css?.[s] ?? {}).length);
  return ["base", ...(["hover", "focus", "active", "disabled"] as State[]).filter(has)] as State[];
}

/** Two colours of one theme that nobody would tell apart. */
export function twins(colors: Color[]): [Color, Color][] {
  const out: [Color, Color][] = [];
  for (let i = 0; i < colors.length; i++)
    for (let j = i + 1; j < colors.length; j++) {
      const [a, b] = [colors[i], colors[j]];
      if (a.group === b.group && a.rgb[3] === b.rgb[3] && a.rgb[3] > 0.9 && apart(a.rgb, b.rgb) < 0.012) out.push([a, b]);
    }
  return out;
}
