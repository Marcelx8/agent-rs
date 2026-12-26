import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { choices, clashes, costLine, cutOff, hasCopies, homeOf, moveStage, nextLimit, runLine, spokenApproval, stageStates, tidyChecks, waitingSteps } from "../src/methods.ts";
import { PRACTICES } from "../src/practices.ts";

const builtin = JSON.parse(readFileSync(new URL("../src-tauri/methods/builtin.json", import.meta.url), "utf8"));
const method = (id) => builtin.find((m) => m.id === id);
const copy = (over = {}) => ({ task: "t1", state: "done", output: "", ...over });
/** A run whose last step waits, unless the steps say otherwise. */
const run = (id, { steps = [], why = "gate", ...over } = {}) => ({
  id: "r1", name: "A page", idea: "A page", folder: "/x", method: typeof id === "string" ? method(id) : id, state: "waiting", why, created: 0, updated: 0,
  steps: steps.map((s, i) => ({ round: 1, copies: [copy()], ...(i === steps.length - 1 ? { open: true, why } : {}), ...s })),
  ...over,
});

test("three takes wait for a pick, and one take only for a yes", () => {
  const takes = run("takes", { steps: [{ stage: 0, round: 1, copies: [copy(), copy({ state: "failed" }), copy()] }] });
  assert.deepEqual(choices(takes).picks, [0, 2]);
  assert.equal(choices(takes).go, "Go on with this one");
  const one = run("takes", { steps: [{ stage: 1, round: 1, copies: [copy()] }] });
  assert.deepEqual(choices(one).picks, []);
  assert.equal(choices(one).go, "Approve");
  assert.match(runLine(takes), /Takes/);
  assert.deepEqual(stageStates(takes), ["waiting", "todo", "todo"]);
});

test("a spoken approval goes to the one run it can mean", () => {
  const takes = run("takes", { steps: [{ stage: 0, round: 1, copies: [copy(), copy()] }] });
  const plain = run("takes", { id: "r2", steps: [{ stage: 1, round: 1, copies: [copy()] }] });
  assert.match(spokenApproval([], null, null).say, /No method/);
  assert.match(spokenApproval([takes], null, null).say, /A, B/);
  assert.equal(spokenApproval([takes], 1, null).pick, 1);
  assert.match(spokenApproval([takes], 4, null).say, /no E/);
  assert.match(spokenApproval([takes, plain], null, null).say, /2 methods/);
  assert.equal(spokenApproval([takes, plain], null, "r2").run.id, "r2");
  // A check that said no isn't overruled in passing.
  const check = run("takes", { why: "rounds", steps: [{ stage: 2, round: 2, copies: [copy()] }] });
  assert.match(spokenApproval([check], null, null).say, /didn't pass/);
});

test("moving stages keeps a check pointing at a stage before it", () => {
  const stages = method("takes").stages;
  const moved = tidyChecks(moveStage(stages, 2, -1));
  const at = moved.findIndex((s) => s.gate === "check");
  assert.equal(at, 1);
  assert.ok(moved.slice(0, at).some((s) => s.id === moved[at].backTo));
});

test("every method a practice points to exists", () => {
  const ids = new Set(builtin.map((m) => m.id));
  for (const p of PRACTICES) for (const m of p.methods) assert.ok(ids.has(m), `${p.id} points to ${m}`);
});

const stage = (id, over = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), why: "", brief: "Do it", session: "fresh", angles: [], gate: "none", backTo: null, rounds: 0, readsOnly: false, newEachRound: false, model: null, ...over });
const fork = {
  ...method("takes"),
  id: "fork",
  stages: [
    stage("sort", { gate: "you", next: [{ name: "Small fix", when: "one file changes", to: "fix" }, { name: "Otherwise", to: "plan" }] }),
    stage("fix", { next: [{ to: "end" }] }),
    stage("plan"),
    stage("end"),
  ],
};
const both = { ...fork, id: "both", stages: [stage("ask", { next: [{ to: "words" }, { to: "looks" }] }), stage("words", { gate: "you", next: [{ to: "join" }] }), stage("looks", { gate: "you" }), stage("join")] };

test("a stage with paths asks which one, and starts on the one it suggests", () => {
  const r = run(fork, { steps: [{ stage: 0, took: [1], way: "Small fix", because: "Only the footer changes." }] });
  const can = choices(r);
  assert.deepEqual(can.paths.map((w) => w.name), ["Small fix", "Otherwise"]);
  assert.equal(can.path, "Small fix");
  assert.equal(can.because, "Only the footer changes.");
  assert.equal(can.go, "Approve");
  assert.equal(spokenApproval([r], null, null).step, 0);
  // Nothing suggested: a word isn't enough, it takes a pick.
  const lost = run(fork, { why: "path", steps: [{ stage: 0, took: [] }] });
  assert.equal(choices(lost).go, "Take this path");
  assert.equal(choices(lost).change, null);
  assert.match(spokenApproval([lost], null, null).say, /Small fix, Otherwise/);
});

test("two stages can wait at once, and each has its own answer", () => {
  const r = run(both, { steps: [{ stage: 0, took: [1, 2] }, { stage: 1, open: true, why: "gate", from: [0], took: [3] }, { stage: 2, open: true, why: "needs", from: [0], copies: [copy({ state: "needs", task: "t2" })] }] });
  assert.deepEqual(waitingSteps(r), [1, 2]);
  assert.match(runLine(r), /2 stages wait for you: Words, Looks/);
  assert.equal(choices(r, 1).go, "Approve");
  assert.equal(choices(r, 1).skip, true);
  assert.equal(choices(r, 2).answer, "t2");
  // Only one of them can be approved, so a spoken yes means that one.
  assert.equal(spokenApproval([r], null, null).step, 1);
  const twice = run(both, { steps: [{ stage: 0, took: [1, 2] }, { stage: 1, open: true, why: "gate", from: [0] }, { stage: 2, open: true, why: "gate", from: [0] }] });
  assert.match(spokenApproval([twice], null, null).say, /2 stages of that run/);
});

test("stages cut off together when the app closed carry on with one press", () => {
  const at = (stage, why) => ({ stage, open: true, why, from: [0] });
  const cut = run(both, { steps: [{ stage: 0, took: [1, 2] }, at(1, "closed"), at(2, "closed")] });
  assert.equal(cutOff(cut), true);
  assert.match(runLine(cut), /closed during Words and Looks/);
  // One with a real question still has to be answered by itself.
  assert.equal(cutOff(run(both, { steps: [{ stage: 0, took: [1, 2] }, at(1, "closed"), at(2, "gate")] })), false);
  assert.equal(cutOff(run(both, { steps: [{ stage: 0, took: [1, 2] }, at(1, "closed")] })), false);
});

test("a run at its cost limit offers a higher one", () => {
  const r = run(both, { why: "cost", limitCents: 200, spent: 2_013_000, steps: [{ stage: 0, open: true, why: "cost" }] });
  assert.equal(costLine(r), "about $2.01 of $2");
  const can = choices(r);
  assert.equal(can.limit, true);
  assert.equal(can.go, null);
  assert.equal(nextLimit(r), 400);
  // Stopped between two stages: no step waits, and the limit is still the way on.
  const between = run(both, { why: "cost", limitCents: 50, spent: 510_000, steps: [{ stage: 0, open: false, why: null, took: [1, 2] }] });
  assert.equal(choices(between).limit, true);
  assert.match(runLine(between), /cost limit/);
  assert.ok(nextLimit(between) > 51);
});

const made = (task, tree) => ({ task, angle: null, state: "done", cost: 0, ...(tree ? { tree: { cwd: `/app/wt/${task}`, dir: `/app/wt/${task}`, root: "/work/shop", base: "b", gone: false, ...tree } } : {}) });
const sides = (x = {}, y = {}) => {
  const m = builtin.find((b) => b.id === "two-sides");
  const steps = [
    { stage: 1, round: 1, state: "done", from: [], copies: [made("t1", x)] },
    { stage: 2, round: 1, state: "done", from: [], copies: [made("t2", y)] },
    { stage: 3, round: 1, state: "waiting", why: "failed", from: [0, 1], copies: [] },
  ];
  return { id: "r", method: m, folder: "/work/shop", steps, state: "waiting" };
};

test("work that doesn't fit is named, and only until it's in", () => {
  const run = sides({}, { trouble: "These files clash: src/price.ts" });
  assert.deepEqual(clashes(run), [{ step: 1, copy: 0, task: "t2" }]);
  assert.deepEqual(clashes(run, 2), clashes(run));
  assert.deepEqual(clashes(run, 0), []);
  assert.match(runLine({ ...run, state: "done" }), /changes from Server aren't in your project yet/);
  assert.equal(runLine({ ...sides(), state: "done" }), "Finished");
  // A copy that was thrown away has nothing left to join.
  assert.deepEqual(clashes(sides({}, { trouble: "x", gone: true })), []);
});

test("a session in a copy belongs to the project, not to the copy", () => {
  const run = sides({}, { gone: true });
  const runs = { r: run };
  assert.equal(homeOf({ id: "t1", run: "r", cwd: "/app/wt/t1" }, runs), "/work/shop");
  assert.equal(homeOf({ id: "t2", run: "r", cwd: "/app/wt/t2" }, runs), "/work/shop");
  assert.equal(homeOf({ id: "other", run: "r", cwd: "/work/shop/api" }, runs), "/work/shop/api");
  assert.equal(homeOf({ id: "t9", run: null, cwd: "/x" }, runs), "/x");
  assert.equal(hasCopies(run), true);
  assert.equal(hasCopies(sides({ gone: true }, { gone: true })), false);
});
