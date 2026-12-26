// Checks on the companion orb's particles: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { CALM_MS, CHANGE_S, COUNT, EDGE, Field, LOOK, frameRate } from "../src/orb/field.ts";

const PHASES = Object.keys(LOOK);
const furthest = (f) => {
  let far = 0;
  for (let i = 0; i < COUNT; i++) far = Math.max(far, Math.hypot(...f.now.subarray(i * 4, i * 4 + 3)));
  return far;
};
const run = (f, seconds, level = 0.5) => {
  for (let t = 0; t < seconds; t += 1 / 30) f.step(1 / 30, level);
};

test("every particle stays inside the glass, however loud it is", () => {
  for (const phase of PHASES)
    for (const level of [0, 1]) {
      const f = new Field(phase);
      for (let i = 0; i < 300; i++) {
        f.step(1 / 30, level);
        assert.ok(furthest(f) <= EDGE, `${phase} at level ${level}: ${furthest(f)}`);
      }
      assert.ok(f.now.every(Number.isFinite), phase);
    }
});

test("a change of state glides: no particle jumps, even when interrupted", () => {
  for (const from of PHASES)
    for (const to of PHASES) {
      if (from === to) continue;
      const f = new Field(from);
      run(f, 1);
      f.become(to);
      run(f, 0.3);
      const was = f.now.slice();
      f.become(from);
      f.step(1 / 60, 0.5);
      for (let i = 0; i < f.now.length; i++) assert.ok(Math.abs(f.now[i] - was[i]) < 0.05, `${from} to ${to}`);
    }
});

test("paused, stopped and error settle, then nothing is drawn", () => {
  for (const phase of ["paused", "stopped", "error"]) {
    const f = new Field("thinking");
    run(f, 1);
    f.become(phase);
    assert.equal(frameRate(f, 0), 30);
    run(f, CHANGE_S + 0.1);
    assert.equal(frameRate(f, 1000), 0);
    const was = f.now.slice();
    f.step(1 / 30, 1);
    assert.deepEqual(f.now, was);
  }
});

test("it slows down while it waits", () => {
  const f = new Field("listening");
  assert.equal(frameRate(f, 1000), 20);
  assert.equal(frameRate(f, CALM_MS + 1), 10);
});

test("hearing you spreads the particles with your voice", () => {
  const size = (level) => {
    const f = new Field("hearing");
    run(f, 1, level);
    return furthest(f);
  };
  assert.ok(size(1) > size(0) + 0.2);
});

test("with less motion, each state is a still picture of its own", () => {
  const f = new Field("starting");
  const pictures = PHASES.map((p) => (f.still(p), f.now.join()));
  assert.equal(new Set(pictures).size, pictures.length);
});
