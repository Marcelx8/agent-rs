import { useEffect, useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import type { Effort, Level, Stage, StageGate, StageOff, Way } from "../api";
import { LEVELS, levelLabel } from "../format";
import { backs, chooses, isOtherwise, MAX_STAGES, MAX_WAYS, place, setMode, startsBeside, targets, usualBack, waysOf } from "../graph";
import { useApp } from "../state";
import { ModelPicker } from "./ModelPicker";
import { Button, Field, IconButton, inputClass, Segments, Toggle } from "./ui";

export const area = `${inputClass} !h-auto py-2 leading-relaxed resize-y`;

const GATES: { value: StageGate; label: string }[] = [
  { value: "none", label: "Goes straight on" },
  { value: "you", label: "Waits for your yes" },
  { value: "check", label: "Checks an earlier stage" },
];

const EFFORTS: { value: Effort; label: string }[] = [
  { value: "low", label: "Low, quick and cheap" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max, slow and thorough" },
];

const OFF: { value: StageOff; label: string; off: string }[] = [
  { value: "commands", label: "Run commands", off: "no commands" },
  { value: "web", label: "Use the web", off: "no web" },
  { value: "helpers", label: "Start helpers of its own", off: "no helpers" },
];

const lines = (text: string, most: number) => text.split("\n").slice(0, most);
const filled = (list: string[] | undefined) => (list ?? []).filter((x) => x.trim());

/** What a stage was given of its own, in a few words. */
export function ownSettings(s: Stage): string[] {
  const skills = filled(s.skills);
  const allow = filled(s.allow);
  return [
    s.model ? `model ${s.model}` : "",
    s.effort ? `${EFFORTS.find((e) => e.value === s.effort)?.label.split(",")[0].toLowerCase()} effort` : "",
    s.level ? levelLabel(s.level).toLowerCase() : "",
    ...OFF.filter((o) => s.off?.includes(o.value)).map((o) => o.off),
    skills.length ? `uses ${skills.join(", ")}` : "",
    allow.length ? `may run ${allow.join(", ")}` : "",
  ].filter(Boolean);
}

/** Everything about one stage. In a graph it also says where the stage leads. */
export function StageForm({
  stages,
  at,
  graph,
  onChange,
  onWays,
  onStages,
  onNew,
}: {
  stages: Stage[];
  at: number;
  graph: boolean;
  onChange: (p: Partial<Stage>) => void;
  onWays: (ways: Way[]) => void;
  onStages: (s: Stage[]) => void;
  /** Make a stage for a way that has nowhere to go yet, and give back its id. */
  onNew: (ways: (id: string) => Way[]) => void;
}) {
  const s = stages[at];
  const canCheck = backs(stages, at);
  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Stage name">
          <input value={s.name} onChange={(e) => onChange({ name: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Why it's there">
          <input value={s.why} onChange={(e) => onChange({ why: e.target.value })} className={inputClass} placeholder="Shown while it runs" />
        </Field>
      </div>
      <Field label="Brief" hint="What the session is told. It also gets your idea and what came out of the stages that lead here.">
        <textarea rows={5} value={s.brief} onChange={(e) => onChange({ brief: e.target.value })} className={area} placeholder="Say what to do, what to leave alone and what to hand back." />
      </Field>
      <div>
        <p className="text-[13px] font-medium mb-1.5">Afterwards</p>
        <Segments
          label="Afterwards"
          value={s.gate}
          options={canCheck.length ? GATES : GATES.slice(0, 2)}
          onChange={(gate) =>
            onChange({
              gate,
              rounds: gate === "check" ? s.rounds || 3 : s.rounds,
              backTo: gate === "check" ? (s.backTo ?? stages[usualBack(stages, at) ?? 0].id) : s.backTo,
              readsOnly: gate === "check" ? true : s.readsOnly,
            })
          }
        />
      </div>
      {s.gate === "check" && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="If it isn't right, back to">
            <select value={s.backTo ?? ""} onChange={(e) => onChange({ backTo: e.target.value })} className={inputClass}>
              {canCheck.map((b) => (
                <option key={stages[b].id} value={stages[b].id}>
                  {stages[b].name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rounds before it asks you">
            <input
              type="number"
              min={1}
              max={20}
              value={s.rounds || 3}
              onChange={(e) => onChange({ rounds: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })}
              className={inputClass}
            />
          </Field>
        </div>
      )}
      {graph && <Ways key={s.id} stages={stages} at={at} onWays={onWays} onStages={onStages} onNew={onNew} />}
      <Field label="Angles" hint="One per line. Each line gets its own session, all at the same time. Leave it empty for one session.">
        <textarea rows={Math.max(2, s.angles.length)} value={s.angles.join("\n")} onChange={(e) => onChange({ angles: lines(e.target.value, 6) })} className={area} />
      </Field>
      <div className="divide-y divide-line border-t border-line">
        {at > 0 && s.gate !== "check" && !startsBeside(stages, at) && (
          <Toggle
            label="Carry on in the same session"
            hint="It remembers the stage before. Off gives it a new session that starts from the results alone."
            checked={s.session === "previous"}
            onChange={(v) => onChange({ session: v ? "previous" : "fresh" })}
          />
        )}
        <Toggle label="Can't change files" hint="It gets no tools for editing. Good for research, plans and checks." checked={s.readsOnly} onChange={(readsOnly) => onChange({ readsOnly })} />
        {stages.some((x) => x.gate === "check" && x.backTo === s.id) && (
          <Toggle
            label="New session every round"
            hint="When a check sends work back, someone new takes it on. Good for long loops."
            checked={s.newEachRound}
            onChange={(newEachRound) => onChange({ newEachRound })}
          />
        )}
      </div>
      <More stage={s} onChange={onChange} />
    </div>
  );
}

const NATIVE = { kind: "native" } as const;

/** Model, tools and permissions: closed until someone wants them. */
function More({ stage: s, onChange }: { stage: Stage; onChange: (p: Partial<Stage>) => void }) {
  const backend = useApp((x) => x.settings?.defaultBackend) ?? NATIVE;
  const [open, setOpen] = useState(false);
  const own = ownSettings(s);
  return (
    <div className="border-t border-line pt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 w-full h-9 text-left min-w-0">
        <ChevronRight className={`size-4 text-muted shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="font-medium whitespace-nowrap">Model, tools and permissions</span>
        <span className="text-[12.5px] text-muted truncate">{own.length ? own.join(", ") : "as in your settings"}</span>
      </button>
      {open && (
        <div className="space-y-3.5 pt-1.5">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Model">
              <ModelPicker agent="claude" backend={backend} value={s.model ?? ""} onChange={(v) => onChange({ model: v || null })} />
            </Field>
            <Field label="Effort" hint="How long it thinks. Models that don't have it ignore it.">
              <select value={s.effort ?? ""} onChange={(e) => onChange({ effort: (e.target.value || null) as Effort | null })} className={inputClass}>
                <option value="">The model's own</option>
                {EFFORTS.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Without asking you" hint={LEVELS.find((l) => l.value === s.level)?.hint}>
              <select value={s.level ?? ""} onChange={(e) => onChange({ level: (e.target.value || null) as Level | null })} className={inputClass}>
                <option value="">As in your settings</option>
                {LEVELS.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <p className="text-[13px] font-medium mb-1">It can</p>
              <div className="flex flex-col gap-1">
                {OFF.map((o) => (
                  <label key={o.value} className="flex items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      className="accent-[var(--c-accent)]"
                      checked={!s.off?.includes(o.value)}
                      onChange={(e) => onChange({ off: e.target.checked ? (s.off ?? []).filter((x) => x !== o.value) : [...(s.off ?? []), o.value] })}
                    />
                    {o.label}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Skills it should use" hint="One per line, by name. They have to be installed in Claude Code.">
              <textarea rows={2} value={(s.skills ?? []).join("\n")} onChange={(e) => onChange({ skills: lines(e.target.value, 10) })} className={area} placeholder="frontend-design" />
            </Field>
            <Field label="Commands it may run without asking" hint="One per line, by how they start. A command joined to another still asks.">
              <textarea rows={2} value={(s.allow ?? []).join("\n")} onChange={(e) => onChange({ allow: lines(e.target.value, 30) })} className={area} placeholder={"npm test\ncargo check"} />
            </Field>
          </div>
        </div>
      )}
    </div>
  );
}

type Mode = "one" | "pick" | "all";
const modeOf = (stages: Stage[], at: number): Mode => (chooses(stages[at]) ? "pick" : waysOf(stages, at).length > 1 ? "all" : "one");
const NEW = "+new";

/** Where a stage leads: to one stage, to one of several, or to several at once. */
function Ways({ stages, at, onWays, onStages, onNew }: { stages: Stage[]; at: number; onWays: (w: Way[]) => void; onStages: (s: Stage[]) => void; onNew: (ways: (id: string) => Way[]) => void }) {
  const real = modeOf(stages, at);
  // "Several at once" with one of them picked so far looks like "one" to the method.
  const [mode, setModeShown] = useState<Mode>(real);
  useEffect(() => {
    if (real !== "one") setModeShown(real);
  }, [real]);
  const ways = waysOf(stages, at);
  const can = targets(stages, at);
  const full = stages.length >= MAX_STAGES;

  const leads = (way: Way | undefined, label: string, onTo: (to: string | null) => void) => (
    <select
      aria-label={label}
      value={place(stages, way?.to) >= 0 ? way!.to! : ""}
      onChange={(e) => (e.target.value === NEW ? onNew((id) => (way ? ways.map((w) => (w === way ? { ...w, to: id } : w)) : [{ to: id }])) : onTo(e.target.value || null))}
      className={inputClass}
    >
      <option value="">Ends here</option>
      {can.map((t) => (
        <option key={stages[t].id} value={stages[t].id}>
          {stages[t].name || "No name yet"}
        </option>
      ))}
      {!full && <option value={NEW}>A new stage</option>}
    </select>
  );
  const change = (way: Way, p: Partial<Way>) => onWays(ways.map((w) => (w === way ? { ...w, ...p } : w)));
  const named = ways.filter((w) => !isOtherwise(w));
  const rest = ways.find(isOtherwise);

  return (
    <div className="rounded-xl border border-line px-4 pt-3 pb-3.5 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-[13px] font-medium">Where it goes next</p>
        <Segments
          label="Where it goes next"
          value={mode}
          options={[
            { value: "one", label: "One stage" },
            { value: "pick", label: "One of these paths" },
            { value: "all", label: "Several at once" },
          ]}
          onChange={(m) => {
            setModeShown(m);
            onStages(setMode(stages, at, m));
          }}
        />
      </div>
      {mode === "one" && leads(ways[0], "The next stage", (to) => onWays(to ? [{ to }] : []))}
      {mode === "pick" && real === "pick" && (
        <div className="space-y-2">
          <div className="grid grid-cols-[130px_minmax(0,1fr)_170px_28px] gap-2 text-[12px] text-muted">
            <span>Path</span>
            <span>Taken when</span>
            <span>Leads to</span>
          </div>
          {named.map((w, k) => (
            <div key={k} className="grid grid-cols-[130px_minmax(0,1fr)_170px_28px] gap-2 items-center">
              <input aria-label="Name of the path" value={w.name ?? ""} onChange={(e) => change(w, { name: e.target.value })} className={inputClass} placeholder="Small fix" />
              <input
                aria-label="Taken when"
                value={w.when ?? ""}
                onChange={(e) => change(w, { when: e.target.value, asks: true })}
                className={`${inputClass} ${w.when?.trim() ? "" : "!border-wait/70"}`}
                placeholder="the change touches one file"
              />
              {leads(w, `Where ${w.name || "this path"} leads`, (to) => change(w, { to }))}
              <IconButton label="Remove this path" disabled={ways.length < 2} onClick={() => onWays(ways.filter((x) => x !== w))}>
                <X />
              </IconButton>
            </div>
          ))}
          {rest && (
            <div className="grid grid-cols-[130px_minmax(0,1fr)_170px_28px] gap-2 items-center">
              <input aria-label="Name of the path for everything else" value={rest.name ?? ""} onChange={(e) => change(rest, { name: e.target.value })} className={inputClass} placeholder="Otherwise" />
              <span className="text-[13px] text-muted">none of the others fits</span>
              {leads(rest, "Where it goes when none of the others fits", (to) => change(rest, { to }))}
              <IconButton label="Remove this path" onClick={() => onWays(ways.filter((x) => x !== rest))}>
                <X />
              </IconButton>
            </div>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <Button small disabled={ways.length >= MAX_WAYS} onClick={() => onWays([...named, { name: "", when: "", to: null, asks: true }, ...(rest ? [rest] : [])])}>
              <Plus />
              Another path
            </Button>
            {!rest && (
              <Button small tone="quiet" disabled={ways.length >= MAX_WAYS} onClick={() => onWays([...ways, { to: null }])}>
                One for everything else
              </Button>
            )}
          </div>
          <p className="text-[12px] text-muted">
            {stages[at].gate === "you"
              ? "The session suggests a path and says why. You can pick another when you say yes."
              : rest
                ? "The session picks the path and says why. If it isn't clear, it takes the last one."
                : "The session picks the path and says why. If none fits, it asks you."}
          </p>
        </div>
      )}
      {mode === "all" && (
        <div>
          <div role="group" aria-label="Stages that start at the same time" className="flex flex-wrap gap-1.5">
            {can.map((t) => {
              const on = ways.some((w) => w.to === stages[t].id);
              return (
                <button
                  key={stages[t].id}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && ways.length >= MAX_WAYS}
                  onClick={() => onWays(on ? ways.filter((w) => w.to !== stages[t].id) : [...ways.filter((w) => w.to), { to: stages[t].id }])}
                  className="rounded-md border border-line px-2.5 h-7 text-[12.5px] text-muted hover:text-text aria-pressed:border-accent aria-pressed:bg-accent/15 aria-pressed:text-text"
                >
                  {stages[t].name || "No name yet"}
                </button>
              );
            })}
            {!full && ways.length < MAX_WAYS && (
              <Button small tone="quiet" onClick={() => onNew((id) => [...ways.filter((w) => w.to), { to: id }])}>
                <Plus />A new stage
              </Button>
            )}
          </div>
          <p className="text-[12px] text-muted mt-2">They work at the same time, in the same folder. Where they lead to the same stage, it waits for all of them.</p>
        </div>
      )}
    </div>
  );
}


