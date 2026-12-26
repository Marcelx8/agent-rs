import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check, Plus, X } from "lucide-react";
import type { Run, Stage } from "../api";
import { after, before, canCut, chooses, draw, isOtherwise, lineState, standing, states, targets, waitsForAll, waysOf, type LineState } from "../graph";
import { ownSettings } from "../stageSettings";
import { Bar, Mark } from "./StageLine";

export interface Drawable {
  stages: Stage[];
  run?: Run;
  at?: number;
  onPick?: (i: number) => void;
  /** For the editor: draw and cut lines, open a path by its name, and what still has to be settled. A way goes by its place among those of its stage. */
  edit?: { onConnect: (from: number, to: number) => void; onCut: (from: number, way: number) => void; onWay: (from: number, way: number) => void; gaps: Record<number, string>; /** Someone tried to save: say it louder. */ tried?: boolean };
}

/** From the top of a stage to where its lines join, level with its name. */
const MID = 17;
const GAP = 34;
/** Room for the name of a path on its line. */
const NAMED = 126;
/** Room for "all at once" where stages start together. */
const BESIDE = 96;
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
  // A run's nodes are taller: they carry a bar.
  const ROW = run ? 96 : 88;
  const box = useRef<HTMLDivElement>(null);
  // The port you drag from sticks out of the last stage.
  const spare = edit ? 26 : 12;
  const [room, setRoom] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = new ResizeObserver(() => setRoom(el.clientWidth - spare));
    see.observe(el);
    setRoom(el.clientWidth - spare);
    return () => see.disconnect();
  }, [spare]);
  const d = useMemo(() => draw(stages), [stages]);
  const now = useMemo(() => (run ? { state: states(run), at: standing(run) } : null), [run]);

  // Columns: the same width for every stage, and wider gaps where paths have names.
  const gaps = Array.from({ length: d.cols }, (_, c) =>
    d.lines.some((l) => d.spots[l.from].col === c && chooses(stages[l.from])) ? NAMED : d.lines.some((l) => l.fork && d.spots[l.from].col === c) ? BESIDE : c < d.cols - 1 ? GAP : 0,
  );
  const onlyEnd = (c: number) => !d.spots.some((s) => s.kind !== "end" && s.col === c);
  const END = 54;
  const full = Array.from({ length: d.cols }, (_, c) => c).filter((c) => !onlyEnd(c)).length;
  const taken = gaps.reduce<number>((a, g) => a + g, 0) + (d.cols - full) * END;
  const wide = Math.min(184, Math.max(112, Math.floor((room - taken - 2) / full)));
  const left: number[] = [];
  for (let c = 0, x = 0; c < d.cols; x += (onlyEnd(c) ? END : wide) + gaps[c], c++) left.push(x);
  const width = left[d.cols - 1] + (onlyEnd(d.cols - 1) ? END : wide);
  const height = Math.ceil(d.rows * ROW) + 6;
  const x1 = (s: number) => left[d.spots[s].col];
  const x2 = (s: number) => left[d.spots[s].col] + wide;
  const y = (s: number) => d.spots[s].y * ROW + 2;

  // The line that was clicked, by its stage and its place among that stage's.
  const [line, setLine] = useState<{ from: number; way: number } | null>(null);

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
    .map((l, i) => {
      const state = run && now ? lineState(run, l, now.state, now.at) : ("plain" as const);
      // Before your yes only a path it suggests stands out; the rest hasn't happened.
      return { l, way: d.lines.slice(0, i).filter((x) => x.from === l.from).length, state: state === "next" && !chooses(stages[l.from]) ? ("todo" as const) : state };
    })
    .sort((a, b) => rank(a.state) - rank(b.state));
  const stop = at ?? 0;
  const chosen = line && drawn.find(({ l, way }) => l.from === line.from && way === line.way)?.l;
  // In the middle of its first bend, where no two lines lie on each other.
  const cutAt = chosen && { left: x2(chosen.from) + BEND / 2, top: (y(chosen.from) + y(chosen.via[1])) / 2 + MID };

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
    return { ...l, x: to - 4, path: `M${from} ${y(l.from)}${up}${back}V${y(l.to) - 6}`, say, look: !run ? "text-run" : !sent ? "text-muted opacity-60" : now?.state[l.from] === "done" ? "text-run" : "text-wait", hot: sent > 0 && now?.state[l.from] !== "done", mid: ((l.round.from ? x1(l.from) - 17 : from) + (l.round.to ? x2(l.to) + 17 : to)) / 2, lane, room };
  });

  return (
    <div ref={box} className="overflow-x-auto overflow-y-hidden -mx-1.5 px-1.5 pb-1">
      <div ref={plane} role="group" aria-label="The stages and the paths between them" className="relative" style={{ width, height }} onKeyDown={onKeyDown}>
        <svg className="absolute inset-0 pointer-events-none" width={width} height={height} aria-hidden>
          {drawn.map(({ l, state, way }) => {
            const on = line?.from === l.from && line.way === way;
            return (
              <g key={`${l.from}-${way}`} className="group/line">
                <path d={wayPath(l.via)} className={`fill-none ${on ? "stroke-accent" : STROKE[state]} ${edit ? "group-hover/line:stroke-accent" : ""}`} strokeWidth={on || state === "taken" || state === "next" ? 2.25 : 1.5} strokeDasharray={state === "off" ? "2 4" : undefined} strokeLinecap="round" />
                {edit && canCut(stages, l.from) && <path d={wayPath(l.via)} className="fill-none stroke-transparent cursor-pointer" style={{ pointerEvents: "stroke" }} strokeWidth={12} onClick={() => setLine({ from: l.from, way })} />}
              </g>
            );
          })}
          {drawn
            .filter(({ l }) => l.to === null)
            .map(({ l, state }, i) => {
              const e = l.via[l.via.length - 1];
              return <path key={`e${i}`} d={`M${x1(e) + 2} ${y(e) + MID - 6}v12`} className={STROKE[state]} strokeWidth={2.5} strokeLinecap="round" />;
            })}
          {loops.map((l) => (
            <g key={`l${l.from}`} className={l.look}>
              <path d={l.path} className="fill-none stroke-current opacity-70" strokeWidth={1.5} />
              <path d={`M${l.x} ${y(l.to) - 7}h8l-4 6z`} className="fill-current" />
            </g>
          ))}
          {pull && <path d={`M${x2(pull.from)} ${y(pull.from) + MID}L${pull.x} ${pull.y}`} className={pull.over != null && can.includes(pull.over) ? "stroke-accent" : "stroke-muted"} strokeWidth={2} strokeDasharray="4 4" />}
        </svg>

        {drawn
          .filter(({ l }) => chooses(stages[l.from]))
          .map(({ l, state, way }, i) => {
            const next = l.via[1];
            const name = l.way.name?.trim() || (isOtherwise(l.way) ? "Otherwise" : (edit ? "Name this path" : stages.find((s) => s.id === l.way.to)?.name || "Name it"));
            const step = run && now?.at[l.from] != null ? run.steps[now.at[l.from]!] : null;
            const why = (state === "taken" || state === "next") && step?.because;
            const unsaid = l.way.asks && !l.way.when?.trim();
            const Name = edit ? "button" : "span";
            return (
              <Name
                key={`w${i}`}
                {...(edit && { type: "button" as const, tabIndex: -1, onClick: () => edit.onWay(l.from, way) })}
                title={[edit && (unsaid ? "Say when it's taken" : "Change this path"), isOtherwise(l.way) ? "When none of the others fits" : l.way.when && `When ${l.way.when}`, why && `Why: ${why}`].filter(Boolean).join("\n") || undefined}
                className={`absolute truncate text-[11.5px] leading-4 ${state === "taken" ? "text-run font-medium" : state === "next" ? "text-wait-ink font-medium" : unsaid && edit?.tried ? "text-wait-ink" : "text-muted"} ${edit ? "hover:text-text hover:underline underline-offset-2" : ""}`}
                style={{ left: x2(l.from) + BEND + 2, top: y(next) + MID - 18, maxWidth: NAMED - BEND - 6 }}
              >
                {name}
              </Name>
            );
          })}
        {stages.map((s, i) => {
          if (chooses(s)) return null;
          const lines = d.lines.filter((l) => l.from === i && l.to !== null);
          if (lines.length < 2) return null;
          return (
            <span key={`a${i}`} aria-hidden className="absolute text-[11.5px] leading-4 text-muted whitespace-nowrap" style={{ left: x2(i) + BEND + 2, top: Math.min(...lines.map((l) => y(l.via[1]))) + MID - 18 }}>
              all at once
            </span>
          );
        })}
        {loops
          .filter((l) => l.room > 60)
          .map((l) => (
            <span key={`s${l.from}`} aria-hidden className={`absolute -translate-x-1/2 -translate-y-1/2 bg-panel px-1.5 text-[11.5px] leading-4 whitespace-nowrap ${l.hot ? "text-wait-ink font-medium" : "text-muted"}`} style={{ left: l.mid, top: l.lane }}>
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
          const edge = at === i ? "border-accent ring-1 ring-accent" : run && st === "waiting" ? "border-wait" : run && st === "running" ? "border-accent" : cut ? "border-dashed border-muted/45" : "border-muted/35";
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
                  {run && st === "done" ? <Check className="size-3.5 shrink-0 mt-px text-run" aria-hidden /> : <Mark stage={s} size="size-3.5 mt-px" quiet={!!run && st !== "waiting"} />}
                </span>
                {run || s.angles.length > 1 ? (
                  <span className="block my-1">
                    <Bar stage={s} state={st} plain={!run} />
                  </span>
                ) : (
                  <span className="block h-0.5" />
                )}
                <span title={small} className={`block truncate text-[11.5px] leading-[14px] ${gap && edit?.tried ? "text-wait-ink" : run && st === "waiting" ? "text-wait-ink" : "text-muted"}`}>
                  {gap && <span aria-hidden className={`inline-block size-1.5 rounded-full border mr-1.5 mb-px ${edit?.tried ? "border-wait bg-wait" : "border-muted"}`} />}
                  {small}
                </span>
              </button>
              {before(stages, i).length > 0 && <Port side="left" lit={!!run && (st === "done" || st === "running" || st === "waiting")} dim={cut} />}
              {edit ? (
                <span onPointerDown={pullFrom(i)} title="Drag to another stage to draw a path" aria-hidden className="group/port absolute grid place-items-center size-6 cursor-crosshair touch-none" style={{ right: -12, top: MID - 12 }}>
                  <span className={`size-3 border-2 border-accent bg-panel transition-transform group-hover/port:scale-[1.35] group-hover/port:bg-accent motion-reduce:transition-none ${chooses(s) ? "rotate-45 rounded-[2.5px]" : "rounded-full"}`} />
                  <Plus className="absolute size-3 text-panel opacity-0 group-hover/port:opacity-100" strokeWidth={3} />
                </span>
              ) : (
                waysOf(stages, i).length > 0 && <Port side="right" lit={!!run && st === "done"} dim={cut} choice={chooses(s)} />
              )}
            </div>
          );
        })}
        {edit && line && cutAt && (
          <button
            type="button"
            autoFocus
            aria-label="Take this line away"
            title="Take this line away"
            onBlur={() => setLine(null)}
            onClick={() => (setLine(null), edit.onCut(line.from, line.way))}
            onKeyDown={(e) => {
              if (e.key !== "Escape" && e.key !== "Delete" && e.key !== "Backspace") return;
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              setLine(null);
              if (e.key !== "Escape") edit.onCut(line.from, line.way);
            }}
            className="absolute z-10 grid place-items-center size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent text-panel"
            style={cutAt}
          >
            <X className="size-3" strokeWidth={3} />
          </button>
        )}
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
const Port = ({ side, lit, dim, choice }: { side: "left" | "right"; lit: boolean; dim?: boolean; /** One of its paths is taken: a diamond, as in a flow chart. */ choice?: boolean }) => (
  <span aria-hidden className={`absolute size-[9px] border-2 pointer-events-none ${choice ? "rotate-45 rounded-[2px]" : "rounded-full"} ${dim ? "opacity-45" : ""} ${lit ? "border-run bg-run" : "border-muted bg-panel"}`} style={{ [side]: -4.5, top: MID - 4.5 }} />
);

const rank = (s: LineState | "plain") => ["off", "todo", "plain", "next", "taken"].indexOf(s);

const STATE_WORDS = { done: "done", running: "working", waiting: "waits for you", todo: "not started", off: "not taken", skipped: "left out", halted: "stopped here" } as const;

/** It waits because something went wrong, not for your opinion. */
const CUT = { closed: "was cut off", failed: "didn't finish", cost: "at the cost limit", needs: "asks something" } as const;

/** The small line under a stage's name. */
function under(stages: Stage[], i: number, run: Run | undefined, st: keyof typeof STATE_WORDS): string {
  const s = stages[i];
  if (st === "off" || st === "skipped") return STATE_WORDS[st];
  const step = run?.steps.filter((x) => x.stage === i).at(-1);
  const round = step?.round;
  if (st === "waiting" && step?.why && step.why in CUT) return CUT[step.why as keyof typeof CUT];
  if (s.gate === "check" && round && st === "running") return `round ${round} of ${s.rounds}`;
  if (s.gate === "check" && round && st === "done") return round > 1 ? `passed in round ${round}` : "passed";
  if (s.gate === "check" && st === "waiting") return STATE_WORDS[st];
  const angles = s.angles.filter((a) => a.trim()).length;
  if (angles > 1) return `${angles} at once`;
  if (run) return STATE_WORDS[st];
  const who = s.gate === "check" ? "checks it" : s.ownCopy ? "own copy" : s.session === "previous" && i > 0 ? "same session" : "new session";
  const n = before(stages, i).length;
  const join = waitsForAll(stages, i) ? `after ${n > 2 ? `all ${n}` : "both"}` : "";
  return [join, who, ...ownSettings(s)].filter(Boolean).join(", ");
}

function label(stages: Stage[], i: number, st: keyof typeof STATE_WORDS | null, gap?: string): string {
  const s = stages[i];
  const on = after(stages, i).map((t) => stages[t].name);
  const leads = on.length ? `${chooses(s) ? "Then one of" : "Then"} ${on.join(on.length > 1 && !chooses(s) ? " and " : ", ")}` : "The last stage of its path";
  return [`${s.name || "No name yet"}${st ? `, ${STATE_WORDS[st]}` : ""}`, s.gate === "you" ? "Waits for your yes" : s.gate === "check" ? `A check. It sends work back to ${stages.find((x) => x.id === s.backTo)?.name ?? "an earlier stage"}` : "", gap ?? "", leads].filter(Boolean).join(". ");
}
