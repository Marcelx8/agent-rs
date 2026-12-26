// The design system reader: what it finds in a project, what it says about it, and what it writes out.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { contrast, parseColor, toHex } from "../src/design/color.ts";
import { carry, changeNote, changesOf, digest, FORMATS, shadowParts, write } from "../src/design/out.ts";
import { readPicture, readPixels, readSystem } from "../src/design/read.ts";
import { alsoIn, fixFor, look, lookOf, styleOf } from "../src/design/view.ts";

const here = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.(css|tsx)$/.test(n) ? [join(d, n)] : []));
const files = walk(join(here, "src")).map((p) => ({ path: p.slice(here.length).replaceAll("\\", "/").replace(/^\//, ""), text: readFileSync(p, "utf8") }));
const tailwind = readFileSync(join(here, "node_modules/tailwindcss/theme.css"), "utf8");
const app = readSystem(files, "agent-rs", "its folder", tailwind);
const color = (v, key) => v.colors.find((c) => c.key === key);

test("colors come out the same however they're written", () => {
  for (const s of ["#ff8000", "#f80", "rgb(255 128 0)", "rgb(255, 128, 0)", "color(srgb 1 0.50196 0)"]) assert.equal(toHex(parseColor(s)).slice(0, 3), "#ff", s);
  assert.equal(toHex(parseColor("hsl(210 40% 98%)")), "#f8fafc");
  assert.equal(toHex(parseColor("210 40% 98%")), "#f8fafc");
  assert.equal(toHex(parseColor("oklch(1 0 0)")), "#ffffff");
  assert.equal(toHex(parseColor("oklch(0.637 0.237 25.331)")).slice(0, 3), "#fb");
  for (const s of ["12px", "0 1px 2px #000", "var(--x)", "bold", "none", ""]) assert.equal(parseColor(s), null, s);
  assert.equal(Math.round(contrast([0, 0, 0, 1], [1, 1, 1, 1])), 21);
});

test("this app's own themes, with the values that are really in its stylesheet", () => {
  assert.equal(app.themes.length, 12);
  const dark = look(app, app.themes[0]);
  const css = files.find((f) => f.path.endsWith("src/styles.css")).text.split("\n");
  for (const k of ["base", "text", "accent", "line"]) {
    const c = color(dark, k);
    assert.ok(css[c.decl.line - 1].includes(c.decl.value) && css[c.decl.line - 1].includes(`--c-${k}`), `${k} is on line ${c.decl.line}`);
    assert.deepEqual([c.name, c.also], [`--color-${k}`, [`--c-${k}`]]);
  }
  assert.deepEqual(["base", "text", "line", "accent", "err"].map((k) => color(dark, k).group), ["surface", "text", "line", "accent", "state"]);
  assert.deepEqual([color(dark, "muted").group, color(dark, "muted").why], ["text", "its uses"]);
  assert.equal(dark.fonts[0].value.split(",")[0], '"IBM Plex Sans"');
  assert.deepEqual(new Set(app.faces.map((f) => f.family)), new Set(["IBM Plex Sans", "JetBrains Mono"]));
  const button = app.parts.find((p) => p.name === "Button");
  assert.deepEqual(button.variants.map((v) => v.name), ["Plain", "Primary", "Quiet", "Danger", "Wait"]);
  const primary = lookOf(button.variants[1], "base", dark);
  assert.deepEqual([primary.backgroundColor, primary.color, primary.height, primary.borderRadius], [color(dark, "accent").hex, color(dark, "base").hex, "32px", "0.5625rem"]);
  assert.equal(lookOf(button.variants[1], "hover", dark).opacity, 0.9);
});

test("a change shows everywhere it's used, and only in the themes it's written for", () => {
  const [dark, light] = app.themes;
  const accent = color(look(app, dark), "accent");
  const edits = { [accent.decl.id]: "#ff0000" };
  const v = look(app, dark, edits);
  assert.equal(color(v, "accent").hex, "#ff0000");
  assert.equal(lookOf(app.parts.find((p) => p.name === "Button").variants[1], "base", v).backgroundColor, "#ff0000");
  assert.equal(color(look(app, light, edits), "accent").hex, color(look(app, light), "accent").hex);
  assert.deepEqual(alsoIn(app, accent.decl).map((t) => t.name), ["Switchboard dark"]);
  // The reader itself was never touched, so undoing is only forgetting the change.
  assert.equal(color(look(app, dark), "accent").hex, accent.hex);
  const note = changeNote(app, edits);
  assert.match(note, new RegExp(`\`--c-accent\` in \`src/styles\\.css:${accent.decl.line}\`.*\`${accent.decl.value}\` to \`#ff0000\``));
  assert.equal(changesOf(app, { [accent.decl.id]: accent.decl.value }).length, 0);
});

test("text that's hard to read is found, worst first, and the fix reads on everything it sits on", () => {
  for (const t of app.themes) {
    const v = look(app, t);
    assert.ok(v.checks.length > 8);
    assert.ok(v.checks.every((c, i) => !i || c.ratio >= v.checks[i - 1].ratio));
    for (const c of v.checks.filter((c) => c.ratio < 4.5)) {
      const fix = fixFor(v.checks, c.text);
      if (!fix) continue;
      const after = look(app, t, { [c.text.decl.id]: fix });
      assert.ok(after.checks.filter((x) => x.text.key === c.text.key && x.on.key !== c.text.key).every((x) => x.ratio >= 4.45), `${t.name}: ${c.text.key} on ${c.on.key}`);
    }
  }
});

test("every way out reads back in as the same colors", () => {
  const path = { tokens: "a.tokens.json", all: "a.resolver.json", css: "a.css", tailwind: "a.css", design: "DESIGN.md" };
  for (const { id } of FORMATS) {
    const back = readSystem([{ path: path[id], text: write(id, app, app.themes[0]) }], "x", "y");
    for (const t of id === "tokens" ? app.themes.slice(0, 1) : id === "design" ? app.themes.slice(0, 2) : app.themes) {
      const same = back.themes.find((x) => id === "tokens" || (x.mode === t.mode && (id === "design" || x.name === t.name || (x.at.palette || "switchboard") === t.at.palette)));
      assert.ok(same, `${id} has ${t.name}`);
      const [a, b] = [look(app, t), look(back, same)];
      for (const c of a.colors) if (id !== "design" || (c.group !== "more")) assert.equal(color(b, c.key)?.hex, c.hex, `${id}, ${t.name}: ${c.key}`);
      if (id !== "design") assert.equal(b.fonts.length, a.fonts.length);
      assert.ok(b.radii.length >= 5, id);
    }
  }
  const doc = JSON.parse(write("tokens", app, app.themes[0]));
  assert.deepEqual(doc.color.accent.$value.colorSpace, "srgb");
  assert.deepEqual(doc.radius.md, { $type: "dimension", $value: { value: 0.5625, unit: "rem" } });
  assert.equal(JSON.parse(write("all", app, app.themes[0])).version, "2025.10");
  assert.equal(shadowParts("inset 0 1px 0 #fff, 0 2px 4px -1px rgba(0,0,0,.5)").length, 2);
  assert.match(write("design", app, app.themes[0]), /^---\nversion: alpha\nname: "agent-rs"\ncolors:\n {2}dark:\n {4}primary:/);
});

const SHADCN = `
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));
:root { --radius: 0.625rem; --background: oklch(1 0 0); --foreground: oklch(0.145 0 0); --card: oklch(1 0 0); --card-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0); --primary-foreground: oklch(0.985 0 0); --muted: oklch(0.97 0 0); --muted-foreground: oklch(0.556 0 0); --border: oklch(0.922 0 0); --destructive: oklch(0.577 0.245 27.325); }
.dark { --background: oklch(0.145 0 0); --foreground: oklch(0.985 0 0); --card: oklch(0.205 0 0); --card-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0); --primary-foreground: oklch(0.205 0 0); --muted: oklch(0.269 0 0); --muted-foreground: oklch(0.708 0 0); --border: oklch(1 0 0 / 10%); --destructive: oklch(0.704 0.191 22.216); }
@theme inline { --color-background: var(--background); --color-foreground: var(--foreground); --color-primary: var(--primary); --color-primary-foreground: var(--primary-foreground); --color-muted: var(--muted); --color-muted-foreground: var(--muted-foreground); --color-destructive: var(--destructive); --color-border: var(--border);
  --radius-sm: calc(var(--radius) - 4px); --radius-lg: var(--radius); }`;
const CVA = `const buttonVariants = cva("inline-flex items-center rounded-lg text-sm font-medium focus-visible:ring-[3px]", {
  variants: { variant: { default: "bg-primary text-primary-foreground hover:bg-primary/90", outline: "border bg-background hover:bg-muted" }, size: { default: "h-9 px-4 py-2", sm: "h-8 px-3" } },
  defaultVariants: { variant: "default", size: "default" } });
export function Button({ className, variant, ...props }) { return <button className={cn(buttonVariants({ variant }), className)} {...props} />; }`;

test("a shadcn/ui project: light and dark, surfaces with their text, and its button", () => {
  const raw = readSystem([{ path: "app/globals.css", text: SHADCN }, { path: "components/ui/button.tsx", text: CVA }], "shop", "its folder", tailwind);
  assert.deepEqual(raw.themes.map((t) => t.mode).sort(), ["dark", "light"]);
  const v = look(raw, raw.themes.find((t) => t.mode === "light"));
  assert.deepEqual(["background", "muted", "muted-foreground", "border", "primary", "destructive"].map((k) => color(v, k)?.group), ["surface", "surface", "text", "line", "accent", "state"]);
  assert.ok(v.checks.some((c) => c.text.key === "primary-foreground" && c.on.key === "primary"));
  const b = raw.parts.find((p) => p.name === "Button");
  assert.ok(b.variants.length >= 2);
  const s = lookOf(b.variants[0], "base", v);
  assert.deepEqual([s.height, s.backgroundColor], ["36px", color(v, "primary").hex]);
  assert.match(digest(raw, v), /primary `--color-primary`/);
});

test("plain CSS, SCSS, a token file with light and dark, and a page with its colors written by hand", () => {
  const plain = readSystem([{ path: "s.css", text: ":root{--bg:#fff;--ink:#222;--brand:#06f;--font-body:Georgia, serif}\n@media (prefers-color-scheme: dark){:root{--bg:#111;--ink:#eee}}\n.btn{background:var(--brand);color:#fff;padding:8px 12px;border-radius:6px}\n.btn:hover{opacity:.9}" }], "p", "f");
  assert.equal(plain.themes.length, 2);
  const pv = look(plain, plain.themes[0]);
  assert.deepEqual([color(pv, "bg").group, color(pv, "ink").group, color(pv, "brand").group], ["surface", "text", "accent"]);
  assert.equal(lookOf(plain.parts[0].variants[0], "base", pv).backgroundColor, "#06f");

  const scss = readSystem([{ path: "v.scss", text: "// the brand\n$brand: #c0392b;\n$ink: #222;\n$paper: #fafafa;\n$link: $brand;\n" }], "p", "f");
  assert.equal(color(look(scss, scss.themes[0]), "brand")?.hex, "#c0392b");

  const dtcg = readSystem([{ path: "x.tokens.json", text: JSON.stringify({ $description: "Calm", light: { color: { $type: "color", paper: { $value: "#ffffff" }, ink: { $value: "#101010" } } }, dark: { color: { $type: "color", paper: { $value: "#101010" }, ink: { $value: "#fafafa" } } }, radius: { md: { $type: "dimension", $value: { value: 8, unit: "px" } } } }) }], "p", "f");
  assert.deepEqual(dtcg.themes.map((t) => t.mode).sort(), ["dark", "light"]);
  assert.equal(color(look(dtcg, dtcg.themes.find((t) => t.mode === "dark")), "ink").hex, "#fafafa");

  const hand = readSystem([{ path: "index.html", text: "<style>body{background:#fdf6e3;color:#333;font-family:Verdana}h1{color:#b58900}a{color:#268bd2}.card{background:#eee8d5;border:1px solid #ddd}</style>" }], "p", "f");
  assert.ok(hand.counted);
  const hv = look(hand, hand.themes[0]);
  assert.ok(hv.colors.length >= 5 && hv.colors.some((c) => c.group === "surface") && hv.colors.some((c) => c.group === "text") && hv.colors.some((c) => c.group === "accent"));
  assert.equal(hv.body.font, "Verdana");
  assert.match(changeNote(hand, { [hv.colors[0].decl.id]: "#ffffff" }), /every `#fdf6e3` to `#ffffff`/);

  // A size and a family in the one `font` line, and a color that's an accent by what it's for.
  const short = readSystem([{ path: "index.html", text: "<style>:root{--paper:#fbf7ef;--ink:#23180f;--sea:#0b6e6e}body{background:var(--paper);color:var(--ink);font:17px/1.6 Georgia,serif}h1{color:var(--sea)}.btn{background:var(--sea);color:var(--paper)}</style>" }], "p", "f");
  const sv = look(short, short.themes[0]);
  assert.match(sv.body.font, /^Georgia/);
  assert.ok(sv.sizes.some((x) => x.px === 17) || sv.loose.sizes.some(([px]) => px === 17));
  assert.equal(color(sv, "sea").group, "accent");
  assert.throws(() => readSystem([{ path: "x.tokens.json", text: "{ nope" }], "p", "f"), /isn't valid JSON/);
});

test("nothing to read is an empty system, not a crash", () => {
  const none = readSystem([{ path: "main.rs", text: "fn main() {}" }], "p", "f", tailwind);
  const v = look(none, none.themes[0]);
  assert.deepEqual([v.colors.length, v.checks.length, none.parts.length], [0, 0, 0]);
  for (const { id } of FORMATS) assert.ok(write(id, none, none.themes[0]).length > 0);
  // Broken and endless input.
  const odd = readSystem([{ path: "a.css", text: ":root{--a:var(--b);--b:var(--a);--c:rgb(;--d:calc(" + "(".repeat(500) }], "p", "f");
  assert.doesNotThrow(() => look(odd, odd.themes[0]));
});

test("classes become the style they stand for", () => {
  const v = look(app, app.themes[0]);
  const s = styleOf("px-3 h-8 bg-accent/20 border-err/40 border rounded-lg hover:bg-raised disabled:opacity-40 dark:text-text light:text-base text-[13px]", "base", v);
  assert.deepEqual([s.paddingLeft, s.height, s.borderWidth, s.borderRadius, s.fontSize, s.color], ["12px", "32px", "1px", "0.75rem", "13px", color(v, "text").hex]);
  assert.equal(s.backgroundColor, `${color(v, "accent").hex}33`);
  assert.equal(styleOf("bg-accent disabled:opacity-40", "disabled", v).opacity, 0.4);
});

test("the colors of a picture, the most of it first", () => {
  const px = new Uint8ClampedArray(4 * 1000);
  for (let i = 0; i < 1000; i++) px.set(i < 700 ? [250, 250, 250, 255] : i < 950 ? [20, 30, 40, 255] : [230, 60, 40, 255], i * 4);
  const got = readPixels(px);
  assert.deepEqual(got.map((c) => toHex(c.color)), ["#fafafa", "#141e28", "#e63c28"]);
  assert.equal(got[0].share, 0.7);
  const raw = readPicture(px, "Poster");
  const v = look(raw, raw.themes[0]);
  assert.deepEqual(v.colors.map((c) => c.group), ["surface", "text", "accent"]);
  assert.equal(raw.themes[0].mode, "light");
  assert.throws(() => readPicture(new Uint8ClampedArray(16), "x"), /no colors/);
});

test("changes find their place again after the project's files moved", () => {
  const at = (accent, extra = "") => readSystem([{ path: "s.css", text: `${extra}:root{--bg:#fff;\n--accent:${accent}}\n.dark{--bg:#000;--accent:#0ff}` }], "p", "f");
  const old = at("#00f");
  const id = (raw, v) => raw.decls.find((d) => d.value === v).id;
  const edits = { [id(old, "#00f")]: "#f00", [id(old, "#0ff")]: "#ff0" };
  const moved = at("#00f", "\n\n");
  assert.deepEqual(carry(old, moved, edits), { [id(moved, "#00f")]: "#f00", [id(moved, "#0ff")]: "#ff0" });
  // Once the project says it too, it isn't a change any more.
  const done = at("#f00", "\n");
  assert.deepEqual(carry(old, done, edits), { [id(done, "#0ff")]: "#ff0" });
});
