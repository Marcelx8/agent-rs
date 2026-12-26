import type { Method, Run, RunCopy, Stage, Task, Way } from "./api.ts";
import { after, backs, chooses, due, states, usualBack, type StageState } from "./graph.ts";
import { APP } from "./name.ts";

/** What a method is for. The words are the filter's labels. */
export const GOOD_FOR: { value: string; label: string }[] = [
  { value: "build", label: "Building" },
  { value: "design", label: "Design" },
  { value: "3d", label: "3D" },
  { value: "video", label: "Video" },
  { value: "audio", label: "Audio" },
  { value: "marketing", label: "Marketing" },
  { value: "data", label: "Data" },
  { value: "research", label: "Research" },
  { value: "agents", label: "Agents" },
];

export const goodForLabel = (v: string) => GOOD_FOR.find((g) => g.value === v)?.label ?? v;

/** The steps that wait for you, by their place in the run. */
export const waitingSteps = (run: Run): number[] =>
  run.state === "waiting" ? run.steps.map((_, i) => i).filter((i) => run.steps[i].open && run.steps[i].why && !run.steps[i].copies.some((c) => c.state === "running")) : [];

/** Several steps the closing app cut off, and nothing else to answer: one press carries on with all of them. */
export const cutOff = (run: Run): boolean => {
  const w = waitingSteps(run);
  return w.length > 1 && w.every((i) => run.steps[i].why === "closed");
};

/** The steps at work. */
export const workingSteps = (run: Run): number[] => run.steps.map((_, i) => i).filter((i) => run.steps[i].open && (!run.steps[i].why || run.steps[i].copies.some((c) => c.state === "running")));

/** The one step a run is about: what waits for you first, then what's working, then the last. */
export const stepNow = (run: Run): number => waitingSteps(run)[0] ?? workingSteps(run).pop() ?? run.steps.length - 1;

export const stageOf = (run: Run, step: number): Stage => run.method.stages[run.steps[step]?.stage ?? 0];
export const stageNow = (run: Run): Stage => stageOf(run, stepNow(run));

export type { StageState };
export const stageStates = states;

const MONEY = 1_000_000;
/** What was used, in dollars. It's Claude Code's estimate, so it never looks exact below a cent. */
export function dollars(millionths: number | undefined): string {
  const d = (millionths ?? 0) / MONEY;
  return d <= 0 ? "$0" : d < 0.01 ? "under $0.01" : `$${d.toFixed(2)}`;
}
export const cents = (c: number): string => (c % 100 ? `$${(c / 100).toFixed(2)}` : `$${c / 100}`);
/** "about $0.42 of $2", or null when there's nothing to say. */
export function costLine(run: Run): string | null {
  if (!run.spent && !run.limitCents) return null;
  const used = run.spent ? `${run.spent < MONEY / 100 ? "" : "about "}${dollars(run.spent)}` : "$0";
  return run.limitCents ? `${used} of ${cents(run.limitCents)}` : used;
}
/** A limit worth offering when a run has stopped at its own: at least half as much again. */
export function nextLimit(run: Run): number {
  const now = Math.max(run.limitCents ?? 0, Math.ceil((run.spent ?? 0) / 10_000));
  const more = now * 1.5;
  const round = more < 100 ? 25 : more < 1000 ? 100 : 500;
  return Math.min(100_000, Math.max(Math.ceil(more / round) * round, 25));
}

/** Why one step waits, in a line. */
export function stepLine(run: Run, at: number): string {
  const step = run.steps[at];
  const name = stageOf(run, at).name;
  const several = step.copies.length > 1;
  switch (step.why) {
    case "gate":
      return several ? `${name}: pick the one to go on with` : `${name} is ready for you`;
    case "needs":
      return `${name} has a question for you`;
    case "failed":
      return clashes(run, at).length ? `${name} can't start yet: work before it doesn't fit your project` : `${name} didn't finish`;
    case "rounds":
      return `${name} still isn't happy after ${step.round} rounds`;
    case "unclear":
      return `${name} gave no clear yes or no`;
    case "path":
      return `${name}: pick which path to take`;
    case "cost":
      return `${name} stopped at the cost limit`;
    case "closed":
      return `${APP} was closed during ${name}`;
    default:
      return `${name} waits for you`;
  }
}

/** "Page, Posts and Demo script" */
function inWords(run: Run, steps: number[]): string {
  const names = steps.map((i) => stageOf(run, i).name);
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Is this session's work still outside the project because the two didn't fit together? */
export const troubled = (c: RunCopy): boolean => !!c.tree && !c.tree.gone && (!!c.tree.trouble || !!c.tree.sorting);

/** The sessions whose work didn't fit into the project: all of a run's, or what one step waits for. */
export function clashes(run: Run, at?: number): { step: number; copy: number; task: string }[] {
  const steps = at == null ? run.steps.map((_, i) => i) : run.steps[at]?.copies.length ? [] : (run.steps[at]?.from ?? []);
  return steps.flatMap((step) => run.steps[step].copies.flatMap((c, copy) => (troubled(c) ? [{ step, copy, task: c.task }] : [])));
}

/** The project a session works on, also when it works in a copy that goes away later. */
export function homeOf(task: Pick<Task, "id" | "run" | "cwd">, runs: Record<string, Run>): string {
  const run = task.run ? runs[task.run] : undefined;
  return run?.steps.some((s) => s.copies.some((c) => c.task === task.id && c.tree)) ? run.folder : task.cwd;
}

/** Whether a run still has copies of the project on the disk. */
export const hasCopies = (run: Run): boolean => run.steps.some((s) => s.copies.some((c) => c.tree && !c.tree.gone));

/** One line on where a run stands. */
export function runLine(run: Run): string {
  if (run.state === "done") {
    const left = clashes(run);
    if (!left.length) return "Finished";
    const names = [...new Set(left.map((l) => stageOf(run, l.step).name))];
    return `Finished, but the changes from ${names.join(" and ")} aren't in your project yet`;
  }
  if (run.state === "stopped") return `Stopped at ${stageNow(run).name}`;
  const waiting = waitingSteps(run);
  if (run.state === "waiting") {
    if (!waiting.length) return run.why === "cost" ? "It reached the cost limit" : run.why === "closed" ? `${APP} was closed between two stages` : `${stageNow(run).name} waits for you`;
    if (cutOff(run)) return `${APP} was closed during ${inWords(run, waiting)}`;
    return waiting.length > 1 ? `${waiting.length} stages wait for you: ${waiting.map((i) => stageOf(run, i).name).join(", ")}` : stepLine(run, waiting[0]);
  }
  const work = workingSteps(run);
  if (work.length > 1) return `${inWords(run, work)}, working`;
  const step = run.steps[stepNow(run)];
  const busy = step?.copies.filter((c) => c.state === "running").length ?? 0;
  const round = step && step.round > 1 ? `, round ${step.round}` : "";
  return busy > 1 ? `${stageNow(run).name}${round}, ${busy} sessions working` : `${stageNow(run).name}${round}, working`;
}

/** What you can do about a step that waits. */
export interface Choices {
  /** The label of the button that goes on, or null when it can't. */
  go: string | null;
  /** The label for sending it back, or null. */
  change: string | null;
  /** Whether going back needs your words. */
  changeNeedsNote: boolean;
  retry: boolean;
  /** Which copies you can pick from; empty when there's nothing to pick. */
  picks: number[];
  /** The ways on you can choose between; empty when there's one. */
  paths: Way[];
  /** The path the work itself asks for. */
  path: string | null;
  because: string | null;
  /** Whether the rest of the run can go on without it. */
  skip: boolean;
  /** Whether it needs a higher cost limit first. */
  limit: boolean;
  /** The session with a question, to answer in. */
  answer: string | null;
}

export function choices(run: Run, at: number = stepNow(run)): Choices {
  const none: Choices = { go: null, change: null, changeNeedsNote: true, retry: false, picks: [], paths: [], path: null, because: null, skip: false, limit: false, answer: null };
  const step = run.steps[at];
  if (run.state !== "waiting") return none;
  if (!step || !waitingSteps(run).includes(at)) return { ...none, limit: run.why === "cost", retry: run.why === "closed" };
  const stage = stageOf(run, at);
  const check = stage.gate === "check";
  const picks = stage.gate === "you" && step.copies.length > 1 ? step.copies.map((_, i) => i).filter((i) => step.copies[i].state === "done") : [];
  const broken = step.why === "failed" || step.why === "closed" || step.why === "cost";
  const stuck = broken || step.why === "needs";
  const paths = !stuck && chooses(stage) ? stage.next! : [];
  const ends = !paths.length && !after(run.method.stages, step.stage).length && !run.steps.some((s, i) => i !== at && s.open) && !due(run).length;
  return {
    go: stuck ? null : check ? "Accept it anyway" : step.why === "path" ? "Take this path" : ends ? "Approve and finish" : picks.length ? "Go on with this one" : "Approve",
    change: stuck || step.why === "path" ? null : check ? "Send it back once more" : "Ask for changes",
    changeNeedsNote: !check,
    retry: (broken && step.why !== "cost") || step.why === "unclear",
    picks,
    paths,
    path: (paths.length && step.way) || null,
    because: (paths.length && step.because) || null,
    skip: run.steps.some((s, i) => s.open && i !== at) || due(run).length > 0,
    limit: step.why === "cost",
    answer: step.copies.find((c) => c.state === "needs")?.task ?? null,
  };
}

/** The runs that wait for you, longest wait first. */
export const waitingRuns = (runs: Record<string, Run>): Run[] =>
  Object.values(runs)
    .filter((r) => r.state === "waiting")
    .sort((a, b) => a.updated - b.updated);

/** The end of what a copy said, without the lines that are for agent-rs. */
export function saidBy(c: RunCopy): string {
  return c.output
    .split("\n")
    .filter((l) => !/^\W*(VERDICT|NEEDS|PATH)\W*:/i.test(l))
    .join("\n")
    .trim();
}

/** The first line of a reply as plain words, for a one-line summary. */
export const firstWords = (text: string) => (text.split("\n").find((l) => l.trim()) ?? "").replace(/^\s*(#+|[-*>]|\d+\.)\s+/, "").replace(/\*\*|__|`/g, "");

export const letter = (i: number) => String.fromCharCode(65 + i);

export const emptyStage = (n: number): Stage => ({
  id: "",
  name: `Stage ${n}`,
  why: "",
  brief: "",
  session: "fresh",
  angles: [],
  gate: "none",
  backTo: null,
  rounds: 3,
  readsOnly: false,
  newEachRound: false,
  model: null,
});

/** A new stage with an id no other stage has. */
export const newStage = (stages: Stage[]): Stage => {
  let n = stages.length + 1;
  while (stages.some((s) => s.name === `Stage ${n}`)) n++;
  return { ...emptyStage(n), id: stageId(`stage ${n}`, stages.map((s) => s.id)) };
};

export const emptyMethod = (): Method => ({
  id: "",
  name: "",
  line: "",
  about: "",
  when: "",
  avoid: "",
  from: "",
  goodFor: [],
  stages: [
    { ...emptyStage(1), id: "do", name: "Do the work" },
    { ...emptyStage(2), id: "check", name: "Check", brief: "Check what was made against the goal. Try it, don't just read it. Say exactly what's wrong and where.", readsOnly: true, gate: "check", backTo: "do" },
  ],
  source: "mine",
});

/** Move a stage, keeping every check pointed at a stage before it. */
export function moveStage(stages: Stage[], from: number, by: -1 | 1): Stage[] {
  const to = from + by;
  if (to < 0 || to >= stages.length) return stages;
  const out = [...stages];
  [out[from], out[to]] = [out[to], out[from]];
  return tidyChecks(out);
}

/** A check can only send work back to a stage that leads to it; one that nothing leads to can't check anything. */
export function tidyChecks(stages: Stage[]): Stage[] {
  return stages.map((s, i) => {
    if (s.gate !== "check") return s;
    const can = backs(stages, i);
    const usual = usualBack(stages, i);
    if (usual == null) return { ...s, gate: "none", backTo: null };
    return can.some((b) => stages[b].id === s.backTo) ? s : { ...s, backTo: stages[usual].id };
  });
}

/** A stage id from its name that no other stage has. */
export function stageId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "stage";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** An idea that's too long to be a title, cut at a word. */
export function shortIdea(idea: string, max = 60): string {
  const line = idea.trim().split("\n")[0];
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2))}…`;
}

/** What a spoken "approve the stage" or "pick B" means, or what to say when it
 *  can't tell. The session in view decides between several runs. */
export function spokenApproval(runs: Run[], pick: number | null, runInView: string | null): { run: Run; step: number; pick: number | null } | { say: string } {
  const ready = runs.map((run) => ({ run, steps: waitingSteps(run).filter((i) => choices(run, i).go) })).filter((r) => r.steps.length);
  if (!ready.length) return { say: pick === null ? "No method is waiting for your yes." : "No method is waiting for you to pick." };
  const one = ready.length === 1 ? ready[0] : ready.find((r) => r.run.id === runInView);
  if (!one) return { say: `${ready.length} methods wait for you. Open the one you mean first.` };
  const { run } = one;
  // A letter can only mean a stage that has versions to pick from.
  const steps = pick === null ? one.steps : one.steps.filter((i) => choices(run, i).picks.length);
  if (steps.length > 1) return { say: `${steps.length} stages of that run wait for you: ${steps.map((i) => stageOf(run, i).name).join(" and ")}. Open it and answer each.` };
  if (!steps.length) return { say: "There's only one version here. Say approve the stage to go on." };
  const step = steps[0];
  const { picks, paths, path } = choices(run, step);
  // Overruling a check takes a look at what it found.
  if (stageOf(run, step).gate === "check" && run.steps[step].why !== "path") return { say: "The check didn't pass. Read what it found first." };
  if (paths.length && !path) return { say: `Pick a path in the run: ${paths.map((w) => w.name).join(", ")}.` };
  if (picks.length) {
    if (pick === null) return { say: `Say which one to go on with: ${picks.map(letter).join(", ")}.` };
    if (!picks.includes(pick)) return { say: `There's no ${letter(pick)} to pick. There's ${picks.map(letter).join(", ")}.` };
  }
  return { run, step, pick };
}
