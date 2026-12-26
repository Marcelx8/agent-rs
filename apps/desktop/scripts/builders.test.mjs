// Making something in 3D: the words that go in the message box, and what the
// app comes with to start from.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { askFor, BUILT_IN, drawingWords, fileName, wrongWith } from "../src/builders/builders.ts";
import { readCharacter } from "../src/character/character.ts";
import { readScene } from "../src/scene/scene.ts";

const starter = (name) => readFileSync(new URL(`../src/builders/starters/${name}`, import.meta.url), "utf8");

test("the ones to start from open without a mistake", () => {
  for (const n of ["wren", "tam", "pip"]) assert.deepEqual(readCharacter(starter(`${n}.character.json`)).problems, [], n);
  assert.deepEqual(readScene(starter("moss.scene.json")).problems, []);
});

test("asking Claude names the skill, the file and the drawings", () => {
  const t = askFor({ makes: "character", words: " a courier with silver hair ", name: "Zoë Courier!", pictures: 2, skill: true });
  assert.match(t, /^Make a character with the agentrs-studio:character skill: a courier with silver hair\. /);
  assert.match(t, /The 2 pictures are drawings of the same character/);
  assert.match(t, /Save it as `zoe-courier\.character\.json`\./);
  assert.match(t, /look at the picture/);
  assert.match(askFor({ makes: "scene", words: "A lamp!", skill: true }), /^Make a 3D scene with the agentrs-studio:scene skill: A lamp! Save it under a short name that ends in `\.scene\.json`\./);
  assert.match(askFor({ makes: "character", words: "", pictures: 1, skill: true }), /skill\. The picture is the drawing/);
});

test("another agent changes a file that's there, and is told of no skill", () => {
  const t = askFor({ makes: "character", words: "A baker", file: "new.character.json" });
  assert.equal(t, "Change `new.character.json` into this: A baker. Keep it one valid JSON file with the same fields.");
});

test("your own builder brings its rules, and works without words", () => {
  const own = { name: "Shopkeepers", rules: "Four heads tall.\nAn apron.\n" };
  const t = askFor({ makes: "character", words: "", file: "a.character.json", own, skill: true });
  assert.match(t, /^Change `a\.character\.json` with the agentrs-studio:character skill to follow the rules below\./);
  assert.ok(t.endsWith('Follow the rules of my builder "Shopkeepers":\nFour heads tall.\nAn apron.'));
  assert.doesNotMatch(askFor({ makes: "scene", words: "x", own: { name: "Y", rules: " " } }), /rules/);
});

test("file names are safe on Windows", () => {
  assert.equal(fileName("  ../CON: a\\b?.txt "), "con-a-b-txt");
  assert.equal(fileName("???"), "new");
  assert.equal(fileName("Élan  Vítal"), "elan-vital");
});

test("a builder needs a name, and rules or a file", () => {
  assert.match(wrongWith({ name: " - ", rules: "x", start: "" }), /name/);
  assert.match(wrongWith({ name: "A", rules: " ", start: "" }), /rules/);
  assert.match(wrongWith({ name: "A", rules: "x".repeat(4001), start: "" }), /4000/);
  assert.equal(wrongWith({ name: "A", rules: "", start: "{}" }), "");
});

test("the drawing it asks for has every side of one character", () => {
  assert.match(drawingWords("a baker "), /front, side and back.*The character: a baker$/s);
  assert.deepEqual(BUILT_IN.map((b) => b.id), ["character", "scene", "photo"]);
});
