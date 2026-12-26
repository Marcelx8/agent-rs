// The skills that teach sessions the Studio's files have to be right about
// them: every example opens without a problem, and every name is there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DRUMS, TONES, readBeat, songTime } from "../src/beat/beat.ts";
import { BACKS, BONES, EARS, FRINGES, GARMENTS, MOUTHS, NECKS, SHOES, WEAR, readCharacter } from "../src/character/character.ts";
import { FINISHES, SHAPES, readScene } from "../src/scene/scene.ts";

const skill = (name) => readFileSync(new URL(`../src-tauri/teach/skills/${name}/SKILL.md`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const example = (text) => /```json\n([\s\S]*?)```/.exec(text)[1];

test("the beat skill's example plays, and it names every sound", () => {
  const text = skill("beat");
  const { beat, problems } = readBeat(example(text));
  assert.deepEqual(problems, []);
  assert.ok(songTime(beat) > 10);
  // Lines that don't fill their part evenly are the mistake it warns about.
  const raw = JSON.parse(example(text));
  for (const [name, part] of Object.entries(raw.parts))
    for (const t of raw.tracks.filter((t) => TONES.includes(t.sound) && part[t.name])) {
      const steps = part[t.name].split(" ").reduce((n, w) => n + Number(/:(\d+)/.exec(w)?.[1] ?? 1), 0);
      assert.equal((part.bars * 16) % steps, 0, `${name}, ${t.name}: ${steps} steps`);
    }
  for (const s of [...DRUMS, ...TONES]) assert.match(text, new RegExp(`\\b${s}\\b`), s);
});

test("the scene skill's example opens, and it names every shape and finish", () => {
  const text = skill("scene");
  const { scene, problems } = readScene(example(text));
  assert.deepEqual(problems, []);
  assert.equal(scene.moves[0].name, "Wave");
  for (const s of [...SHAPES, ...FINISHES]) assert.match(text, new RegExp(`\\b${s}\\b`), s);
});

test("the character skill's example opens, and it names everything a character can have", () => {
  const text = skill("character");
  const { character, problems } = readCharacter(example(text));
  assert.deepEqual(problems, []);
  assert.equal(character.moves[0].name, "Salute");
  const bones = BONES.map((b) => b.replace(/^(left|right) /, ""));
  const keys = Object.values(WEAR).flatMap((w) => Object.keys(w));
  for (const s of [...FRINGES, ...BACKS, ...MOUTHS, ...EARS, ...NECKS, ...SHOES, ...GARMENTS, ...bones, ...keys]) assert.match(text, new RegExp(`\\b${s}\\b`), s);
});

test("they stay short, because every session carries the descriptions", () => {
  for (const name of ["beat", "scene", "character", "comfy"]) {
    const text = skill(name);
    assert.ok(/description: (.*)/.exec(text)[1].length < 420, name);
    assert.ok(text.length < 7500, `${name}: ${text.length}`);
  }
});
