import type { Run, Stage, Way } from "./api.ts";

/*
 * The shape of a method: which stage leads to which, where each sits when
 * it's drawn, and the changes the editor makes to it. The same rules live in
 * graph.rs, which has the last word when a method is saved.
 *
 * Without `next` a stage goes on to the one after it in the list, so most
 * methods are a straight line and none of this shows.
 */

export const MAX_WAYS = 6;
export const MAX_STAGES = 20;

export const place = (stages: Stage[], id: string | null | undefined) => (id ? stages.findIndex((s) => s.id === id) : -1);

/** The way that's taken when none of the others fits. */
export const isOtherwise = (w: Way) => !w.when?.trim() && !w.asks;

/** Does this stage pick one way on, instead of taking them all? */
export const chooses = (s: Stage) => !!s.next?.some((w) => !isOtherwise(w));

export const isGraph = (stages: Stage[]) => stages.some((s) => s.next);

/** Every way out of a stage, the unwritten one to the next stage included. */
export function waysOf(stages: Stage[], i: number): Way[] {
  const s = stages[i];
  if (s.next) return s.next;
  return i + 1 < stages.length ? [{ to: stages[i + 1].id }] : [];
}

export function after(stages: Stage[], i: number): number[] {
  const out = waysOf(stages, i)
    .map((w) => place(stages, w.to))
    .filter((t) => t >= 0);
  return [...new Set(out)];
}

export const before = (stages: Stage[], i: number): number[] => stages.map((_, a) => a).filter((a) => after(stages, a).includes(i));

/** Everything that can come after `from`, not looking past `stop`. */
function ahead(stages: Stage[], from: number, stop = -1): number[] {
  const seen: number[] = [];
  const todo = after(stages, from);
  while (todo.length) {
    const i = todo.pop()!;
    if (seen.includes(i)) continue;
    seen.push(i);
    if (i !== stop) todo.push(...after(stages, i));
  }
  return seen;
}

export const reaches = (stages: Stage[], a: number, b: number) => a !== b && ahead(stages, a).includes(b);

/** Can `check` send work back to `back`? Not when that starts a path again that never comes back to the check. */
export function canGoBack(stages: Stage[], back: number, check: number): boolean {
  if (!reaches(stages, back, check)) return false;
  const region = [back, ...ahead(stages, back, check).filter((i) => i !== check)];
  return region.every((s) => chooses(stages[s]) || after(stages, s).length < 2 || ahead(stages, s, check).every((t) => t === check || reaches(stages, t, check)));
}

/** The stages a check may send work back to. */
export const backs = (stages: Stage[], check: number) => stages.map((_, i) => i).filter((i) => canGoBack(stages, i, check));

/** Where a check sends work when nothing else is said: the last stage that leads to it. */
export const usualBack = (stages: Stage[], check: number) => {
  const can = backs(stages, check);
  return can.filter((b) => before(stages, check).includes(b)).pop() ?? can.pop() ?? null;
};

/** Is it started together with others? Then it can't carry on in the session before it. */
export const startsBeside = (stages: Stage[], i: number) => before(stages, i).some((b) => !chooses(stages[b]) && after(stages, b).length > 1);

/** The stages this one may lead to: not itself, and none that leads here, or it would never end. */
export const targets = (stages: Stage[], i: number) => stages.map((_, t) => t).filter((t) => t !== i && !reaches(stages, t, i));

// Drawing it

/** Something with a place in the drawing: a stage, an end, or a line passing by. */
export interface Spot {
  kind: "stage" | "end" | "pass";
  /** The stage it is, or that it belongs to. */
  stage: number;
  col: number;
  /** In rows; the first is 0. */
  y: number;
}

export interface Line {
  from: number;
  to: number | null;
  way: Way;
  /** Several ways leave from the same place. */
  fork: boolean;
  /** Its places, the two ends included, by index into `spots`. */
  via: number[];
}

export interface Loop {
  from: number;
  to: number;
  rounds: number;
  /** Where its long part runs, in rows. */
  y: number;
  /** An end has another stage above it, so the line comes round the side. */
  round: { from: boolean; to: boolean };
}

export interface Drawing {
  cols: number;
  rows: number;
  /** The stages first, by their own index, then the rest. */
  spots: Spot[];
  lines: Line[];
  loops: Loop[];
}

/** How far each kind reaches above and below its line. A stage's words hang under it. */
const REACH = { stage: [0.26, 0.74], end: [0.26, 0.2], pass: [0.26, 0.1] } as const;

/** Places for every stage, left to right, so that lines never run over one. */
export function draw(stages: Stage[]): Drawing {
  const n = stages.length;
  // Each stage goes as far right as the longest way there.
  const col = new Array<number>(n).fill(0);
  for (let turn = 0, moved = true; moved && turn < n; turn++) {
    moved = false;
    for (let i = 0; i < n; i++)
      for (const t of after(stages, i))
        if (col[t] < col[i] + 1) {
          col[t] = col[i] + 1;
          moved = true;
        }
  }
  const spots: Spot[] = stages.map((_, i) => ({ kind: "stage", stage: i, col: col[i], y: 0 }));
  const lines: Line[] = [];
  for (let i = 0; i < n; i++) {
    const ways = waysOf(stages, i);
    for (const way of ways) {
      const to = place(stages, way.to);
      const via = [i];
      const end = to >= 0 ? col[to] : col[i] + 1;
      for (let c = col[i] + 1; c < end; c++) via.push(spots.push({ kind: "pass", stage: i, col: c, y: 0 }) - 1);
      via.push(to >= 0 ? to : spots.push({ kind: "end", stage: i, col: end, y: 0 }) - 1);
      lines.push({ from: i, to: to >= 0 ? to : null, way, fork: ways.length > 1, via });
    }
  }

  const prev: number[][] = spots.map(() => []);
  const next: number[][] = spots.map(() => []);
  for (const l of lines)
    for (let k = 1; k < l.via.length; k++) {
      next[l.via[k - 1]].push(l.via[k]);
      prev[l.via[k]].push(l.via[k - 1]);
    }

  // First come, first placed, following the ways in their own order.
  const cols: number[][] = Array.from({ length: Math.max(...spots.map((s) => s.col)) + 1 }, () => []);
  const seen = new Set<number>();
  const visit = (s: number) => {
    if (seen.has(s)) return;
    seen.add(s);
    cols[spots[s].col].push(s);
    next[s].forEach(visit);
  };
  spots.forEach((_, s) => visit(s));

  // Then a few sweeps that put each near what it's joined to.
  const mean = (list: number[], of: (s: number) => number) => list.reduce((a, s) => a + of(s), 0) / list.length;
  const crossings = () => {
    let total = 0;
    for (const c of cols) {
      const ends = c.flatMap((s, a) => next[s].map((t) => [a, cols[spots[t].col].indexOf(t)]));
      for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) if ((ends[i][0] - ends[j][0]) * (ends[i][1] - ends[j][1]) < 0) total++;
    }
    return total;
  };
  let best = cols.map((c) => [...c]);
  let least = crossings();
  for (let sweep = 0; sweep < 6 && least; sweep++) {
    const down = sweep % 2 === 0;
    for (const c of down ? cols : [...cols].reverse()) {
      const near = (s: number) => (down ? prev[s] : next[s]);
      const want = new Map(c.map((s, k) => [s, near(s).length ? mean(near(s), (t) => cols[spots[t].col].indexOf(t)) : k]));
      c.sort((a, b) => want.get(a)! - want.get(b)!);
    }
    const now = crossings();
    if (now < least) {
      least = now;
      best = cols.map((c) => [...c]);
    }
  }

  // Heights: level with what it's joined to, with room for the words.
  const settle = (c: number[], near: (s: number) => number[]) => {
    const want = c.map((s) => (near(s).length ? mean(near(s), (t) => spots[t].y) : spots[s].y));
    let at = -Infinity;
    c.forEach((s, k) => {
      const room = k ? REACH[spots[c[k - 1]].kind][1] + REACH[spots[s].kind][0] : 0;
      at = Math.max(want[k], at + room);
      spots[s].y = at;
    });
    const off = c.reduce((a, s, k) => a + spots[s].y - want[k], 0) / (c.length || 1);
    for (const s of c) spots[s].y -= off;
  };
  best.forEach((c) => settle(c, (s) => prev[s]));
  [...best].reverse().forEach((c) => settle(c, (s) => (next[s].length ? next[s] : prev[s])));
  best.forEach((c) => settle(c, (s) => [...prev[s], ...next[s]]));

  // The way back from a check runs just above the two stages it joins, or above everything between them if something is in the way.
  const loops: Loop[] = [];
  stages.forEach((s, i) => {
    const to = s.gate === "check" ? place(stages, s.backTo) : -1;
    if (to < 0 || col[to] >= col[i]) return;
    const between = spots.filter((x, k) => x.col >= col[to] && x.col <= col[i] && k !== i && k !== to);
    const [high, low] = [spots[i].y, spots[to].y].sort((a, b) => a - b);
    let y = high - 0.21;
    const inTheWay = between.some((x) => x.kind === "stage" && ((x.y - 0.14 < y && y < x.y + 0.7) || ((x.col === col[i] || x.col === col[to]) && x.y > high - 0.5 && x.y < low)));
    if (inTheWay) y = Math.min(high, ...between.map((x) => x.y)) - 0.26;
    while (loops.some((l) => col[l.to] < col[i] && col[to] < col[l.from] && Math.abs(l.y - y) < 0.09)) y -= 0.1;
    const covered = (e: number) => between.some((x) => x.kind === "stage" && x.col === col[e] && x.y < spots[e].y && x.y > y - 0.5);
    loops.push({ from: i, to, rounds: s.rounds, y, round: { from: covered(i), to: covered(to) } });
  });

  const top = Math.min(...spots.map((s) => s.y - REACH[s.kind][0]), ...loops.map((l) => l.y - 0.06));
  const down = (y: number) => Math.round((y - top) * 1000) / 1000;
  for (const s of spots) s.y = down(s.y);
  for (const l of loops) l.y = down(l.y);
  const rows = Math.max(...spots.map((s) => s.y + REACH[s.kind][1]));
  return { cols: best.length, rows, spots, lines, loops };
}

// A run on it

export type StageState = "done" | "running" | "waiting" | "todo" | "off" | "skipped";

/** Did this step send work back? Then the stage it went to, and all that comes after, is to do again. */
function sentBackTo(run: Run, k: number): number | null {
  const s = run.steps[k];
  const to = s.took?.[0];
  if (s.open || to == null) return null;
  return to === s.stage || reaches(run.method.stages, to, s.stage) ? to : null;
}

/** The newest step of each stage that still counts, by its place in the run's steps. */
export function standing(run: Run): (number | null)[] {
  const { stages } = run.method;
  const at: (number | null)[] = stages.map(() => null);
  run.steps.forEach((s, k) => {
    at[s.stage] = k;
    const back = sentBackTo(run, k);
    if (back != null) stages.forEach((_, i) => (i === back || reaches(stages, back, i)) && (at[i] = null));
  });
  return at;
}

/** Stages that finished work leads to and that haven't started yet. */
export function due(run: Run): number[] {
  const out = run.steps.flatMap((s, i) => (s.open ? [] : (s.took ?? []).filter((t) => !run.steps.slice(i + 1).some((x) => x.stage === t && x.from?.includes(i)))));
  return [...new Set(out)];
}

/** Where each stage stands. */
export function states(run: Run): StageState[] {
  const { stages } = run.method;
  const at = standing(run);
  const alive = [...run.steps.filter((s) => s.open).map((s) => s.stage), ...due(run)];
  const over = run.state === "done" || run.state === "stopped";
  return stages.map((_, i) => {
    const step = at[i] == null ? null : run.steps[at[i]!];
    if (step && !step.open) return step.skipped ? "skipped" : "done";
    if (step) return over ? "todo" : step.why ? "waiting" : "running";
    if (run.state === "done") return "off";
    // Nothing under way can get here any more.
    return !run.steps.length || alive.some((a) => a === i || reaches(stages, a, i)) ? "todo" : "off";
  });
}

export type LineState = "taken" | "next" | "todo" | "off";

/** Was this way taken, will it be, or was it passed by? */
export function lineState(run: Run, line: Line, all: StageState[] = states(run), at: (number | null)[] = standing(run)): LineState {
  const step = at[line.from] == null ? null : run.steps[at[line.from]!];
  if (!step) return all[line.from] === "off" ? "off" : "todo";
  const to = line.to;
  const on = chooses(run.method.stages[line.from]) ? !!step.way && step.way === (line.way.name ?? "") : to != null && !!step.took?.includes(to);
  if (step.open) return step.way || step.took?.length ? (on ? "next" : "todo") : "todo";
  return on ? "taken" : "off";
}

/** Each choice the run made, in order, with why. */
export function choicesMade(run: Run): { step: number; stage: string; way: string; because: string | null }[] {
  return run.steps.flatMap((s, i) => (s.way && !s.open ? [{ step: i, stage: run.method.stages[s.stage].name, way: s.way, because: s.because ?? null }] : []));
}

// Changing it

/** Every way written down, so stages can move without changing what follows what. */
const spelled = (stages: Stage[]): Stage[] => stages.map((s, i) => ({ ...s, next: waysOf(stages, i).map((w) => ({ ...w })) }));

/** Running order, with nothing written down that the list says anyway. */
export function tidy(all: Stage[]): Stage[] {
  const stages = spelled(all);
  const order: Stage[] = [];
  const left = [...stages];
  while (left.length) {
    const free = left.findIndex((s) => !left.some((x) => x !== s && x.next!.some((w) => w.to === s.id)));
    order.push(...left.splice(Math.max(free, 0), 1));
  }
  return order.map((s, i) => {
    const following = order[i + 1]?.id;
    const ways = s.next!;
    const plain = !chooses(s) && (ways.length === 0 ? !following : ways.length === 1 && ways[0].to === following);
    const { next: _, ...rest } = s;
    return plain ? rest : { ...rest, next: ways };
  });
}

type Changed = { stages: Stage[]; at: number };
const done = (stages: Stage[], id: string): Changed => {
  const out = tidy(stages);
  return { stages: out, at: place(out, id) };
};
const other = (to: string | null): Way => ({ to });
const waiting = (to: string | null, name = ""): Way => ({ to, name, when: "", asks: true });

/** A new stage straight after this one. After a stage with several ways on, it's one more way. */
export function addAfter(stages: Stage[], i: number, fresh: Stage): Changed {
  const all = spelled(stages);
  const s = all[i];
  if (s.next!.length <= 1 && !chooses(s)) {
    all.push({ ...fresh, next: s.next });
    s.next = [other(fresh.id)];
  } else {
    const pick = chooses(s);
    const join = after(stages, i).map((t) => after(stages, t))[0]?.[0];
    all.push({ ...fresh, next: join == null ? [] : [other(stages[join].id)] });
    s.next = putWay(s.next!, pick ? waiting(fresh.id) : other(fresh.id));
  }
  return done(all, fresh.id);
}

/** The one for everything else stays last. */
function putWay(ways: Way[], w: Way): Way[] {
  const k = ways.findIndex(isOtherwise);
  return isOtherwise(w) || k < 0 || !ways.some((x) => !isOtherwise(x)) ? [...ways, w] : [...ways.slice(0, k), w, ...ways.slice(k)];
}

/** One more path out of a stage, taken when it fits. It comes back together with the others after them. */
export function addPath(stages: Stage[], i: number, fresh: Stage): Changed {
  const all = spelled(stages);
  const s = all[i];
  const onward = after(stages, i)[0];
  const join = onward == null ? undefined : after(stages, onward)[0];
  all.push({ ...fresh, next: join == null ? [] : [other(stages[join].id)] });
  if (chooses(s)) s.next = putWay(s.next!, waiting(fresh.id));
  else if (s.next!.length > 1) s.next = [...s.next!.map((w) => waiting(w.to)), waiting(fresh.id)];
  else s.next = [waiting(fresh.id), other(onward == null ? null : stages[onward].id)];
  return done(all, fresh.id);
}

/** Can another stage run at the same time as this one? Only where everything that leads here takes all its ways. */
export const canBeside = (stages: Stage[], i: number) => {
  const from = before(stages, i);
  return from.length > 0 && !chooses(stages[i]) && from.every((b) => !chooses(stages[b]) && waysOf(stages, b).length < MAX_WAYS);
};

/** A stage at the same time as this one: started by the same stages, and leading to the same. */
export function addBeside(stages: Stage[], i: number, fresh: Stage): Changed {
  const all = spelled(stages);
  for (const b of before(stages, i)) all[b].next!.push(other(fresh.id));
  all.push({ ...fresh, next: all[i].next!.map((w) => ({ ...w })) });
  return done(all, fresh.id);
}

/** Go on to one, pick one of several, or start several at once. */
export function setMode(stages: Stage[], i: number, how: "one" | "pick" | "all"): Stage[] {
  const all = spelled(stages);
  const ways = all[i].next!;
  if (how === "one") all[i].next = ways.filter((w) => w.to).slice(0, 1).map((w) => other(w.to));
  else if (how === "all") all[i].next = ways.filter((w) => w.to).map((w) => other(w.to));
  else if (!chooses(all[i])) all[i].next = ways.length > 1 ? ways.map((w) => waiting(w.to)) : [waiting(null), other(ways[0]?.to ?? null)];
  return tidy(all);
}

export function setWays(stages: Stage[], i: number, ways: Way[]): Stage[] {
  const all = spelled(stages);
  all[i].next = ways;
  return tidy(all);
}

/** The same, with a new stage for one of the ways to lead to. */
export function setWaysToNew(stages: Stage[], i: number, fresh: Stage, ways: Way[]): Stage[] {
  const all = [...spelled(stages), { ...fresh, next: [] }];
  all[i].next = ways;
  return tidy(all);
}

/** A line from one stage to another, next to the ones it has. */
export function connect(stages: Stage[], from: number, to: number): Stage[] {
  if (!targets(stages, from).includes(to) || after(stages, from).includes(to)) return stages;
  const all = spelled(stages);
  const s = all[from];
  s.next = putWay(s.next!, chooses(s) ? waiting(stages[to].id) : other(stages[to].id));
  return tidy(all);
}

/** Take a stage out, and join up what was on either side of it. */
export function removeStage(stages: Stage[], i: number): Stage[] {
  const all = spelled(stages);
  const gone = all[i];
  const on = gone.next!.map((w) => w.to).filter((t): t is string => !!t);
  for (const s of all) {
    if (s === gone) continue;
    const ways = s.next!;
    if (!ways.some((w) => w.to === gone.id)) continue;
    if (ways.length === 1 && !chooses(s)) s.next = gone.next!.map((w) => ({ ...w }));
    else
      s.next = ways.flatMap((w) => {
        if (w.to !== gone.id) return [w];
        const to = on.find((t) => !ways.some((x) => x.to === t));
        if (chooses(s)) return [{ ...w, to: to ?? null }];
        // Going there straight as well says nothing when another way gets there too.
        const round = ways.some((x) => x !== w && x.to && to && reaches(stages, place(stages, x.to), place(stages, to)));
        return to && !round ? [{ ...w, to }] : [];
      });
  }
  return tidy(all.filter((s) => s !== gone));
}

/** What still has to be settled before it can be saved, by stage. */
export function gaps(stages: Stage[]): Record<number, string> {
  const out: Record<number, string> = {};
  stages.forEach((s, i) => {
    const names = (s.next ?? []).filter((w) => !isOtherwise(w)).map((w) => w.name?.trim().toLowerCase());
    if (i > 0 && !before(stages, i).length) out[i] = "nothing leads here";
    else if (s.next?.some((w) => w.asks && !w.when?.trim())) out[i] = "say when each path is taken";
    else if (names.some((x, k) => x && names.indexOf(x) !== k)) out[i] = "two paths have the same name";
    else if (!s.brief.trim()) out[i] = "needs a brief";
  });
  return out;
}

/** The first thing to settle, named, or null when it can be saved. */
export function firstGap(stages: Stage[]): { at: number; say: string } | null {
  const found = gaps(stages);
  const at = stages.findIndex((_, i) => found[i]);
  return at < 0 ? null : { at, say: `${stages[at].name || `Stage ${at + 1}`}: ${found[at]}.` };
}

/** Ready for the app to keep: without what only the editor needs. */
export const clean = (stages: Stage[]): Stage[] =>
  stages.map((s) => (s.next ? { ...s, next: s.next.map(({ asks: _, ...w }) => ({ ...w, name: w.name?.trim() || undefined, when: w.when?.trim() || undefined })) } : s));
