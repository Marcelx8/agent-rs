import assert from "node:assert/strict";
import { test } from "node:test";
import { keepDraft, readDraft } from "../src/methodDraft.ts";

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };

test("a half-changed method is kept, and dropped when it's saved or cancelled", () => {
  assert.equal(readDraft(), null);
  const d = { method: { name: "Mine", stages: [{ id: "a", angles: [] }] }, was: "mine", graph: true };
  keepDraft(d);
  assert.deepEqual(readDraft(), d);
  keepDraft(null);
  assert.equal(readDraft(), null);
});

test("a damaged draft is ignored instead of breaking the editor", () => {
  for (const bad of ["{", "null", '{"method":{}}', '{"method":{"stages":[]}}', '{"method":{"stages":[{"id":"a"}]}}']) {
    kept.set("agentrs.methodDraft", bad);
    assert.equal(readDraft(), null, bad);
  }
});
