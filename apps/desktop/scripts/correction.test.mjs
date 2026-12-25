import assert from "node:assert/strict";
import { test } from "node:test";
import { afterWords, whyStopped } from "../src/correction.ts";

test("words that aren't for the task go on to the usual commands", () => {
  assert.equal(afterWords("none", "volume up"), null);
});

test("a correction is shown as it was heard", () => {
  assert.equal(afterWords("corrected", " no, the other one ").text, "Changing it: “no, the other one”");
});

test("a spoken yes says that only a press counts", () => {
  const r = afterWords("pressYes", "yes");
  assert.match(r.text, /press Yes on the card/i);
  assert.equal(r.aloud, true);
});

test("why screen actions stopped is known, and anything else reads as Esc", () => {
  assert.equal(whyStopped("voice"), "voice");
  assert.equal(whyStopped("mouse"), "mouse");
  assert.equal(whyStopped("key"), "key");
  assert.equal(whyStopped("limit"), "limit");
  assert.equal(whyStopped(null), "esc");
  assert.equal(whyStopped("toString"), "esc");
});
