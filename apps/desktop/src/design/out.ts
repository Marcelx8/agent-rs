// A design system on its way out: as files other tools read, as a few lines a
// session can follow, and as a note that asks for a change in the project.
import { parseColor, split, toHex, type Rgb } from "./color.ts";
import { toPx, type Raw, type Theme } from "./read.ts";
import { levelOf, look, type Color, type Edits, type Group, type Kind, type Token, type View } from "./view.ts";

export type Format = "tokens" | "all" | "css" | "tailwind" | "design";
export const FORMATS: { id: Format; label: string; hint: string; file: (name: string) => string }[] = [
  { id: "tokens", label: "Design tokens, this theme", hint: "The W3C format that Figma, Style Dictionary and others read", file: (n) => `${n}.tokens.json` },
  { id: "all", label: "Design tokens, every theme", hint: "The same format, with one set of changes for each theme", file: (n) => `${n}.resolver.json` },
  { id: "css", label: "CSS variables", hint: "For any website, every theme in one file", file: (n) => `${n}.css` },
  { id: "tailwind", label: "Tailwind 4 theme", hint: "Classes like bg-accent and rounded-md from these values", file: (n) => `${n}.theme.css` },
  { id: "design", label: "DESIGN.md", hint: "For coding agents to follow, in this theme and its dark or light twin", file: () => "DESIGN.md" },
];

const NS: Record<Kind, string> = { color: "color", font: "font", size: "text", weight: "font-weight", leading: "leading", tracking: "tracking", space: "spacing", radius: "radius", shadow: "shadow", time: "duration", ease: "ease" };
export const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "design-system";
const cssName = (t: Token) => (t.key === "default" ? `--${NS[t.kind]}` : `--${NS[t.kind]}-${t.key.replace(/[^\w-]/g, "-")}`);
const shown = (t: Token) => (t.kind === "color" ? (t as Color).hex : t.value);
/** The project's own values. What only came with Tailwind isn't its design. */
const own = (v: View): Token[] => [...v.colors, ...v.fonts, ...v.sizes, ...v.spaceTokens, ...v.radii, ...v.shadows, ...v.motion].filter((t) => t.decl.line > 0 || t.decl.file !== "Tailwind");

// ---- CSS and Tailwind ----

function lines(v: View): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of own(v)) {
    out.set(cssName(t), shown(t));
    if (t.kind !== "size") continue;
    const s = t as View["sizes"][number];
    if (s.leading) out.set(`${cssName(t)}--line-height`, s.leading);
    if (s.tracking) out.set(`${cssName(t)}--letter-spacing`, s.tracking);
    if (s.weight) out.set(`${cssName(t)}--font-weight`, s.weight);
  }
  return out;
}
/** What picks a theme. The first theme's own choices are what you get without asking, so they aren't named. */
const askedOf = (t: Theme, first: Theme) => Object.fromEntries(Object.entries(t.at).filter(([k, v]) => v && v !== first.at[k]));
const pickerOf = (at: Theme["at"]) =>
  Object.entries(at)
    .map(([k, v]) => (k === "mode" ? `[data-theme="${v}"]` : `[data-${k === "theme" ? "palette" : k}="${v}"]`))
    .join("");

function sheet(raw: Raw, edits: Edits, tailwind: boolean): string {
  const block = (head: string, l: Iterable<[string, string]>) => `${head} {\n${[...l].map(([k, x]) => `  ${k}: ${x};`).join("\n")}\n}\n`;
  const [first, ...rest] = raw.themes;
  const base = lines(look(raw, first, edits));
  const out = [tailwind ? `@import "tailwindcss";\n` : `/* ${raw.name.replace(/\*\//g, "")} */\n`, block(tailwind ? "@theme" : ":root", base)];
  // Each theme says only what's different from the blocks that already count for it.
  const done: { at: Theme["at"]; diff: Map<string, string> }[] = [];
  for (const t of rest) {
    const at = askedOf(t, first);
    const now = new Map(base);
    for (const d of done) if (Object.entries(d.at).every(([k, v]) => at[k] === v)) for (const [k, x] of d.diff) now.set(k, x);
    const diff = new Map([...lines(look(raw, t, edits))].filter(([k, x]) => now.get(k) !== x));
    done.push({ at, diff });
    if (diff.size) out.push(block(pickerOf(at) || ":root", diff));
  }
  return out.join("\n");
}

// ---- The W3C design tokens format, 2025.10 ----

const GROUPS: Record<Kind, string> = { color: "color", font: "font", size: "text", weight: "weight", leading: "leading", tracking: "tracking", space: "spacing", radius: "radius", shadow: "shadow", time: "duration", ease: "ease" };
const round = (n: number, by = 4) => +n.toFixed(by);

function dimension(v: string): object | null {
  const m = /^(-?[\d.]+)(px|rem)$/.exec(v.trim());
  if (m) return { value: +m[1], unit: m[2] };
  if (v.trim() === "0") return { value: 0, unit: "px" };
  const px = toPx(v);
  return px == null || /em$/.test(v.trim()) ? null : { value: round(px), unit: "px" };
}
function color(c: Rgb): object {
  const [r, g, b, a] = c;
  const hex = `#${[r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
  return { colorSpace: "srgb", components: [round(r), round(g), round(b)], ...(a < 1 ? { alpha: round(a, 3) } : {}), hex };
}
export function shadowParts(v: string): object[] {
  return split(v, /,/).flatMap((one) => {
    const bits = split(one.trim(), /\s/).filter(Boolean);
    const inset = bits.includes("inset");
    const c = bits.map((b) => parseColor(b)).find(Boolean) ?? [0, 0, 0, 1];
    const [x, y, blur, spread] = bits.filter((b) => /^-?[\d.]+(?:px|rem)?$/.test(b)).map((b) => dimension(/^-?[\d.]+$/.test(b) ? `${b}px` : b)!);
    const zero = { value: 0, unit: "px" };
    return x && y ? [{ color: color(c as Rgb), offsetX: x, offsetY: y, blur: blur ?? zero, spread: spread ?? zero, ...(inset ? { inset: true } : {}) }] : [];
  });
}
function valueOf(t: Token): { $type: string; $value: unknown } | null {
  const v = t.value.trim();
  const as = ($type: string, $value: unknown) => ($value == null ? null : { $type, $value });
  switch (t.kind) {
    case "color":
      return as("color", color((t as Color).rgb));
    case "font":
      return as("fontFamily", split(v, /,/).map((f) => f.trim().replace(/^["']|["']$/g, "")));
    case "size":
    case "space":
    case "radius":
    case "tracking":
      return as("dimension", dimension(v));
    case "weight":
      return as("fontWeight", +v);
    case "leading":
      return /^[\d.]+$/.test(v) ? as("number", +v) : as("dimension", dimension(v));
    case "time": {
      const m = /^([\d.]+)(m?s)$/.exec(v);
      return m && as("duration", { value: +m[1], unit: m[2] });
    }
    case "ease": {
      const named: Record<string, number[]> = { ease: [0.25, 0.1, 0.25, 1], "ease-in": [0.42, 0, 1, 1], "ease-out": [0, 0, 0.58, 1], "ease-in-out": [0.42, 0, 0.58, 1] };
      const m = /^cubic-bezier\(([^)]+)\)$/.exec(v);
      return as("cubicBezier", m ? m[1].split(",").map(Number) : named[v]);
    }
    case "shadow": {
      const all = shadowParts(v);
      return all.length ? as("shadow", all.length === 1 ? all[0] : all) : null;
    }
  }
}
type Tree = Record<string, Record<string, unknown>>;
function tree(v: View, keep: (t: Token) => boolean = () => true): Tree {
  const out: Tree = {};
  for (const t of own(v)) {
    const x = keep(t) && valueOf(t);
    // A name can't start with $ or have a dot or a brace in it.
    if (x) (out[GROUPS[t.kind]] ??= {})[t.key.replace(/[{}.]/g, "-").replace(/^\$+/, "")] = x;
  }
  return out;
}
const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;

function tokens(v: View, name: string): string {
  return json({ $schema: "https://www.designtokens.org/schemas/2025.10/format.json", $description: `${name}${v.theme.name ? `, ${v.theme.name}` : ""}`, $extensions: { "agent-rs": { name } }, ...tree(v) });
}
function resolver(raw: Raw, edits: Edits): string {
  const [first] = raw.themes;
  const base = look(raw, first, edits);
  const was = new Map(own(base).map((t) => [cssName(t), shown(t)]));
  const contexts = Object.fromEntries(raw.themes.map((t) => [t.name || t.mode, [tree(look(raw, t, edits), (x) => was.get(cssName(x)) !== shown(x))]]));
  return json({
    $schema: "https://www.designtokens.org/schemas/2025.10/resolver.json",
    version: "2025.10",
    name: raw.name,
    sets: { base: { sources: [tree(base)] } },
    modifiers: { theme: { contexts, default: first.name || first.mode } },
    resolutionOrder: [{ $ref: "#/sets/base" }, { $ref: "#/modifiers/theme" }],
  });
}

// ---- DESIGN.md ----

const GROUP_NAMES: Record<Group, string> = { surface: "Surfaces", text: "Text", line: "Lines", accent: "Accent", state: "States", more: "Other colors" };
/** The same palette in the other mode. */
export const twinOf = (raw: Raw, t: Theme): Theme | undefined => raw.themes.find((x) => x.mode !== t.mode && Object.entries(t.at).every(([k, v]) => k === "mode" || x.at[k] === v));

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
function designMd(raw: Raw, v: View, edits: Edits): string {
  const twin = twinOf(raw, v.theme);
  const main = (x: View) => x.colors.filter((c) => c.group !== "more" || c.uses > 0);
  const primary = (x: View) => x.colors.find((c) => c.key === "primary") ?? x.colors.find((c) => c.group === "accent") ?? x.colors[0];
  const list = (x: View, by: string) => {
    const p = primary(x);
    return [...(p && p.key !== "primary" ? [`${by}primary: ${quote(p.hex)}`] : []), ...main(x).map((c) => `${by}${slug(c.key)}: ${quote(c.hex)}`)];
  };
  const y = ["---", "version: alpha", `name: ${quote(raw.name)}`];
  if (v.colors.length) {
    y.push("colors:");
    if (twin) for (const [m, x] of [[v.theme.mode, v], [twin.mode, look(raw, twin, edits)]] as const) y.push(`  ${m}:`, ...list(x, "    "));
    else y.push(...list(v, "  "));
  }
  const family = v.body.font;
  const sizes = own(v).filter((t) => t.kind === "size") as View["sizes"];
  const types: [string, string, string | undefined, string | undefined][] = sizes.length ? sizes.map((s) => [s.key, s.value, s.leading, s.weight]) : [...v.loose.sizes].sort((a, b) => b[1] - a[1]).slice(0, 6).sort((a, b) => b[0] - a[0]).map(([px]) => [`text-${String(px).replace(".", "-")}`, `${px}px`, undefined, undefined]);
  if (types.length) {
    y.push("typography:");
    for (const [k, size, leading, weight] of types) y.push(`  ${slug(k)}:`, `    fontFamily: ${quote(family)}`, `    fontSize: ${size}`, ...(leading && /^[\d.]+(?:px|rem|em)?$/.test(leading) ? [`    lineHeight: ${leading}`] : []), ...(weight ? [`    fontWeight: ${weight}`] : []));
  }
  if (v.radii.length) y.push("rounded:", ...v.radii.map((r) => `  ${slug(r.key)}: ${r.value}`));
  const space = v.spaceTokens.length ? v.spaceTokens.map((s) => `  ${slug(s.key)}: ${s.value}`) : v.spaces.filter(([px, n]) => px > 0 && n > 2).slice(0, 10).map(([px]) => `  ${quote(String(px))}: ${px}px`);
  if (space.length) y.push("spacing:", ...space);
  y.push("---", "");

  const out = [...y, `# ${raw.name}`, "", "## Overview", "", `Read from ${raw.from}. The values above are exact: use them by name, and don't add new ones.`, ""];
  if (v.colors.length) {
    out.push("## Colors", "");
    for (const g of Object.keys(GROUP_NAMES) as Group[]) {
      const all = main(v).filter((c) => c.group === g);
      if (all.length) out.push(`- **${GROUP_NAMES[g]}:** ${all.map((c) => `\`${slug(c.key)}\` (${c.hex})`).join(", ")}`);
    }
    out.push("");
  }
  out.push("## Typography", "", `- **Body:** ${family}, ${v.body.size}`, ...(v.mono ? [`- **Code:** ${v.mono}`] : []), "");
  if (v.shadows.length) out.push("## Elevation & Depth", "", ...own(v).filter((t) => t.kind === "shadow").map((s) => `- \`${s.key}\`: \`${s.value}\``), "");
  if (v.radii.length) out.push("## Shapes", "", `Corners use ${v.radii.map((r) => `\`${slug(r.key)}\` (${r.value})`).join(", ")}.`, "");
  if (raw.parts.length) out.push("## Components", "", ...raw.parts.map((p) => `- **${p.name}:** ${p.variants.map((x) => x.name.toLowerCase()).join(", ")}, in \`${p.file}\``), "");
  const bad = v.checks.filter((c) => levelOf(c.ratio) === "poor").slice(0, 6);
  out.push("## Do's and Don'ts", "", "- Do keep text at a contrast of 4.5 or more against what it sits on.", ...bad.map((c) => `- Don't put \`${slug(c.text.key)}\` text on \`${slug(c.on.key)}\`${c.alpha < 1 ? ` at ${Math.round(c.alpha * 100)}%` : ""}: the contrast is only ${c.ratio.toFixed(1)}.`), "");
  return out.join("\n");
}

export function write(format: Format, raw: Raw, theme: Theme, edits: Edits = {}): string {
  const v = look(raw, theme, edits);
  return format === "tokens" ? tokens(v, raw.name) : format === "all" ? resolver(raw, edits) : format === "design" ? designMd(raw, v, edits) : sheet(raw, edits, format === "tailwind");
}

// ---- For a session ----

/** The system in a few hundred words: what a session is told when it should follow it, and what the main session hears. */
export function digest(raw: Raw, v: View, edits: Edits = {}): string {
  const twin = twinOf(raw, v.theme);
  const other = twin && new Map(look(raw, twin, edits).colors.map((c) => [c.key, c.hex]));
  const out = [`${raw.name}${v.theme.name ? ` (${v.theme.name})` : ""}, read from ${raw.from}.`];
  if (raw.themes.length > 1) out.push(`Themes: ${raw.themes.map((t) => t.name).join(", ")}.`);
  for (const g of Object.keys(GROUP_NAMES) as Group[]) {
    const all = v.colors.filter((c) => c.group === g && (g !== "more" || c.uses > 0)).slice(0, 14);
    if (all.length) out.push(`${GROUP_NAMES[g]}: ${all.map((c) => `${c.key} \`${c.name}\` ${c.hex}${other?.get(c.key) && other.get(c.key) !== c.hex ? ` (${twin!.mode} ${other.get(c.key)})` : ""}`).join("; ")}.`);
  }
  if (v.fonts.length) out.push(`Fonts: ${v.fonts.map((f) => `${f.key} ${f.value}`).join("; ")}. Body text ${v.body.size}.`);
  if (v.sizes.length) out.push(`Text sizes: ${v.sizes.map((s) => `${s.key} ${s.px}px`).join(", ")}.`);
  const often = [...v.loose.sizes].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (often.length) out.push(`Text sizes written by hand most often: ${often.map(([px]) => `${px}px`).join(", ")}.`);
  if (v.radii.length) out.push(`Corners: ${v.radii.map((r) => `${r.key} ${r.px ?? r.value}${r.px ? "px" : ""}`).join(", ")}.`);
  const gaps = v.spaceTokens.length ? v.spaceTokens.map((s) => `${s.key} ${s.px}px`) : [...v.spaces].sort((a, b) => b[1] - a[1]).slice(0, 8).sort((a, b) => a[0] - b[0]).map(([px]) => `${px}px`);
  if (gaps.length) out.push(`Spacing: ${gaps.join(", ")}.`);
  if (raw.parts.length) out.push(`Components: ${raw.parts.map((p) => `${p.name} (${p.variants.map((x) => x.name).join(", ")}) in ${p.file}`).join("; ")}.`);
  const hard = v.checks.filter((c) => levelOf(c.ratio) !== "good");
  if (hard.length) out.push(`Under 4.5 contrast: ${hard.slice(0, 8).map((c) => `${c.text.key} on ${c.on.key}${c.alpha < 1 ? ` at ${Math.round(c.alpha * 100)}%` : ""} ${c.ratio.toFixed(1)}`).join(", ")}.`);
  const now = changesOf(raw, edits);
  if (now.length) out.splice(1, 0, `Changes on the sheet, not in the project: ${now.slice(0, 12).map((c) => `${c.decl.name} from ${c.was} to ${c.now}`).join("; ")}.`);
  return out.join("\n").slice(0, 6000);
}

/** What changed, value by value, with where each is written. */
export function changesOf(raw: Raw, edits: Edits) {
  return raw.decls.filter((d) => edits[d.id] != null && !alike(edits[d.id], d.value)).map((d) => ({ decl: d, was: d.value, now: edits[d.id], themes: raw.themes.filter((t) => d.when.some((w) => Object.entries(w).every(([k, v]) => t.at[k] === v))) }));
}

/** The note that asks a session to put the changes in the project. */
export function changeNote(raw: Raw, edits: Edits): string {
  const all = changesOf(raw, edits);
  const one = all.length === 1;
  return [
    `Change ${one ? "this value" : `these ${all.length} values`} of the design system in the project, and nothing else:`,
    ...all.map((c) => !c.decl.file ? `- every \`${c.was}\` to \`${c.now}\`` : `- \`${c.decl.name}\` in \`${c.decl.file}${c.decl.line ? `:${c.decl.line}` : ""}\`${c.themes.length && c.themes.length < raw.themes.length ? ` (${c.themes.length > 2 ? `${c.themes.length} themes` : c.themes.map((t) => t.name).join(" and ")})` : ""}: \`${c.was}\` to \`${c.now}\``),
    ...(all.some((c) => c.decl.file && !c.decl.line) ? ["The ones without a line come from the framework's own defaults, so add them where this project sets its theme."] : []),
  ].join("\n");
}

/** The same system with the changes in it, to keep. */
export const bake = (raw: Raw, edits: Edits): Raw => ({ ...raw, decls: raw.decls.map((d) => (edits[d.id] != null ? { ...d, value: edits[d.id] } : d)) });

/** Changes put on the same values after the files were read again. One the files say too by now is done. */
export function carry(from: Raw, to: Raw, edits: Edits): Edits {
  const place = (d: Raw["decls"][number]) => `${d.file} ${d.name} ${JSON.stringify(d.when)}`;
  const at = new Map(to.decls.map((d) => [place(d), d]));
  const out: Edits = {};
  for (const d of from.decls) {
    const now = edits[d.id] != null ? at.get(place(d)) : undefined;
    if (now && !alike(now.value, edits[d.id])) out[now.id] = edits[d.id];
  }
  return out;
}
/** The same value, however it's written: #FFF and #ffffff. */
export function alike(a: string, b: string): boolean {
  const [x, y] = [parseColor(a), parseColor(b)];
  return x && y ? toHex(x) === toHex(y) : a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
}
