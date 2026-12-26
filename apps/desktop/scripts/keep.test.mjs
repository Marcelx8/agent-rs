// A change in the Studio goes into the file; the rest of it stays as it was.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readBeat, withTrack, writeBeat, toggle, dropPart as dropBeatPart, dropTrack } from "../src/beat/beat.ts";
import { readFlow, writeFlow, setInput } from "../src/comfy/flow.ts";
import { keepText } from "../src/keep.ts";
import { dropPart, LIGHTS, paint, readScene, recolour, withPart, writeScene } from "../src/scene/scene.ts";

const moss = readFileSync(new URL("../src/builders/starters/moss.scene.json", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const normScene = (t) => writeScene(readScene(t).scene);
const scene = readScene(moss).scene;
const lines = (a, b) => {
  const [x, y] = [a.split("\n"), new Set(b.split("\n"))];
  return x.filter((l) => !y.has(l)).length;
};

test("nothing changed is the same file, to the letter", () => {
  assert.equal(keepText(moss, writeScene(scene), normScene), moss);
  const there = paint(scene, "Head", "#ff0000");
  assert.notEqual(keepText(moss, writeScene(there), normScene), moss);
  assert.equal(keepText(moss, writeScene(paint(there, "Head", "fur")), normScene), moss, "and there and back again too");
});

test("each edit of a scene touches its own lines and no others", () => {
  const edits = {
    colour: recolour(scene, "scarf", "#112233"),
    light: { ...scene, light: LIGHTS.sunset ?? { ...scene.light, from: 80 } },
    finish: withPart(scene, "Body", { finish: "glossy" }),
    move: withPart(scene, "Head", { at: [0, 0.6, 0.02] }),
    hide: withPart(scene, "Eye", { hide: true }),
    size: withPart(scene, "Head", { size: [1.2, 1.2, 1.2] }),
  };
  for (const [what, s] of Object.entries(edits)) {
    const text = keepText(moss, writeScene(s), normScene);
    assert.deepEqual(readScene(text).scene, s, what);
    assert.equal(lines(text, moss), 1, `${what} changes one line`);
  }
  const less = dropPart(scene, "Head");
  const text = keepText(moss, writeScene(less), normScene);
  assert.deepEqual(readScene(text).scene.parts, less.parts);
  assert.equal(lines(text, moss) <= 1, true, "what's left is as it was");
});

test("Windows line ends stay, also when it has to be written whole", () => {
  const win = moss.replace(/\n/g, "\r\n");
  const text = keepText(win, writeScene(recolour(scene, "scarf", "#112233")), normScene);
  assert.equal(text.split("\r\n").length, win.split("\r\n").length);
  assert.ok(!/[^\r]\n/.test(text));
  assert.ok(!/[^\r]\n/.test(keepText("\r\n", writeScene(scene), () => null)));
});

test("a beat and a workflow the same", () => {
  const made = { beat: 1, name: "B", bpm: 90, tracks: [{ sound: "kick", name: "Kick" }, { name: "Bass", sound: "bass", level: 0.7 }], parts: { A: { bars: 1, Kick: "x...x...x...x...", Bass: "C2 . . . E2 . . . G2 . . . . . . ." }, B: { bars: 1, Kick: "x...............", } }, song: ["A", "B"], note: "mine" };
  const text = JSON.stringify(made, null, 4);
  const norm = (t) => writeBeat(readBeat(t).beat);
  const beat = readBeat(text).beat;
  const edits = [withTrack(beat, "Kick", { mute: true }), { ...beat, bpm: 100 }, toggle(beat, "A", "Kick", 2, null), dropBeatPart(beat, "B"), dropTrack(beat, "Bass"), { ...beat, song: ["A", "A", "B"] }];
  for (const b of edits) {
    const out = keepText(text, writeBeat(b), norm);
    assert.deepEqual(readBeat(out).beat, readBeat(writeBeat(b)).beat);
    assert.ok(out.includes('"note": "mine"'), "a field of your own stays");
    assert.ok(out.includes('\n    "name": "B"'), "and your layout");
  }
  const flow = JSON.stringify({ 3: { class_type: "KSampler", inputs: { seed: 1, steps: 20, model: ["4", 0] } }, 4: { class_type: "Load", inputs: { name: "a" } } }, null, 1);
  const f = readFlow(flow);
  const first = f.flow ?? f;
  const out = keepText(flow, writeFlow(setInput(first, "3", "seed", 99)), (t) => writeFlow(readFlow(t).flow ?? readFlow(t)));
  assert.equal(out, flow.replace('"seed": 1', '"seed": 99'));
});
