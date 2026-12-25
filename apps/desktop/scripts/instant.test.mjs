// One-word commands the orb must not take for a cough or a stray word.
import assert from "node:assert/strict";
import { test } from "node:test";
import { meant } from "../src/wake.ts";

test("one-word instant commands count as a request", () => {
  for (const w of ["Undo.", "redo", "Again.", "Louder", "quieter", "Minimize.", "minimise", "maximize", "maximise", "unmute"]) assert.ok(meant(w), w);
});

test("a stray word still doesn't", () => {
  for (const w of ["you", "Thank you.", "back", "copy", "so"]) assert.ok(!meant(w), w);
});
