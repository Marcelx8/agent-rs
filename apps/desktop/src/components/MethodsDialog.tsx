import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { open as pickPath } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, Coins, Copy, FileDown, FolderOpen, GraduationCap, Library, MessageSquareText, Pencil, Play, Plus, RotateCcw, Route, Sparkles, Trash2 } from "lucide-react";
import { api, on, type Method, type Run } from "../api";
import { addToBox, clearBox } from "../box";
import { folderName, shortPath } from "../format";
import { cents, choices, clashes, costLine, GOOD_FOR, goodForLabel, hasCopies, homeOf, runLine, shortIdea, stageOf, stepLine, stepNow, waitingRuns, waitingSteps, workingSteps, emptyMethod } from "../methods";
import { PRACTICES } from "../practices";
import { keepDraft, readDraft, type Draft } from "../methodDraft";
import { closeMethods, getState, openMethods, selectTask, useApp, type MethodsAt } from "../state";
import { chooses, isGraph, isOtherwise, standing } from "../graph";
import { ownSettings } from "../stageSettings";
import { sizeText } from "../studio";
import { CostLimit } from "./CostLimit";
import { HowItRuns } from "./HowItRuns";
import { Md } from "./Rich";
import { Clash, RunAnswer, RunSteps, StopRun } from "./RunViews";
import { StageBars } from "./StageLine";
import { GraphMap } from "./GraphMap";
import { Button, Dialog, IconButton, inputClass } from "./ui";
import { APP } from "../name";
import { MOD } from "../platform";
import { sends } from "../typing";

// Only loaded when something is being written.
const MethodEditor = lazy(() => import("./MethodEditor").then((m) => ({ default: m.MethodEditor })));

const SkillsPage = lazy(() => import("./SkillsPage").then((m) => ({ default: m.SkillsPage })));

const SOURCE = { builtin: `Comes with ${APP}`, mine: "Yours", project: "From this project" } as const;

/** The folder a new run most likely belongs in: the open session's, else the last one used. */
function likelyFolder(): string {
  const s = getState();
  const open = s.selected ? s.tasks[s.selected] : undefined;
  if (open && open.role !== "main") return homeOf(open, s.runs);
  const recent = Object.values(s.tasks)
    .filter((t) => t.role !== "main")
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return recent ? homeOf(recent, s.runs) : "";
}

/** Methods: ways of working, the runs that use them and the ideas behind them. */
export function MethodsDialog({ at }: { at: MethodsAt }) {
  const [folder, setFolder] = useState(likelyFolder);
  const [methods, setMethods] = useState<Method[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ method: Method; was: string | null; graph?: boolean } | null>(null);
  const runs = useApp((s) => s.runs);
  const waiting = waitingRuns(runs).length;

  const load = () =>
    api
      .methodsList(folder)
      .then(setMethods)
      .catch((e) => setError(String(e)));
  useEffect(() => void load(), [folder]);
  // The main session can save one while this is open.
  useEffect(() => {
    const f = () => void load();
    window.addEventListener("focus", f);
    return () => window.removeEventListener("focus", f);
  }, [folder]);

  // Skills written for you that you haven't looked at.
  const [drafts, setDrafts] = useState(0);
  useEffect(() => {
    const read = () => void api.skillsList().then((l) => setDrafts(l.filter((s) => s.draft).length), () => {});
    read();
    const off = on("skills", read);
    return () => void off.then((f) => f());
  }, []);

  const go = (to: MethodsAt) => {
    setEditing(null);
    openMethods(to);
  };

  const tab = (page: Exclude<MethodsAt["page"], "try">, icon: ReactNode, label: string, badge?: ReactNode) => (
    <button
      type="button"
      aria-current={at.page === page && !editing ? "page" : undefined}
      onClick={() => go({ page })}
      className="flex items-center gap-2 rounded-lg px-2.5 h-8 text-[13px] text-muted hover:text-text hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-text aria-[current=page]:font-medium [&_svg]:size-4"
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
      {badge}
    </button>
  );

  const method = at.page === "library" && at.id ? methods?.find((m) => m.id === at.id) : undefined;
  const run = at.page === "runs" && at.id ? runs[at.id] : undefined;

  return (
    <Dialog title="Methods" icon={<Route />} onClose={closeMethods} panes="roomy">
      <div className="h-full grid grid-cols-[176px_minmax(0,1fr)]">
        <nav aria-label="Methods" className="flex flex-col gap-0.5 border-r border-line p-3">
          {tab("library", <Library />, "Library")}
          {tab(
            "runs",
            <Play />,
            "Runs",
            waiting > 0 && (
              <span className="rounded-full bg-wait px-1.5 text-[11px] font-semibold text-[#1a1f2b]" title={`${waiting} waiting for you`}>
                {waiting}
              </span>
            ),
          )}
          {tab(
            "skills",
            <Sparkles />,
            "Skills",
            drafts > 0 && (
              <span className="rounded-full bg-wait px-1.5 text-[11px] font-semibold text-[#1a1f2b]" title={`${drafts} waiting for your look`}>
                {drafts}
              </span>
            ),
          )}
          {tab("learn", <GraduationCap />, "Learn")}
          <span className="flex-1" />
          <Button
            small
            tone="quiet"
            onClick={() => {
              setEditing({ method: emptyMethod(), was: null });
              openMethods({ page: "library" });
            }}
          >
            <Plus />
            New method
          </Button>
        </nav>
        <div className="min-h-0 min-w-0">
          {error && <p className="px-5 pt-3 text-[13px] text-err-ink">{error}</p>}
          {editing ? (
            <Suspense fallback={null}>
              <MethodEditor
                key={editing.was ?? "new"}
                start={editing.method}
                was={editing.was}
                asGraph={editing.graph}
                folder={folder}
                onClose={() => setEditing(null)}
                onSaved={(m) => {
                  setEditing(null);
                  void load();
                  // Changed on the way to starting it: still on that way.
                  openMethods(at.page === "try" ? { ...at, method: m } : { page: "library", id: m.id });
                }}
              />
            </Suspense>
          ) : at.page === "skills" ? (
            <Suspense fallback={null}>
              <SkillsPage at={at.id} />
            </Suspense>
          ) : at.page === "try" ? (
            <MethodPage
              key={`try-${at.method.id}`}
              method={at.method}
              idea={at.idea}
              from={at.from}
              folder={at.folder}
              onFolder={(folder) => openMethods({ ...at, folder })}
              onEdit={(m, was) => setEditing({ method: m, was, graph: true })}
              onKept={(m) => {
                void load();
                openMethods({ ...at, method: m });
              }}
              onDeleted={() => openMethods({ page: "library" })}
            />
          ) : at.page === "learn" ? (
            <Learn methods={methods ?? []} at={at.id} onMake={() => setEditing({ method: emptyMethod(), was: null, graph: true })} />
          ) : at.page === "runs" ? (
            run ? (
              <RunPage key={run.id} run={run} />
            ) : (
              <Runs runs={runs} />
            )
          ) : method ? (
            <MethodPage
              key={method.id}
              method={method}
              folder={folder}
              onFolder={setFolder}
              onEdit={(m, was) => setEditing({ method: m, was })}
              onDeleted={() => {
                void load();
                openMethods({ page: "library" });
              }}
            />
          ) : (
            <LibraryPage methods={methods} onDraft={(d) => setEditing(d)} />
          )}
        </div>
      </div>
    </Dialog>
  );
}

const Page = ({ children }: { children: ReactNode }) => <div className="h-full overflow-y-auto px-6 py-5">{children}</div>;

function LibraryPage({ methods, onDraft }: { methods: Method[] | null; onDraft: (d: Draft) => void }) {
  const [draft, setDraft] = useState(readDraft);
  const [what, setWhat] = useState<string | null>(null);
  const list = useMemo(() => {
    const own = (m: Method) => (m.source === "builtin" ? 1 : 0);
    return (methods ?? []).filter((m) => !what || m.goodFor.includes(what)).sort((a, b) => own(a) - own(b));
  }, [methods, what]);
  const used = GOOD_FOR.filter((g) => methods?.some((m) => m.goodFor.includes(g.value)));
  return (
    <Page>
      {draft && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-raised/60 px-3.5 py-2.5 text-[13.5px]">
          <p className="flex-1 min-w-[200px]">
            You were changing <b className="font-semibold">{draft.method.name || "a new method"}</b> and didn't save it.
          </p>
          <Button small tone="primary" onClick={() => onDraft(draft)}>
            <Pencil />
            Pick it up again
          </Button>
          <Button
            small
            tone="quiet"
            onClick={() => {
              keepDraft(null);
              setDraft(null);
            }}
          >
            Drop it
          </Button>
        </div>
      )}
      <h3 className="text-[17px] font-semibold">Pick a way of working</h3>
      <p className="text-muted text-[13.5px] mt-1 max-w-[64ch]">
        Give an idea to a method and it runs through real sessions, stage by stage. It stops where your judgement counts and has
        its work checked by sessions that didn't make it.
      </p>
      <div role="group" aria-label="What it's for" className="flex flex-wrap gap-1.5 my-4">
        {[{ value: null, label: "Everything" }, ...used].map((g) => (
          <button
            key={g.label}
            type="button"
            aria-pressed={what === g.value}
            onClick={() => setWhat(g.value)}
            className="rounded-md border border-line px-2.5 h-7 text-[12.5px] text-muted hover:text-text aria-pressed:border-accent aria-pressed:bg-accent/15 aria-pressed:text-text"
          >
            {g.label}
          </button>
        ))}
      </div>
      <ul className="border-t border-line">
        {list.map((m) => (
          <li key={`${m.source}-${m.id}`} className="border-b border-line">
            <button
              type="button"
              onClick={() => openMethods({ page: "library", id: m.id })}
              className="w-full text-left grid grid-cols-[minmax(0,1fr)_170px] gap-5 items-center px-2 -mx-2 py-3 rounded-lg hover:bg-raised/70"
              style={{ width: "calc(100% + 16px)" }}
            >
              <span className="min-w-0">
                <span className="flex items-baseline gap-2">
                  <span className="font-medium">{m.name}</span>
                  {m.source !== "builtin" && <span className="text-[12px] text-accent">{SOURCE[m.source]}</span>}
                </span>
                <span className="block text-[13px] text-muted leading-snug mt-0.5">{m.line}</span>
              </span>
              <StageBars stages={m.stages} />
            </button>
          </li>
        ))}
      </ul>
      {methods && list.length === 0 && <p className="text-muted text-[13px] py-4">None for that yet. Make one with New method.</p>}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted mt-4">
        <span className="inline-flex items-center gap-1.5">
          <StageBarsKey gate="you" /> waits for your yes
        </span>
        <span className="inline-flex items-center gap-1.5">
          <StageBarsKey gate="check" /> checked, and sent back if it isn't right
        </span>
        <span className="inline-flex items-center gap-1.5">
          <StageBarsKey gate="none" several /> one stage, several sessions
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ForkKey choice /> takes one of the paths
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ForkKey /> stages side by side
        </span>
      </p>
    </Page>
  );
}

const ForkKey = ({ choice }: { choice?: boolean }) => (
  <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden>
    <path d="M2 6h5C11 6 11 2 15 2M4 6h3c4 0 4 4 8 4" className="fill-none stroke-muted/60" strokeWidth={1.25} />
    <path d="M16 2h14M16 10h14" className="stroke-accent/70" strokeWidth={3} strokeLinecap="round" />
    {choice && <path d="M1 6l3.5 -3.5 3.5 3.5 -3.5 3.5z" className="fill-muted" />}
  </svg>
);

function StageBarsKey({ gate, several }: { gate: "none" | "you" | "check"; several?: boolean }) {
  return (
    <span className="w-9 inline-block" aria-hidden>
      <StageBars stages={[{ id: "k", name: "", why: "", brief: "", session: "fresh", angles: several ? ["", "", ""] : [], gate, backTo: null, rounds: 1, readsOnly: false, newEachRound: false, model: null }]} />
    </span>
  );
}

const Back = ({ to, label }: { to: MethodsAt; label: string }) => (
  <button type="button" onClick={() => openMethods(to)} className="flex items-center gap-1 text-[12.5px] text-muted hover:text-text mb-2 -ml-0.5">
    <ArrowLeft className="size-3.5" />
    {label}
  </button>
);

/** An idea typed for a method and not started yet. Kept while the app runs. */
let unsent = "";

function MethodPage({
  method,
  idea: first = "",
  from,
  folder,
  onFolder,
  onEdit,
  onKept,
  onDeleted,
}: {
  method: Method;
  /** What it was made for, already typed. */
  idea?: string;
  /** The session whose message box that came from. */
  from?: string;
  folder: string;
  onFolder: (f: string) => void;
  onEdit: (m: Method, was: string | null) => void;
  onKept?: (m: Method) => void;
  onDeleted: () => void;
}) {
  const withEnter = useApp((s) => s.settings?.sendWithEnter ?? true);
  // What you typed is still there after a look at another method, or at anything else.
  const [idea, setIdeaState] = useState(first || unsent);
  const setIdea = (v: string) => {
    setIdeaState(v);
    unsent = v;
  };
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const own = method.source !== "builtin";
  /** Made for this one time. */
  const fresh = !method.id;

  const start = async () => {
    if (!idea.trim() || !folder.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.runStart(method, idea.trim(), folder.trim());
      if (from) clearBox(from, first);
      unsent = "";
      openMethods({ page: "runs", id: run.id });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  const pick = async () => {
    const dir = await pickPath({ directory: true, multiple: false, title: "Choose the folder to work in" });
    if (typeof dir === "string") onFolder(dir);
  };
  const act = async (f: () => Promise<string | void>) => {
    setError(null);
    setSaid(null);
    try {
      setSaid((await f()) ?? null);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        {fresh ? (
          <p className="text-[12.5px] text-muted mb-2">Built from your message. It isn't in your library unless you keep it.</p>
        ) : (
          <Back to={{ page: "library" }} label="All methods" />
        )}
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-[19px] font-semibold leading-tight">{method.name}</h3>
            <p className="text-[14px] mt-1">{method.line}</p>
          </div>
          <div className="flex gap-0.5 shrink-0">
            {fresh ? (
              <>
                <Button small tone="quiet" onClick={() => onEdit(method, null)}>
                  <Pencil />
                  Change it
                </Button>
                <Button small tone="quiet" onClick={() => void act(async () => onKept?.(await api.methodSave(method)))}>
                  <Library />
                  Keep it
                </Button>
              </>
            ) : (
              <>
                {own && (
                <IconButton label="Change it" onClick={() => onEdit(method, method.id)}>
                  <Pencil />
                </IconButton>
              )}
              <IconButton
                label={own ? "Make a copy to change" : "Make your own version of it"}
                onClick={() => onEdit({ ...method, id: "", name: `My ${method.name.charAt(0).toLowerCase()}${method.name.slice(1)}`, source: "mine" }, null)}
              >
                <Copy />
              </IconButton>
              <IconButton label="Save it as a Claude skill, to use in any Claude Code session" onClick={() => void act(async () => `Saved as a skill: ${await api.methodExport(method)}. In a terminal, type /${method.id} and your idea.`)}>
                <FileDown />
              </IconButton>
                {own && (
                <IconButton
                  label="Delete it"
                  onClick={() => {
                    if (window.confirm(`Delete the method "${method.name}"? Runs that already use it keep their copy.`))
                      void act(async () => {
                        await api.methodDelete(method.id, method.source, folder);
                        onDeleted();
                      });
                  }}
                >
                  <Trash2 />
                </IconButton>
              )}
              </>
            )}
          </div>
        </div>
        {said && <p className="mt-2 text-[12.5px] text-run [overflow-wrap:anywhere]">{said}</p>}

        <div className="my-5">
          <GraphMap stages={method.stages} at={open ?? undefined} onPick={(i) => setOpen(open === i ? null : i)} />
        </div>

        {open !== null && method.stages[open] && (
          <div className="rounded-xl border border-line bg-base px-4 py-3 mt-6 mb-5 text-[13.5px]">
            <p className="font-medium">{method.stages[open].name}</p>
            {method.stages[open].why && <p className="text-muted mt-0.5">{method.stages[open].why}</p>}
            <p className="text-[12px] text-muted mt-3 mb-1">What the session is told</p>
            <p className="whitespace-pre-wrap leading-relaxed">{method.stages[open].brief}</p>
            {method.stages[open].angles.length > 0 && (
              <>
                <p className="text-[12px] text-muted mt-3 mb-1">One session each</p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {method.stages[open].angles.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </>
            )}
            {chooses(method.stages[open]) && (
              <>
                <p className="text-[12px] text-muted mt-3 mb-1">Where it can go next</p>
                <ul className="space-y-0.5">
                  {method.stages[open].next!.map((w, k) => (
                    <li key={k}>
                      <span className="font-medium">{w.name}</span>
                      <span className="text-muted">
                        {isOtherwise(w) ? ", when none of the others fits" : `, when ${w.when}`}. {w.to ? `To ${method.stages.find((x) => x.id === w.to)?.name}` : "The run ends there"}.
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {method.stages[open].readsOnly && <p className="text-muted mt-3">It can read and run things here, but it gets no tools for editing files.</p>}
            {ownSettings(method.stages[open]).length > 0 && <p className="text-muted mt-3">Its own settings: {ownSettings(method.stages[open]).join(", ")}.</p>}
          </div>
        )}

        <HowItRuns stages={method.stages} onPick={setOpen} />

        <div className="grid gap-4 text-[13.5px] mt-3 max-w-[66ch] leading-relaxed">
          {method.about && <p>{method.about}</p>}
          {method.when && (
            <p>
              <span className="font-medium">Use it for </span>
              {method.when.charAt(0).toLowerCase() + method.when.slice(1)}
            </p>
          )}
          {method.avoid && (
            <p>
              <span className="font-medium">Skip it for </span>
              {method.avoid.charAt(0).toLowerCase() + method.avoid.slice(1)}
            </p>
          )}
          {method.limitCents ? <p>A run stops and asks you when it has used about {cents(method.limitCents)}.</p> : null}
          <p className="text-muted text-[12.5px]">
            {method.goodFor.map(goodForLabel).join(", ")}
            {method.from ? `${method.goodFor.length ? ". " : ""}Based on: ${method.from}` : ""}
          </p>
        </div>
      </div>

      <form
        className="border-t border-line px-6 py-3.5 space-y-2 bg-panel rounded-br-xl"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <textarea
          autoFocus
          rows={2}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          onKeyDown={(e) => {
            if (!sends(e, withEnter)) return;
            e.preventDefault();
            void start();
          }}
          aria-label="What you want to make"
          placeholder="What do you want to make or find out?"
          className={`${inputClass} !h-auto py-2 resize-none leading-snug`}
        />
        <div className="flex items-center gap-2">
          <button type="button" onClick={pick} className="flex items-center gap-1.5 min-w-0 text-[12.5px] text-muted hover:text-text" title={folder || "Choose the folder to work in"}>
            <FolderOpen className="size-4 shrink-0" />
            <span className="truncate">{folder ? shortPath(folder) : "Choose a folder"}</span>
          </button>
          <span className="flex-1" />
          {error && <span className="text-[12.5px] text-err-ink min-w-0">{error}</span>}
          <Button type="submit" tone="primary" disabled={!idea.trim() || !folder || busy} title={withEnter ? "Start (Enter; Shift+Enter for a new line)" : `Start (${MOD}+Enter)`}>
            <Play />
            Start
          </Button>
        </div>
      </form>
    </div>
  );
}

function Runs({ runs }: { runs: Record<string, Run> }) {
  const order = { waiting: 0, running: 1, done: 2, stopped: 3 };
  const list = Object.values(runs).sort((a, b) => order[a.state] - order[b.state] || b.updated - a.updated);
  if (!list.length)
    return (
      <Page>
        <h3 className="text-[17px] font-semibold">Nothing running yet</h3>
        <p className="text-muted text-[13.5px] mt-1 mb-4 max-w-[60ch]">Open a method, say what you want to make, and it starts here. You can also ask the main session: "run three takes on the pricing page".</p>
        <Button onClick={() => openMethods({ page: "library" })}>
          <Library />
          Open the library
        </Button>
      </Page>
    );
  return (
    <Page>
      <ul className="border-t border-line -mt-1">
        {list.map((r) => (
          <li key={r.id} className="border-b border-line">
            <button
              type="button"
              onClick={() => openMethods({ page: "runs", id: r.id })}
              className="text-left grid grid-cols-[minmax(0,1fr)_170px] gap-5 items-center px-2 -mx-2 py-3 rounded-lg hover:bg-raised/70"
              style={{ width: "calc(100% + 16px)" }}
            >
              <span className="min-w-0">
                <span className="block font-medium truncate">{r.name}</span>
                <span className={`block text-[13px] truncate ${r.state === "waiting" ? "text-wait" : "text-muted"}`}>
                  {runLine(r)}
                  <span className="text-muted">
                    {" "}
                    in {folderName(r.folder)}, {r.method.name}
                  </span>
                </span>
              </span>
              <StageBars stages={r.method.stages} run={r} />
            </button>
          </li>
        ))}
      </ul>
    </Page>
  );
}

function RunPage({ run }: { run: Run }) {
  const waiting = waitingSteps(run);
  const [chosen, setChosen] = useState<number | null>(null);
  const at = chosen != null && waiting.includes(chosen) ? chosen : stepNow(run);
  const [pick, setPick] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // A name cut from a short idea reads better whole.
  const title = run.name.endsWith("…") && run.idea.length <= 90 && !run.idea.includes("\n") ? run.idea : run.name;
  // Another stage starts with nothing picked.
  useEffect(() => setPick(null), [at]);
  const can = choices(run, at);
  const over = run.state === "done" || run.state === "stopped";
  const copies = hasCopies(run);
  const left = over ? clashes(run) : [];
  const graph = isGraph(run.method.stages);

  /** From the drawing to what that stage did, and to answering it if it waits. */
  const show = (stage: number) => {
    const step = standing(run)[stage] ?? run.steps.map((s) => s.stage).lastIndexOf(stage);
    if (step < 0) return;
    if (waiting.includes(step)) setChosen(step);
    list.current?.querySelector(`[data-step="${step}"]`)?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <div className="h-full flex flex-col">
      <div ref={list} className="flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-6 py-5">
        <Back to={{ page: "runs" }} label="All runs" />
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-[17px] font-semibold leading-tight">{title}</h3>
            <p className="text-[13px] text-muted mt-1">
              {run.method.name} in <span title={run.folder}>{shortPath(run.folder)}</span>
            </p>
          </div>
          <Cost run={run} over={over} />
          <StopRun run={run} />
          {over && !copies && (
            <IconButton
              label="Remove this run from the list. Its sessions and files stay."
              onClick={() => {
                void api.runDelete(run.id);
                openMethods({ page: "runs" });
              }}
            >
              <Trash2 />
            </IconButton>
          )}
        </div>
        {run.idea !== title && (
          <p className="text-[13.5px] mt-3 whitespace-pre-wrap max-w-[70ch] border-l-2 border-line pl-3">{run.idea.length > 400 ? shortIdea(run.idea, 400) : run.idea}</p>
        )}
        <div className={"mt-5 mb-6"}>
          <GraphMap stages={run.method.stages} run={run} onPick={graph ? show : undefined} />
        </div>
        {left.length > 0 && (
          <div className="mb-5 space-y-3 rounded-xl border border-wait/45 bg-[var(--c-wait-wash)] px-3.5 py-3">
            {left.map((l) => (
              <Clash key={l.task} run={run} step={l.step} copy={l.copy} />
            ))}
          </div>
        )}
        {over && copies && <Leftovers run={run} />}
        <RunSteps run={run} at={at} pick={pick} onPick={setPick} />
      </div>
      {run.state === "waiting" ? (
        <div className="border-t border-line px-6 py-3.5 bg-[var(--c-wait-wash)] rounded-br-xl">
          {waiting.length > 1 && (
            <div role="tablist" aria-label="Stages that wait for you" className="flex flex-wrap gap-1 mb-2">
              {waiting.map((i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === at}
                  onClick={() => show(run.steps[i].stage)}
                  className="rounded-md px-2.5 h-7 text-[12.5px] text-muted hover:text-text aria-selected:bg-raised aria-selected:text-text aria-selected:font-medium"
                >
                  {stageOf(run, i).name}
                </button>
              ))}
            </div>
          )}
          <p className="font-medium text-[13.5px] mb-2">{waiting.length ? stepLine(run, at) : runLine(run)}</p>
          <RunAnswer key={at} run={run} at={at} pick={can.picks.length > 1 ? pick : 0} onPick={can.picks.length > 1 ? setPick : undefined} />
          {workingSteps(run).length > 0 && <p className="text-[12.5px] text-muted mt-2">{workingSteps(run).map((i) => stageOf(run, i).name).join(" and ")} {workingSteps(run).length > 1 ? "are" : "is"} still working.</p>}
        </div>
      ) : (
        <p className="border-t border-line px-6 py-3 text-[13px] text-muted">
          {runLine(run)}
          {run.state === "running" && run.steps.length ? ". You can close this; it keeps going and shows under Needs you when it's your turn." : ""}
        </p>
      )}
    </div>
  );
}

/** The copies of the project a finished run left on the disk. */
function Leftovers({ run }: { run: Run }) {
  const [size, setSize] = useState<number | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = run.steps.flatMap((s) => s.copies).filter((c) => c.tree && !c.tree.gone);
  const dirs = new Set(on.map((c) => c.tree!.dir)).size;
  // A copy a session went on in counts by where it stands last.
  const last = new Map(on.map((c) => [c.tree!.dir, c.tree!]));
  const loses = [...last.values()].filter((t) => !t.brought).length;
  const sorting = [...last.values()].some((t) => t.sorting);
  useEffect(() => {
    let live = true;
    api.runCopiesSize(run.id).then((n) => live && setSize(n), () => {});
    return () => void (live = false);
  }, [run.id, dirs]);
  const what = dirs === 1 ? "copy" : "copies";
  return (
    <div className="mb-5 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-muted">
          {dirs === 1 ? "A copy" : `${dirs} copies`} of the project {dirs === 1 ? "is" : "are"} still on the disk{size ? `, ${sizeText(size)}` : ""}.
        </p>
        {!sure && (
          <Button small tone="quiet" disabled={sorting} onClick={() => setSure(true)}>
            <Trash2 />
            Remove {dirs === 1 ? "it" : "them"}
          </Button>
        )}
      </div>
      {sure && (
        <div className="mt-1.5">
          <p className="max-w-[70ch]">
            {loses ? `${loses === 1 ? (dirs === 1 ? "Its work isn't" : "The work in one of them isn't") : `The work in ${loses} of them isn't`} in your project, and is gone for good after this. ` : dirs === 1 ? "Its work is in your project. " : "All their work is in your project. "}
            The sessions stay to read, but start a new conversation if you go on in them.
          </p>
          <div className="flex gap-1.5 mt-2">
            <Button
              small
              tone="danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api.runClearCopies(run.id);
                } catch (e) {
                  setError(String(e));
                }
                setBusy(false);
              }}
            >
              <Trash2 />
              Remove the {what}
            </Button>
            <Button small tone="quiet" onClick={() => setSure(false)}>
              Keep {dirs === 1 ? "it" : "them"}
            </Button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-[12.5px] text-err-ink">{error}</p>}
    </div>
  );
}

/** What a run has used, and the limit on it. */
function Cost({ run, over }: { run: Run; over: boolean }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState<number | null>(run.limitCents ?? null);
  const [error, setError] = useState<string | null>(null);
  const line = costLine(run);
  if (over) return line ? <span className="text-[12.5px] text-muted leading-8 whitespace-nowrap">Used {line}</span> : null;
  const save = async () => {
    try {
      await api.runLimit(run.id, limit);
      setOpen(false);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <div className="relative shrink-0">
      <Button
        small
        tone="quiet"
        aria-expanded={open}
        onClick={() => {
          setLimit(run.limitCents ?? null);
          setOpen(!open);
        }}
      >
        <Coins />
        {line ? `Used ${line}` : "Set a cost limit"}
      </Button>
      {open && (
        <form
          className="absolute right-0 top-9 z-20 w-[270px] rounded-xl border border-line bg-panel p-3.5 space-y-3"
          style={{ boxShadow: "var(--c-shadow)" }}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
          }}
        >
          <CostLimit autoFocus cents={limit} onChange={setLimit} label="Stop and ask at" hint="Claude Code's own estimate. On a subscription it's a measure of use, not a bill." />
          {error && <p className="text-[12.5px] text-err-ink">{error}</p>}
          <div className="flex justify-end">
            <Button small type="submit" tone="primary">
              Set
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Learn({ methods, at, onMake }: { methods: Method[]; at?: string; onMake: () => void }) {
  const i = Math.max(
    0,
    PRACTICES.findIndex((p) => p.id === at),
  );
  const p = PRACTICES[i];
  const show = p.methods.map((id) => methods.find((m) => m.id === id)).filter((m): m is Method => !!m);
  const askMain = async () => {
    const t = await api.openMainSession();
    closeMethods();
    await selectTask(t.id);
    addToBox(t.id, "Help me write down how I work as a method. Ask me one question at a time about what I make, where I want to be asked and how I know it's good. Then save it. ");
  };
  return (
    <div className="h-full grid grid-cols-[210px_minmax(0,1fr)]">
      <nav aria-label="Ideas" className="border-r border-line overflow-y-auto p-3 flex flex-col gap-0.5">
        {PRACTICES.map((x, n) => (
          <button
            key={x.id}
            type="button"
            aria-current={n === i ? "page" : undefined}
            onClick={() => openMethods({ page: "learn", id: x.id })}
            className="text-left rounded-md px-2.5 py-1.5 text-[13px] leading-snug text-muted hover:text-text hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-text aria-[current=page]:font-medium"
          >
            {x.name}
          </button>
        ))}
      </nav>
      <Page>
        <h3 className="text-[19px] font-semibold leading-tight">{p.name}</h3>
        <p className="text-[14.5px] mt-1.5 mb-4 max-w-[56ch] leading-snug">{p.line}</p>
        <div className="max-w-[66ch] text-[13.5px]">
          <Md text={p.body} />
        </div>
        {p.draws && show[0] && (
          <div className="mt-6">
            <h4 className="font-medium text-[13.5px] mb-3">What it looks like, in {show[0].name}</h4>
            <GraphMap stages={show[0].stages} />
            <div className="mt-2">
              <HowItRuns key={p.id} stages={show[0].stages} />
            </div>
          </div>
        )}
        <div className="mt-5 max-w-[66ch] text-[13.5px]">
          <h4 className="font-medium mb-1">In {APP}</h4>
          <Md text={p.here} />
        </div>
        {show.length > 0 && (
          <div className="mt-5">
            <h4 className="font-medium text-[13.5px] mb-1">Methods that do this</h4>
            <ul className="border-t border-line">
              {show.map((m) => (
                <li key={m.id} className="border-b border-line">
                  <button type="button" onClick={() => openMethods({ page: "library", id: m.id })} className="w-full text-left grid grid-cols-[minmax(0,1fr)_140px] gap-4 items-center py-2 text-[13px] hover:text-accent">
                    <span className="min-w-0">{m.name}</span>
                    <StageBars stages={m.stages} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {p.id === "loop" && (
          <div className="mt-5">
            <Button onClick={onMake}>
              <RotateCcw />
              Make a loop
            </Button>
          </div>
        )}
        {p.id === "keep" && (
          <div className="mt-5">
            <Button onClick={() => void askMain()}>
              <MessageSquareText />
              Write mine with the main session
            </Button>
          </div>
        )}
      </Page>
    </div>
  );
}
