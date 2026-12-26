import { Check } from "lucide-react";
import { isGraph } from "../graph";
import { stageStates } from "../methods";
import { GraphMap, type Drawable } from "./GraphMap";
import { Bar, Mark } from "./StageLine";

/** The whole method with its names, and the way work goes back from a check. */
export function StageMap(p: Drawable) {
  const { stages, run, at, onPick } = p;
  if (isGraph(stages) || p.edit) return <GraphMap {...p} />;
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
