import assert from "node:assert/strict";
import { test } from "node:test";
import { addAfter, addBeside, addLoop, addPath, after, backs, before, canBeside, canCut, canLoop, chooses, clean, connect, cut, draw, due, explain, gaps, isGraph, lineState, reaches, removeStage, restore, setMode, setWays, setWaysToNew, states, targets, tidy, waitsForAll, waysOf } from "../src/graph.ts";
import { tidyChecks } from "../src/methods.ts";

const stage = (id, next, over = {}) => ({ id, name: id, why: "", brief: "Do it", session: "fresh", angles: [], gate: "none", backTo: null, rounds: 0, readsOnly: false, newEachRound: false, model: null, ...(next ? { next } : {}), ...over });
const line = () => [stage("a"), stage("b"), stage("c")];
const ids = (stages, list) => list.map((i) => stages[i].id);
const at = (stages, id) => stages.findIndex((s) => s.id === id);
const to = (stages, id) => ids(stages, after(stages, at(stages, id))).sort();

// Sort the work, then a short way or a long way with a check, then finish.
const paths = () => [
  stage("sort", [{ name: "Small", when: "it's small", to: "fix" }, { name: "Otherwise", to: "plan" }]),
  stage("fix", [{ to: "end" }]),
  stage("plan"),
  stage("build"),
  stage("check", undefined, { gate: "check", backTo: "build", rounds: 3 }),
  stage("end"),
];
const both = () => [stage("ask", [{ to: "words" }, { to: "looks" }]), stage("words", [{ to: "join" }]), stage("looks"), stage("join")];

test("a straight line stays one: nothing is written down that the list says", () => {
  assert.equal(isGraph(line()), false);
  const { stages } = addAfter(line(), 1, stage("new"));
  assert.deepEqual(stages.map((s) => s.id), ["a", "b", "new", "c"]);
  assert.equal(isGraph(stages), false);
  assert.equal(isGraph(removeStage(stages, 2)), false);
  assert.equal(isGraph(tidy(stages.map((s, i) => ({ ...s, next: waysOf(stages, i) })))), false);
});

test("another path rejoins after the stage it goes round, and has to say when", () => {
  const { stages } = addPath(line(), 0, stage("new"));
  assert.deepEqual(to(stages, "a"), ["b", "new"]);
  assert.deepEqual(to(stages, "new"), ["c"]);
  assert.ok(chooses(stages[0]));
  assert.match(gaps(stages)[0], /when/);
  const said = setWays(stages, 0, stages[0].next.map((w) => (w.asks ? { ...w, name: "Quick", when: "it's small" } : w)));
  assert.deepEqual(gaps(said), {});
  assert.deepEqual(clean(said)[0].next, [{ to: "new", name: "Quick", when: "it's small" }, { to: "b", name: undefined, when: undefined }]);
});

test("a stage beside another starts and joins with it", () => {
  assert.equal(canBeside(line(), 0), false);
  const { stages } = addBeside(line(), 1, stage("new"));
  assert.deepEqual(to(stages, "a"), ["b", "new"]);
  assert.deepEqual(to(stages, "new"), ["c"]);
  assert.deepEqual(ids(stages, before(stages, at(stages, "c"))).sort(), ["b", "new"]);
  assert.equal(chooses(stages[0]), false);
  // On a path that's only sometimes taken there is no "at the same time".
  assert.equal(canBeside(paths(), 1), false);
});

test("a line can be cut, but a choice keeps one path", () => {
  const two = both();
  const one = cut(two, 0, 0);
  assert.deepEqual(to(one, "ask"), ["looks"]);
  assert.equal(gaps(one)[at(one, "words")], "nothing leads here");
  // Drawn again, it's whole again.
  assert.deepEqual(gaps(connect(one, at(one, "ask"), at(one, "words"))), {});
  const only = setWays(paths(), 0, paths()[0].next.slice(0, 1));
  assert.equal(canCut(only, 0), false);
  assert.equal(cut(only, 0, 0), only);
});

test("undo brings the stages and lines back, and keeps what was typed since", () => {
  const was = both();
  const now = removeStage(was, 1).map((s) => (s.id === "ask" ? { ...s, brief: "Ask nicely" } : s));
  const back = restore(now, was);
  assert.deepEqual(back.map((s) => s.next), was.map((s) => s.next));
  assert.equal(back[0].brief, "Ask nicely");
  assert.equal(back[1].id, "words");
});

test("a stage after stages side by side waits for all, one after a choice doesn't", () => {
  assert.equal(waitsForAll(both(), 3), true);
  const p = paths();
  assert.equal(waitsForAll(p, at(p, "end")), false);
  assert.equal(waitsForAll(line(), 1), false);
});

test("nothing can be led back to itself, and taking a stage out joins up its sides", () => {
  const p = paths();
  assert.deepEqual(ids(p, targets(p, at(p, "plan"))).sort(), ["build", "check", "end", "fix"]);
  assert.equal(connect(p, at(p, "end"), 0), p);
  assert.deepEqual(to(removeStage(p, at(p, "fix")), "sort"), ["end", "plan"]);
  const j = removeStage(both(), 2);
  assert.deepEqual(to(j, "ask"), ["words"]);
  assert.equal(isGraph(j), false);
  const n = setWaysToNew(line(), 2, stage("d"), [{ to: "d" }]);
  assert.deepEqual(n.map((s) => s.id), ["a", "b", "c", "d"]);
});

test("switching how a stage goes on keeps its stages", () => {
  const pick = setMode(both(), 0, "pick");
  assert.ok(chooses(pick[0]));
  assert.deepEqual(to(pick, "ask"), ["looks", "words"]);
  const all = setMode(paths(), 0, "all");
  assert.equal(chooses(all[0]), false);
  assert.deepEqual(to(all, "sort"), ["fix", "plan"]);
  const one = setMode(paths(), 0, "one");
  assert.deepEqual(to(one, "sort"), ["fix"]);
  assert.match(Object.values(gaps(one)).join(), /nothing leads here/);
});

test("a check goes back only where the work comes round to it again", () => {
  const p = paths();
  assert.deepEqual(ids(p, backs(p, at(p, "check"))), ["sort", "plan", "build"]);
  assert.deepEqual(backs(p, 0), []);
  // A check that lost its way back becomes an ordinary stage.
  const alone = tidyChecks([stage("x", undefined, { gate: "check", backTo: "gone" })]);
  assert.equal(alone[0].gate, "none");
});

test("changes of every kind keep the graph whole and its drawing clear", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let game = 0; game < 150; game++) {
    let s = line();
    for (let turn = 0; turn < 14; turn++) {
      const i = rnd(s.length);
      const fresh = stage(`n${turn}`);
      const kind = rnd(7);
      if (kind === 0 && s.length < 16) s = addAfter(s, i, fresh).stages;
      if (kind === 1 && s.length < 16) s = addPath(s, i, fresh).stages;
      if (kind === 2 && s.length < 16 && canBeside(s, i)) s = addBeside(s, i, fresh).stages;
      if (kind === 3 && s.length > 1) s = removeStage(s, i);
      if (kind === 4) s = connect(s, i, rnd(s.length));
      if (kind === 5) s = setMode(s, i, ["one", "pick", "all"][rnd(3)]);
      if (kind === 6) s = tidyChecks(s.map((x, n) => (n === i ? { ...x, gate: "check", backTo: null, rounds: 2 } : x)));
      const why = `game ${game}, turn ${turn}, change ${kind}`;
      assert.equal(new Set(s.map((x) => x.id)).size, s.length, why);
      s.forEach((x, n) => {
        for (const t of after(s, n)) assert.ok(t > n, `${why}: ${x.id} leads back`);
        for (const w of x.next ?? []) assert.ok(w.to === null || at(s, w.to) >= 0, `${why}: a way to nowhere`);
      });
      const d = draw(s);
      for (const l of d.lines) for (let k = 1; k < l.via.length; k++) assert.equal(d.spots[l.via[k]].col, d.spots[l.via[k - 1]].col + 1, why);
      d.spots.forEach((a, m) =>
        d.spots.slice(m + 1).forEach((b) => {
          if (a.col !== b.col) return;
          const [up, low] = a.y <= b.y ? [a, b] : [b, a];
          const room = { stage: 1, end: 0.46, pass: 0.36 }[up.kind];
          assert.ok(low.y - up.y >= room - 0.002, `${why}: ${up.kind} and ${low.kind} too close in column ${a.col}`);
        }),
      );
      for (const l of d.loops)
        for (const x of d.spots)
          if (x.kind === "stage" && x.col >= d.spots[l.to].col && x.col <= d.spots[l.from].col) assert.ok(l.y < x.y - 0.2 || l.y > x.y + 0.68, `${why}: a way back runs over ${s[x.stage].id}`);
    }
  }
});

const step = (n, over = {}) => ({ stage: n, round: 1, copies: [], open: false, from: [], took: [], ...over });
const run = (stages, steps, over = {}) => ({ method: { stages }, steps, state: "running", ...over });

test("a run shows the path it took and greys out the one it didn't", () => {
  const p = paths();
  const r = run(p, [step(0, { took: [1], way: "Small", because: "One file." }), step(1, { open: true, from: [0] })]);
  assert.deepEqual(states(r), ["done", "running", "off", "off", "off", "todo"]);
  const lines = draw(p).lines;
  const state = (from, to) => lineState(r, lines.find((l) => p[l.from].id === from && p[l.to]?.id === to));
  assert.equal(state("sort", "fix"), "taken");
  assert.equal(state("sort", "plan"), "off");
  assert.equal(state("fix", "end"), "todo");
  // While you still have to say yes, the suggested one is next and the other still open.
  const asks = run(p, [step(0, { open: true, why: "gate", took: [1], way: "Small" })], { state: "waiting" });
  assert.equal(lineState(asks, lines[0]), "next");
  assert.deepEqual(states(asks), ["waiting", "todo", "todo", "todo", "todo", "todo"]);
});

test("work a check sent back is to do again, up to the check", () => {
  const p = paths();
  const went = [step(0, { took: [2], way: "Otherwise" }), step(2, { took: [3], from: [0] }), step(3, { took: [4], from: [1] }), step(4, { took: [3], passed: false, from: [2] })];
  const between = run(p, went);
  assert.deepEqual(due(between), [3]);
  assert.deepEqual(states(between), ["done", "off", "done", "todo", "todo", "todo"]);
  const again = run(p, [...went, step(3, { open: true, round: 2, from: [3] })]);
  assert.deepEqual(states(again), ["done", "off", "done", "running", "todo", "todo"]);
});

test("a join waits for both, and a stage that's left out says so", () => {
  const b = both();
  const r = run(b, [step(0, { took: [1, 2] }), step(1, { from: [0], took: [3] }), step(2, { from: [0], open: true })]);
  assert.deepEqual(states(r), ["done", "done", "running", "todo"]);
  const left = run(b, [step(0, { took: [1, 2] }), step(1, { from: [0], took: [3] }), step(2, { from: [0], took: [3], skipped: true }), step(3, { from: [1, 2] })], { state: "done" });
  assert.deepEqual(states(left), ["done", "done", "skipped", "done"]);
  assert.ok(reaches(b, 0, 3));
});

test("a loop is one press: a check that sends work back, and stops after its rounds", () => {
  const { stages, at: i } = addLoop(line(), 1, stage("new"));
  assert.deepEqual(stages.map((s) => s.id), ["a", "b", "new", "c"]);
  assert.deepEqual([stages[i].gate, stages[i].backTo, stages[i].rounds, stages[i].name], ["check", "b", 3, "Check"]);
  assert.deepEqual(tidyChecks(stages), stages);
  assert.deepEqual(gaps(stages), {});
  assert.equal(canLoop(stages, i), false);
  assert.equal(canLoop(stages, i - 1), false, "it has its loop");
  assert.equal(canLoop(stages, 0), true);
  assert.equal(addLoop(stages, 3, stage("more")).stages.at(-1).name, "Check 2");
});

test("a method explains itself: when a stage runs, who does it, and where it goes", () => {
  const say = (stages, id) => explain(stages)[at(stages, id)].say;
  const p = paths();
  assert.match(say(p, "sort"), /What it finds decides the path: Small or Otherwise/);
  assert.match(say(p, "fix"), /Only when it's small/);
  assert.match(say(p, "plan"), /Only when no other path after sort fits/);
  assert.match(say(p, "check"), /goes back to build with the reasons, for up to 3 rounds. After that it asks you/);
  assert.match(say(p, "end"), /whichever path was taken, after (fix or check|check or fix).*Then it's finished/);
  const b = both();
  assert.match(say(b, "words"), /same time as looks/);
  assert.match(say(b, "join"), /Waits for words and looks/);
  assert.match(say([stage("a", undefined, { gate: "you", angles: ["x", "y"] })], "a"), /2 new sessions.*You pick/);
});

test("a stage that was under way when the run stopped says so, not that it never began", () => {
  const stages = [stage("a"), stage("b"), stage("c")];
  const run = { method: { stages }, state: "stopped", steps: [{ stage: 0, open: false, took: [1], copies: [] }, { stage: 1, open: true, why: "gate", copies: [] }] };
  assert.deepEqual(states(run), ["done", "halted", "todo"]);
});

test("taking out a stage never makes its path skip what came after it", () => {
  const two = () => [
    stage("do", [{ name: "Small", when: "it's small", to: "fix" }, { name: "Otherwise", to: "check" }]),
    stage("fix", [{ to: "check" }]),
    stage("check", undefined, { gate: "check", backTo: "do", rounds: 3 }),
  ];
  const left = removeStage(two(), 1);
  assert.deepEqual(to(left, "do"), ["check"]);
  assert.equal(isGraph(left), false);

  const three = two();
  three[0].next = [three[0].next[0], { name: "Big", when: "it's big", to: "check" }, { name: "Nothing", when: "it's done", to: null }];
  const before = JSON.stringify(three);
  const both = removeStage(three, 1);
  assert.equal(JSON.stringify(three), before);
  assert.deepEqual(both[0].next.map((w) => [w.name, w.when, w.to]), [["Big", "it's small, or it's big", "check"], ["Nothing", "it's done", null]]);
});

test("the way back is never drawn over a path that ends", () => {
  const d = draw([stage("do", [{ name: "Done", when: "it's done", to: null }, { name: "Otherwise", to: "check" }]), stage("check", undefined, { gate: "check", backTo: "do", rounds: 3 })]);
  for (const s of d.spots.filter((x) => x.kind === "end")) assert.ok(d.loops.every((l) => Math.abs(l.y - s.y) >= 0.3), JSON.stringify(d));
});

test("a stage with its own copy says where its changes go", () => {
  const say = (over) => explain([stage("a", undefined, { ownCopy: true, ...over })])[0].say;
  assert.match(say({}), /own copy of the project, and its changes go in/);
  assert.match(say({ angles: ["one", "two"], gate: "you" }), /Only what you pick goes into it/);
  assert.match(say({ angles: ["one", "two"] }), /All their changes go into it/);
  assert.doesNotMatch(say({ readsOnly: true }), /copy/);
});
