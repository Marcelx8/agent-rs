import assert from "node:assert/strict";
import { test } from "node:test";
import { afterPart, progress } from "../src/checklist.ts";

const part = (text, state = "todo", why = "") => ({ text, state, why });

test("the pill names the part it's on, and the step", () => {
  const parts = [part("mute Slack", "done"), part("open Spotify"), part("next song")];
  assert.equal(progress(parts), "2 of 3: open Spotify");
  assert.equal(progress(parts, 'press "Play"'), '2 of 3: open Spotify · press "Play"');
});

test("a blocked part doesn't hold the count back", () => {
  const parts = [part("mute Slack", "blocked", "it isn't open"), part("open Spotify")];
  assert.equal(progress(parts), "2 of 2: open Spotify");
});

test("with every part settled it's finishing up", () => {
  assert.equal(progress([part("mute Slack", "done")]), "Finishing up…");
});

test("the orb shows a part when it's settled, not when nothing changed", () => {
  const before = [part("mute Slack"), part("open Spotify"), part("next song")];
  const after = [part("mute Slack", "done"), part("open Spotify"), part("next song")];
  assert.equal(afterPart(before, after), "mute Slack: done. 2 parts left.");
  assert.equal(afterPart(after, after), null);
  const last = [after[0], after[1], part("next song", "blocked", "nothing is playing")];
  assert.equal(afterPart(after, last), "next song: blocked, nothing is playing. 1 part left.");
});

test("a new list is read as its length, and the end speaks for itself", () => {
  assert.equal(afterPart([], [part("a"), part("b")]), "2 parts. First: a.");
  assert.equal(afterPart([part("a")], [part("a", "done")]), null);
});
