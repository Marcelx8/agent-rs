import assert from "node:assert/strict";
import { test } from "node:test";
import { follows, restAt, scrolled } from "../src/scroll.ts";

const box = (top, full = 2000, view = 500) => ({ top, full, view });

test("a sent message and a short answer rest at the bottom", () => {
  assert.equal(restAt("end", box(0), null), 1500);
  assert.equal(restAt("reply", box(0), 1800), 1500);
  assert.equal(restAt("reply", box(0), null), 1500);
  assert.equal(restAt("end", box(0, 300), null), 0);
});

test("a long answer rests on its first line", () => {
  assert.equal(restAt("reply", box(0), 900), 884);
  assert.equal(restAt("reply", box(0), 5), 0);
});

test("scrolling up stops the app moving the view, and the bottom takes it back", () => {
  assert.equal(scrolled("end", box(1200), 1500), "free");
  assert.equal(restAt("free", box(1200), 900), 1200);
  assert.equal(scrolled("free", box(1300), 1200), "free");
  assert.equal(scrolled("free", box(1450), 1200), "end");
});

test("the app's own moves and a shrinking page aren't yours", () => {
  assert.equal(scrolled("reply", box(884), 884), "reply");
  assert.equal(scrolled("end", box(1400, 1900), 1500), "end");
  assert.equal(scrolled("reply", box(1400, 1900), 1500), "reply");
});

test("reading on through a long answer is left alone", () => {
  assert.equal(scrolled("reply", box(1000), 884), "free");
});

test("scrolling down a little during a turn still ends on the answer", () => {
  assert.equal(scrolled("end", box(700), 600), "end");
});

test("text that is still being written doesn't move the view", () => {
  assert.equal(follows(true, false, "end"), false);
  assert.equal(follows(true, true, "end"), true);
  assert.equal(follows(false, false, "reply"), true);
  assert.equal(follows(false, false, "free"), false);
});
