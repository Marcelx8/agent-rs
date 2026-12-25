import test from "node:test";
import assert from "node:assert/strict";
import { measure, loudness, soundNote } from "../src/sound.ts";

const tone = (rate, seconds, hz, level, from = 0, to = seconds) =>
  Float32Array.from({ length: rate * seconds }, (_, i) => (i / rate >= from && i / rate < to ? level * Math.sin((2 * Math.PI * hz * i) / rate) : 0));

test("loudness matches the standard's own check tone, at any sample rate", () => {
  // BS.1770: a full-scale 997 Hz tone in one channel reads -3.01 LUFS.
  for (const rate of [44100, 48000, 96000]) assert.ok(Math.abs(loudness([tone(rate, 3, 997, 1)], rate) + 3.01) < 0.05, String(rate));
  const t = tone(48000, 3, 997, 0.1);
  assert.ok(Math.abs(loudness([t, t], 48000) + 20) < 0.05);
});

test("a silent or very short sound has no loudness", () => {
  assert.equal(loudness([new Float32Array(48000)], 48000), null);
  assert.equal(loudness([tone(48000, 1, 997, 1).slice(0, 4800)], 48000), null);
});

test("clipping and silence are found where they are", () => {
  const quiet = measure([tone(48000, 6, 440, 0.5, 1, 4)], 48000);
  assert.equal(quiet.clips.length, 0);
  assert.equal(quiet.silences.length, 2);
  assert.ok(Math.abs(quiet.silences[0][1] - 1) < 0.1 && Math.abs(quiet.silences[1][0] - 4) < 0.1);
  assert.ok(Math.abs(quiet.peak + 6.02) < 0.05);
  const hot = tone(48000, 2, 440, 2).map((v) => Math.max(-1, Math.min(1, v)));
  assert.ok(measure([hot], 48000).clips.length > 0);
  assert.match(soundNote("a.wav", quiet, (s) => `${Math.round(s)}s`), /a\.wav/);
});
