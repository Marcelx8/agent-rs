import { Check, Hand, RotateCcw } from "lucide-react";
import type { Run, Stage } from "../api";
import { stageStates, type StageState } from "../methods";

const FILL: Record<StageState, string> = {
  done: "bg-run",
  running: "bg-accent",
  waiting: "bg-wait",
  todo: "bg-muted/35",
};

/** A stage as a bar: three thin ones when several sessions do it at once. */
function Bar({ stage, state, plain }: { stage: Stage; state: StageState; plain?: boolean }) {
  const n = Math.min(Math.max(stage.angles.length, 1), 4);
  const fill = plain ? "bg-accent/70" : FILL[state];
  return (
    <span className={`flex flex-col justify-center h-3 w-full ${n > 1 ? "gap-[2px]" : ""}`}>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`block w-full rounded-full ${n > 1 ? "h-[2.5px]" : "h-[6px]"} ${fill} ${!plain && state === "running" ? "animate-pulse" : ""}`} />
      ))}
    </span>
  );
}

/** Where your yes or a check sits after a stage. */
function Mark({ stage, size = "size-3" }: { stage: Stage; size?: string }) {
  if (stage.gate === "you") return <Hand className={`${size} shrink-0 text-wait`} aria-label="Waits for your yes" />;
  if (stage.gate === "check") return <RotateCcw className={`${size} shrink-0 text-run`} aria-label="Checked, and sent back if it isn't right" />;
  return null;
}

/** A method in one small line, for cards and lists. */
export function StageBars({ stages, run }: { stages: Stage[]; run?: Run }) {
  const states = run && stageStates(run);
  return (
    <span className="flex items-center gap-1" title={stages.map((s) => s.name).join(", ")}>
      {stages.map((s, i) => (
        <span key={s.id || i} className="flex items-center gap-1 flex-1 min-w-3">
          <Bar stage={s} state={states?.[i] ?? "todo"} plain={!run} />
          <Mark stage={s} />
        </span>
      ))}
    </span>
  );
}

/** The whole method with its names, and the way work goes back from a check. */
export function StageMap({ stages, run, at, onPick }: { stages: Stage[]; run?: Run; at?: number; onPick?: (i: number) => void }) {
  const states = run && stageStates(run);
  const loops = stages.flatMap((s, i) => {
    if (s.gate !== "check") return [];
    const to = stages.findIndex((x) => x.id === s.backTo);
    return to >= 0 && to < i ? [{ from: to, to: i, rounds: s.rounds }] : [];
  });
  const cols = { gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` };
  return (
    <div>
      <div className="grid gap-x-1.5" style={cols}>
        {stages.map((s, i) => {
          const st = states?.[i] ?? "todo";
          return (
            <button
              key={s.id || i}
              type="button"
              disabled={!onPick}
              onClick={() => onPick?.(i)}
              aria-current={at === i ? "step" : undefined}
              className="text-left min-w-0 rounded-md px-1.5 pt-1 pb-1.5 enabled:hover:bg-raised aria-[current=step]:bg-raised"
            >
              <Bar stage={s} state={st} plain={!run} />
              <span className="flex items-start gap-1 mt-1.5">
                <span className={`text-[12.5px] leading-tight min-w-0 [overflow-wrap:anywhere] ${run && st === "todo" ? "text-muted" : "font-medium"}`}>{s.name}</span>
                {run && st === "done" ? <Check className="size-3.5 shrink-0 text-run" aria-label="Done" /> : <Mark stage={s} size="size-3.5 mt-px" />}
              </span>
              <span className="block text-[11.5px] text-muted leading-tight mt-0.5">
                {s.angles.length > 1 ? `${s.angles.length} at once` : s.session === "previous" ? "same session" : "new session"}
              </span>
            </button>
          );
        })}
      </div>
      {loops.map((l) => (
        <div key={l.to} className="grid gap-x-1.5" style={cols} aria-hidden>
          <div className="relative h-4 mt-1" style={{ gridColumn: `${l.from + 1} / ${l.to + 2}`, marginInline: `calc(50% / ${l.to - l.from + 1})` }}>
            <div className="absolute inset-0 border border-t-0 border-run/50 rounded-b-lg" />
            <div className="absolute -top-[3px] -left-[3.5px] size-0 border-x-[3.5px] border-x-transparent border-b-[5px] border-b-run/70" />
            <span className="absolute left-1/2 top-full -translate-x-1/2 -translate-y-1/2 bg-panel px-1.5 text-[11.5px] text-muted whitespace-nowrap">
              back if it isn't right, {l.rounds} {l.rounds === 1 ? "round" : "rounds"} at most
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
