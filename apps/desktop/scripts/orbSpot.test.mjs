// Checks on the orb's place and its caption's: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { captionSpot, GAP, SPOTS, spotAfter, spotIndex, WIDEST } from "../src/orbSpot.ts";

/** The room around the orb at a place on a screen, as Rust works it out. */
const at = (x, y, w = 1920, h = 1040, inset = 86) => {
  const cx = inset + x * (w - 2 * inset);
  const cy = inset + y * (h - 2 * inset);
  return { left: cx, top: cy, right: w - cx, bottom: h - cy, home: true };
};
const where = (r) => {
  const c = captionSpot(r);
  return `${c.side} ${c.grow}`;
};

test("the caption goes towards the middle of the screen from every place", () => {
  const got = Object.fromEntries(SPOTS.map((s) => [s.label, where(at(s.x, s.y))]));
  assert.deepEqual(got, {
    "Top left": "right down",
    Top: "below down",
    "Top right": "left down",
    Left: "right up",
    Right: "left up",
    "Bottom left": "right up",
    Bottom: "above up",
    "Bottom right": "left up",
  });
});

test("it fits on the screen wherever the orb is dragged, also on a small one", () => {
  for (const [w, h] of [[1920, 1040], [1280, 680], [700, 1200], [560, 400]]) {
    for (let x = 44; x <= w - 44; x += 23) {
      for (let y = 44; y <= h - 44; y += 23) {
        const r = { left: x, top: y, right: w - x, bottom: h - y, home: false };
        const c = captionSpot(r);
        if (c.side === "above" || c.side === "below") {
          assert.ok(Math.min(r.left, r.right) >= c.width / 2, `${w}x${h} at ${x},${y}`);
          assert.ok((c.side === "above" ? r.top : r.bottom) >= GAP + 92, `${w}x${h} at ${x},${y}`);
        } else {
          assert.ok(r[c.side] >= GAP + c.width, `${w}x${h} at ${x},${y}`);
          assert.ok((c.grow === "up" ? r.top : r.bottom) >= 92 - 28, `${w}x${h} at ${x},${y}`);
        }
        assert.ok(c.width <= WIDEST);
      }
    }
  }
});

test("a place kept by dragging is none of the eight", () => {
  assert.equal(SPOTS[spotIndex({ x: 1, y: 1, screen: null })].label, "Bottom right");
  assert.equal(spotIndex({ x: 0.31, y: 1.02, screen: "a" }), -1);
  assert.equal(spotIndex({ x: 1, y: 1, screen: "a" }), -1);
});

test("the arrow keys go to the next place that way, over the empty middle", () => {
  const go = (from, key) => SPOTS[spotAfter(SPOTS.findIndex((s) => s.label === from), key)].label;
  assert.equal(go("Top left", "ArrowRight"), "Top");
  assert.equal(go("Left", "ArrowRight"), "Right");
  assert.equal(go("Top", "ArrowDown"), "Bottom");
  assert.equal(go("Bottom right", "ArrowUp"), "Right");
  assert.equal(go("Bottom right", "ArrowRight"), "Bottom right");
  assert.equal(spotAfter(3, "Tab"), 3);
});
