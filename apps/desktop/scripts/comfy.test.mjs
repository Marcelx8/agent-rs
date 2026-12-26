// A ComfyUI workflow in the page: reading, changing, laying it out, and what you say to it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { knob, layout, linkOf, madeBy, readFlow, setKnob, shapeAt, SHAPES, usesAceMusic, valueOf, wholeNumber, writeFlow, plainValue } from "../src/comfy/flow.ts";
import { hearFlow, SAYS } from "../src/comfy/say.ts";

const dir = new URL("../src-tauri/recipes/", import.meta.url);
const recipe = (name) => readFlow(readFileSync(new URL(`${name}.comfy.json`, dir), "utf8")).flow;
const knobsOf = (f) => {
  const out = [];
  for (const [id, n] of Object.entries(f))
    for (const [input, name] of Object.entries(n._meta?.knobs ?? {})) {
      const k = out.find((o) => o.name === name);
      if (k) k.at.push([id, input]);
      else out.push({ name, at: [[id, input]] });
    }
  return out;
};
const picture = recipe("picture");
const knobs = knobsOf(picture);

test("every recipe opens and comes back the same", () => {
  for (const file of readdirSync(dir)) {
    const text = readFileSync(new URL(file, dir), "utf8");
    const { flow, problems } = readFlow(text);
    assert.deepEqual(problems, [], file);
    assert.deepEqual(JSON.parse(writeFlow(flow)), JSON.parse(text), file);
  }
});

test("a seed larger than a page can count isn't changed, and words that look like one aren't either", () => {
  const text = `{"1":{"class_type":"KSampler","inputs":{"seed":1125899906842624123,"cfg":0.1234567890123456789,"text":"call 1125899906842624123, \\"1125899906842624123\\""}}}`;
  const out = writeFlow(readFlow(text).flow);
  assert.match(out, /"seed": 1125899906842624123,/);
  assert.match(out, /call 1125899906842624123, \\"1125899906842624123\\"/);
  assert.equal(JSON.parse(out)["1"].inputs.cfg, 0.12345678901234568);
});

test("ComfyUI's editor format and other files say what to do", () => {
  assert.match(readFlow(`{"nodes":[],"links":[]}`).problems[0], /Export \(API\)/);
  assert.match(readFlow(`{"a":1}`).problems[0], /API format/);
  assert.match(readFlow("{").problems[0], /whole JSON/);
  assert.ok(readFlow(`{"prompt":{"1":{"class_type":"A","inputs":{}}}}`).flow["1"]);
});

test("a knob sets every place it stands", () => {
  const song = recipe("song");
  const k = knobsOf(song);
  assert.ok(knob(k, "prompt").at.length > 1);
  const next = setKnob(song, k, "prompt", "slow blues");
  for (const [id, input] of knob(k, "prompt").at) assert.equal(next[id].inputs[input], "slow blues");
  assert.notEqual(valueOf(song, k, "prompt"), "slow blues");
  assert.ok(usesAceMusic(song) && !usesAceMusic(picture));
});

test("nodes stand after what they need, and no two on one spot", () => {
  for (const file of readdirSync(dir)) {
    const f = recipe(file.replace(".comfy.json", ""));
    const l = layout(f);
    const spots = Object.values(l.spots);
    for (const { from, to } of l.lines) assert.ok(l.spots[from].col < l.spots[to].col, `${file}: ${from} before ${to}`);
    assert.equal(new Set(spots.map((s) => `${s.col} ${s.y}`)).size, spots.length, file);
    for (const a of spots) for (const b of spots) assert.ok(a === b || a.col !== b.col || Math.abs(a.y - b.y) >= 1, file);
    assert.ok(spots.every((s) => s.y >= 0 && s.y < l.rows));
    assert.equal(l.lines.length, Object.values(f).flatMap((n) => Object.values(n.inputs)).filter(linkOf).length);
  }
  // A circle in a broken file doesn't hang the page.
  layout({ a: { class_type: "A", inputs: { x: ["b", 0] } }, b: { class_type: "B", inputs: { x: ["a", 0] } } });
});

test("what a workflow made is told by its name", () => {
  for (const name of ["Fox.png", "Fox 2.png", "fox 13.glb"]) assert.ok(madeBy("Fox.comfy.json", name), name);
  for (const name of ["Foxes.png", "Fox photo.png", "Fox 2 old.png"]) assert.ok(!madeBy("Fox.comfy.json", name), name);
});

const say = (text, f = picture, k = knobs) => hearFlow(f, k, text);
test("everything on the list of examples is understood", () => {
  for (const s of SAYS) assert.ok(say(s), s);
});
test("your words go into the prompt as you said them", () => {
  assert.equal(valueOf(say("Set the prompt to A red fox, Table Mountain behind it.").flow, knobs, "prompt"), "A red fox, Table Mountain behind it");
  assert.match(valueOf(say("add soft fog to the prompt").flow, knobs, "prompt"), /, soft fog$/);
});
test("shape, steps and length", () => {
  const size = (h) => [valueOf(h.flow, knobs, "width"), valueOf(h.flow, knobs, "height")];
  assert.deepEqual(size(say("make it wider")), [1152, 896]);
  assert.deepEqual(size(say("wider please", say("wider").flow)), [1344, 768]);
  assert.deepEqual(size(say("wider", say("widescreen").flow)), [1344, 768]);
  assert.deepEqual(size(say("taller")), [896, 1152]);
  assert.equal(SHAPES[shapeAt(832, 1216)].name, "Portrait");
  assert.equal(valueOf(say("forty steps").flow, knobs, "steps"), 40);
  const song = recipe("song");
  const k = knobsOf(song);
  assert.equal(valueOf(say("make it two minutes long", song, k).flow, k, "seconds"), 120);
});
test("runs, and leaves the rest to the session", () => {
  assert.equal(say("run it").act, "run");
  assert.equal(say("another one please").act, "another");
  assert.equal(say("cancel it").act, "stop");
  assert.equal(say("start ComfyUI").act, "begin");
  assert.equal(say("open ComfyUI").act, "comfy");
  for (const s of ["make it more dreamy", "run the tests", "make me a sandwich", "what does this do"]) assert.equal(say(s), null, s);
});

test("the menus name the same workflows as the Rust side", async () => {
  const { RECIPES } = await import("../src/comfy/recipes.ts");
  const rust = readFileSync(new URL("../src-tauri/src/comfy.rs", import.meta.url), "utf8");
  for (const r of RECIPES) assert.match(rust, new RegExp(`"${r.id}"[\\s\\S]{0,40}"${r.label.replace(/[.]/g, "\\.")}"`), r.id);
});

test("a seed typed by hand stays whole", () => {
  assert.equal(wholeNumber("42"), 42);
  assert.equal(plainValue(wholeNumber("18446744073709551615")), "18446744073709551615");
});
