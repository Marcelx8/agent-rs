import assert from "node:assert/strict";
import { test } from "node:test";
import { captions } from "../src/caption.ts";

function start(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const seen = [];
  const c = captions(() => seen.push(c.now()));
  return { c, seen, pass: (ms) => t.mock.timers.tick(ms) };
}

test("a line goes away by itself, with nothing else happening", (t) => {
  const { c, seen, pass } = start(t);
  c.say("Paused. I'm not listening.", 4000);
  pass(3900);
  assert.deepEqual(seen, ["Paused. I'm not listening."]);
  pass(200);
  assert.deepEqual(seen, ["Paused. I'm not listening.", ""]);
});

test("a newer line gets its own full time", (t) => {
  const { c, seen, pass } = start(t);
  c.say("one", 4000);
  pass(3000);
  c.say("two", 4000);
  pass(3000);
  assert.equal(c.now(), "two");
  pass(1100);
  assert.deepEqual(seen, ["one", "two", ""]);
});

test("a line taken away early stays away", (t) => {
  const { c, seen, pass } = start(t);
  c.say("I need your yes", 60_000);
  c.clear();
  assert.equal(c.now(), "");
  pass(61_000);
  assert.deepEqual(seen, ["I need your yes"]);
});
