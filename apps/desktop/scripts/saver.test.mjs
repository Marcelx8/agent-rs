import assert from "node:assert/strict";
import { test } from "node:test";
import { createSaver } from "../src/settingsSaver.ts";

/** Settings on screen, on disk, and what the footer was told. */
function setup() {
  const t = { shown: { theme: "dark", size: 1, name: "" }, disk: null, writes: 0, status: null, canUndo: false, fail: null, saved: [] };
  t.disk = { ...t.shown };
  t.saver = createSaver({
    read: () => t.shown,
    show: (s) => (t.shown = s),
    write: async (s) => {
      t.writes++;
      await new Promise((r) => setTimeout(r, 5));
      if (t.fail) throw t.fail;
      t.disk = s;
    },
    onStatus: (s, canUndo) => Object.assign(t, { status: s, canUndo }),
    onSaved: (before, now) => t.saved.push([before, now]),
    wait: 5,
  });
  return t;
}

test("a change shows at once and is saved a moment later, several as one write", async () => {
  const t = setup();
  for (const size of [2, 3, 4]) t.saver.change({ size });
  assert.equal(t.shown.size, 4);
  assert.equal(t.disk.size, 1);
  assert.equal(await t.saver.flush(), true);
  assert.deepEqual([t.disk.size, t.writes, t.status.phase, t.canUndo], [4, 1, "saved", true]);
  assert.deepEqual(t.saved.map(([b, n]) => [b.size, n.size]), [[1, 4]]);
});

test("a change made while another is being written is saved too", async () => {
  const t = setup();
  t.saver.change({ size: 2 });
  const first = t.saver.flush();
  await new Promise((r) => setTimeout(r, 1));
  t.saver.change({ theme: "light" });
  await first;
  await t.saver.flush();
  assert.deepEqual(t.disk, { theme: "light", size: 2, name: "" });
});

test("setting something to what it already is writes nothing", async () => {
  const t = setup();
  assert.equal(t.saver.change({ size: 1 }), false);
  await t.saver.flush();
  assert.equal(t.writes, 0);
});

test("a change that can't be saved goes back, and Try again saves it", async () => {
  const t = setup();
  t.fail = "disk full";
  t.saver.change({ size: 9 });
  assert.equal(await t.saver.flush(), false);
  assert.deepEqual([t.shown.size, t.status], [1, { phase: "failed", error: "disk full" }]);
  t.fail = null;
  assert.equal(await t.saver.retry(), true);
  assert.deepEqual([t.shown.size, t.disk.size, t.status.phase], [9, 9, "saved"]);
});

test("undo takes back one save at a time, and says where it was made", async () => {
  const t = setup();
  t.saver.change({ size: 2 }, "voice");
  await t.saver.flush();
  t.saver.change({ theme: "light" }, "general");
  assert.equal(await t.saver.undo(), "general");
  assert.deepEqual(t.disk, { theme: "dark", size: 2, name: "" });
  assert.equal(await t.saver.undo(), "voice");
  assert.deepEqual([t.disk.size, t.canUndo], [1, false]);
  assert.equal(await t.saver.undo(), undefined);
});

test("a new visit starts with nothing to undo", async () => {
  const t = setup();
  t.saver.change({ size: 2 });
  await t.saver.flush();
  t.saver.fresh();
  assert.deepEqual([t.canUndo, t.status.phase], [false, "idle"]);
  await t.saver.undo();
  assert.equal(t.disk.size, 2);
});

test("a slider drag that rests on the way is one change to undo", async () => {
  const t = setup();
  const rest = () => new Promise((r) => setTimeout(r, 30));
  t.saver.change({ theme: "light" });
  t.saver.hold(true);
  await rest();
  t.saver.change({ size: 2 });
  await rest();
  assert.deepEqual([t.shown.size, t.disk.size], [2, 1]);
  t.saver.change({ size: 3 });
  t.saver.hold(false);
  await rest();
  assert.deepEqual([t.disk.size, t.writes], [3, 2]);
  await t.saver.undo();
  assert.deepEqual(t.disk, { theme: "light", size: 1, name: "" });
  await t.saver.undo();
  assert.equal(t.disk.theme, "dark");
});
