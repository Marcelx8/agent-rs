// What the app points out about a message, and above all when it stays quiet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { askForSkill, betterTool, closed, loopMethod, may, needsLoop, said, subject, used } from "../src/notice.ts";

test("a request that ends when something is true needs a loop", () => {
  const yes = {
    "Fix the failing tests and keep going until they all pass": "they all pass",
    "keep improving the landing page until Lighthouse scores 95 or more, then commit": "Lighthouse scores 95 or more",
    "Run the build and fix what breaks until `npm run build` is clean.": "npm run build is clean",
    "Don't stop until every type error is gone": "every type error is gone",
    "Optimise the query till it takes less than 50 ms": "it takes less than 50 ms",
    "Hou aan verbeter aan die bladsy totdat dit onder 1 sekonde laai": "dit onder 1 sekonde laai",
    "Here's the error:\n```\nwait until ready\n```\nPlease retry the upload until it works reliably": "it works reliably",
  };
  for (const [t, line] of Object.entries(yes)) assert.deepEqual(needsLoop(t), { kind: "until", line }, t);
});

test("a long list, one by one, needs one too", () => {
  for (const t of ["Go through every component and replace the old button", "Migrate all 40 pages to the app router", "Translate the product pages one by one, all the product pages", "Look at each file one at a time and add a header", "add alt text to all of the 120 images"])
    assert.equal(needsLoop(t)?.kind, "each", t);
  assert.equal(needsLoop("Migrate all 40 pages to the app router").line, "40 pages");
});

test("the word until alone is no loop", () => {
  for (const t of [
    "Wait until the server is up, then open the page",
    "Don't merge this until the tests pass",
    "Show a spinner until the data has loaded",
    "Keep the modal open until the user closes it",
    "Add a banner that runs until the user clicks it away",
    "Make a button that stays disabled until the form is valid",
    "The sale runs until Friday",
    "Work on it until I get back",
    "What does it mean to retry until success?",
    "How do I loop through every file in bash?",
    "Continue until tomorrow",
    "Fix the bug where the page keeps loading until you refresh",
    "Rename all 3 files",
    "/loop fix it until the tests pass",
    "He said `run until done` in the docs",
    "Fix the login page",
    "",
  ])
    assert.equal(needsLoop(t), null, t);
});

test("the loop it builds goes round, and says its finish line", () => {
  const u = loopMethod(needsLoop("keep fixing until all tests pass"));
  assert.equal(u.stages[1].backTo, u.stages[0].id);
  assert.ok(u.stages.every((s) => s.brief.includes("all tests pass")) && u.stages[1].readsOnly && u.stages[1].rounds > 1);
  const e = loopMethod(needsLoop("Migrate all 40 pages to the app router"));
  assert.deepEqual([e.stages.length, e.stages[2].backTo, e.stages[1].newEachRound], [3, "work", true]);
});

const calm = { pictures: 0, comfy: true, local: true, tokens: 0, carryAt: null };
test("a better tool is named only when it's there and it fits", () => {
  const kind = (t, a = {}) => betterTool(t, { ...calm, ...a })?.kind;
  assert.equal(kind("make a picture of a fox in the snow"), "picture");
  assert.equal(kind("make a picture of a fox in the snow", { comfy: false }), undefined);
  assert.equal(kind("turn this into a 3D model", { pictures: 1 }), "photo3d");
  assert.equal(kind("make a song with a singer about the sea"), "song");
  assert.equal(kind(`Summarise this:\n${"A long story about the sea. ".repeat(200)}`), "local");
  const next = "now add the settings page we spoke about";
  assert.equal(kind(next, { tokens: 150_000, carryAt: 120_000 }), "fresh");
  assert.equal(kind(next, { tokens: 100_000, carryAt: 120_000 }), undefined);
  assert.equal(kind(next, { tokens: 150_000 }), undefined, "it happens by itself, or isn't wanted");
  for (const t of ["make an svg icon of a fox", "create an image upload component with a preview of the file", "build the docker image with node 22", "draw a diagram with the data flow", "add a page with a picture of the team", "write a beat for the chorus of the track", "summarise the changes"]) assert.equal(kind(t), undefined, t);
  assert.equal(kind("make this section look 3D with css", { pictures: 1 }), undefined);
});

test("closing it teaches it to be quiet", () => {
  const day = 86_400_000;
  const t = 1e12;
  let m = {};
  for (let i = 0; i < 3; i++) m = closed(m, "loop", t + i * day);
  assert.equal(may(m, "loop", t + 3 * day), false);
  assert.equal(may(m, "loop", t + 40 * day), true);
  assert.equal(may(used(m, "loop"), "loop", t + 3 * day), true);
  m = said(said({}, "song", t), "picture", t);
  assert.equal(may(m, "fresh", t + 1), false, "two tips a day");
  assert.equal(may(m, "fresh", t + day + 1), true);
  m = closed(closed(m, "song", t), "song", t + day);
  assert.equal(may(m, "song", t + 400 * day), false, "twice closed is off");
});

test("a very long paste is looked at quickly", () => {
  const long = "keep the thing that is all the files every one ".repeat(20_000);
  const t0 = performance.now();
  needsLoop(long);
  betterTool(long, calm);
  assert.ok(performance.now() - t0 < 60, `${performance.now() - t0} ms`);
});

test("the words for a picture are what's in it, and the ask for a skill says where to look", () => {
  assert.equal(subject("Please make me a picture of a fox in the snow"), "a fox in the snow");
  assert.equal(subject("paint a watercolour portrait of my dog"), "a watercolour portrait of my dog");
  assert.equal(subject("make a song about the sea with a singer"), "the sea with a singer");
  const said = askForSkill({ id: "h", task: "t1", at: 0, days: 2, asks: [{ task: "t1", session: "Shop", at: 1.79e12, text: "write the\nrelease notes" }, { task: "t2", session: "Blog", at: 1.78e12, text: "release notes please" }] });
  assert.ok(said.includes('session "Shop" (t1): "write the release notes"') && said.includes("save_skill") && said.includes("2 times on 2 days"));
});
