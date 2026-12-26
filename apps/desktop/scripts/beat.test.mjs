// Beats: the file a session writes, what the Studio changes in it, and the sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addTrack, copyPart, dropTrack, noteName, partOf, pitchOf, readBeat, songTime, stepsOf, toggle, withTrack, writeBeat } from "../src/beat/beat.ts";
import { midi, renderPart, renderSong, Voices, wav } from "../src/beat/synth.ts";

const source = readFileSync(new URL("./samples/night-drive.beat.json", import.meta.url), "utf8");
const { beat, problems } = readBeat(source);

test("a good file reads clean and writes back to the same music", () => {
  assert.deepEqual(problems, []);
  assert.deepEqual(readBeat(writeBeat(beat)).beat, beat);
});

test("a broken file says what's wrong and never throws", () => {
  for (const s of ["", "{", "[]", "null", '{"tracks":3}', '{"bpm":"fast","tracks":[{"name":"x","sound":"kazoo"}],"parts":[{"name":"A","bars":999}]}']) {
    const r = readBeat(s);
    assert.ok(r.problems.length > 0, s);
  }
});

test("notes and their names go both ways", () => {
  assert.deepEqual([pitchOf("C4"), pitchOf("F#3"), pitchOf("Bb2"), pitchOf("H9")], [60, 54, 46, null]);
  assert.equal(noteName(60), "C4");
});

test("loud and soft are read on either side of the length", () => {
  const play = (line) => readBeat(JSON.stringify({ bpm: 90, tracks: [{ name: "keys", sound: "keys" }], parts: { A: { bars: 1, keys: line } }, song: ["A"] }));
  const [end, middle] = ["C3+E3:4~ .:4 A2:8!", "C3+E3~:4 .:4 A2!:8"].map(play);
  assert.deepEqual([end.problems, middle.problems], [[], []]);
  assert.deepEqual(middle.beat, end.beat);
  assert.deepEqual(end.beat.parts[0].lines.keys.map((n) => [n.at, n.long, n.hard]), [[0, 4, 0.5], [0, 4, 0.5], [8, 8, 1.25]]);
  assert.match(writeBeat(middle.beat), /C3\+E3:4~ \.:4 A2:8!/);
});

test("a step goes on and off again", () => {
  const drum = beat.tracks.find((t) => t.sound === "kick").name;
  const part = beat.parts[0].name;
  const on = (b) => partOf(b, part).lines[drum]?.some((n) => n.at === 3) ?? false;
  const once = toggle(beat, part, drum, 3, null);
  assert.notEqual(on(once), on(beat));
  assert.equal(on(toggle(once, part, drum, 3, null)), on(beat));
});

test("tracks and parts are added, copied and taken out whole", () => {
  const more = addTrack(beat, "bell");
  assert.equal(more.tracks.length, beat.tracks.length + 1);
  const name = more.tracks.at(-1).name;
  assert.deepEqual(dropTrack(more, name).tracks, beat.tracks);
  const [copied, fresh] = copyPart(beat, beat.parts[0].name);
  assert.deepEqual(partOf(copied, fresh).lines, beat.parts[0].lines);
  assert.equal(new Set(copied.parts.map((p) => p.name)).size, beat.parts.length + 1);
});

const RATE = 22050;
test("a part sounds: no broken samples, not clipped, and mute is silent", () => {
  const voices = new Voices(RATE);
  const loud = ({ l, r }) => [l, r].reduce((m, c) => c.reduce((a, v) => (Number.isFinite(v) ? Math.max(a, Math.abs(v)) : Infinity), m), 0);
  const p = beat.parts.find((x) => Object.keys(x.lines).length);
  const peak = loud(renderPart(beat, p, voices));
  assert.ok(peak > 0.05 && peak < 4, `peak ${peak}`);
  const quiet = beat.tracks.reduce((b, t) => withTrack(b, t.name, { mute: true }), beat);
  assert.equal(loud(renderPart(quiet, p, voices)), 0);
});

test("the song is as long as its parts, and its WAV and MIDI are real files", () => {
  const short = { ...beat, song: [beat.song[0]] };
  const s = renderSong(short, new Voices(RATE));
  assert.ok(s.l.length / RATE >= songTime(short) && s.l.length / RATE < songTime(short) + 6);
  const w = wav(s, RATE);
  assert.equal(new TextDecoder().decode(w.slice(0, 4)) + new TextDecoder().decode(w.slice(8, 12)), "RIFFWAVE");
  assert.equal(w.length, 44 + s.l.length * 4);
  const m = midi(beat);
  assert.equal(new TextDecoder().decode(m.slice(0, 4)), "MThd");
  assert.equal(new DataView(m.buffer).getUint16(10), beat.tracks.length + 1);
  assert.ok(stepsOf(beat.parts[0]) % 16 === 0);
});
