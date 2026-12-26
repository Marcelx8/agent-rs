import { Check, Hand, RotateCcw } from "lucide-react";
import type { Run, Stage } from "../api";
import { draw, isGraph } from "../graph";
import { stageStates, type StageState } from "../methods";
import { GraphMap, type Drawable } from "./GraphMap";

export const FILL: Record<StageState, string> = {
  done: "bg-run",
  running: "bg-accent",
  waiting: "bg-wait",
  todo: "bg-muted/35",
  skipped: "bg-muted/35",
  off: "bg-muted/20",
};

/** A stage as a bar: three thin ones when several sessions do it at once. */
export function Bar({ stage, state, plain }: { stage: Stage; state: StageState; plain?: boolean }) {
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
export function Mark({ stage, size = "size-3" }: { stage: Stage; size?: string }) {
  if (stage.gate === "you") return <Hand className={`${size} shrink-0 text-wait`} aria-label="Waits for your yes" />;
  if (stage.gate === "check") return <RotateCcw className={`${size} shrink-0 text-run`} aria-label="Checked, and sent back if it isn't right" />;
  return null;
}

/** A method in one small line, for cards and lists. */
export function StageBars({ stages, run }: { stages: Stage[]; run?: Run }) {
  const states = run && stageStates(run);
  if (isGraph(stages)) return <SmallGraph stages={stages} states={states} />;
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

const SVG_FILL: Record<StageState, string> = {
  done: "fill-run",
  running: "fill-accent",
  waiting: "fill-wait",
  todo: "fill-muted/45",
  skipped: "fill-muted/45",
  off: "fill-muted/20",
};

/** The shape of a graph at the size of a word. */
function SmallGraph({ stages, states }: { stages: Stage[]; states?: StageState[] }) {
  const d = draw(stages);
  const W = 170;
  const low = Math.min(...d.spots.map((s) => s.y));
  const span = Math.max(...d.spots.map((s) => s.y)) - low;
  // Lines that only pass by sit close together, so give those some air at this size.
  const close = Math.min(1, ...d.spots.flatMap((a) => d.spots.filter((b) => b.col === a.col && b.y > a.y + 0.01).map((b) => b.y - a.y)));
  const row = span ? Math.min(34 / span, Math.max(14, 10 / close)) : 0;
  const H = span * row + 12;
  const step = (W + 8) / d.cols;
  const wide = step - 8;
  const y = (s: number) => 6 + (d.spots[s].y - low) * row;
  const x = (s: number) => d.spots[s].col * step;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block max-h-12" role="img" aria-label={stages.map((s) => s.name).join(", ")}>
      {d.lines.map((l, i) =>
        l.via.slice(1).map((to, k) => {
          const from = l.via[k];
          const x1 = x(from) + (d.spots[from].kind === "stage" ? wide : 0);
          const x2 = d.spots[to].kind === "end" ? x1 + 5 : x(to);
          const mid = x1 + Math.min(8, x2 - x1) / 2;
          const bend = Math.min(x1 + 8, x2);
          return <path key={`${i}-${k}`} d={`M${x1} ${y(from)}C${mid} ${y(from)} ${mid} ${y(to)} ${bend} ${y(to)}H${x2}`} className="fill-none stroke-muted/50" strokeWidth={1.25} />;
        }),
      )}
      {stages.map((s, i) => {
        const n = Math.min(Math.max(s.angles.length, 1), 3);
        const mark = s.gate !== "none" && wide > 16;
        const w = mark ? wide - 11 : wide;
        return (
          <g key={s.id || i}>
            {mark && <path d={`M${x(i) + w} ${y(i)}h11`} className="stroke-transparent" />}
            {Array.from({ length: n }, (_, k) => (
              <rect key={k} x={x(i)} y={y(i) - (n > 1 ? 5 : 2.5) + k * 4} width={w} height={n > 1 ? 2.2 : 5} rx={n > 1 ? 1.1 : 2.5} className={states ? SVG_FILL[states[i]] : "fill-accent/70"} />
            ))}
            {mark && (s.gate === "you" ? <Hand x={x(i) + w + 1} y={y(i) - 4.5} width={9} height={9} className="text-wait" /> : <RotateCcw x={x(i) + w + 1} y={y(i) - 4.5} width={9} height={9} className="text-run" />)}
          </g>
        );
      })}
    </svg>
  );
}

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
