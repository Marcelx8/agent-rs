import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { choices, moveStage, runLine, spokenApproval, stageStates, tidyChecks } from "../src/methods.ts";
import { PRACTICES } from "../src/practices.ts";

const builtin = JSON.parse(readFileSync(new URL("../src-tauri/methods/builtin.json", import.meta.url), "utf8"));
const method = (id) => builtin.find((m) => m.id === id);
const copy = (over = {}) => ({ task: "t1", state: "done", output: "", ...over });
const run = (id, over = {}) => ({ id: "r1", name: "A page", idea: "A page", folder: "/x", method: method(id), state: "waiting", why: "gate", steps: [], fixing: null, created: 0, updated: 0, ...over });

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
