// Checks on the colour themes, read from styles.css: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Field, SWITCHBOARD } from "../src/orb/field.ts";
import { PALETTES, paletteOf } from "../src/themes.ts";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, on, body]) => ({
  on: on.split(",").map((s) => s.trim()),
  vars: Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v])),
}));
/** The variables a page with these two attributes ends up with. */
function look(mode, palette) {
  const at = (s) => RULES.filter((r) => r.on.includes(s)).map((r) => r.vars);
  return Object.assign({}, ...at(":root"), ...at(`[data-theme="${mode}"]`), ...at(`[data-palette="${palette}"]`), ...at(`[data-theme="${mode}"][data-palette="${palette}"]`));
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [lo, hi] = [lum(a), lum(b)].sort((x, y) => x - y);
  return (hi + 0.05) / (lo + 0.05);
};
/** How different two colours look (OKLab distance): under about 0.08 they pass for each other as small dots. */
function apart(a, b) {
  const lab = (hex) => {
    const [r, g, bl] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * bl);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * bl);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * bl);
    return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(...p.map((v, i) => v - q[i]));
}
const EACH = PALETTES.flatMap(({ value }) => ["dark", "light"].map((mode) => ({ name: `${value} ${mode}`, value, mode, v: look(mode, value) })));

test("every theme has its own colours in dark and in light", () => {
  const seen = new Set(EACH.map(({ v }) => [v["--c-base"], v["--c-panel"], v["--c-accent"]].join()));
  assert.equal(seen.size, PALETTES.length * 2);
});

test("text, quiet text and the accent can be read on every panel", () => {
  for (const { name, v } of EACH)
    for (const on of ["--c-base", "--c-panel"]) {
      assert.ok(contrast(v["--c-text"], v[on]) >= 10, `${name}: text on ${on}`);
      assert.ok(contrast(v["--c-muted"], v[on]) >= 4.5, `${name}: muted on ${on}`);
      assert.ok(contrast(v["--c-accent"], v[on]) >= 4.5, `${name}: accent on ${on}`);
    }
});

test("small words can be read on a raised panel and on their own tint", () => {
  const over = (a, b, part) => `#${rgb(a).map((v, i) => Math.round(v * part + rgb(b)[i] * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
  assert.match(css, /--c-accent-ink: color-mix\(in srgb, var\(--c-accent\) 70%, var\(--c-text\)\)/);
  for (const { name, v } of EACH) {
    const ink = over(v["--c-accent"], v["--c-text"], 0.7);
    for (const on of ["--c-base", "--c-panel", "--c-raised"]) {
      assert.ok(contrast(v["--c-muted"], v[on]) >= 4.5, `${name}: muted on ${on}`);
      assert.ok(contrast(v["--c-err-ink"], v[on]) >= 4.5, `${name}: red words on ${on}`);
      assert.ok(contrast(ink, over(v["--c-accent"], v[on], 0.2)) >= 4.5, `${name}: accent words on their tint on ${on}`);
    }
  }
});

test("needs you, wrong and running are the same in every theme, and still readable", () => {
  for (const { name, mode, v } of EACH) {
    const plain = look(mode, "switchboard");
    for (const lamp of ["--c-run", "--c-wait", "--c-err", "--c-wait-wash", "--c-err-wash"]) assert.equal(v[lamp], plain[lamp], `${name}: ${lamp}`);
    for (const lamp of ["--c-run", "--c-wait", "--c-err"]) assert.ok(contrast(v[lamp], v["--c-base"]) >= 3, `${name}: ${lamp}`);
  }
});

test("the accent can't be taken for a lamp or for a session's colour", () => {
  for (const { name, v } of EACH) {
    for (const lamp of ["--c-run", "--c-wait", "--c-err"]) assert.ok(apart(v["--c-accent"], v[lamp]) >= 0.08, `${name}: accent and ${lamp}`);
    for (let i = 0; i < 8; i++) assert.ok(apart(v["--c-accent"], v[`--s${i}`]) >= 0.08, `${name}: accent and --s${i}: ${apart(v["--c-accent"], v[`--s${i}`])}`);
  }
});

test("a name this version doesn't know looks like the first theme", () => {
  assert.equal(paletteOf("neon").value, "switchboard");
  assert.equal(paletteOf(undefined).value, "switchboard");
});

test("the orb has colours for every theme, and its built-in ones are Switchboard's", () => {
  const tint = (v) => ({ idle: rgb(v["--orb-idle"]), live: rgb(v["--orb-live"]), think: rgb(v["--orb-think"]), rest: rgb(v["--orb-rest"]), glass: [1, 2, 3].map((i) => rgb(v[`--orb-glass-${i}`])) });
  assert.deepEqual(tint(look("dark", "switchboard")), SWITCHBOARD);
  for (const { name, value, v } of EACH) {
    if (value !== "switchboard") for (const k of ["idle", "live", "rest", "glass-1"]) assert.notEqual(v[`--orb-${k}`], look("dark", "switchboard")[`--orb-${k}`], `${name}: ${k}`);
    const hex = (c) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    const f = new Field("asking", tint(v));
    const amber = [...f.color];
    f.dye(SWITCHBOARD);
    assert.deepEqual(f.color, amber, `${name}: amber stays amber`);
    for (const fixed of ["asking", "hearing", "error"]) assert.ok(apart(v["--orb-live"], hex(new Field(fixed).color)) >= 0.08, `${name}: live and ${fixed}`);
    assert.ok(apart(v["--orb-live"], v["--orb-think"]) >= 0.08, `${name}: live and think`);
  }
});

test("a paused orb takes on new colours without moving", () => {
  const f = new Field("paused");
  const was = f.now.slice();
  f.dye({ ...SWITCHBOARD, rest: [1, 2, 3] });
  assert.deepEqual(f.color, [1, 2, 3]);
  assert.deepEqual(f.now, was);
});
