import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check } from "lucide-react";
import type { Run, Stage } from "../api";
import { after, before, chooses, draw, isOtherwise, lineState, standing, states, targets, waysOf, type LineState } from "../graph";
import { ownSettings } from "../stageSettings";
import { Bar, Mark } from "./StageLine";

export interface Drawable {
  stages: Stage[];
  run?: Run;
  at?: number;
  onPick?: (i: number) => void;
  /** For the editor: draw a line between two stages, and what still has to be settled. */
  edit?: { onConnect: (from: number, to: number) => void; gaps: Record<number, string> };
}

const ROW = 96;
/** From the top of a stage to where its lines join, level with its name. */
const MID = 17;
const GAP = 34;
/** Room for the name of a path on its line. */
const NAMED = 126;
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
 * A method as a graph, left to right: each stage is a node, and lines leave
 * on its right and arrive on its left. Forks bend apart, joins bend together,
 * and the line over the top goes back from a check. Arrow keys follow the lines.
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
  const wide = Math.min(184, Math.max(112, Math.floor((room - taken - 2) / full)));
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

  // The way back from a check, over the top of the stages it does again.
  const loops = d.loops.map((l) => {
    const from = l.round.from ? x1(l.from) + 16 : x1(l.from) + wide / 2;
    const to = l.round.to ? x2(l.to) - 16 : x2(l.to) - wide / 2;
    const lane = l.y * ROW + 2 + MID;
    // Beside a stage that's in the way, not through it.
    const up = l.round.from ? `V${y(l.from) - 6}H${x1(l.from) - 11}V${lane + 6}Q${x1(l.from) - 11} ${lane} ${x1(l.from) - 17} ${lane}` : `V${lane + 6}Q${from} ${lane} ${from - 6} ${lane}`;
    const back = l.round.to ? `H${x2(l.to) + 17}Q${x2(l.to) + 11} ${lane} ${x2(l.to) + 11} ${lane + 6}V${y(l.to) - 9}H${to}` : `H${to + 6}Q${to} ${lane} ${to} ${lane + 6}`;
    const last = run?.steps.filter((s) => s.stage === l.from).at(-1);
    const sent = (last?.round ?? 1) - 1 + (last?.passed === false && !last.open ? 1 : 0);
    const room = (l.round.from ? x1(l.from) - 17 : from) - (l.round.to ? x2(l.to) + 17 : to) - 24;
    const rounds = `${l.rounds} ${l.rounds === 1 ? "round" : "rounds"}`;
    const say = sent > 0 ? `sent back ${sent === 1 ? "once" : `${sent} times`}` : room > 215 ? `back if it isn't right, ${rounds} at most` : `up to ${rounds}`;
    return { ...l, x: to - 4, path: `M${from} ${y(l.from)}${up}${back}V${y(l.to) - 6}`, say, hot: sent > 0 && now?.state[l.from] !== "done", mid: ((l.round.from ? x1(l.from) - 17 : from) + (l.round.to ? x2(l.to) + 17 : to)) / 2, lane, room };
  });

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
          {loops.map((l) => (
            <g key={`l${l.from}`} className={l.hot ? "text-wait" : "text-run"}>
              <path d={l.path} className="fill-none stroke-current opacity-70" strokeWidth={1.5} />
              <path d={`M${l.x} ${y(l.to) - 7}h8l-4 6z`} className="fill-current" />
            </g>
          ))}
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
        {loops
          .filter((l) => l.room > 60)
          .map((l) => (
            <span key={`s${l.from}`} aria-hidden className={`absolute -translate-x-1/2 -translate-y-1/2 bg-panel px-1.5 text-[11.5px] leading-4 whitespace-nowrap ${l.hot ? "text-wait font-medium" : "text-muted"}`} style={{ left: l.mid, top: l.lane }}>
              {l.say}
            </span>
          ))}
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
          const cut = st === "off" || st === "skipped";
          const small = gap ?? under(stages, i, run, st);
          const edge = at === i ? "border-accent ring-1 ring-accent" : run && st === "waiting" ? "border-wait" : run && st === "running" ? "border-accent" : cut ? "border-dashed border-line" : "border-muted/35";
          return (
            <div key={s.id || i} data-stage={i} className={`absolute rounded-lg ${aim}`} style={{ left: x1(i), top: y(i), width: wide }}>
              <button
                type="button"
                disabled={!onPick}
                tabIndex={i === stop ? 0 : -1}
                onClick={() => onPick?.(i)}
                aria-current={at === i ? "step" : undefined}
                aria-label={label(stages, i, run ? st : null, gap)}
                className={`block w-full text-left rounded-lg border px-3 py-2 ${edge} ${cut ? "" : "bg-base"} enabled:hover:bg-raised`}
              >
                <span className="flex items-start gap-1">
                  <span className={`flex-1 text-[12.5px] leading-4 min-w-0 line-clamp-2 [overflow-wrap:anywhere] ${dim ? "text-muted" : "font-medium"}`}>{s.name || "No name yet"}</span>
                  {run && st === "done" ? <Check className="size-3.5 shrink-0 mt-px text-run" aria-hidden /> : <Mark stage={s} size="size-3.5 mt-px" />}
                </span>
                <span className="block my-1">
                  <Bar stage={s} state={st} plain={!run} />
                </span>
                <span title={small} className={`block truncate text-[11.5px] leading-[14px] ${gap ? "text-wait" : "text-muted"}`}>
                  {small}
                </span>
              </button>
              {before(stages, i).length > 0 && <Port side="left" lit={!!run && (st === "done" || st === "running" || st === "waiting")} />}
              {edit ? (
                <span onPointerDown={pullFrom(i)} title="Drag to another stage to draw a path" aria-hidden className="group/port absolute grid place-items-center size-6 cursor-crosshair touch-none" style={{ right: -12, top: MID - 12 }}>
                  <span className="size-3 rounded-full border-2 border-accent bg-panel transition-transform group-hover/port:scale-125 group-hover/port:bg-accent motion-reduce:transition-none" />
                </span>
              ) : (
                waysOf(stages, i).length > 0 && <Port side="right" lit={!!run && st === "done"} />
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
      const from = x2(a);
      const to = d.spots[b].kind === "pass" ? x2(b) : x1(b);
      const y1 = y(a) + MID;
      const y2 = y(b) + MID;
      const bend = Math.min(from + BEND, d.spots[b].kind === "pass" ? x1(b) : to);
      const mid = (from + bend) / 2;
      out += `${k === 1 ? `M${from} ${y1}` : `L${from} ${y1}`}C${mid} ${y1} ${mid} ${y2} ${bend} ${y2}H${to}`;
    }
    return out;
  }
}

/** Where lines join a node: in on the left, out on the right. */
const Port = ({ side, lit }: { side: "left" | "right"; lit: boolean }) => (
  <span aria-hidden className={`absolute size-[9px] rounded-full border-2 pointer-events-none ${lit ? "border-run bg-run" : "border-muted bg-panel"}`} style={{ [side]: -4.5, top: MID - 4.5 }} />
);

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
  if (s.angles.filter((a) => a.trim()).length > 1) return `${s.angles.length} at once`;
  if (run) return STATE_WORDS[st];
  const who = s.gate === "check" ? "checks it" : s.session === "previous" && i > 0 ? "same session" : "new session";
  return [who, ...ownSettings(s)].join(", ");
}

function label(stages: Stage[], i: number, st: keyof typeof STATE_WORDS | null, gap?: string): string {
  const s = stages[i];
  const on = after(stages, i).map((t) => stages[t].name);
  const leads = on.length ? `${chooses(s) ? "Then one of" : "Then"} ${on.join(on.length > 1 && !chooses(s) ? " and " : ", ")}` : "The last stage of its path";
  return [`${s.name || "No name yet"}${st ? `, ${STATE_WORDS[st]}` : ""}`, s.gate === "you" ? "Waits for your yes" : s.gate === "check" ? `A check. It sends work back to ${stages.find((x) => x.id === s.backTo)?.name ?? "an earlier stage"}` : "", gap ?? "", leads].filter(Boolean).join(". ");
}
