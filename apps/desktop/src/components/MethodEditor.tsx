import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, CornerDownRight, List, Plus, RotateCcw, Split, Trash2, Workflow } from "lucide-react";
import { api, type Method, type Stage } from "../api";
import { folderName } from "../format";
import { addAfter, addBeside, addLoop, addPath, after, canBeside, canLoop, chooses, clean, connect, firstGap, gaps, isGraph, MAX_STAGES, MAX_WAYS, place, removeStage, setWays, setWaysToNew, waysOf } from "../graph";
import { GOOD_FOR, moveStage, newStage, tidyChecks } from "../methods";
import { ownSettings } from "../stageSettings";
import { GraphMap } from "./GraphMap";
import { CostLimit } from "./CostLimit";
import { HowItRuns } from "./HowItRuns";
import { area, StageForm } from "./StageForm";
import { StageMap } from "./StageMap";
import { Button, Field, IconButton, inputClass, Segments } from "./ui";

type Changed = { stages: Stage[]; at: number };

/** Write a method, or change one: what it's for and what each stage does. */
export function MethodEditor({
  start,
  was,
  asGraph,
  folder,
  onClose,
  onSaved,
}: {
  start: Method;
  /** The id it has now, when it's being changed rather than made. */
  was: string | null;
  /** Start in the graph, though it's a straight line. */
  asGraph?: boolean;
  folder: string;
  onClose: () => void;
  onSaved: (m: Method) => void;
}) {
  const [m, setM] = useState(start);
  // By id: a stage keeps its form when the order around it changes.
  const [picked, setPicked] = useState<string | null>(start.name ? null : start.stages[0].id);
  const [view, setView] = useState<"list" | "graph">(asGraph || isGraph(start.stages) ? "graph" : "list");
  const [where, setWhere] = useState<"mine" | "project">(start.source === "project" ? "project" : "mine");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  const put = (p: Partial<Method>) => setM((x) => ({ ...x, ...p }));
  const stages = (f: (s: Stage[]) => Stage[]) => setM((x) => ({ ...x, stages: tidyChecks(f(x.stages)) }));
  const change = (i: number, p: Partial<Stage>) => stages((all) => all.map((s, n) => (n === i ? { ...s, ...p } : s)));

  const full = m.stages.length >= MAX_STAGES;
  const graph = view === "graph";
  const open = graph ? Math.max(0, place(m.stages, picked)) : place(m.stages, picked);
  const missing = gaps(m.stages);

  /** A change that makes a stage, and shows it. */
  const grow = (f: (all: Stage[], fresh: Stage) => Changed) => {
    const fresh = newStage(m.stages);
    stages((all) => f(all, fresh).stages);
    setPicked(fresh.id);
  };
  const add = () => {
    grow((all, fresh) => addAfter(all, all.length - 1, fresh));
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  };
  const remove = (i: number) => {
    const near = after(m.stages, i)[0] ?? i - 1;
    stages((all) => removeStage(all, i));
    if (open === i) setPicked(graph ? (m.stages[near]?.id ?? null) : null);
  };

  const save = async () => {
    const gap = firstGap(m.stages);
    if (gap) {
      setPicked(m.stages[gap.at].id);
      return setError(gap.say);
    }
    setBusy(true);
    setError(null);
    try {
      const inProject = where === "project";
      const saved = await api.methodSave({ ...m, stages: clean(m.stages), source: where }, inProject ? folder : null, was);
      // Changed from yours to the project's, or back: it moves instead of being there twice.
      if (was && start.source !== where) await api.methodDelete(was, start.source, folder).catch(() => {});
      onSaved(saved);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
        <h3 className="text-[17px] font-semibold">{was ? `Change ${start.name}` : start.name ? "Your own version" : "A method of your own"}</h3>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name">
            <input autoFocus value={m.name} onChange={(e) => put({ name: e.target.value })} className={inputClass} placeholder="Landing page, my way" />
          </Field>
          <Field label="In one line">
            <input value={m.line} onChange={(e) => put({ line: e.target.value })} className={inputClass} placeholder="What it does for you" />
          </Field>
        </div>
        <Field label="When to use it">
          <input value={m.when} onChange={(e) => put({ when: e.target.value })} className={inputClass} placeholder="The kind of idea it suits. The main session reads this to choose." />
        </Field>
        <div>
          <p className="text-[13px] mb-1.5">Good for</p>
          <div role="group" aria-label="Good for" className="flex flex-wrap gap-1.5">
            {GOOD_FOR.map((g) => (
              <button
                key={g.value}
                type="button"
                aria-pressed={m.goodFor.includes(g.value)}
                onClick={() => put({ goodFor: m.goodFor.includes(g.value) ? m.goodFor.filter((x) => x !== g.value) : [...m.goodFor, g.value] })}
                className="rounded-md border border-line px-2.5 h-7 text-[12.5px] text-muted hover:text-text aria-pressed:border-accent aria-pressed:bg-accent/15 aria-pressed:text-text"
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <h4 className="flex-1 font-medium">Stages</h4>
          <Segments
            label="How to show the stages"
            value={view}
            options={[
              { value: "list", label: "List", icon: <List /> },
              { value: "graph", label: "Graph", icon: <Workflow /> },
            ]}
            onChange={setView}
          />
        </div>

        {graph ? (
          <>
            <div className="sticky -top-5 z-10 -mx-6 px-6 pt-3 pb-2 bg-panel border-b border-line">
              <div className="max-h-[min(46vh,360px)] overflow-y-auto -mx-3 px-3">
                <GraphMap stages={m.stages} at={open} onPick={(i) => setPicked(m.stages[i].id)} edit={{ gaps: missing, onConnect: (a, b) => (stages((all) => connect(all, a, b)), setPicked(m.stages[a].id)) }} />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                <Button small disabled={full || waysOf(m.stages, open).length >= MAX_WAYS} title="A new stage straight after this one" onClick={() => grow((all, fresh) => addAfter(all, open, fresh))}>
                  <Plus />
                  Stage after it
                </Button>
                <Button small disabled={full || !canBeside(m.stages, open)} title="A new stage that works at the same time as this one" onClick={() => grow((all, fresh) => addBeside(all, open, fresh))}>
                  <CornerDownRight />
                  Stage beside it
                </Button>
                <Button
                  small
                  disabled={full || waysOf(m.stages, open).length >= MAX_WAYS}
                  title="Another way on, taken when it fits"
                  onClick={() => {
                    const fresh = newStage(m.stages);
                    stages((all) => addPath(all, open, fresh).stages);
                  }}
                >
                  <Split />
                  Another path from it
                </Button>
                <Button small disabled={full || !canLoop(m.stages, open)} title="A check after it that sends the work back until it's right, or asks you after 3 rounds" onClick={() => grow((all, fresh) => addLoop(all, open, fresh))}>
                  <RotateCcw />
                  Loop until it's right
                </Button>
                <span className="flex-1" />
                <IconButton label={`Remove ${m.stages[open].name}`} disabled={m.stages.length === 1} onClick={() => remove(open)}>
                  <Trash2 />
                </IconButton>
              </div>
            </div>
            <StageForm
              key={m.stages[open].id}
              stages={m.stages}
              at={open}
              graph
              onChange={(p) => change(open, p)}
              onWays={(ways) => stages((all) => setWays(all, open, ways))}
              onStages={(all) => stages(() => all)}
              onNew={(ways) => {
                const fresh = newStage(m.stages);
                stages((all) => setWaysToNew(all, open, fresh, ways(fresh.id)));
              }}
            />
          </>
        ) : (
          <>
            <div className="pb-3">
              <StageMap stages={m.stages} at={open >= 0 ? open : undefined} onPick={(i) => setPicked(open === i ? null : m.stages[i].id)} />
            </div>
            <ol ref={list} className="space-y-2">
              {m.stages.map((s, i) => {
                const isOpen = open === i;
                const straight = !isGraph(m.stages);
                const own = ownSettings(s);
                return (
                  <li key={s.id} className="rounded-xl border border-line bg-base">
                    <div className="flex items-center gap-1 pl-2 pr-1.5 h-10">
                      <button type="button" aria-expanded={isOpen} onClick={() => setPicked(isOpen ? null : s.id)} className="flex-1 min-w-0 flex items-center gap-1.5 text-left">
                        <ChevronRight className={`size-4 text-muted shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                        <span className="font-medium truncate">{s.name || "No name yet"}</span>
                        {missing[i] ? (
                          <span className="text-[12px] text-wait whitespace-nowrap">{missing[i]}</span>
                        ) : (
                          <span className="text-[12px] text-muted truncate">{[straight ? "" : leadsTo(m.stages, i), ...own].filter(Boolean).join(", ")}</span>
                        )}
                      </button>
                      {straight && (
                        <>
                          <IconButton label="Move it earlier" disabled={i === 0} onClick={() => stages((all) => moveStage(all, i, -1))}>
                            <ArrowUp />
                          </IconButton>
                          <IconButton label="Move it later" disabled={i === m.stages.length - 1} onClick={() => stages((all) => moveStage(all, i, 1))}>
                            <ArrowDown />
                          </IconButton>
                        </>
                      )}
                      <IconButton label="Remove this stage" disabled={m.stages.length === 1} onClick={() => remove(i)}>
                        <Trash2 />
                      </IconButton>
                    </div>
                    {isOpen && (
                      <div className="px-4 pb-3 pt-1">
                        <StageForm stages={m.stages} at={i} graph={false} onChange={(p) => change(i, p)} onWays={() => {}} onStages={() => {}} onNew={() => {}} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="flex gap-1.5">
              <Button small onClick={add} disabled={full}>
                <Plus />
                Add a stage
              </Button>
              <Button small title="A check at the end that sends the work back until it's right, or asks you after 3 rounds" onClick={() => grow((all, fresh) => addLoop(all, all.length - 1, fresh))} disabled={full || !canLoop(m.stages, m.stages.length - 1)}>
                <RotateCcw />
                Loop until it's right
              </Button>
            </div>
          </>
        )}
        <HowItRuns stages={m.stages} onPick={(i) => setPicked(m.stages[i].id)} />
        <div className="border-t border-line pt-4 *:max-w-[340px]">
          <CostLimit cents={m.limitCents ?? null} onChange={(limitCents) => put({ limitCents })} label="Stop and ask when a run has used" hint="By Claude Code's own estimate of the cost. On a subscription it's a measure of use, not a bill. Empty means no limit." />
        </div>
        <Field label="Notes on it">
          <textarea rows={3} value={m.about} onChange={(e) => put({ about: e.target.value })} className={area} placeholder="How it works and why, for whoever uses it next." />
        </Field>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-6 py-3">
        {folder && (
          <Segments
            label="Where to keep it"
            value={where}
            options={[
              { value: "mine", label: "Everywhere" },
              { value: "project", label: `Only in ${folderName(folder)}` },
            ]}
            onChange={setWhere}
          />
        )}
        <span className="flex-1 min-w-0 text-[12.5px] text-err text-right">{error}</span>
        <Button tone="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button tone="primary" disabled={busy || !m.name.trim()} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}

/** "then Build or Ask first", for a stage of a graph in the list. */
function leadsTo(stages: Stage[], i: number): string {
  const names = [...new Set(waysOf(stages, i).map((w) => stages[place(stages, w.to)]?.name ?? "the end"))];
  if (!names.length) return "ends here";
  const last = names[names.length - 1];
  return `then ${names.length > 1 ? `${names.slice(0, -1).join(", ")} ${chooses(stages[i]) ? "or" : "and"} ${last}` : last}`;
}
