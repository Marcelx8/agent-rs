import assert from "node:assert/strict";
import { test } from "node:test";
import { boxSessions, find, marked, sessionOrder } from "../src/find.ts";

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

test("typing the name of the session you're in stays in it, and doesn't end or archive it", () => {
  const box = (tasks, selected) => [
    ...boxSessions(tasks, selected, () => false).map(({ task, quiet }) => ({ id: task.id, group: "Sessions", label: task.name, words: "session", quiet })),
    { id: "end", group: "Actions", label: `End "${tasks.find((t) => t.id === selected).name}"`, words: "stop session this" },
    { id: "archive", group: "Actions", label: `Archive "${tasks.find((t) => t.id === selected).name}"`, words: "hide session this" },
  ];
  const tasks = [
    { id: "here", name: "Nine chat", updatedAt: 9, archived: false },
    { id: "other", name: "Old chat", updatedAt: 1, archived: false },
    { id: "main", name: "Main session", updatedAt: 5, archived: false, role: "main" },
  ];
  const first = (selected, text) => find(box(tasks, selected), text).flatMap((g) => g.entries.map((e) => e.id));
  for (const text of ["nine chat", "Nine", "ine ch"]) assert.equal(first("here", text)[0], "here", text);
  assert.equal(first("here", "chat")[0], "other");
  assert.equal(first("main", "main session")[0], "main");
  assert.equal(first("here", "end")[0], "end");
  assert.equal(first("here", "archive nine")[0], "archive");
  assert.deepEqual(first("here", ""), ["other", "end", "archive"]);
});

test("the words you typed are marked in what was said", () => {
  const hits = (text, q) => marked(text, q).filter((p) => p.hit).map((p) => p.text);
  assert.deepEqual(marked("The Pricing page", "pricing"), [
    { text: "The ", hit: false },
    { text: "Pricing", hit: true },
    { text: " page", hit: false },
  ]);
  assert.deepEqual(hits("use a+b (or a)", "a+b (or"), ["a+b", "(or"]);
  assert.deepEqual(hits("anything", "  "), []);
});
