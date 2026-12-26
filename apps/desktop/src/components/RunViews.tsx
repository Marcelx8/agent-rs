import { useEffect, useState } from "react";
import { ArrowRight, Check, ChevronsRight, CircleStop, Coins, Columns3, FolderGit2, Hand, Merge, MessageCircleQuestion, RotateCcw, Route, Split, TriangleAlert, Undo2 } from "lucide-react";
import { api, type Live, type Run, type RunWhy, type Task } from "../api";
import { cents, choices, clashes, cutOff, firstWords, letter, nextLimit, runLine, saidBy, stageNow, stageOf, stepLine, stepNow, troubled, waitingSteps } from "../methods";
import { closeMethods, openMethods, openStudio, selectTask, useApp, type StudioFile } from "../state";
import { after } from "../graph";
import { bestOf, bestTakes, nameOf } from "../studio";
import { AgentMark } from "./AgentMark";
import { Md } from "./Rich";
import { CostLimit } from "./CostLimit";
import { StageBars } from "./StageLine";
import { Button, IconButton, inputClass, Lamp } from "./ui";

const chip = (on: boolean) => `max-w-full truncate rounded-md border px-2.5 h-7 text-[12.5px] ${on ? "border-accent bg-accent/15 text-text" : "border-line bg-base text-muted hover:text-text"}`;

/** Your answer to a stage that waits: go on, change it, try again or leave it out. */
export function RunAnswer({ run, at = stepNow(run), pick, onPick, small }: { run: Run; at?: number; pick?: number | null; onPick?: (i: number) => void; small?: boolean }) {
  const can = choices(run, at);
  const [note, setNote] = useState("");
  const [changing, setChanging] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | null>(() => nextLimit(run));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step = run.steps[at];
  const last = !!step && !after(run.method.stages, step.stage).length;
  if (run.state !== "waiting") return null;

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      setNote("");
      setChanging(false);
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  const mustPick = can.picks.length > 0 && (pick == null || !can.picks.includes(pick));
  const way = path ?? can.path;
  const mustPath = can.paths.length > 0 && !way;
  const needsNote = changing && can.changeNeedsNote && !note.trim();
  const send = () => {
    if (changing ? needsNote || (can.picks.length > 1 && mustPick) : mustPick || mustPath) return;
    const p = { pick, note: note.trim() };
    // Left alone, the session's own choice and its reason stay on the record.
    void act(() => (changing ? api.runChange(run.id, at, p) : api.runApprove(run.id, at, { ...p, path: way !== can.path ? way : null })));
  };

  const left = clashes(run, at);
  return (
    <div className="space-y-2">
      {left.map((l) => (
        <Clash key={l.task} run={run} step={l.step} copy={l.copy} />
      ))}
      {can.picks.length > 0 && onPick && (
        <div role="radiogroup" aria-label="Which one to go on with" className="flex flex-wrap gap-1.5">
          {can.picks.map((i) => (
            <button key={i} type="button" role="radio" aria-checked={pick === i} onClick={() => onPick(i)} className={chip(pick === i)} title={step.copies[i].angle ?? undefined}>
              {letter(i)}
              {step.copies[i].angle ? `: ${step.copies[i].angle!.split(/[:.,]/)[0]}` : ""}
            </button>
          ))}
        </div>
      )}
      {can.paths.length > 0 && !changing && (
        <div className="text-[12.5px]">
          <div role="radiogroup" aria-label="Which path to take next" className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted mr-0.5">Next</span>
            {can.paths.map((w) => (
              <button key={w.name} type="button" role="radio" aria-checked={way === w.name} onClick={() => setPath(w.name ?? null)} className={chip(way === w.name)} title={w.when ? `When ${w.when}` : "When none of the others fits"}>
                {w.name}
              </button>
            ))}
          </div>
          {can.path && small && (
            <p className="text-muted mt-1.5">
              It suggests {can.path}
              {can.because ? `: ${can.because}` : ""}
            </p>
          )}
        </div>
      )}
      {(changing || (can.go && !small)) && (
        <input
          key={changing ? "change" : "note"}
          autoFocus={changing}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) send();
            if (e.key === "Escape" && changing) {
              e.stopPropagation();
              setChanging(false);
            }
          }}
          aria-label={changing ? "What should change" : last ? "A note to keep with it" : "A note for the next stage"}
          placeholder={changing ? (can.changeNeedsNote ? "What should change?" : "Anything to add for whoever fixes it?") : last ? "A note to keep with it, if you have one" : "A note for the next stage, if you have one"}
          className={inputClass}
        />
      )}
      {can.limit && <CostLimit cents={limit} onChange={setLimit} label="Go on until it has used" />}
      <div className="flex flex-wrap items-center gap-1.5">
        {can.answer && (
          <Button
            small
            tone="primary"
            onClick={() => {
              closeMethods();
              void selectTask(can.answer!);
            }}
          >
            <MessageCircleQuestion />
            Answer it in the session
          </Button>
        )}
        {changing ? (
          <>
            <Button small tone="primary" disabled={busy || needsNote || (can.picks.length > 1 && mustPick)} onClick={send}>
              <Undo2 />
              Send it back
            </Button>
            <Button small tone="quiet" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {can.go && (
              <Button small tone={step?.why === "gate" || step?.why === "path" ? "wait" : "plain"} disabled={busy || mustPick || mustPath} onClick={send}>
                <Check />
                {can.go}
              </Button>
            )}
            {can.limit && (
              <Button small tone="wait" disabled={busy} onClick={() => void act(() => api.runLimit(run.id, limit))}>
                <Check />
                {limit ? `Go on, up to ${cents(limit)}` : "Go on with no limit"}
              </Button>
            )}
            {can.change && (
              <Button small onClick={() => setChanging(true)}>
                <Undo2 />
                {can.change}
              </Button>
            )}
            {can.retry && !left.length && (
              <Button small tone={can.go ? "plain" : "primary"} disabled={busy} onClick={() => void act(() => api.runRetry(run.id, step && waitingSteps(run).includes(at) ? at : null))}>
                <RotateCcw />
                {run.why === "closed" && !waitingSteps(run).length ? "Carry on" : "Try again"}
              </Button>
            )}
            {cutOff(run) && !small && (
              <Button small disabled={busy} title="Every stage that was cut off goes on where it stopped" onClick={() => void act(() => api.runRetry(run.id))}>
                <RotateCcw />
                Carry on with {allOf(waitingSteps(run).length)}
              </Button>
            )}
            {can.skip && (
              <Button small tone="quiet" disabled={busy} title="The rest of the run carries on without this stage" onClick={() => void act(() => api.runSkip(run.id, at))}>
                <ChevronsRight />
                Go on without it
              </Button>
            )}
          </>
        )}
      </div>
      {(mustPick || mustPath) && !small && !changing && <p className="text-[12px] text-muted">{mustPick ? "Pick one first." : "Pick a path first."}</p>}
      {error && <p className="text-[12.5px] text-err-ink">{error}</p>}
    </div>
  );
}

/** Work that didn't fit into the project, and the ways to get it in. */
export function Clash({ run, step, copy }: { run: Run; step: number; copy: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const c = run.steps[step].copies[copy];
  const tree = c?.tree;
  if (!c || !tree || !troubled(c)) return null;
  const name = `${stageOf(run, step).name}${run.steps[step].copies.length > 1 ? ` ${letter(copy)}` : ""}`;
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };
  const files = tree.clash ?? [];
  const open = () => {
    closeMethods();
    void selectTask(c.task);
  };
  if (tree.sorting)
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <Merge className="size-3.5 text-muted" />
        {name} is joining its work with your project.
        <button type="button" className="text-accent hover:underline" onClick={open}>
          Open the session
        </button>
      </p>
    );
  return (
    <div className="text-[13px] space-y-1.5">
      <p>
        <span className="font-medium">{name}'s changes aren't in your project yet.</span> {tree.trouble} Nothing in your project was touched.
      </p>
      {files.length > 3 && (
        <button type="button" aria-expanded={all} className="text-[12.5px] text-accent hover:underline" onClick={() => setAll(!all)}>
          {all ? "Hide the files" : `Show all ${files.length} files`}
        </button>
      )}
      {all && files.length > 3 && (
        <ul className="font-mono text-[12px] text-muted max-h-32 overflow-y-auto">
          {files.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1.5">
        {files.length > 0 && (
          <Button small tone="primary" disabled={busy} title="It gets both versions, joins them in its own copy and then brings the result in" onClick={() => void act(() => api.runSortOut(run.id, c.task))}>
            <Merge />
            Let its session join the two
          </Button>
        )}
        <Button small disabled={busy} title="After you changed something yourself" onClick={() => void act(() => api.runBring(run.id, c.task))}>
          <RotateCcw />
          Bring them in again
        </Button>
      </div>
      {error && <p className="text-[12.5px] text-err-ink">{error}</p>}
    </div>
  );
}

const WHY = { gate: Hand, path: Split, needs: MessageCircleQuestion, cost: Coins } as const;
const allOf = (n: number) => (n === 2 ? "both" : `all ${n}`);
/** The sign for why it waits. */
export function WhyIcon({ why }: { why: RunWhy | null | undefined }) {
  const Icon = (why && WHY[why as keyof typeof WHY]) || TriangleAlert;
  return <Icon />;
}

/** A run that waits, in the Needs you list. */
export function RunCard({ run }: { run: Run }) {
  const waiting = waitingSteps(run);
  const at = stepNow(run);
  const step = run.steps[at];
  const several = choices(run).picks.length > 1;
  const all = cutOff(run);
  const [error, setError] = useState<string | null>(null);
  const open = () => openMethods({ page: "runs", id: run.id });
  return (
    <div className="rounded-xl border border-wait/45 bg-[var(--c-wait-wash)] px-3 py-2.5 text-[13px]">
      <button type="button" className="w-full text-left" onClick={open}>
        <span className="flex items-center gap-1.5 text-muted text-[12px]">
          <Route className="size-3.5 shrink-0" />
          <span className="truncate">{run.name}</span>
        </span>
        {(waiting.length && !all ? waiting : [-1]).map((i) => (
          <span key={i} className="flex items-start gap-1.5 mt-0.5 font-medium [&_svg]:size-3.5 [&_svg]:mt-[3px] [&_svg]:shrink-0 [&_svg]:text-wait">
            <WhyIcon why={i < 0 ? run.why : run.steps[i].why} />
            {i < 0 ? runLine(run) : stepLine(run, i)}
          </span>
        ))}
      </button>
      <div className="mt-2">
        {all ? (
          <Button small tone="wait" onClick={() => void api.runRetry(run.id).then(() => setError(null), (e) => setError(String(e)))}>
            <RotateCcw />
            Carry on with {allOf(waiting.length)}
          </Button>
        ) : waiting.length > 1 ? (
          <Button small tone="wait" onClick={open}>
            Answer each
            <ArrowRight />
          </Button>
        ) : several ? (
          <Button small tone="wait" onClick={open}>
            Compare all {step?.copies.length}
            <ArrowRight />
          </Button>
        ) : (
          <RunAnswer key={at} run={run} at={at} pick={0} small />
        )}
        {error && <p className="mt-1.5 text-[12.5px] text-err-ink">{error}</p>}
      </div>
    </div>
  );
}

/** Under a session's name: the method it's part of, and your turn when it's your turn. */
export function RunStrip({ task }: { task: Task }) {
  const run = useApp((s) => (task.run ? s.runs[task.run] : undefined));
  const tasks = useApp((s) => s.tasks);
  if (!run) return null;
  // The newest step this session worked on: it can have done several.
  const own = run.steps.map((s) => s.copies.some((c) => c.task === task.id)).lastIndexOf(true);
  const step = run.steps[own];
  const here = !!step?.open || (own >= 0 && own === stepNow(run));
  const yours = waitingSteps(run).includes(own);
  const pick = step?.copies.findIndex((c) => c.task === task.id) ?? 0;
  // Where the work is now, when it isn't here.
  const next = stepNow(run);
  const now = !here && run.state !== "done" ? run.steps[next]?.copies.find((c) => tasks[c.task])?.task : undefined;
  return (
    <div className={`border-b border-line px-5 py-2 text-[13px] ${yours ? "bg-[var(--c-wait-wash)]" : "bg-panel"}`}>
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => openMethods({ page: "runs", id: run.id })}
          className="flex items-center gap-2 min-w-0 shrink text-muted hover:text-text"
          title={`${run.method.name}: ${run.name}`}
        >
          <Route className="size-4 shrink-0" />
          <span className="truncate">{run.method.name}</span>
        </button>
        <span className="w-[150px] shrink-0">
          <StageBars stages={run.method.stages} run={run} />
        </span>
        <span className={`flex-1 min-w-0 truncate ${run.state === "waiting" ? "text-wait" : "text-muted"}`}>{yours ? stepLine(run, own) : runLine(run)}</span>
        {now && (
          <Button small tone="quiet" onClick={() => selectTask(now)}>
            Go to {stageNow(run).name}
            <ArrowRight />
          </Button>
        )}
      </div>
      {yours && step.why !== "needs" && (
        <div className="mt-2">
          <RunAnswer key={own} run={run} at={own} pick={pick} small />
        </div>
      )}
      {yours && step.why === "needs" && <p className="mt-1 text-muted">Answer below and it carries on from there.</p>}
    </div>
  );
}

const when = (ts: number) => new Date(ts).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Everything a run did, newest first, with what came out of each stage. `at` is the step you're answering. */
export function RunSteps({ run, at, pick, onPick }: { run: Run; at: number; pick: number | null; onPick: (i: number) => void }) {
  const tasks = useApp((s) => s.tasks);
  const live = useApp((s) => s.live);
  // Newest first, but stages that started together stay in the method's order.
  const steps = run.steps
    .map((s, i) => ({ s, i }))
    .reduce<{ s: Run["steps"][number]; i: number }[][]>((all, x) => {
      const near = all.at(-1);
      const beside = near && x.s.from?.length && near.every((n) => n.s.stage !== x.s.stage && String(n.s.from) === String(x.s.from));
      if (beside) near.push(x);
      else all.push([x]);
      return all;
    }, [])
    .reverse()
    .flat();
  return (
    <ol className="space-y-3">
      {steps.map(({ s, i }) => {
        const stage = stageOf(run, i);
        const mine = i === at;
        const waits = !!s.open && !!s.why && run.state === "waiting";
        return (
          <li key={i} data-step={i} className="scroll-mt-4">
            <div className="flex items-center gap-2 text-[13px] mb-1.5">
              <span className="font-medium">{stage.name}</span>
              {s.round > 1 && <span className="text-muted">round {s.round}</span>}
              {s.passed === true && <span className="text-run">passed</span>}
              {s.passed === false && <span className="text-wait">sent it back</span>}
              {waits && <span className="text-wait">waits for you</span>}
              {s.skipped && <span className="text-muted">left out</span>}
              {s.picked != null && s.copies.length > 1 && <span className="text-muted">you picked {letter(s.picked)}</span>}
              <span className="flex-1" />
              <span className="text-[12px] text-muted tabular-nums">{when(s.at)}</span>
            </div>
            {s.way && (
              <p className="flex items-baseline gap-1.5 text-[13px] mb-1.5">
                <Split className={`size-3.5 shrink-0 self-center ${s.open ? "text-wait" : "text-run"}`} />
                <span>
                  {s.open ? "Suggests" : "Took"} <span className="font-medium">{s.way}</span>
                  {s.because && <span className="text-muted">: {s.because}</span>}
                </span>
              </p>
            )}
            {s.note && <p className="text-[13px] mb-1.5 border-l-2 border-wait/60 pl-2.5">{s.note}</p>}
            <Copies step={s} newest={!!s.open || i === run.steps.length - 1} start={mine ? (pick ?? 0) : (s.picked ?? 0)} tasks={tasks} live={live} onPick={mine ? onPick : undefined} />
          </li>
        );
      })}
    </ol>
  );
}

function Copies({
  step,
  newest,
  start,
  tasks,
  live,
  onPick,
}: {
  step: Run["steps"][number];
  newest: boolean;
  start: number;
  tasks: Record<string, Task>;
  live: Record<string, Live>;
  onPick?: (i: number) => void;
}) {
  const [own, setOwn] = useState(start);
  const at = onPick ? start : own;
  const [open, setOpen] = useState(newest);
  // Before the way out below: a stage shows up a moment before its sessions do.
  const takes = useTakes(step, tasks);
  const copy = step.copies[Math.min(at, step.copies.length - 1)];
  if (!copy) return null;
  const task = tasks[copy.task];
  const said = saidBy(copy);
  return (
    <div className="rounded-xl border border-line bg-base">
      <div className={`flex items-center gap-1 px-2 py-1.5 border-line ${open || step.copies.length > 1 ? "border-b" : ""}`}>
        {step.copies.length > 1 ? (
          <div role="tablist" className="flex gap-1 min-w-0 overflow-x-auto">
            {step.copies.map((c, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={at === i}
                onClick={() => {
                  setOwn(i);
                  onPick?.(i);
                  setOpen(true);
                }}
                title={c.angle ?? undefined}
                className={`flex items-center gap-1.5 rounded-md px-2 h-7 text-[12.5px] whitespace-nowrap ${at === i ? "bg-raised text-text" : "text-muted hover:text-text"}`}
              >
                <Lamp state={live[c.task]?.state ?? "stopped"} />
                {letter(i)}
                <span className="max-w-[130px] truncate">{c.angle?.split(/[:.,]/)[0]}</span>
              </button>
            ))}
          </div>
        ) : (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 px-1 min-w-0 text-[12.5px] text-muted hover:text-text">
            <Lamp state={live[copy.task]?.state ?? "stopped"} />
            <span className="truncate">{copy.state === "running" ? "Working" : open ? "What came out" : firstWords(said) || "No words came back"}</span>
          </button>
        )}
        <span className="flex-1" />
        {copy.tree && !copy.tree.gone && (
          <span
            className="flex items-center gap-1 px-1.5 text-[12px] text-muted whitespace-nowrap"
            title={copy.tree.brought ? "It worked in its own copy of the project, and its changes are in yours" : "It works in its own copy of the project. Its changes aren't in yours yet"}
          >
            <FolderGit2 className="size-3.5" />
            {copy.tree.brought ? "In your project" : "Own copy"}
          </span>
        )}
        {takes.length > 1 && (
          <Button
            small
            className="shrink-0 whitespace-nowrap"
            onClick={() => {
              closeMethods();
              void selectTask(step.copies[0].task);
              openStudio({ tab: "files", takes: { title: "Side by side", files: takes } }, { taskId: step.copies[0].task, full: true });
            }}
          >
            <Columns3 />
            Compare all {takes.length}
          </Button>
        )}
        {task ? (
          <Button
            small
            tone="quiet"
            className="shrink-0 whitespace-nowrap"
            onClick={() => {
              closeMethods();
              void selectTask(copy.task);
            }}
          >
            <AgentMark agent={task.agent} size={16} />
            Open the session
          </Button>
        ) : (
          <span className="text-[12px] text-muted px-2">Session deleted</span>
        )}
      </div>
      {open && (
        <div className="px-3.5 py-3 text-[13.5px] max-h-[320px] overflow-y-auto">
          {copy.angle && <p className="text-[12.5px] text-muted mb-2">Angle: {copy.angle}</p>}
          {said ? <Md text={said} /> : <p className="text-muted">{copy.state === "running" ? "It hasn't finished yet." : "No words came back."}</p>}
        </div>
      )}
    </div>
  );
}

/** What the copies of a stage made in takes/a, takes/b…, once they're all done. */
function useTakes(step: Run["steps"][number], tasks: Record<string, Task>): StudioFile[] {
  const [files, setFiles] = useState<StudioFile[]>([]);
  const done = step.copies.length > 1 && step.copies.every((c) => c.state !== "running");
  const from = step.copies.find((c) => tasks[c.task])?.task;
  const own = step.copies.filter((c) => c.tree && !c.tree.gone && tasks[c.task]).map((c) => c.task).join(" ");
  useEffect(() => {
    setFiles([]);
    if (!done || !from) return;
    let live = true;
    // In their own copies each made its files in the usual places: from each, the best of what it changed.
    const look = own
      ? Promise.all(
          own.split(" ").map(async (taskId) => {
            const path = bestOf((await api.changesList(taskId, false)).files.filter((f) => f.what !== "deleted").map((f) => f.path));
            return path ? [{ taskId, path, name: nameOf(path) }] : [];
          }),
        ).then((x) => x.flat())
      : api.studioList(from).then((all) => bestTakes(all.map((f) => f.path)).map((path) => ({ taskId: from, path, name: nameOf(path) })));
    look.then((all) => live && setFiles(all)).catch(() => {}); // no folder any more: nothing to compare
    return () => void (live = false);
  }, [done, from, own]);
  return files;
}

export function StopRun({ run }: { run: Run }) {
  if (run.state !== "running" && run.state !== "waiting") return null;
  return (
    <IconButton label="Stop this run. Its sessions stay." onClick={() => void api.runStop(run.id)}>
      <CircleStop />
    </IconButton>
  );
}

