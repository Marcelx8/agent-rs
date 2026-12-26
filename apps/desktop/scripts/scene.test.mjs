// 3D scenes: the file, the shapes made from it, the words, and the .glb.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "three";
import { colourIn, hearScene } from "../src/scene/say.ts";
import { buildScene } from "../src/scene/build.ts";
import { colourOf, readScene, writeScene } from "../src/scene/scene.ts";

const { scene, problems } = readScene(readFileSync(new URL("../src/builders/starters/moss.scene.json", import.meta.url), "utf8"));
const one = (part, extra = {}) => readScene(JSON.stringify({ name: "T", parts: [part], ...extra }));

test("a good file reads clean and writes back the same", () => {
  assert.deepEqual(problems, []);
  assert.deepEqual(readScene(writeScene(scene)).scene, scene);
});

test("a file that isn't one says so in words, and a wrong part is named", () => {
  for (const s of ["", "{", "[]"]) assert.throws(() => readScene(s), (e) => /isn't a scene file yet/.test(String(e)));
  for (const s of [ '{"parts":7}', '{"parts":[{"name":"a","shape":"dragon","size":["x"]}]}']) assert.ok(readScene(s).problems.length > 0, s);
});

test("the character is built with every part named, light enough to turn on any screen", () => {
  const { root, clips } = buildScene(scene);
  let triangles = 0;
  const ids = new Set();
  root.traverse((o) => {
    ids.add(o.uuid);
    if (!o.isMesh) return;
    const g = o.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    assert.ok(g.attributes.position.array.every(Number.isFinite), o.name);
  });
  assert.ok(triangles > 5000 && triangles < 80000, `${triangles} triangles`);
  assert.equal(clips.length, scene.moves.length);
  for (const c of clips) for (const t of c.tracks) assert.ok(ids.has(t.name.split(".")[0]), t.name);
});

test("a limb turns about its joint", () => {
  const at = (turn) => {
    const { root } = buildScene(one({ name: "arm", shape: "box", size: [0.1, 1, 0.1], at: [0, 2, 0], hinge: [0, 0.5, 0], turn }).scene);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    return [box.min.toArray(), box.max.toArray()].map((v) => v.map((n) => Math.round(n * 100) / 100));
  };
  const [low, high] = at([0, 0, 0]);
  assert.deepEqual([low[1], high[1]], [1.5, 2.5], "a joint alone moves nothing");
  const [, up] = at([0, 0, 90]);
  assert.equal(up[0], 1, "and it lifts sideways from the shoulder");
  // What it holds is placed from its middle, with a joint or without, on both sides.
  const held = (hinge) => {
    const parts = [
      { name: "Arm", mirror: true, shape: "box", size: [0.1, 1, 0.1], at: [1, 2, 0], ...(hinge && { hinge }) },
      { name: "Cup", on: "Arm", mirror: true, shape: "ball", at: [0.2, -0.5, 0] },
    ];
    const { root } = buildScene(readScene(JSON.stringify({ name: "T", parts })).scene);
    root.updateMatrixWorld(true);
    return ["Cup left", "Cup right"].map((n) => new THREE.Box3().setFromObject(root.getObjectByName(n)).getCenter(new THREE.Vector3()).toArray().map((v) => Math.round(v * 100) / 100));
  };
  assert.deepEqual(held([0.05, 0.5, 0]), held());
});

test("words change the scene the way the buttons do", () => {
  const hear = (t, picked = null) => hearScene(scene, t, picked);
  assert.equal(colourIn("dark red") === colourIn("red"), false);
  const red = hear("make the scarf blue");
  const scarf = red.scene.parts.find((p) => /scarf/i.test(p.name));
  assert.equal(colourOf(red.scene, scarf.color), colourIn("blue"));
  assert.ok(hear("brighter").scene.light.strength > scene.light.strength);
  assert.equal(hear("undo").act, "undo");
  for (const t of ["play the wave", "make it wave"]) assert.equal(hear(t).play, scene.moves.find((m) => /wave/i.test(m.name)).name);
  assert.equal(hear("export it").act, "glb");
  for (const t of ["fix the login page", "what's the weather", "run the tests and tell me what broke"]) assert.equal(hear(t), null, t);
});
