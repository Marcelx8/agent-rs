import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check } from "lucide-react";
import type { Run, Stage } from "../api";
import { after, before, chooses, draw, isOtherwise, lineState, standing, states, targets, type LineState } from "../graph";
import { Bar, Mark } from "./StageLine";

export interface Drawable {
  stages: Stage[];
  run?: Run;
  at?: number;
  onPick?: (i: number) => void;
  /** For the editor: draw a line between two stages, and what still has to be settled. */
  edit?: { onConnect: (from: number, to: number) => void; gaps: Record<number, string> };
}

const ROW = 92;
/** From the top of a stage's place to the middle of its bar. */
const MID = 10;
const GAP = 30;
/** Room for the name of a path on its line. */
const NAMED = 122;
/** How far a line takes to bend to another row. */
const BEND = 30;

const STROKE: Record<LineState | "plain", string> = {
  plain: "stroke-muted/60",
  todo: "stroke-muted/45",
  next: "stroke-wait",
  taken: "stroke-run",
  off: "stroke-muted/30",
};

/**
 * A method as a graph, left to right: bars are stages, lines are ways on.
 * Forks bend apart, joins bend together, and the thin line above goes back
 * from a check. Arrow keys follow the lines.
 */
export function GraphMap({ stages, run, at, onPick, edit }: Drawable) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = new ResizeObserver(() => setRoom(el.clientWidth - 12));
    see.observe(el);
    setRoom(el.clientWidth - 12);
    return () => see.disconnect();
  }, []);
  const d = useMemo(() => draw(stages), [stages]);
  const now = useMemo(() => (run ? { state: states(run), at: standing(run) } : null), [run]);

  // Columns: the same width for every stage, and wider gaps where paths have names.
  const gaps = Array.from({ length: d.cols }, (_, c) =>
    d.lines.some((l) => d.spots[l.from].col === c && chooses(stages[l.from])) ? NAMED : d.lines.some((l) => l.fork && d.spots[l.from].col === c) ? GAP + 14 : c < d.cols - 1 ? GAP : 0,
  );
  const onlyEnd = (c: number) => !d.spots.some((s) => s.kind !== "end" && s.col === c);
  const END = 54;
  const full = Array.from({ length: d.cols }, (_, c) => c).filter((c) => !onlyEnd(c)).length;
  const taken = gaps.reduce((a, g) => a + g, 0) + (d.cols - full) * END;
  const wide = Math.min(176, Math.max(104, Math.floor((room - taken - 2) / full)));
  const left: number[] = [];
  for (let c = 0, x = 0; c < d.cols; x += (onlyEnd(c) ? END : wide) + gaps[c], c++) left.push(x);
  const width = left[d.cols - 1] + (onlyEnd(d.cols - 1) ? END : wide);
  const height = Math.ceil(d.rows * ROW) + 6;
  const x1 = (s: number) => left[d.spots[s].col];
  const x2 = (s: number) => left[d.spots[s].col] + wide;
  const y = (s: number) => d.spots[s].y * ROW + 2;

  // A line being drawn with the mouse.
  const [pull, setPull] = useState<{ from: number; x: number; y: number; over: number | null } | null>(null);
  const plane = useRef<HTMLDivElement>(null);
  const can = useMemo(() => (pull ? targets(stages, pull.from) : []), [pull?.from, stages]);
  const pullFrom = (from: number) => (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const place = (ev: PointerEvent) => {
      const r = plane.current!.getBoundingClientRect();
      const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-stage]");
      const over = hit && plane.current!.contains(hit) ? Number(hit.dataset.stage) : null;
      return { from, x: ev.clientX - r.left, y: ev.clientY - r.top, over };
    };
    const move = (ev: PointerEvent) => setPull(place(ev));
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setPull(null);
      const p = place(ev);
      if (ev.type === "pointerup" && p.over != null && p.over !== from) edit?.onConnect(from, p.over);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    setPull(place(e.nativeEvent));
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const from = Number((e.target as HTMLElement).closest<HTMLElement>("[data-stage]")?.dataset.stage ?? NaN);
    if (Number.isNaN(from)) return;
    const near = (list: number[]) => [...list].sort((a, b) => Math.abs(y(a) - y(from)) - Math.abs(y(b) - y(from)))[0];
    const beside = (up: boolean) => {
      const list = stages.map((_, i) => i).filter((i) => i !== from && (up ? y(i) < y(from) - 1 : y(i) > y(from) + 1));
      return list.sort((a, b) => Math.abs(d.spots[a].col - d.spots[from].col) * 1000 + Math.abs(y(a) - y(from)) - Math.abs(d.spots[b].col - d.spots[from].col) * 1000 - Math.abs(y(b) - y(from)))[0];
    };
    const to =
      e.key === "ArrowRight" ? near(after(stages, from)) : e.key === "ArrowLeft" ? near(before(stages, from)) : e.key === "ArrowUp" ? beside(true) : e.key === "ArrowDown" ? beside(false) : e.key === "Home" ? 0 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    const el = plane.current?.querySelector<HTMLElement>(`[data-stage="${to}"] button`);
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  // Lines that were taken go over the others.
  const drawn = d.lines
    .map((l) => ({ l, state: run && now ? lineState(run, l, now.state, now.at) : ("plain" as const) }))
    .sort((a, b) => rank(a.state) - rank(b.state));
  const stop = at ?? 0;

  return (
    <div ref={box} className="overflow-x-auto overflow-y-hidden -mx-1.5 px-1.5 pb-1">
      <div ref={plane} role="group" aria-label="The stages and the paths between them" className="relative" style={{ width, height }} onKeyDown={onKeyDown}>
        <svg className="absolute inset-0 pointer-events-none" width={width} height={height} aria-hidden>
          {drawn.map(({ l, state }, i) => (
            <path key={i} d={wayPath(l.via)} className={`fill-none ${STROKE[state]}`} strokeWidth={state === "taken" || state === "next" ? 2.25 : 1.5} strokeDasharray={state === "off" ? "2 4" : undefined} strokeLinecap="round" />
          ))}
          {drawn
            .filter(({ l }) => l.to === null)
            .map(({ l, state }, i) => {
              const e = l.via[l.via.length - 1];
              return <path key={`e${i}`} d={`M${x1(e) + 2} ${y(e) + MID - 6}v12`} className={STROKE[state]} strokeWidth={2.5} strokeLinecap="round" />;
            })}
          {d.loops.map((l) => {
            const from = x1(l.from) + 16;
            const to = x2(l.to) - 16;
            const lane = l.y * ROW + 2 + MID;
            // Beside a stage that's in the way, not through it.
            const up = l.round.from ? `V${y(l.from) - 6}H${x1(l.from) - 11}V${lane + 6}Q${x1(l.from) - 11} ${lane} ${x1(l.from) - 17} ${lane}` : `V${lane + 6}Q${from} ${lane} ${from - 6} ${lane}`;
            const back = l.round.to ? `H${x2(l.to) + 17}Q${x2(l.to) + 11} ${lane} ${x2(l.to) + 11} ${lane + 6}V${y(l.to) - 6}H${to}` : `H${to + 6}Q${to} ${lane} ${to} ${lane + 6}`;
            const hot = !!run && run.steps.some((s, k) => s.stage === l.from && s.passed === false && run.steps.slice(k + 1).some((n) => n.from?.includes(k)));
            return (
              <g key={`l${l.from}`} className={hot ? "text-wait" : "text-run"}>
                <path d={`M${from} ${y(l.from) + MID - 6}${up}${back}V${y(l.to) + MID - 9}`} className="fill-none stroke-current opacity-70" strokeWidth={1.25} />
                <path d={`M${to - 3.5} ${y(l.to) + MID - 10}h7l-3.5 5z`} className="fill-current opacity-80" />
              </g>
            );
          })}
          {pull && <path d={`M${x2(pull.from)} ${y(pull.from) + MID}L${pull.x} ${pull.y}`} className={pull.over != null && can.includes(pull.over) ? "stroke-accent" : "stroke-muted"} strokeWidth={2} strokeDasharray="4 4" />}
        </svg>

        {drawn
          .filter(({ l }) => chooses(stages[l.from]))
          .map(({ l, state }, i) => {
            const next = l.via[1];
            const name = l.way.name?.trim() || (isOtherwise(l.way) ? "Otherwise" : stages.find((s) => s.id === l.way.to)?.name || "Name it");
            const step = run && now?.at[l.from] != null ? run.steps[now.at[l.from]!] : null;
            const why = (state === "taken" || state === "next") && step?.because;
            return (
              <span
                key={`w${i}`}
                title={[isOtherwise(l.way) ? "When none of the others fits" : l.way.when && `When ${l.way.when}`, why && `Why: ${why}`].filter(Boolean).join("\n") || undefined}
                className={`absolute truncate text-[11.5px] leading-4 ${state === "taken" ? "text-run font-medium" : state === "next" ? "text-wait font-medium" : l.way.asks && !l.way.when?.trim() ? "text-wait" : "text-muted"} ${state === "off" ? "opacity-70" : ""}`}
                style={{ left: x2(l.from) + BEND + 2, top: y(next) + MID - 18, maxWidth: NAMED - BEND - 6 }}
              >
                {name}
              </span>
            );
          })}
        {d.spots.map((s, i) =>
          s.kind === "end" ? (
            <span key={`end${i}`} className="absolute text-[11.5px] leading-4 text-muted whitespace-nowrap" style={{ left: x1(i) + 9, top: y(i) + 2 }}>
              ends
            </span>
          ) : null,
        )}

        {stages.map((s, i) => {
          const st = now?.state[i] ?? "todo";
          const dim = run && (st === "todo" || st === "off" || st === "skipped");
          const gap = edit?.gaps[i];
          const aim = pull && pull.from !== i ? (can.includes(i) ? (pull.over === i ? "bg-accent/15 ring-1 ring-accent" : "") : "opacity-40") : "";
          return (
            <div key={s.id || i} data-stage={i} className={`group absolute rounded-md ${aim}`} style={{ left: x1(i) - 6, top: y(i), width: wide + 12 }}>
              <button
                type="button"
                disabled={!onPick}
                tabIndex={i === stop ? 0 : -1}
                onClick={() => onPick?.(i)}
                aria-current={at === i ? "step" : undefined}
                aria-label={label(stages, i, run ? st : null, gap)}
                className="block w-full text-left rounded-md px-1.5 pt-1 pb-1.5 enabled:hover:bg-raised aria-[current=step]:bg-raised"
              >
                <Bar stage={s} state={st} plain={!run} />
                <span className="flex items-start gap-1 mt-1">
                  <span className={`text-[12.5px] leading-tight min-w-0 line-clamp-2 [overflow-wrap:anywhere] ${dim ? "text-muted" : "font-medium"}`}>{s.name || "No name yet"}</span>
                  {run && st === "done" ? <Check className="size-3.5 shrink-0 text-run" aria-hidden /> : <Mark stage={s} size="size-3.5 mt-px" />}
                </span>
                <span className={`block truncate text-[11.5px] leading-tight mt-0.5 ${gap ? "text-wait" : "text-muted"}`}>{gap ?? under(stages, i, run, st)}</span>
              </button>
              {edit && (
                <span
                  onPointerDown={pullFrom(i)}
                  title="Drag to another stage to draw a path"
                  className="absolute -right-0.5 top-[3px] size-3.5 rounded-full border-2 border-accent bg-panel cursor-crosshair opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-none"
                  aria-hidden
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  function wayPath(via: number[]): string {
    let out = "";
    for (let k = 1; k < via.length; k++) {
      const a = via[k - 1];
      const b = via[k];
      const from = d.spots[a].kind === "stage" ? x2(a) + 3 : x2(a);
      const to = d.spots[b].kind === "stage" ? x1(b) - 3 : d.spots[b].kind === "end" ? x1(b) : x2(b);
      const y1 = y(a) + MID;
      const y2 = y(b) + MID;
      const bend = Math.min(from + BEND, d.spots[b].kind === "pass" ? x1(b) : to);
      const mid = (from + bend) / 2;
      out += `${k === 1 ? `M${from} ${y1}` : `L${from} ${y1}`}C${mid} ${y1} ${mid} ${y2} ${bend} ${y2}H${to}`;
    }
    return out;
  }
}

const rank = (s: LineState | "plain") => ["off", "todo", "plain", "next", "taken"].indexOf(s);

const STATE_WORDS = { done: "done", running: "working", waiting: "waits for you", todo: "not started", off: "not taken", skipped: "left out" } as const;

/** The small line under a stage's name. */
function under(stages: Stage[], i: number, run: Run | undefined, st: keyof typeof STATE_WORDS): string {
  const s = stages[i];
  if (st === "off" || st === "skipped") return STATE_WORDS[st];
  const round = run?.steps.filter((x) => x.stage === i).at(-1)?.round;
  if (s.gate === "check" && round && st === "running") return `round ${round} of ${s.rounds}`;
  if (s.gate === "check" && round && st === "done") return round > 1 ? `passed in round ${round}` : "passed";
  if (s.gate === "check" && st === "waiting") return STATE_WORDS[st];
  if (s.gate === "check") return `up to ${s.rounds} ${s.rounds === 1 ? "round" : "rounds"}`;
  if (s.angles.filter((a) => a.trim()).length > 1) return `${s.angles.length} at once`;
  return run ? STATE_WORDS[st] : s.session === "previous" && i > 0 ? "same session" : "new session";
}

function label(stages: Stage[], i: number, st: keyof typeof STATE_WORDS | null, gap?: string): string {
  const s = stages[i];
  const on = after(stages, i).map((t) => stages[t].name);
  const leads = on.length ? `${chooses(s) ? "Then one of" : "Then"} ${on.join(on.length > 1 && !chooses(s) ? " and " : ", ")}` : "The last stage of its path";
  return [`${s.name || "No name yet"}${st ? `, ${STATE_WORDS[st]}` : ""}`, s.gate === "you" ? "Waits for your yes" : s.gate === "check" ? `A check. It sends work back to ${stages.find((x) => x.id === s.backTo)?.name ?? "an earlier stage"}` : "", gap ?? "", leads].filter(Boolean).join(". ");
}
