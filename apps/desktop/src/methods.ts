import type { Method, Run, RunCopy, RunStep, Stage } from "./api.ts";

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

export const lastStep = (run: Run): RunStep | undefined => run.steps[run.steps.length - 1];
export const stageNow = (run: Run): Stage => run.method.stages[lastStep(run)?.stage ?? 0];

export type StageState = "done" | "running" | "waiting" | "todo";

/** Where each stage stands, for drawing the line. */
export function stageStates(run: Run): StageState[] {
  const now = lastStep(run)?.stage ?? 0;
  return run.method.stages.map((_, i) => {
    if (run.state === "done") return "done";
    if (i === now) return run.state === "running" ? "running" : run.state === "waiting" ? "waiting" : "todo";
    // Work that went back leaves the stages after it to do again.
    return i < now ? "done" : "todo";
  });
}

/** One line on where a run stands. */
export function runLine(run: Run): string {
  const step = lastStep(run);
  const name = stageNow(run).name;
  if (run.state === "done") return "Finished";
  if (run.state === "stopped") return `Stopped at ${name}`;
  if (run.state === "running") {
    const busy = step?.copies.filter((c) => c.state === "running").length ?? 0;
    const round = step && step.round > 1 ? `, round ${step.round}` : "";
    return busy > 1 ? `${name}${round}, ${busy} sessions working` : `${name}${round}, working`;
  }
  const several = (step?.copies.length ?? 0) > 1;
  switch (run.why) {
    case "gate":
      return several ? `${name}: pick the one to go on with` : `${name} is ready for you`;
    case "needs":
      return `${name} has a question for you`;
    case "failed":
      return `${name} didn't finish`;
    case "rounds":
      return `${name} still isn't happy after ${step?.round ?? 0} rounds`;
    case "unclear":
      return `${name} gave no clear yes or no`;
    case "closed":
      return `agent-rs was closed during ${name}`;
    default:
      return `${name} waits for you`;
  }
}

/** What you can do about a run that waits. */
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
  /** The session with a question, to answer in. */
  answer: string | null;
}

export function choices(run: Run): Choices {
  const none: Choices = { go: null, change: null, changeNeedsNote: true, retry: false, picks: [], answer: null };
  const step = lastStep(run);
  if (run.state !== "waiting" || !step) return none;
  const stage = run.method.stages[step.stage];
  const last = step.stage === run.method.stages.length - 1;
  const check = stage.gate === "check";
  const picks = stage.gate === "you" && step.copies.length > 1 ? step.copies.map((_, i) => i).filter((i) => step.copies[i].state === "done") : [];
  const asking = step.copies.find((c) => c.state === "needs");
  const broken = run.why === "failed" || run.why === "closed";
  return {
    go: broken ? null : run.why === "needs" ? null : check ? "Accept it anyway" : last ? "Approve and finish" : picks.length ? "Go on with this one" : "Approve",
    change: broken || run.why === "needs" ? null : check ? "Send it back once more" : "Ask for changes",
    changeNeedsNote: !check,
    retry: broken || run.why === "unclear",
    picks,
    answer: asking?.task ?? null,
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
    .filter((l) => !/^\W*(VERDICT|NEEDS)\W*:/i.test(l))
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
    { ...emptyStage(2), id: "check", name: "Check", readsOnly: true, gate: "check", backTo: "do" },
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

/** A check can only send work back to an earlier stage; the first stage can't check anything. */
export function tidyChecks(stages: Stage[]): Stage[] {
  return stages.map((s, i) => {
    if (s.gate !== "check") return s;
    const before = stages.slice(0, i).map((x) => x.id);
    if (!before.length) return { ...s, gate: "none", backTo: null };
    return s.backTo && before.includes(s.backTo) ? s : { ...s, backTo: before[before.length - 1] };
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

/** Which waiting run a spoken "approve the stage" or "pick B" means, or what
 *  to say when it can't tell. The session in view decides between several. */
export function spokenApproval(runs: Run[], pick: number | null, runInView: string | null): { run: Run; pick: number | null } | { say: string } {
  const ready = runs.filter((r) => choices(r).go);
  if (!ready.length) return { say: pick === null ? "No method is waiting for your yes." : "No method is waiting for you to pick." };
  const run = ready.length === 1 ? ready[0] : ready.find((r) => r.id === runInView);
  if (!run) return { say: `${ready.length} methods wait for you. Open the one you mean first.` };
  const { picks } = choices(run);
  if (picks.length) {
    if (pick === null) return { say: `Say which one to go on with: ${picks.map(letter).join(", ")}.` };
    if (!picks.includes(pick)) return { say: `There's no ${letter(pick)} to pick. There's ${picks.map(letter).join(", ")}.` };
    return { run, pick };
  }
  if (pick !== null) return { say: "There's only one version here. Say approve the stage to go on." };
  // Overruling a check takes a look at what it found.
  if (stageNow(run).gate === "check") return { say: "The check didn't pass. Read what it found first." };
  return { run, pick: null };
}
