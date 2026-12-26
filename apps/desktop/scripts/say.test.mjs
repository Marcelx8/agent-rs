// What you say to an open beat, and the changes it makes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BAR, dropPart, harder, hold, isDrum, partOf, readBeat, rowsFor, shift, stepsOf, toggle, transpose, withBars, writeBeat } from "../src/beat/beat.ts";
import { hearBeat, SAYS } from "../src/beat/say.ts";

const { beat } = readBeat(readFileSync(new URL("./samples/night-drive.beat.json", import.meta.url), "utf8"));
const now = { part: "verse", track: "Bass" };
const say = (t, b = beat, n = now) => hearBeat(b, t, n);
const track = (h, name) => h.beat.tracks.find((t) => t.name === name);

test("everything on the list of examples is understood", () => {
  for (const s of SAYS) assert.ok(say(s), s);
});

test("a spoken change is the change the buttons make", () => {
  assert.equal(say("make it faster please").beat.bpm, beat.bpm + 6);
  assert.equal(say("set the tempo to a hundred and twenty").beat.bpm, 120);
  const louder = say("louder drums");
  for (const t of beat.tracks) assert.equal(track(louder, t.name).level > t.level, isDrum(t) && t.level < 1, t.name);
  assert.equal(track(say("mute the bass"), "Bass").mute, true);
  assert.deepEqual(say("only the drums").only, beat.tracks.filter(isDrum).map((t) => t.name));
  assert.equal(track(say("a lot more echo on the melody"), "Melody").echo > beat.tracks.find((t) => t.name === "Melody").echo, true);
  assert.equal(track(say("make it darker"), "Bass").tone < beat.tracks.find((t) => t.name === "Bass").tone, true);
});

test("steps can be put in by voice, on a sound that's there or a new one", () => {
  const h = say("add a cowbell on every beat");
  assert.deepEqual(partOf(h.beat, "verse").lines.Cowbell.slice(0, 5).map((n) => n.at), [0, 4, 8, 12, 16]);
  assert.deepEqual(partOf(say("put a clap on two and four").beat, "verse").lines.Clap.slice(0, 3).map((n) => n.at), [4, 12, 20]);
});

test("a feeling, a question or a long story isn't for the beat", () => {
  for (const s of ["make it sadder", "what's the weather", "fix the login page", "something more like a sunrise over the sea", "", "commit this and push it"]) assert.equal(say(s), null, s);
});

test("the last part, the last track and an unknown sound stay safe", () => {
  const one = beat.parts.slice(1).reduce((b, p) => dropPart(b, p.name), beat);
  assert.equal(one.parts.length, 1);
  assert.equal(say(`delete the ${one.parts[0].name}`, one, { part: one.parts[0].name, track: null }), null);
  assert.equal(say("add a kazoo"), null);
});

test("a longer part repeats, a shorter one is cut, and the file reads back the same", () => {
  const p = beat.parts[1];
  const long = withBars(beat, p.name, p.bars * 2);
  const kick = (b) => partOf(b, p.name).lines.Kick.map((n) => n.at);
  assert.deepEqual(kick(long), [...kick(beat), ...kick(beat).map((at) => at + stepsOf(p))]);
  assert.deepEqual(kick(withBars(long, p.name, p.bars)), kick(beat));
  assert.ok(partOf(withBars(beat, p.name, 1), p.name).lines.Bass.every((n) => n.at + n.long <= BAR));
  assert.deepEqual(readBeat(writeBeat(long)).beat, long);
});

test("notes are held, moved and never land on each other", () => {
  let b = { ...beat, parts: [{ name: "A", bars: 1, lines: {} }], song: ["A"] };
  const line = () => partOf(b, "A").lines.Bass.map((n) => [n.at, n.long, n.pitch]);
  b = toggle(b, "A", "Bass", 0, 40, 2);
  b = toggle(b, "A", "Bass", 8, 43, 2);
  b = hold(b, "A", "Bass", 0, 99);
  assert.deepEqual(line(), [[0, 8, 40], [8, 2, 43]]);
  b = shift(b, "A", "Bass", { at: 8, pitch: 43 }, { at: 12, pitch: 45 });
  assert.deepEqual(line(), [[0, 8, 40], [12, 2, 45]]);
  assert.equal(shift(b, "A", "Bass", { at: 12, pitch: 45 }, { at: 3, pitch: 40 }), b);
  assert.equal(transpose(b, 200), b);
  assert.deepEqual([1, 1.25, 0.5].map(harder), [1.25, 0.5, 1]);
  for (const rows of [rowsFor([], true), rowsFor(partOf(b, "A").lines.Bass, true)]) assert.ok(rows.length >= 13 && rows[0] > rows.at(-1));
});

test("a page hears its own orders and leaves the rest", async () => {
  const { hearPage, SAYS } = await import("../src/pageSay.ts");
  for (const s of SAYS) assert.ok(hearPage(s), s);
  assert.equal(hearPage("Can you make this game work without the internet, please?")?.order, "offline");
  assert.equal(hearPage("show it on a phone")?.order, "phone");
  assert.equal(hearPage("reload")?.order, "again");
  for (const s of ["start it", "make the header work on a phone", "make it blue", "full stop now it's broken", "point the arrow left"]) assert.equal(hearPage(s), null, s);
});
