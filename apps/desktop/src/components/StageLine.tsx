import { Hand, RotateCcw } from "lucide-react";
import type { Run, Stage } from "../api";
import { chooses, draw, isGraph } from "../graph";
import { stageStates, type StageState } from "../methods";

export const FILL: Record<StageState, string> = {
  done: "bg-run",
  running: "bg-accent",
  waiting: "bg-wait",
  todo: "bg-muted/35",
  skipped: "bg-muted/35",
  halted: "bg-muted/70",
  off: "bg-muted/20",
};

/** A stage as a bar: three thin ones when several sessions do it at once. */
export function Bar({ stage, state, plain }: { stage: Stage; state: StageState; plain?: boolean }) {
  const n = Math.min(Math.max(stage.angles.length, 1), 4);
  const working = !plain && state === "running";
  const fill = plain ? "bg-accent/70" : FILL[state];
  return (
    <span className={`flex flex-col justify-center h-3 w-full ${n > 1 ? "gap-[2px]" : ""}`}>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`block w-full rounded-full overflow-hidden ${n > 1 ? "h-[2.5px]" : "h-[6px]"} ${working ? "bg-accent/25" : fill}`}>
          {working && <span className="working block h-full w-2/5 rounded-full bg-accent" style={{ animationDelay: `${i * -0.5}s` }} />}
        </span>
      ))}
    </span>
  );
}

/** Where your yes or a check sits after a stage. Quiet in a run, until it's that stage's turn. */
export function Mark({ stage, size = "size-3", quiet }: { stage: Stage; size?: string; quiet?: boolean }) {
  if (stage.gate === "you") return <Hand className={`${size} shrink-0 ${quiet ? "text-muted" : "text-wait"}`} aria-label="Waits for your yes" />;
  if (stage.gate === "check") return <RotateCcw className={`${size} shrink-0 ${quiet ? "text-muted" : "text-run"}`} aria-label="Checked, and sent back if it isn't right" />;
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
          <Mark stage={s} quiet={!!states && states[i] !== "waiting" && states[i] !== "done"} />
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
  halted: "fill-muted/80",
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
        const quiet = !!states && states[i] !== "waiting" && states[i] !== "done";
        return (
          <g key={s.id || i}>
            {mark && <path d={`M${x(i) + w} ${y(i)}h11`} className="stroke-transparent" />}
            {Array.from({ length: n }, (_, k) => (
              <rect key={k} x={x(i)} y={y(i) - (n > 1 ? 5 : 2.5) + k * 4} width={w} height={n > 1 ? 2.2 : 5} rx={n > 1 ? 1.1 : 2.5} className={states ? SVG_FILL[states[i]] : "fill-accent/70"} />
            ))}
            {mark && (s.gate === "you" ? <Hand x={x(i) + w + 1} y={y(i) - 4.5} width={9} height={9} className={quiet ? "text-muted" : "text-wait"} /> : <RotateCcw x={x(i) + w + 1} y={y(i) - 4.5} width={9} height={9} className={quiet ? "text-muted" : "text-run"} />)}
            {chooses(s) && <path d={`M${x(i) + wide - 1} ${y(i)}l3.5 -3.5 3.5 3.5 -3.5 3.5z`} className="fill-muted" />}
          </g>
        );
      })}
    </svg>
  );
}
