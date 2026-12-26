// The Files tab: order, groups, arrow keys and what you can say to it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { arrowTo, endOf, groupFiles, hearFiles, newest } from "../src/files.ts";

const f = (path, modified, kind = "image", from = undefined) => ({ taskId: "t", path, name: path.split("/").at(-1), kind, size: 1, modified, from });

test("newest first, and files written together go by name with numbers in order", () => {
  const files = [f("a10.png", 5), f("a2.png", 5), f("z.png", 9)].sort(newest);
  assert.deepEqual(files.map((c) => c.name), ["z.png", "a2.png", "a10.png"]);
});

test("one group per folder and session, the newest first, by name inside", () => {
  const g = groupFiles([f("wood/n.png", 1), f("wood/a.png", 2), f("top.html", 9, "page"), f("wood\\b.png", 3), f("wood/a.png", 4, "image", "Tree")]);
  assert.deepEqual(g.map((x) => [x.from, x.folder, x.files.map((c) => c.name).length]), [[null, "", 1], ["Tree", "wood", 1], [null, "wood", 3]]);
  assert.equal(g[2].files[0].name, "a.png");
});

test("a long name is cut before its last words, not inside them", () => {
  const cut = (n) => [n.slice(0, endOf(n)), n.slice(endOf(n))];
  assert.deepEqual(cut("wet_ground_normal_1k.png"), ["wet_ground", "_normal_1k.png"]);
  assert.equal(cut("averyveryverylongname.png")[1].length, 11);
});

test("arrow keys go to the nearest one that way, over a heading too", () => {
  const box = (x, y) => ({ x, y, w: 100, h: 100 });
  // Two rows of three, a heading, then a row of two.
  const at = [box(0, 0), box(110, 0), box(220, 0), box(0, 110), box(110, 110), box(220, 110), box(0, 260), box(110, 260)];
  assert.equal(arrowTo(at, 1, "ArrowDown"), 4);
  assert.equal(arrowTo(at, 4, "ArrowDown"), 7);
  assert.equal(arrowTo(at, 5, "ArrowDown"), 7, "the end of a short row");
  assert.equal(arrowTo(at, 7, "ArrowUp"), 4);
  assert.equal(arrowTo(at, 7, "ArrowDown"), 7);
  assert.equal(arrowTo(at, 2, "ArrowRight"), 3);
  assert.deepEqual([arrowTo(at, 3, "Home"), arrowTo(at, 3, "End")], [0, 7]);
});

const here = { files: [f("tree/bark_color.png", 1), f("night-drive.beat.json", 3, "beat"), f("index.html", 2, "page")], collections: ["Games", "Client work"] };

test("the words for a view, a group, a kind and a collection", () => {
  const look = (t) => hearFiles(t, here)?.look;
  assert.deepEqual(look("Show them as thumbnails, please."), { view: "thumbs" });
  assert.deepEqual(look("tile view"), { view: "tiles" });
  assert.deepEqual(look("Switch to list view"), { view: "list" });
  assert.deepEqual(look("group by folder"), { folders: true });
  assert.deepEqual(look("stop grouping by folder"), { folders: false });
  assert.equal(hearFiles("only the pictures", here).filter, "Pictures");
  assert.deepEqual(look("show me games"), { collection: "Games" });
  assert.deepEqual(hearFiles("show everything", here), { say: "Everything.", look: { collection: null }, filter: null });
  assert.deepEqual(Object.keys(hearFiles("only videos", here)), ["say"], "there are none, so nothing changes");
});

test("a file opens by its name, without its ending", () => {
  assert.equal(hearFiles("open night drive", here).open.path, "night-drive.beat.json");
  assert.equal(hearFiles("open the newest one", here).open.path, "night-drive.beat.json");
});

test("what's meant for Claude or for the computer is left alone", () => {
  for (const t of ["open Spotify", "make a list of the bugs in this app", "add a grid to the page", "show me the tests", "write a list view component for orders", "group the orders by customer and show totals in the report", "only fix the header", "stop"]) assert.equal(hearFiles(t, here), null, t);
  for (const t of ["list view", "tiles", "group by folder", "only pictures", "open index"]) assert.equal(hearFiles(t, null), null, `closed: ${t}`);
  assert.deepEqual(hearFiles("show my files as thumbnails", null).look, { view: "thumbs" });
});
