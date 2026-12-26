// Reads a design system out of the files a project really has: the variables
// in its stylesheets, a Tailwind config, token files, the classes its screens
// use, and the variants of its buttons and boxes. No model and no browser, so
// it takes a moment and says the same thing every time.
import { colorWord, contrast, luminance, parseColor, split, toHex, toLch, type Rgb } from "./color.ts";

export interface SourceFile {
  path: string;
  text: string;
}

/** Which theme a value belongs to: every axis named has to match. Empty is "always". */
export type When = Record<string, string>;

/** One value as somebody wrote it. */
export interface Decl {
  id: string;
  name: string;
  value: string;
  file: string;
  /** 0 when the file has no line to point at. */
  line: number;
  when: When[];
  weight: number;
}

export interface Theme {
  id: string;
  name: string;
  /** The value on each axis, like mode "dark" and palette "tide". */
  at: When;
  mode: "dark" | "light";
}

export type State = "base" | "hover" | "focus" | "active" | "disabled";
export interface Variant {
  name: string;
  /** Tailwind classes, or CSS properties for each state. */
  classes?: string;
  css?: Partial<Record<State, Record<string, string>>>;
}
export interface Part {
  name: string;
  tag: "button" | "input" | "box" | "text";
  file: string;
  line: number;
  variants: Variant[];
}

export interface Uses {
  text: number;
  bg: number;
  line: number;
}
export interface Face {
  family: string;
  weight: number;
  file: string;
  /** What the stylesheet asks for: a package's file, or an address. */
  src: string;
}
/** Text and what it was found on, in one element. */
export interface Pair {
  text: string;
  bg: string;
  uses: number;
}

export interface Raw {
  name: string;
  /** Where it came from, in a few words. */
  from: string;
  decls: Decl[];
  themes: Theme[];
  /** How each colour is used, by variable or by the value itself. */
  uses: Record<string, Uses>;
  pairs: Pair[];
  sizes: Record<string, number>;
  weights: Record<string, number>;
  spaces: Record<string, number>;
  radii: Record<string, number>;
  shadows: Record<string, number>;
  parts: Part[];
  faces: Face[];
  files: string[];
  /** True when no variable said what the colours are, so they were counted from the screens. */
  counted?: boolean;
}

// ---- CSS ----

export interface Rule {
  selector: string;
  at: string[];
  decls: { prop: string; value: string; line: number }[];
}

/** Every rule of a stylesheet, flat, with the line each value is on. */
export function parseCss(text: string): Rule[] {
  // Comments become spaces, so the lines stay where they are.
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const rules: Rule[] = [];
  const top: Rule = { selector: "", at: [], decls: [] };
  const stack: Rule[] = [top];
  rules.push(top);
  let line = 1;
  let from = 1;
  let cur = "";
  let depth = 0;
  let quote = "";
  const put = () => {
    const s = cur.trim();
    cur = "";
    if (!s) return;
    const at = s.indexOf(":");
    const prop = s.slice(0, at).trim();
    if (at < 1 || !/^[-$@\w]+$/.test(prop)) {
      if (s[0] === "@") stack[stack.length - 1].decls.push({ prop: "@", value: s, line: from });
      return;
    }
    const value = s
      .slice(at + 1)
      .trim()
      .replace(/\s*!(?:important|default|global)\s*$/, "")
      .replace(/\s+/g, " ");
    if (value) stack[stack.length - 1].decls.push({ prop, value, line: from });
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\n") {
      line++;
      // SCSS has comments to the end of the line; plain CSS never starts one like this.
      if (/^\s*\/\//.test(cur)) cur = "";
    }
    if (!cur.trim()) from = line;
    if (quote) {
      if (c === "\\") {
        cur += c + (src[++i] ?? "");
        continue;
      }
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (!depth && c === ";") {
      put();
      continue;
    } else if (!depth && c === "{" && src[i - 1] !== "#") {
      const head = cur.trim().replace(/\s+/g, " ");
      cur = "";
      const up = stack[stack.length - 1];
      const isAt = head[0] === "@";
      const inner: Rule = {
        selector: isAt ? up.selector : up.selector && head.includes("&") ? head.replace(/&/g, up.selector) : up.selector ? `${up.selector} ${head}` : head,
        at: isAt ? [...up.at, head] : up.at,
        decls: [],
      };
      rules.push(inner);
      stack.push(inner);
      continue;
    } else if (!depth && c === "}") {
      put();
      if (stack.length > 1) stack.pop();
      continue;
    }
    cur += c;
  }
  put();
  return rules.filter((r) => r.decls.length);
}

const THEMEY = /^data-(?:theme|mode|palette|scheme|color-?scheme|color-?mode|skin|brand|appearance|bs-theme|accent-?color|style)$/;

/** The themes a selector speaks for, or null when it styles something on the page. */
export function scopeOf(selector: string, at: string[]): { when: When[]; weight: number } | null {
  const media: When = {};
  for (const a of at) {
    const scheme = /prefers-color-scheme:\s*(dark|light)/.exec(a);
    if (scheme) media.mode = scheme[1];
    else if (/^@(?:theme|layer|supports)\b/.test(a)) continue;
    else if (/^@media|^@container|^@keyframes|^@font-face|^@utility|^@property/.test(a)) return null;
  }
  if (!selector) return at.some((a) => /^@theme/.test(a)) ? { when: [media], weight: 0 } : null;
  const when: When[] = [];
  let weight = 0;
  for (const one of split(selector, /,/)) {
    const w: When = { ...media };
    let n = 0;
    let rest = one.replace(/:not\([^)]*\)/g, "").replace(/:(?:where|is)\(([^)]*)\)/g, "$1");
    rest = rest.replace(/\[([\w-]+)[~|^$*]?=\s*["']?([^"'\]]+)["']?\s*\]/g, (all, name: string, value: string) => {
      if (!THEMEY.test(name)) return all;
      n++;
      if (/^(?:dark|light)$/.test(value)) w.mode = value;
      else w[name.replace(/^data-/, "")] = value;
      return "";
    });
    rest = rest.replace(/\.([\w-]+)/g, (all, c: string) => {
      const m = /^(?:theme-|mode-)?(dark|light)(?:-(?:theme|mode))?$/.exec(c);
      const t = /^theme-([\w-]+)$/.exec(c) ?? /^([\w-]+)-theme$/.exec(c);
      if (!m && !t) return all;
      n++;
      if (m) w.mode = m[1];
      else w.theme = t![1];
      return "";
    });
    rest = rest.replace(/:root|:host|\bhtml\b|\bbody\b/g, (m) => (m[0] === ":" && n++, ""));
    if (rest.trim()) continue;
    when.push(w);
    weight = Math.max(weight, n);
  }
  return when.length ? { when, weight } : null;
}

// ---- Tailwind configs, and other settings written in JavaScript ----

type Loose = { [k: string]: Loose | LooseValue };
interface LooseValue {
  v: string;
  line: number;
}
const isValue = (x: Loose | LooseValue): x is LooseValue => typeof (x as LooseValue).v === "string";

/** Reads the object that starts at `i`, keeping plain values and skipping anything that has to run. */
function readObject(s: string, i: number): [Loose, number] {
  const out: Loose = {};
  const lineAt = (p: number) => s.slice(0, p).split("\n").length;
  const blank = () => {
    for (;;) {
      const m = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(s.slice(i, i + 4000));
      if (!m) return;
      i += m[0].length;
    }
  };
  i++;
  for (let guard = 0; guard < 5000; guard++) {
    blank();
    if (i >= s.length || s[i] === "}") return [out, i + 1];
    if (s[i] === ",") {
      i++;
      continue;
    }
    const key = /^(?:"([^"]*)"|'([^']*)'|([\w$-]+))\s*:\s*/.exec(s.slice(i, i + 300));
    const start = i;
    if (key) i += key[0].length;
    const name = key ? (key[1] ?? key[2] ?? key[3]) : null;
    blank();
    if (s[i] === "{" && name != null) {
      const [inner, end] = readObject(s, i);
      out[name] = inner;
      i = end;
      continue;
    }
    // Everything up to the comma or the bracket that ends this value.
    let depth = 0;
    let quote = "";
    const at = i;
    for (; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (!depth) break;
        depth--;
      } else if (c === "," && !depth) break;
    }
    const raw = s.slice(at, i).trim();
    if (name == null) continue;
    const words = [...raw.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
    const line = lineAt(start);
    if (/^-?[\d.]+$/.test(raw)) out[name] = { v: raw, line };
    else if (/^(["'`])((?:\\.|(?!\1).)*)\1$/.test(raw) && !raw.includes("${")) out[name] = { v: words[0], line };
    else if (raw[0] === "[" && words.length) out[name] = { v: words.join(", "), line };
  }
  return [out, i];
}

const CONFIG_KEYS: Record<string, string> = {
  colors: "color", fontFamily: "font", fontSize: "text", fontWeight: "font-weight", spacing: "spacing", borderRadius: "radius", boxShadow: "shadow",
  letterSpacing: "tracking", lineHeight: "leading", transitionDuration: "duration", transitionTimingFunction: "ease",
};

function readConfig(file: SourceFile, add: Add) {
  for (const m of file.text.matchAll(/\b(\w+)\s*:\s*\{/g)) {
    const ns = CONFIG_KEYS[m[1]];
    if (!ns) continue;
    const at = m.index! + m[0].length - 1;
    const [tree] = readObject(file.text, at);
    // `readObject` counts from the start of the file, so its lines are the file's.
    const walk = (t: Loose, path: string[]) => {
      for (const [k, v] of Object.entries(t)) {
        const p = k === "DEFAULT" ? path : [...path, k];
        if (isValue(v)) add(`--${[ns, ...p].join("-")}`, ns === "text" ? split(v.v, /,/)[0] : v.v.replace(/\s*\/\s*<alpha-value>/, ""), file.path, v.line, [{}], 0);
        else walk(v, p);
      }
    };
    walk(tree, []);
  }
}

type Add = (name: string, value: string, file: string, line: number, when: When[], weight: number) => void;

// ---- Token files and DESIGN.md ----

const text = (v: unknown): string | null => {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.every((x) => typeof x === "number") && v.length === 4 ? `cubic-bezier(${v.join(", ")})` : v.map((x) => text(x)).filter(Boolean).join(", ");
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.value === "number" || typeof o.value === "string") return `${o.value}${o.unit ?? ""}`;
  if (Array.isArray(o.components)) {
    const alpha = typeof o.alpha === "number" && o.alpha < 1 ? ` / ${o.alpha}` : "";
    const c = o.components.join(" ");
    const space = String(o.colorSpace ?? "srgb");
    if (space === "srgb") return typeof o.hex === "string" && !alpha ? o.hex : `color(srgb ${c}${alpha})`;
    if (/^(?:hsl|oklch|oklab)$/.test(space)) return space === "hsl" ? `hsl(${o.components[0]} ${o.components[1]}% ${o.components[2]}%${alpha})` : `${space}(${c}${alpha})`;
    return typeof o.hex === "string" ? o.hex : null;
  }
  if ("offsetX" in o || "blur" in o) return [o.inset ? "inset" : "", ...["offsetX", "offsetY", "blur", "spread", "color"].map((k) => text(o[k]) ?? "0")].filter(Boolean).join(" ");
  return null;
};
const aliased = (s: string, name: (path: string) => string) => s.replace(/\{([^{}]+)\}/g, (_, p: string) => `var(${name(p)})`);

const TYPE_NS: Record<string, string> = { color: "color", fontFamily: "font", fontWeight: "font-weight", shadow: "shadow", duration: "duration", cubicBezier: "ease" };
const GROUP_NS: [RegExp, string][] = [
  [/^colou?rs?$/i, "color"], [/^(?:fonts?|fontfamil(?:y|ies)|families)$/i, "font"], [/^(?:text|sizes?|font-?sizes?|type)$/i, "text"], [/^(?:weights?|font-?weights?)$/i, "font-weight"],
  [/^(?:spac(?:e|es|ing))$/i, "spacing"], [/^(?:radius|radii|rounded|corners?)$/i, "radius"], [/^(?:shadows?|elevation)$/i, "shadow"], [/^(?:durations?|times?|motion)$/i, "duration"],
  [/^(?:eas(?:e|ing))$/i, "ease"], [/^(?:leading|line-?heights?)$/i, "leading"], [/^(?:tracking|letter-?spacings?)$/i, "tracking"],
];
const slug = (s: string) => s.trim().replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();

/** Tokens in the W3C design tokens format, plain or with light and dark in one file. */
export function readTokens(file: SourceFile, add: Add): { name?: string; description?: string } {
  let doc: any;
  try {
    doc = JSON.parse(file.text);
  } catch (e) {
    throw new Error(`${file.path} isn't valid JSON: ${(e as Error).message}`);
  }
  if (!doc || typeof doc !== "object") throw new Error(`${file.path} has no tokens in it.`);
  // Where a token is written, for the line in the source.
  const lineOf = (key: string, value: string | null) => {
    const at = file.text.search(new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*\\{?`));
    return at < 0 || value == null ? 0 : file.text.slice(0, at).split("\n").length;
  };
  const kinds = new Map<string, string>();
  const nameOf = (path: string[], type?: string): string => {
    let ns = type ? TYPE_NS[type] : undefined;
    let rest = path;
    for (let i = 0; i < path.length; i++) {
      const hit = GROUP_NS.find(([re]) => re.test(path[i]));
      if (!hit) continue;
      if (ns && ns !== hit[1]) break;
      ns = hit[1];
      rest = [...path.slice(0, i), ...path.slice(i + 1)];
      break;
    }
    return `--${[ns ?? "x", ...rest.map(slug)].filter(Boolean).join("-")}`;
  };
  const walk = (node: any, path: string[], when: When[], type: string | undefined, weight: number, see: (path: string[], type: string | undefined, node: any, when: When[], weight: number) => void) => {
    if (!node || typeof node !== "object") return;
    const t = typeof node.$type === "string" ? node.$type : type;
    if ("$value" in node) return see(path, t, node, when, weight);
    for (const [k, v] of Object.entries(node)) {
      if (k[0] === "$") continue;
      const mode = /^(?:light|dark)$/i.test(k) && v && typeof v === "object" && !("$value" in (v as object)) ? k.toLowerCase() : null;
      walk(v, mode ? path : [...path, k], mode ? when.map((w) => ({ ...w, mode })) : when, t, mode ? weight + 1 : weight, see);
    }
  };
  const put = (tree: any, when: When[], weight: number) => {
    walk(tree, [], when, undefined, weight, (p, t) => kinds.set(p.join("."), nameOf(p, t)));
    walk(tree, [], when, undefined, weight, (p, t, node, w, n) => {
      const v = node.$value;
      const names = (s: string) => aliased(s, (x) => kinds.get(x) ?? nameOf(x.split(".")));
      if (t === "typography" && v && typeof v === "object") {
        const base = p.filter((x) => !/^(?:typography|type|text)$/i.test(x)).map(slug).join("-");
        const size = text(v.fontSize);
        if (size) add(`--text-${base}`, names(size), file.path, lineOf(p[p.length - 1], size), w, n);
        if (v.lineHeight != null) add(`--text-${base}--line-height`, names(text(v.lineHeight) ?? ""), file.path, 0, w, n);
        if (v.fontWeight != null) add(`--text-${base}--font-weight`, names(text(v.fontWeight) ?? ""), file.path, 0, w, n);
        const family = text(v.fontFamily);
        if (family && !family.startsWith("{")) add(`--font-${slug(split(family, /,/)[0].replace(/["']/g, ""))}`, family, file.path, 0, w, n);
        return;
      }
      const shown = Array.isArray(v) && t === "shadow" ? v.map(text).filter(Boolean).join(", ") : text(v);
      if (shown) add(kinds.get(p.join("."))!, names(shown), file.path, lineOf(p[p.length - 1], shown), w, n);
    });
  };
  if (doc.sets && doc.resolutionOrder) {
    // A resolver file: shared tokens, then what each theme changes.
    const sources = (x: any) => (Array.isArray(x) ? x : (x?.sources ?? [])).filter((s: any) => s && typeof s === "object" && !s.$ref);
    // What each axis starts on, said the way `:root, [data-theme="dark"]` says it.
    const start: When[] = [{}];
    const axes = Object.entries<any>(doc.modifiers ?? {});
    for (const [axis, m] of axes) {
      const d = m.default ?? Object.keys(m.contexts ?? {})[0];
      if (typeof d !== "string") continue;
      const mode = Object.keys(m.contexts ?? {}).every((c) => /(?:^|[\s-])(?:light|dark)$/i.test(c)) && /(light|dark)$/i.exec(d)?.[1].toLowerCase();
      const rest = mode ? d.replace(/[\s-]*(?:light|dark)$/i, "") : d;
      if (mode) start.push({ mode });
      if (rest) start.push({ [axis]: rest });
    }
    for (const s of Object.values<any>(doc.sets)) for (const t of sources(s)) put(t, start, 0);
    for (const [axis, m] of axes) {
      const names = Object.keys(m.contexts ?? {});
      const modes = names.every((c) => /(?:^|[\s-])(?:light|dark)$/i.test(c));
      for (const c of names) {
        const mode = /(light|dark)$/i.exec(c)?.[1].toLowerCase();
        const rest = c.replace(/[\s-]*(?:light|dark)$/i, "");
        const w: When = modes && mode ? { mode, ...(rest ? { [axis]: rest } : {}) } : { [axis]: c };
        for (const t of sources(m.contexts[c])) put(t, [w], 1);
      }
    }
  } else put(doc, [{}], 0);
  return { name: doc.$extensions?.["agent-rs"]?.name ?? doc.name, description: doc.$description };
}

/** The small part of YAML that DESIGN.md uses: names, values, and names inside names. */
function readYaml(src: string, firstLine: number) {
  const root: Loose = {};
  const stack: { by: number; at: Loose }[] = [{ by: -1, at: root }];
  src.split("\n").forEach((raw, i) => {
    const m = /^(\s*)(?:"([^"]+)"|'([^']+)'|([^\s"'#:][^:]*?))\s*:(?:\s+(.*))?$/.exec(raw.replace(/\r$/, ""));
    if (!m) return;
    const by = m[1].length;
    while (stack.length > 1 && stack[stack.length - 1].by >= by) stack.pop();
    const up = stack[stack.length - 1].at;
    const key = m[2] ?? m[3] ?? m[4];
    let v = (m[5] ?? "").trim();
    const q = /^(["'])((?:\\.|(?!\1).)*)\1/.exec(v);
    v = q ? q[2] : v.replace(/(?:^|\s)#.*$/, "").trim();
    if (v) up[key] = { v, line: firstLine + i };
    else {
      const inner: Loose = {};
      up[key] = inner;
      stack.push({ by, at: inner });
    }
  });
  return root;
}

export function readDesignMd(file: SourceFile, add: Add): { name?: string; description?: string } {
  const src = file.text.replace(/\r/g, "");
  const blocks: [string, number][] = [];
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(src);
  if (front) blocks.push([front[1], 2]);
  for (const m of src.matchAll(/^```ya?ml\n([\s\S]*?)^```/gm)) blocks.push([m[1], src.slice(0, m.index).split("\n").length + 1]);
  const about: { name?: string; description?: string } = {};
  const ns: Record<string, string> = { colors: "color", rounded: "radius", spacing: "spacing" };
  const ref = (path: string) => {
    const [g, ...rest] = path.split(".");
    return `--${ns[g] ?? g}-${rest.filter((x) => !/^(?:light|dark)$/.test(x)).map(slug).join("-")}`;
  };
  for (const [y, line] of blocks) {
    const t = readYaml(y, line);
    for (const k of ["name", "description"] as const) if (t[k] && isValue(t[k])) about[k] ??= (t[k] as LooseValue).v;
    for (const [g, space] of Object.entries(ns)) {
      const walk = (o: Loose, path: string[], when: When, n: number) => {
        for (const [k, v] of Object.entries(o)) {
          const mode = /^(?:light|dark)$/.test(k) && !isValue(v);
          if (isValue(v)) add(`--${space}-${[...path, k].map(slug).join("-")}`, aliased(v.v, ref), file.path, v.line, [when], n);
          else walk(v, mode ? path : [...path, k], mode ? { mode: k } : when, mode ? 1 : n);
        }
      };
      if (t[g] && !isValue(t[g])) walk(t[g] as Loose, [], {}, 0);
    }
    const families = new Set<string>();
    const types = (o: Loose, path: string[]) => {
      for (const [k, v] of Object.entries(o)) {
        if (isValue(v)) continue;
        const get = (p: string) => (v[p] && isValue(v[p]) ? (v[p] as LooseValue) : null);
        const size = get("fontSize");
        if (!size) {
          types(v, [...path, k]);
          continue;
        }
        const name = [...path, k].map(slug).join("-");
        add(`--text-${name}`, size.v, file.path, size.line, [{}], 0);
        for (const [p, q] of [["lineHeight", "line-height"], ["letterSpacing", "letter-spacing"], ["fontWeight", "font-weight"]]) {
          const x = get(p);
          if (x) add(`--text-${name}--${q}`, x.v, file.path, x.line, [{}], 0);
        }
        const f = get("fontFamily");
        if (f && !families.has(f.v)) {
          families.add(f.v);
          add(`--font-${slug(split(f.v, /,/)[0].replace(/["']/g, ""))}`, f.v, file.path, f.line, [{}], 0);
        }
      }
    };
    if (t.typography && !isValue(t.typography)) types(t.typography, []);
  }
  return about;
}

// ---- What the screens use ----

const bump = (o: Record<string, number>, k: string, n = 1) => (o[k] = (o[k] ?? 0) + n);
const COLOR_USE: Record<string, keyof Uses> = { text: "text", bg: "bg", border: "line", ring: "line", outline: "line", divide: "line", fill: "text", stroke: "text", from: "bg", to: "bg", via: "bg", placeholder: "text", caret: "text" };
const TEXT_WORDS = /^(?:left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|xs|sm|base|lg|[2-9]?xl)$/;
export const TEXT_SIZES = /^(?:xs|sm|base|lg|[2-9]?xl)$/;

/** `bg-accent/20` → the variable, or the written value, and how much of it shows. */
export function colorOf(name: string, known: (v: string) => boolean): { key: string; alpha: number } | null {
  let [n, a] = split(name, /\//);
  const alpha = a ? (a[0] === "[" ? parseFloat(a.slice(1)) : parseFloat(a) / 100) : 1;
  const own = /^\[(?:color:)?(.+)\]$/.exec(n) ?? /^\((?:color:)?(--.+)\)$/.exec(n);
  if (own) {
    n = own[1].replace(/_/g, " ");
    const v = /^(?:var\()?(--[\w-]+)\)?$/.exec(n);
    if (v) return known(v[1]) ? { key: v[1], alpha } : null;
    return parseColor(n) ? { key: n.toLowerCase(), alpha } : null;
  }
  return known(`--color-${n}`) ? { key: `--color-${n}`, alpha } : null;
}

const px = (v: string): number | null => {
  const m = /^(-?[\d.]+)(px|rem|em)?$/.exec(v.trim());
  return m ? +m[1] * (m[2] === "px" ? 1 : m[2] ? 16 : +m[1] === 0 ? 1 : NaN) : null;
};
/** A length in pixels, through `calc()` with plain numbers. */
export function toPx(v: string): number | null {
  const s = v.trim();
  const plain = px(s);
  if (plain != null) return Number.isFinite(plain) ? plain : null;
  const m = /^calc\(\s*([\d.]+(?:px|rem|em)?)\s*([-+*/])\s*([\d.]+(?:px|rem|em)?)\s*\)$/.exec(s);
  if (!m) return null;
  const num = (t: string) => (/[a-z]/.test(t) ? px(t)! : +t);
  const [a, b] = [num(m[1]), num(m[3])];
  return m[2] === "+" ? a + b : m[2] === "-" ? a - b : m[2] === "*" ? a * b : a / b;
}

const STATE = /^(?:[\w-]+(?:\[[^\]]*\])?(?:\/[\w-]+)?|\[[^\]]*\]):/;

function countClasses(list: string, raw: Raw, known: (v: string) => boolean) {
  let fg: string | null = null;
  let bg: string | null = null;
  for (const whole of list.split(/\s+/)) {
    let c = whole;
    let states = 0;
    while (STATE.test(c)) {
      c = c.replace(STATE, "");
      states++;
    }
    c = c.replace(/^!|!$/g, "").replace(/^-/, "");
    const at = c.indexOf("-");
    const [head, tail] = at < 0 ? [c, ""] : [c.slice(0, at), c.slice(at + 1)];
    if (COLOR_USE[head] && tail) {
      const word = tail.replace(/^[xytrblse]-/, "");
      // `text-base` is a size in Tailwind, unless the project has a colour called base.
      const hit = head === "text" && TEXT_WORDS.test(tail) && !known(`--color-${tail}`) ? null : colorOf(head === "border" || head === "divide" ? word : tail, known);
      if (hit) {
        const u = (raw.uses[hit.key] ??= { text: 0, bg: 0, line: 0 });
        u[COLOR_USE[head]]++;
        if (!states && head === "text") fg = hit.key;
        if (!states && head === "bg" && hit.alpha === 1) bg = hit.key;
        if (!states && head === "bg" && hit.alpha < 1) bg = `${hit.key}/${Math.round(hit.alpha * 100)}`;
        continue;
      }
    }
    if (head === "text") {
      const own = /^\[(?:length:)?([\d.]+(?:px|rem))\]$/.exec(tail);
      if (own) bump(raw.sizes, own[1]);
      else if (TEXT_SIZES.test(tail) || known(`--text-${tail}`)) bump(raw.sizes, tail);
    } else if (head === "font") {
      const w = { thin: 100, extralight: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }[tail];
      if (w) bump(raw.weights, String(w));
    } else if (/^(?:p[xytrblse]?|m[xytrblse]?|gap|space)$/.test(head)) {
      const v = tail.replace(/^[xy]-/, "");
      const own = /^\[([\d.]+(?:px|rem))\]$/.exec(v);
      const n = own ? toPx(own[1]) : /^[\d.]+$/.test(v) ? +v * 4 : v === "px" ? 1 : null;
      if (n) bump(raw.spaces, String(n));
    } else if (head === "rounded") {
      const v = tail.replace(/^(?:[trblse]|[tb][lr]|[se][se])(?:-|$)/, "") || "DEFAULT";
      const own = /^\[(.+)\]$/.exec(v);
      if (v !== "none") bump(raw.radii, own ? own[1] : v);
    } else if (head === "shadow") {
      if (tail !== "none" && !/^\[/.test(tail)) bump(raw.shadows, tail || "DEFAULT");
    }
  }
  if (fg && bg) addPair(raw, fg, bg);
}
function addPair(raw: Raw, text: string, bg: string) {
  const was = raw.pairs.find((p) => p.text === text && p.bg === bg);
  if (was) was.uses++;
  else raw.pairs.push({ text, bg, uses: 1 });
}

/** Words in quotes that read like classes. */
const QUOTED = /"([^"\n]{2,600})"|'([^'\n]{2,600})'|`([^`]{2,1500})`/g;
const CLASSY = /(?:^|\s)(?:[\w-]+:)*(?:text|bg|border|rounded|p[xytrbl]?|m[xytrbl]?|gap|font|flex|grid|inline|h|w|size|shadow|space|items|leading|ring)(?:-|\s|$)/;

/** What a stylesheet's own rules say colours are for. */
function countRules(rules: Rule[], raw: Raw) {
  const key = (v: string): string | null => {
    const m = /^var\((--[\w-]+)/.exec(v);
    if (m) return m[1];
    return /^[#a-z]/i.test(v) && parseColor(v) && v !== "transparent" ? v.toLowerCase() : null;
  };
  for (const r of rules) {
    if (scopeOf(r.selector, r.at) && r.decls.some((d) => d.prop.startsWith("--"))) continue;
    if (r.at.some((a) => /^@(?:font-face|keyframes|theme|property)/.test(a))) continue;
    let fg: string | null = null;
    let bg: string | null = null;
    for (const { prop, value } of r.decls) {
      const use: keyof Uses | null = prop === "color" || prop === "fill" ? "text" : /^background(?:-color)?$/.test(prop) ? "bg" : /^(?:border|outline)(?:-\w+)*$/.test(prop) && !/radius|width|style|offset/.test(prop) ? "line" : null;
      if (use) {
        const k = split(value, /\s/).map(key).find(Boolean);
        if (!k) continue;
        (raw.uses[k] ??= { text: 0, bg: 0, line: 0 })[use]++;
        if (use === "text") fg = k;
        if (use === "bg") bg = k;
      } else if (prop === "font-size") {
        // An `em` follows whatever is around it, so it isn't a size of its own.
        if (toPx(value) && !/[\d.]em$/.test(value)) bump(raw.sizes, value);
      } else if (prop === "font-weight") {
        const w = value === "bold" ? "700" : value === "normal" ? "400" : value;
        if (/^\d00$/.test(w)) bump(raw.weights, w);
      } else if (/^(?:padding|margin|gap|row-gap|column-gap)/.test(prop)) {
        for (const v of split(value, /\s/)) {
          const n = toPx(v);
          if (n && n > 0) bump(raw.spaces, String(n));
        }
      } else if (/radius$/.test(prop)) {
        if (toPx(value)) bump(raw.radii, value);
      } else if (prop === "box-shadow" && value !== "none" && !/var\(/.test(value)) bump(raw.shadows, value);
    }
    if (fg && bg) addPair(raw, fg, bg);
  }
}

// ---- Components ----

const PART = /(?:button|btn|input|field|badge|pill|chip|tag|card|alert|toggle|switch|tab|link|callout|banner|avatar|select|textarea)$/i;
const tagFor = (name: string, near: string): Part["tag"] => (/input|field|select|textarea/i.test(name) ? "input" : /button|btn|tab|toggle|chip|link/i.test(name) || near === "button" || near === "a" ? "button" : /badge|pill|tag/i.test(name) || near === "span" ? "text" : "box");
const title = (s: string) => s.replace(/^\.+/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const strings = (s: string) => [...s.matchAll(QUOTED)].map((m) => m[1] ?? m[2] ?? m[3]);

/** Variants kept as a map from a name to classes, the way most React code does, and `cva()`. */
export function readParts(file: SourceFile): Part[] {
  const src = file.text;
  const out: Part[] = [];
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;

  for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*(?:cva|tv)\(\s*/g)) {
    const at = m.index! + m[0].length;
    const body = src.slice(at, at + 9000);
    const isTv = body[0] === "{";
    const open = isTv ? 0 : body.indexOf("{");
    if (open < 0) continue;
    const [spec] = readObject(src, at + open);
    const base = isTv ? (spec.base && isValue(spec.base) ? spec.base.v : "") : strings(body.slice(0, open)).join(" ");
    const groups = spec.variants && !isValue(spec.variants) ? Object.entries(spec.variants) : [];
    const main = groups.find(([k]) => /variant|tone|intent|color|kind|type|appearance/i.test(k)) ?? groups[0];
    const pick = (g: [string, Loose | LooseValue] | undefined, k: string) => (g && !isValue(g[1]) && g[1][k] && isValue(g[1][k]) ? (g[1][k] as LooseValue).v : "");
    const defaults = spec.defaultVariants && !isValue(spec.defaultVariants) ? spec.defaultVariants : {};
    const rest = groups.filter((g) => g !== main).map((g) => pick(g, defaults[g[0]] && isValue(defaults[g[0]]) ? (defaults[g[0]] as LooseValue).v : "default"));
    const name = title(m[1].replace(/(?:Variants?|Styles?|Classes?)$/i, "") || m[1]);
    const names = main && !isValue(main[1]) ? Object.keys(main[1]) : [];
    out.push({
      name,
      tag: tagFor(name, ""),
      file: file.path,
      line: lineAt(m.index!),
      variants: (names.length ? names : ["default"]).map((k) => ({ name: title(k), classes: [base, pick(main, k), ...rest].join(" ").replace(/\s+/g, " ").trim() })),
    });
  }

  for (const m of src.matchAll(/(?:const|let)\s+(\w+)(?:\s*:\s*[^=\n]+)?\s*=\s*\{/g)) {
    const [map, end] = readObject(src, m.index! + m[0].length - 1);
    const entries = Object.entries(map).filter((e): e is [string, LooseValue] => isValue(e[1]) && CLASSY.test(e[1].v));
    if (entries.length < 2 || entries.length < Object.keys(map).length) continue;
    // The element that uses the map, and the classes around it that every variant has.
    const used = src.slice(end).search(new RegExp(`\\$\\{\\s*${m[1]}\\s*[[}]`));
    if (used < 0) continue;
    const at = end + used;
    const open = src.lastIndexOf("`", at);
    const close = src.indexOf("`", at + src.slice(at).indexOf("}"));
    const tag = /<(\w+)(?![\s\S]*<\w)/.exec(src.slice(Math.max(0, open - 500), open))?.[1] ?? "";
    const comp = [...src.slice(0, at).matchAll(/function\s+([A-Z]\w*)|const\s+([A-Z]\w*)\s*=/g)].pop();
    const name = comp?.[1] ?? comp?.[2] ?? title(m[1]);
    if (!PART.test(name) && !/^(?:button|a|input)$/.test(tag)) continue;
    const around = src.slice(open + 1, close).replace(/\$\{([^{}]*)\}/g, (_, e: string) => (e.includes("?") ? ` ${strings(e.split(/:(?=[^:]*$)/)[1] ?? "").join(" ")} ` : " "));
    out.push({
      name: title(name),
      tag: tagFor(name, tag),
      file: file.path,
      line: lineAt(m.index!),
      variants: entries.map(([k, v]) => ({ name: title(k), classes: `${around} ${v.v}`.replace(/\s+/g, " ").trim() })),
    });
  }

  // One look only: `const inputClass = "…"`, or a small component around one element.
  const have = new Set(out.map((p) => p.name.toLowerCase()));
  for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*(["'`])([^"'`]{20,900})\2/g)) {
    const name = title(m[1].replace(/(?:Class(?:es|Name)?|Styles?|Cls)$/i, ""));
    if (!PART.test(name) || !CLASSY.test(m[3]) || have.has(name.toLowerCase())) continue;
    have.add(name.toLowerCase());
    out.push({ name, tag: tagFor(name, ""), file: file.path, line: lineAt(m.index!), variants: [{ name: "Default", classes: m[3].replace(/\$\{[^}]*\}/g, " ").replace(/\s+/g, " ") }] });
  }
  for (const m of src.matchAll(/export\s+(?:default\s+)?(?:function\s+([A-Z]\w*)|const\s+([A-Z]\w*)\s*=)/g)) {
    const name = title(m[1] ?? m[2]);
    if (!PART.test(name) || have.has(name.toLowerCase())) continue;
    const next = src.slice(m.index! + 10).search(/\nexport\s/);
    const body = src.slice(m.index!, next < 0 ? m.index! + 4000 : m.index! + 10 + next);
    const el = /<(button|input|textarea|select|a|span|div)\b[^>]*?className=(?:"([^"]+)"|\{\s*(?:cn\(|clsx\()?\s*(["'`])([^"'`]+)\3)/.exec(body);
    const classes = (el?.[2] ?? el?.[4] ?? "").replace(/\$\{[^}]*\}/g, " ").trim();
    if (!el || classes.split(/\s+/).length < 4 || !/(?:^|\s)(?:bg|border|rounded|text)-?/.test(classes)) continue;
    have.add(name.toLowerCase());
    out.push({ name, tag: tagFor(name, el[1]), file: file.path, line: lineAt(m.index!), variants: [{ name: "Default", classes }] });
  }
  return out;
}

const KIT = /(?:^|[/\\])(?:ui|primitives|atoms|kit|design-system)(?:[/\\]|\.\w+$)/i;
const CSS_PART = /^(\.(?:btn|button|input|field|card|badge|pill|chip|tag|alert|tab|callout)|button|input|textarea)((?:[-_]{1,2}[a-z][\w-]*|\.[a-z][\w-]*)?)((?::[\w-]+(?:\([^)]*\))?|\[disabled\])*)$/;

function cssParts(rules: Rule[], file: string, raw: Raw) {
  const all = new Map<string, Part & { by: Map<string, Variant> }>();
  for (const r of rules) {
    if (r.at.some((a) => !/^@layer/.test(a))) continue;
    for (const s of split(r.selector, /,/)) {
      const m = CSS_PART.exec(s);
      if (!m) continue;
      const look = Object.fromEntries(r.decls.filter((d) => !d.prop.startsWith("--") && d.prop !== "@").map((d) => [d.prop, d.value]));
      if (!Object.keys(look).length) continue;
      const root = m[1].replace(".", "").replace("btn", "button");
      let p = all.get(root);
      if (!p) all.set(root, (p = { name: title(root), tag: tagFor(root, root), file, line: r.decls[0].line, variants: [], by: new Map() }));
      const v = m[2].replace(/^[-_.]+/, "") || "default";
      let one = p.by.get(v);
      if (!one) p.by.set(v, (one = { name: title(v), css: {} }));
      const state: State = /disabled/.test(m[3]) ? "disabled" : /hover/.test(m[3]) ? "hover" : /focus/.test(m[3]) ? "focus" : /active/.test(m[3]) ? "active" : "base";
      if (m[3] && state === "base") continue;
      one.css![state] = { ...one.css![state], ...look };
    }
  }
  for (const p of all.values()) {
    const base = p.by.get("default");
    const list = [...p.by.values()];
    if (!list.some((v) => v.css!.base && Object.keys(v.css!.base).length > 1)) continue;
    p.variants = list.map((v) => ({
      name: v.name,
      css: v === base ? v.css : (Object.fromEntries((["base", "hover", "focus", "active", "disabled"] as State[]).map((s) => [s, { ...base?.css![s], ...v.css![s] }])) as Variant["css"]),
    }));
    const { by: _, ...plain } = p;
    raw.parts.push(plain);
  }
}

// ---- All of it ----

const isStyle = (p: string) => /\.(?:css|scss|sass|less|pcss)$/i.test(p);
const isScreen = (p: string) => /\.(?:tsx|jsx|html?|vue|svelte|astro|mdx)$/i.test(p);
const isTokens = (p: string) => /\.(?:tokens|resolver)(?:\.json)?$|(?:^|[/\\])(?:design-)?tokens\.json$/i.test(p);

/** Fits a variable to the name Tailwind would give it, so classes find it. */
function reader(known: Set<string>) {
  return (v: string) => known.has(v);
}

/**
 * The design system in these files. `tailwind` is Tailwind's own theme, for
 * the classes a project uses without writing them down anywhere itself.
 */
export function readSystem(files: SourceFile[], name: string, from: string, tailwind = ""): Raw {
  const raw: Raw = { name, from, decls: [], themes: [], uses: {}, pairs: [], sizes: {}, weights: {}, spaces: {}, radii: {}, shadows: {}, parts: [], faces: [], files: [] };
  const ids = new Set<string>();
  const add: Add = (n, value, file, line, when, weight) => {
    if (!value || value.length > 600) return;
    let id = `${file}:${line}:${n}`;
    for (let i = 2; ids.has(id); i++) id = `${file}:${line}:${n}#${i}`;
    ids.add(id);
    raw.decls.push({ id, name: n, value, file, line, when, weight });
  };

  const sheets: { path: string; rules: Rule[] }[] = [];
  for (const f of files) {
    const before = raw.decls.length;
    if (isTokens(f.path)) {
      const about = readTokens(f, add);
      if (files.length === 1 && about.name) raw.name = about.name;
    } else if (/(?:^|[/\\])DESIGN\.md$/i.test(f.path)) {
      const about = readDesignMd(f, add);
      if (files.length === 1 && about.name) raw.name = about.name;
    } else if (isStyle(f.path)) sheets.push({ path: f.path, rules: parseCss(f.text) });
    else if (/tailwind\.config\.\w+$/.test(f.path)) readConfig(f, add);
    else if (/\.html?$|\.vue$|\.svelte$|\.astro$/i.test(f.path))
      for (const m of f.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
        const skip = f.text.slice(0, m.index! + m[0].indexOf(">") + 1).split("\n").length - 1;
        sheets.push({ path: f.path, rules: parseCss("\n".repeat(skip) + m[1]) });
      }
    if (raw.decls.length > before) raw.files.push(f.path);
  }

  // Stylesheets often answer to a token file or a DESIGN.md that says the
  // same thing: the stylesheet is what the screens use, so it goes last and wins.
  // `font: 600 17px/1.5 Georgia, serif` says a size and a family in one.
  for (const { rules } of sheets)
    for (const rule of rules)
      for (const d of [...rule.decls]) {
        const m = d.prop === "font" && /(?:^|\s)([\d.]+(?:px|rem|em|pt))(?:\s*\/\s*[\w.%]+)?\s+(\S.*)$/.exec(d.value);
        if (m) rule.decls.push({ ...d, prop: "font-size", value: m[1] }, { ...d, prop: "font-family", value: m[2] });
      }

  for (const { path, rules } of sheets) {
    const before = raw.decls.length;
    for (const r of rules) {
      const scope = scopeOf(r.selector, r.at);
      for (const d of r.decls) {
        if (d.prop.startsWith("--") && d.prop !== "--*" && !d.prop.endsWith("-*")) {
          if (!scope || d.value === "initial") continue;
          // A plain light-dark() is two themes in one line.
          const both = /^light-dark\((.*)\)$/.exec(d.value);
          const halves = both && split(both[1], /,/);
          if (halves?.length === 2) {
            for (const [i, mode] of ["light", "dark"].entries()) add(d.prop, halves[i], path, d.line, scope.when.map((w) => ({ ...w, mode })), scope.weight);
          } else add(d.prop, d.value, path, d.line, scope.when, scope.weight);
        } else if (d.prop[0] === "$" && !r.selector && !r.at.length) add(`--${d.prop.slice(1)}`, d.value.replace(/\$([\w-]+)/g, "var(--$1)"), path, d.line, [{}], 0);
        else if (d.prop === "@" && !r.selector) {
          const m = /^@import\s+(?:url\()?["']([^"']+)["']/.exec(d.value);
          const pkg = m && /@fontsource(?:-variable)?\/([\w-]+)(?:\/(\d00))?/.exec(m[1]);
          if (pkg) raw.faces.push({ family: `${title(pkg[1]).replace(/ ./g, (c) => c.toUpperCase())}${m![1].includes("-variable") ? " Variable" : ""}`, weight: +(pkg[2] ?? 400), file: path, src: m![1] });
        }
      }
      if (r.at.some((a) => a.startsWith("@font-face"))) {
        const get = (p: string) => r.decls.find((d) => d.prop === p)?.value ?? "";
        const src = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(get("src"))?.[1];
        if (src && get("font-family") && !src.startsWith("data:")) raw.faces.push({ family: get("font-family").replace(/["']/g, ""), weight: parseInt(get("font-weight")) || 400, file: path, src });
      }
    }
    if (raw.decls.length > before) raw.files.push(path);
  }

  const own = new Set(raw.decls.map((d) => d.name));
  // Only what the classes ask for comes in from Tailwind itself.
  const stock = new Map<string, string>();
  for (const r of parseCss(tailwind)) for (const d of r.decls) if (d.prop.startsWith("--")) stock.set(d.prop, d.value);
  const known = new Set([...own, ...stock.keys()]);

  for (const f of files) {
    if (!isScreen(f.path) && !/\.[jt]s$/.test(f.path)) continue;
    for (const m of f.text.matchAll(QUOTED)) {
      const list = m[1] ?? m[2] ?? m[3];
      if (CLASSY.test(list)) countClasses(m[3] ? list.replace(/\$\{[^}]*\}/g, " ") : list, raw, reader(known));
    }
    if (/\.(?:tsx|jsx|ts|js)$/.test(f.path)) raw.parts.push(...readParts(f));
  }
  for (const { path, rules } of sheets) {
    countRules(rules, raw);
    cssParts(rules, path, raw);
  }

  // Nothing said what the colours are: the ones the screens use are the system.
  const colors = raw.decls.filter((d) => parseColor(d.value));
  const literal = Object.entries(raw.uses).filter(([k]) => !k.startsWith("--") || (!own.has(k) && stock.has(k)));
  if (colors.length < 3 && literal.length) {
    raw.counted = true;
    for (const [k, u] of literal.sort((a, b) => total(b[1]) - total(a[1])).slice(0, 24)) if (k.startsWith("--")) add(k, stock.get(k)!, "Tailwind", 0, [{}], 0);
      else {
        // Nobody named it, so it's called what it looks like.
        const w = colorWord(parseColor(k)!).replace(/\W+/g, "-");
        let n = `--color-${w}`;
        for (let i = 2; raw.decls.some((d) => d.name === n); i++) n = `--color-${w}-${i}`;
        add(n, k, "", 0, [{}], 0);
        raw.uses[n] = u;
        for (const p of raw.pairs) {
          if (p.text === k) p.text = n;
          if (p.bg === k) p.bg = n;
        }
      }
  }
  // Fonts that are only named where they're used.
  if (!raw.decls.some((d) => /^--(?:font|ff|family)|font-family|-font$/.test(d.name)))
    for (const { path, rules } of sheets)
      for (const r of rules)
        for (const d of r.decls) {
          if (d.prop !== "font-family" || /^(?:inherit|var\()/.test(d.value) || r.at.some((a) => a.startsWith("@font-face"))) continue;
          const n = `--font-${/mono/i.test(d.value) ? "mono" : /\bh[1-6]\b|title|heading/.test(r.selector) ? "heading" : "body"}`;
          if (!raw.decls.some((x) => x.name === n)) add(n, d.value, path, d.line, [{}], 0);
        }
  // Sizes, corners and shadows used by a Tailwind name the project never set.
  for (const [k, n] of Object.entries(raw.sizes)) if (n && TEXT_SIZES.test(k) && !own.has(`--text-${k}`) && !own.has(`--color-${k}`) && stock.has(`--text-${k}`)) add(`--text-${k}`, stock.get(`--text-${k}`)!, "Tailwind", 0, [{}], 0);
  for (const [ns, set] of [["radius", raw.radii], ["shadow", raw.shadows]] as const)
    for (const k of Object.keys(set)) {
      const n = k === "DEFAULT" ? `--${ns}` : `--${ns}-${k}`;
      if (!own.has(n) && stock.has(n)) add(n, stock.get(n)!, "Tailwind", 0, [{}], 0);
    }

  // A font package's name says nothing about capitals; the stylesheet that asks for it does.
  const families = raw.decls.filter((d) => /font|family/.test(d.name)).flatMap((d) => split(d.value, /,/).map((f) => f.trim().replace(/["']/g, "")));
  for (const f of raw.faces) f.family = families.find((x) => x.toLowerCase() === f.family.toLowerCase()) ?? f.family;

  // A project with its own kit of parts: those, and not every card on every screen.
  const kit = raw.parts.filter((p) => KIT.test(p.file));
  raw.parts = (kit.length ? kit : raw.parts)
    .filter((p, i, a) => a.findIndex((q) => q.name === p.name) === i)
    .sort((a, b) => b.variants.length - a.variants.length)
    .slice(0, 16);
  raw.themes = themesOf(raw.decls);
  return raw;
}
const total = (u: Uses) => u.text + u.bg + u.line;

const word = (s: string) => title(s);

/** Every theme the values speak of: each palette in dark and in light, the usual one first. */
export function themesOf(decls: Decl[]): Theme[] {
  const axes = new Map<string, string[]>();
  const first: When = {};
  for (const d of decls) {
    const plain = d.when.some((w) => !Object.keys(w).length);
    for (const w of d.when)
      for (const [k, v] of Object.entries(w)) {
        const all = axes.get(k) ?? axes.set(k, []).get(k)!;
        if (!all.includes(v)) all.push(v);
        // `:root, [data-theme="dark"]` says that dark is what you get without asking.
        if (plain && Object.keys(w).length === 1) first[k] ??= v;
      }
  }
  if (!axes.size) {
    const only: Theme = { id: "", name: "", at: {}, mode: "light" };
    only.mode = modeOf(decls, only);
    only.name = only.mode === "dark" ? "Dark" : "Light";
    return [only];
  }
  const modes = axes.get("mode");
  if (modes && modes.length === 1) first.mode ??= modes[0] === "dark" ? "light" : "dark";
  for (const [k, all] of axes) {
    if (!first[k] && k !== "mode") first[k] = "";
    if (first[k] != null && !all.includes(first[k])) all.unshift(first[k]);
    if (k === "mode") all.sort((a, b) => (a === (first.mode ?? all[0]) ? -1 : b === (first.mode ?? all[0]) ? 1 : 0));
    else all.sort((a, b) => (a === first[k] ? -1 : b === first[k] ? 1 : 0));
  }
  let list: When[] = [{}];
  // The mode turns fastest, so a palette's dark and light sit together.
  for (const [k, all] of [...axes].sort(([a], [b]) => (a === "mode" ? 1 : b === "mode" ? -1 : 0))) list = list.flatMap((w) => all.map((v) => ({ ...w, [k]: v })));
  return list.slice(0, 32).map((at) => {
    const rest = Object.entries(at).filter(([k]) => k !== "mode");
    const label = rest.map(([, v]) => word(v || "Default")).join(" ");
    const t: Theme = { id: Object.values(at).join("/"), name: [label, at.mode && (label ? at.mode : word(at.mode))].filter(Boolean).join(" "), at, mode: at.mode === "dark" || at.mode === "light" ? at.mode : "light" };
    if (!at.mode) t.mode = modeOf(decls, t);
    return t;
  });
}

/** Dark or light, when nothing says: the darkness of what everything sits on. */
function modeOf(decls: Decl[], t: Theme): Theme["mode"] {
  const vars = varsFor(decls, t);
  for (const n of ["background", "bg", "base", "canvas", "surface", "body", "page"])
    for (const p of ["--", "--color-", "--c-"]) {
      const c = vars.get(p + n) && parseColor(expand(vars.get(p + n)!.value, vars));
      if (c) return c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 0.4 ? "dark" : "light";
    }
  return "light";
}

export type Vars = Map<string, { value: string; decl: Decl }>;

/** The variables as a page in this theme has them. The more exact rule wins, then the later one. */
export function varsFor(decls: Decl[], t: Theme, edits: Record<string, string> = {}): Vars {
  const out: Vars = new Map();
  const won = new Map<string, number>();
  for (const d of decls) {
    if (!d.when.some((w) => Object.entries(w).every(([k, v]) => t.at[k] === v))) continue;
    if ((won.get(d.name) ?? -1) > d.weight) continue;
    won.set(d.name, d.weight);
    out.set(d.name, { value: edits[d.id] ?? d.value, decl: d });
  }
  return out;
}

/** A value with its variables filled in, or with the ones nobody set left as they are. */
export function expand(value: string, vars: Vars, seen: string[] = []): string {
  if (!value.includes("var(") || seen.length > 12) return value;
  let out = "";
  for (let i = 0; i < value.length; ) {
    const at = value.indexOf("var(", i);
    if (at < 0) return out + value.slice(i);
    out += value.slice(i, at);
    let depth = 0;
    let end = at + 3;
    do {
      if (value[end] === "(") depth++;
      else if (value[end] === ")") depth--;
      end++;
    } while (depth && end < value.length);
    const inside = value.slice(at + 4, end - 1);
    const comma = inside.indexOf(",");
    const name = (comma < 0 ? inside : inside.slice(0, comma)).trim();
    const hit = seen.includes(name) ? null : vars.get(name);
    out += hit ? expand(hit.value, vars, [...seen, name]) : comma >= 0 ? expand(inside.slice(comma + 1).trim(), vars, [...seen, name]) : value.slice(at, end);
    i = end;
  }
  return out;
}

/** The colours of a picture, the most common first, with how much of it each covers. */
export function readPixels(data: Uint8ClampedArray): { color: Rgb; share: number }[] {
  const bins = new Map<number, [number, number, number, number]>();
  let seen = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    seen++;
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0] += data[i];
    b[1] += data[i + 1];
    b[2] += data[i + 2];
    b[3]++;
    bins.set(k, b);
  }
  const all = [...bins.values()].sort((a, b) => b[3] - a[3]).map(([r, g, b, n]) => ({ color: [r / n / 255, g / n / 255, b / n / 255, 1] as Rgb, n }));
  const out: { color: Rgb; n: number }[] = [];
  for (const c of all) {
    // Colours that only differ by a picture's own noise are one.
    const near = out.find((o) => Math.hypot(o.color[0] - c.color[0], o.color[1] - c.color[1], o.color[2] - c.color[2]) < 0.11);
    if (near) near.n += c.n;
    else if (out.length < 40) out.push({ ...c });
  }
  return out
    .sort((a, b) => b.n - a.n)
    .filter((c) => c.n > seen * 0.0015)
    .slice(0, 16)
    .map((c) => ({ color: c.color, share: c.n / (seen || 1) }));
}

/** A palette out of a picture. What each colour is for is worked out from how much of the picture it covers. */
export function readPicture(data: Uint8ClampedArray, name: string): Raw {
  const got = readPixels(data);
  if (!got.length) throw new Error("There are no colors to read in that picture.");
  const light = (c: Rgb) => luminance(c);
  const back = got[0].color;
  const mode = light(back) < 0.18 ? "dark" : "light";
  const plain = got.slice(1).filter((c) => toLch(c.color)[1] <= 0.09);
  const text = [...plain].sort((a, b) => contrast(b.color, back) - contrast(a.color, back)).find((c) => contrast(c.color, back) >= 4.5);
  const raw: Raw = { name, from: "a picture", decls: [], themes: [{ id: "", name: mode === "dark" ? "Dark" : "Light", at: {}, mode }], uses: {}, pairs: [], sizes: {}, weights: {}, spaces: {}, radii: {}, shadows: {}, parts: [], faces: [], files: [], counted: true };
  for (const c of got) {
    const w = colorWord(c.color).replace(/\W+/g, "-");
    let n = `--color-${w}`;
    for (let i = 2; raw.decls.some((d) => d.name === n); i++) n = `--color-${w}-${i}`;
    raw.decls.push({ id: n, name: n, value: toHex(c.color), file: "", line: 0, when: [{}], weight: 0 });
    const far = contrast(c.color, back);
    const uses = Math.max(1, Math.round(c.share * 1000));
    raw.uses[n] = c === text || far >= 4.5 ? { text: uses, bg: 0, line: 0 } : far > 1.6 ? { text: 0, bg: 0, line: uses } : { text: 0, bg: uses, line: 0 };
    // A lively color would be a heading or a link, so say whether it can be.
    if (toLch(c.color)[1] > 0.09 && c !== got[0]) raw.pairs.push({ text: n, bg: raw.decls[0].name, uses: 1 });
  }
  return raw;
}
