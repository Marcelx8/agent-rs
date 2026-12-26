// Characters: the file, the body made from it, the words, and the .glb.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BONES, readCharacter, writeCharacter } from "../src/character/character.ts";
import { assemble } from "../src/character/build.ts";
import { hearCharacter } from "../src/character/say.ts";
import { Shaper } from "../src/character/shape.ts";
import { toGlb } from "../src/scene/build.ts";

const read = (n) => readCharacter(readFileSync(new URL(`../src/builders/starters/${n}.character.json`, import.meta.url), "utf8")).character;
const [wren, tam, pip] = ["wren", "tam", "pip"].map(read);
const shapes = new Map([wren, tam, pip].map((c) => [c.name, new Shaper().make(c, true)]));

test("a file writes back the same", () => {
  for (const c of [wren, tam, pip]) assert.deepEqual(readCharacter(writeCharacter(c)).character, c, c.name);
});

test("mistakes are said in words and never stop it", () => {
  for (const junk of ["", "{", "[]", "null"]) assert.throws(() => readCharacter(junk), /This isn't a character file yet/);
  for (const bad of ['{"character":1,"hair":4,"wear":{},"face":[]}', '{"character":1,"wear":[{"kind":"wings"},null,7],"hair":{"back":"mullet"},"tall":"big","moves":[{"parts":{"tail":[]}}]}']) {
    const { character, problems } = readCharacter(bad);
    assert.ok(problems.length, bad);
    assert.ok(problems.every((p) => typeof p === "string" && !/undefined|\[object/.test(p)), problems.join());
    assert.ok(character.tall > 0);
  }
  assert.deepEqual(readCharacter('{"character":1,"wear":[{"kind":"belt","sleeve":1}]}').problems, ["The belt has sleeve, which it doesn't know. It takes color, trim, inside, high, wide."]);
  assert.match(readCharacter('{"character":1,"hair":{"length":2}}').problems[0], /^The hair has length, which it doesn't know\. It takes color, tips, /);
});

test("every point is a number, and hangs on bones that add up to one", () => {
  for (const [name, s] of shapes) {
    assert.deepEqual(BONES.filter((b) => !s.joints.some((j) => j.name === b)), [], name);
    for (const { name: part, solid } of s.drawn) {
      const n = solid.p.length / 3;
      for (const [k, a] of Object.entries(solid)) assert.ok(a.every(Number.isFinite), `${name}, ${part}: ${k}`);
      assert.ok(solid.i.every((v) => v < n), `${name}, ${part}`);
      const weights = Object.values(solid).find((a) => a instanceof Float32Array && a.length === n * 4 && a.slice(0, 4).every((x) => x >= 0) && Math.abs(a[0] + a[1] + a[2] + a[3] - 1) < 0.01);
      assert.ok(weights, `${name}, ${part} hangs on bones`);
      for (let v = 0; v < n; v++) assert.ok(Math.abs(weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3] - 1) < 0.01, `${name}, ${part}, ${v}`);
    }
  }
});

test("it's as tall as the file says and stands on the ground", () => {
  for (const c of [wren, tam, pip]) {
    const ys = shapes.get(c.name).drawn.filter((d) => !/^Hair/.test(d.name)).flatMap(({ solid: { p } }) => [...p].filter((_, i) => i % 3 === 1));
    const [low, high] = ys.reduce(([a, b], y) => [Math.min(a, y), Math.max(b, y)], [9, -9]);
    assert.ok(Math.abs(low) < 0.01, `${c.name} stands at ${low}`);
    assert.ok(Math.abs(high - c.tall) < c.tall * 0.06, `${c.name}: ${high} for ${c.tall}`);
  }
});

test("the exported file opens again with its bones and moves", async () => {
  // Node has no FileReader or canvas, so this goes without the painted face.
  globalThis.FileReader ??= class {
    readAsArrayBuffer(b) {
      void b.arrayBuffer().then((r) => ((this.result = r), this.onloadend?.()));
    }
  };
  const s = shapes.get(wren.name);
  const { root, clips } = assemble(wren, { ...s, pictures: {} }, { look: "plain" });
  const glb = await toGlb(root, clips);
  const back = await new GLTFLoader().parseAsync(glb.buffer, "");
  const bones = [];
  back.scene.traverse((o) => o.isBone && bones.push(o));
  assert.equal(bones.length, s.joints.length);
  assert.deepEqual(back.animations.map((a) => a.name), ["Idle", "Walk", "Run", "Wave"]);
  const skins = [];
  back.scene.traverse((o) => o.isSkinnedMesh && skins.push(o));
  assert.equal(skins.length, s.drawn.length);
  // It really walks: a foot moves when the clip plays.
  const foot = bones.find((b) => /left.foot/i.test(b.name));
  const mixer = new THREE.AnimationMixer(back.scene);
  mixer.clipAction(back.animations[1]).play();
  const at = [0, back.animations[1].duration / 2].map((t) => (mixer.setTime(t), back.scene.updateMatrixWorld(true), foot.getWorldPosition(new THREE.Vector3())));
  assert.ok(at[0].distanceTo(at[1]) > 0.2, `${at[0].distanceTo(at[1])}`);
});

test("you can say what to change", () => {
  const moves = ["Idle", "Walk", "Run", "Wave"];
  const hear = (t) => hearCharacter(wren, t, moves);
  assert.equal(hear("give her a ponytail").character.hair.back, "ponytail");
  assert.ok(hear("longer hair").character.hair.long > wren.hair.long);
  assert.equal(hear("walk").play, "Walk");
  assert.equal(hear("take off the belt").character.wear.find((w) => w.kind === "belt").hide, true);
  assert.equal(hear("what's the weather like"), null);
});
