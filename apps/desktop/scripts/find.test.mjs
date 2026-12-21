import assert from "node:assert/strict";
import { test } from "node:test";
import { find, sessionOrder } from "../src/find.ts";

const ENTRIES = [
  { id: "s1", group: "Sessions", label: "Fix the voice bug", words: "session agent-rs claude" },
  { id: "s2", group: "Sessions", label: "Old notes", words: "session archived", quiet: true },
  { id: "a1", group: "Actions", label: "New session, choosing folder and agent", words: "start create" },
  { id: "a2", group: "Actions", label: "Settings", words: "preferences" },
  { id: "p1", group: "Settings", label: "Theme", words: "settings General dark light", quiet: true },
  { id: "p2", group: "Settings", label: "Voice blend", words: "settings Voice", quiet: true },
];
const ids = (text) => find(ENTRIES, text).flatMap((g) => g.entries.map((e) => e.id));

test("with nothing typed it lists sessions and actions, not every setting", () => {
  assert.deepEqual(ids("  "), ["s1", "a1", "a2"]);
});

test("everyday words find things, whatever the case or order", () => {
  assert.deepEqual(ids("DARK"), ["p1"]);
  assert.deepEqual(ids("agent new"), ["a1"]);
  assert.deepEqual(ids("archived"), ["s2"]);
  assert.deepEqual(ids("zebra"), []);
});

test("the best match comes first, with its heading", () => {
  assert.deepEqual(find(ENTRIES, "voice").map((g) => g.group), ["Settings", "Sessions"]);
  assert.equal(ids("settings")[0], "a2");
});

test("sessions waiting on you come first, then the newest used", () => {
  const tasks = [{ id: "a", updatedAt: 1 }, { id: "b", updatedAt: 3 }, { id: "c", updatedAt: 2 }];
  assert.deepEqual(sessionOrder(tasks, (id) => id === "a").map((t) => t.id), ["a", "b", "c"]);
});
