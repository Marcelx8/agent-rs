import assert from "node:assert/strict";
import { test } from "node:test";
import { sentPrompts, step } from "../src/recall.ts";

const p = (text, more = {}) => ({ kind: "prompt", text, ...more });
const list = () => ["one", "two", "three"];

test("only your own messages, without repeats in a row", () => {
  const log = [p("one"), { kind: "assistant", text: "hi" }, p("two"), p("two"), p("a brief", { from: "Main" }), p("  "), p("one")];
  assert.deepEqual(sentPrompts(log), ["one", "two", "one"]);
});

test("the text added for a picture stays out", () => {
  const added = 'Picture 1, shot.png, text read from the picture on this computer:\n```text\nSave\n\nCancel\n```';
  const marks = 'Numbered marks on picture 1:\n1. button "Save"';
  assert.deepEqual(sentPrompts([p(`what's this?\n\n${added}`), p(added), p(`and here\n\n${marks}`)]), ["what's this?", "and here"]);
  assert.deepEqual(sentPrompts([p("Picture 1, please:\nmake it blue")]), ["Picture 1, please:\nmake it blue"]);
});

test("Up goes back, Down comes forward to what you were typing", () => {
  let s = step(null, -1, "draft", list);
  assert.equal(s.text, "three");
  s = step(s.now, -1, s.text, list);
  assert.equal(s.text, "two");
  s = step(s.now, 1, s.text, list);
  assert.equal(s.text, "three");
  s = step(s.now, 1, s.text, list);
  assert.deepEqual(s, { now: null, text: "draft" });
});

test("it stops at the oldest, and Down alone does nothing", () => {
  const first = step(null, -1, "", () => ["only"]);
  assert.equal(step(first.now, -1, first.text, list), null);
  assert.equal(step(null, 1, "", list), null);
  assert.equal(step(null, -1, "", () => []), null);
});

test("a changed prompt counts as your own text", () => {
  const s = step(null, -1, "", list);
  const again = step(s.now, -1, "three, but blue", list);
  assert.equal(again.text, "three");
  assert.equal(again.now.draft, "three, but blue");
  assert.equal(step(s.now, 1, "three, but blue", list), null);
});

test("a message that arrives meanwhile doesn't shift your place", () => {
  const s = step(null, -1, "", list);
  assert.equal(step(s.now, -1, s.text, () => [...list(), "four"]).text, "two");
});
