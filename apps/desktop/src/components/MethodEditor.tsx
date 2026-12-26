import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, CornerDownRight, List, Plus, RotateCcw, Split, Trash2, Undo2, Workflow } from "lucide-react";
import { api, type Method, type Stage } from "../api";
import { folderName } from "../format";
import { addAfter, addBeside, addLoop, addPath, after, before, canBeside, canLoop, chooses, clean, connect, cut, firstGap, gaps, isGraph, MAX_STAGES, MAX_WAYS, place, removeStage, restore, setWays, setWaysToNew, waysOf } from "../graph";
import { GOOD_FOR, moveStage, newStage, tidyChecks } from "../methods";
import { keepDraft } from "../methodDraft";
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
  // Open for a new one, which needs a name first.
  const [details, setDetails] = useState(!start.name || !(asGraph || isGraph(start.stages)));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const form = useRef<HTMLElement>(null);

  // Escape or a click elsewhere closes this: what you changed is still there after.
  useEffect(() => {
    if (m !== start) keepDraft({ method: m, was, graph: view === "graph" });
  }, [m, start, was, view]);
  const cancel = () => {
    keepDraft(null);
    onClose();
  };

  const put = (p: Partial<Method>) => setM((x) => ({ ...x, ...p }));
  const stages = (f: (s: Stage[]) => Stage[]) => setM((x) => ({ ...x, stages: tidyChecks(f(x.stages)) }));
  // Stages and lines as they were, for undo. Words you typed since then stay.
  const [past, setPast] = useState<Stage[][]>([]);
  const shape = (f: (s: Stage[]) => Stage[]) => {
    setPast((p) => [...p.slice(-49), m.stages]);
    stages(f);
  };
  const undo = () => {
    const was = past.at(-1);
    if (!was) return;
    setPast(past.slice(0, -1));
    stages((now) => restore(now, was));
  };
  const change = (i: number, p: Partial<Stage>) => stages((all) => all.map((s, n) => (n === i ? { ...s, ...p } : s)));

  const full = m.stages.length >= MAX_STAGES;
  const graph = view === "graph";
  const open = graph ? Math.max(0, place(m.stages, picked)) : place(m.stages, picked);
  const missing = gaps(m.stages);

  /** A change that makes a stage, and shows it. */
  const grow = (f: (all: Stage[], fresh: Stage) => Changed, stay = false) => {
    const fresh = newStage(m.stages);
    shape((all) => f(all, fresh).stages);
    // A new path wants its "taken when" first, and that's asked where it leaves from.
    setPicked(stay ? m.stages[open].id : fresh.id);
  };
  const noRoom = full ? `A method has ${MAX_STAGES} stages at most.` : "";
  const noWays = waysOf(m.stages, open).length >= MAX_WAYS ? `A stage leads to ${MAX_WAYS} others at most.` : "";
  /** To where a path is described, from its name in the graph. */
  const openWay = (from: number, way: number) => {
    setPicked(m.stages[from].id);
    requestAnimationFrame(() => {
      const field = (kind: string) => form.current?.querySelector<HTMLInputElement>(`[data-${kind}="${way}"]`);
      (field("when") ?? field("way"))?.focus();
    });
  };
  const add = () => {
    grow((all, fresh) => addAfter(all, all.length - 1, fresh));
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  };
  const remove = (i: number) => {
    const near = after(m.stages, i)[0] ?? i - 1;
    shape((all) => removeStage(all, i));
    if (open === i) setPicked(graph ? (m.stages[near]?.id ?? null) : null);
  };

  const save = async () => {
    const gap = firstGap(m.stages);
    if (gap) {
      setTried(true);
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
      keepDraft(null);
      onSaved(saved);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // In a field, Ctrl+Z is the field's own.
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).matches("input, textarea, select")) return;
    e.preventDefault();
    undo();
  };

  return (
    <div className="h-full flex flex-col" onKeyDown={onKeyDown}>
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-[17px] font-semibold leading-8 truncate">{was ? `Change ${start.name}` : start.name ? "Your own version" : "A method of your own"}</h3>
            {!details && (
              <p className="text-[13px] text-muted truncate">
                <span className="text-text font-medium">{m.name || "No name yet"}</span>
                {m.line && ` ${m.line}`}
              </p>
            )}
          </div>
          <Button small tone="quiet" aria-expanded={details} onClick={() => setDetails(!details)}>
            <ChevronRight className={`transition-transform ${details ? "rotate-90" : ""}`} />
            Name and details
          </Button>
        </div>
        {details && (
          <>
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
          </>
        )}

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
            <div className="sticky -top-5 z-10 -mx-6 px-6 pt-2 pb-2 bg-panel border-b border-line">
              <div className="flex flex-wrap items-center gap-1.5 pb-3">
                <span className="text-[12.5px] text-muted mr-0.5 max-w-[190px] truncate">
                  After <span className="text-text font-medium">{m.stages[open].name || "this stage"}</span>
                </span>
                <Add icon={<Plus />} label="Next stage" title="A new stage straight after it" no={noRoom || noWays} onClick={() => grow((all, fresh) => addAfter(all, open, fresh))} />
                <Add icon={<Split />} label="Another path" title="Another way on, taken when it fits" no={noRoom || noWays} onClick={() => grow((all, fresh) => addPath(all, open, fresh), true)} />
                <Add icon={<RotateCcw />} label="Loop until it's right" title="A check after it that sends the work back until it's right, or asks you after 3 rounds" no={noRoom || noLoop(m.stages, open)} onClick={() => grow((all, fresh) => addLoop(all, open, fresh))} />
                <span aria-hidden className="w-px h-4 bg-line mx-1" />
                <Add icon={<CornerDownRight />} label="At the same time" title="A new stage that works beside this one" no={noRoom || noBeside(m.stages, open)} onClick={() => grow((all, fresh) => addBeside(all, open, fresh))} />
                <span className="flex-1" />
                <IconButton label="Undo the last change to the graph" disabled={!past.length} onClick={undo}>
                  <Undo2 />
                </IconButton>
              </div>
              <div className="max-h-[min(46vh,360px)] overflow-y-auto -mx-3 px-3">
                <GraphMap stages={m.stages} at={open} onPick={(i) => setPicked(m.stages[i].id)} edit={{ gaps: missing, tried, onConnect: (a, b) => (shape((all) => connect(all, a, b)), setPicked(m.stages[a].id)), onCut: (a, way) => shape((all) => cut(all, a, way)), onWay: openWay }} />
              </div>
              <p className="text-[12px] text-muted pt-1">Drag from the dot on a stage's right side to connect it. Click a line to take it away.</p>
            </div>
            <section ref={form} aria-label={m.stages[open].name || "This stage"} className="rounded-xl border border-line bg-base px-4 pt-1.5 pb-3">
              <div className="flex items-center gap-2 h-9 mb-1">
                <h4 className="flex-1 min-w-0 truncate text-[14px] font-medium">{m.stages[open].name || "No name yet"}</h4>
                {missing[open] && <span className={`text-[12.5px] ${tried ? "text-wait-ink" : "text-muted"}`}>{missing[open]}</span>}
                <IconButton label="Remove this stage" disabled={m.stages.length === 1} onClick={() => remove(open)}>
                  <Trash2 />
                </IconButton>
              </div>
            <StageForm
              key={m.stages[open].id}
              stages={m.stages}
              at={open}
              graph
              onChange={(p) => change(open, p)}
              onWays={(ways) => stages((all) => setWays(all, open, ways))}
              onStages={(all) => shape(() => all)}
              onNew={(ways) => {
                const fresh = newStage(m.stages);
                shape((all) => setWaysToNew(all, open, fresh, ways(fresh.id)));
              }}
            />
            </section>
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
        <h4 className="font-medium border-t border-line pt-5 !mt-7">The whole method</h4>
        <div className="*:max-w-[340px]">
          <CostLimit cents={m.limitCents ?? null} onChange={(limitCents) => put({ limitCents })} label="Pause the whole run and ask me after" hint="By Claude Code's own estimate of the cost. On a subscription it's a measure of use, not a bill. Empty means no limit." />
        </div>
        <Field label="Notes on the method">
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
        <span className="flex-1 min-w-0 text-[12.5px] text-err-ink text-right">{error}</span>
        <Button tone="quiet" onClick={cancel}>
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

/** Adds a stage somewhere. When it can't, its tooltip says why. */
function Add({ icon, label, title, no, onClick }: { icon: ReactNode; label: string; title: string; no: string; onClick: () => void }) {
  return (
    <span title={no || title}>
      <Button small disabled={!!no} aria-description={no || title} onClick={onClick}>
        {icon}
        {label}
      </Button>
    </span>
  );
}

/** Why there can't be a loop after this stage, or nothing when there can. */
function noLoop(stages: Stage[], i: number): string {
  if (canLoop(stages, i)) return "";
  if (stages[i].gate === "check") return "This is already a check.";
  return waysOf(stages, i).length > 1 || chooses(stages[i]) ? "It leads to several stages. Pick one of those to loop." : "A check after it already sends work back to it.";
}

/** Why nothing can start beside this stage, or nothing when it can. */
function noBeside(stages: Stage[], i: number): string {
  if (canBeside(stages, i)) return "";
  const from = before(stages, i);
  if (!from.length) return "The first stage starts alone.";
  if (chooses(stages[i])) return "This stage picks a path. Pick another stage to put one beside.";
  return from.some((b) => chooses(stages[b])) ? "This stage is on a path that gets picked, so only one runs. Add another path instead." : `A stage leads to ${MAX_WAYS} others at most.`;
}
