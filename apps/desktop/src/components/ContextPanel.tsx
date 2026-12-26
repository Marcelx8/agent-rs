import { useEffect, useMemo, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Bot, Check, Circle, CircleDot, Folder, Network, PanelRightClose } from "lucide-react";
import { api, type KeptNotes as Kept, type LogEntry, type Task } from "../api";
import { AGENT_INFO } from "../agents";
import { canCarry, carryLimit, contextUse, tokens } from "../context";
import { selectTask, openFile, openStudio, toggleContext, timed, useApp, useNow, useRenderTimer } from "../state";
import { BUSY, sessionLine } from "../status";
import { fileOf, folderOf, kindOf, nameOf } from "../studio";
import { localModelName, PALETTE_SIZE, scVar } from "../session";
import { serviceFor, ServiceIcon, type Service } from "../services";
import { ago, shortPath, toolTitle } from "../format";
import { Resizer, useStoredWidth } from "./Panels";
import { KindIcon } from "./studio/parts";
import { Place } from "./Place";
import { Md } from "./Rich";
import { IconButton, Lamp } from "./ui";
import { shortcut } from "../platform";

const EMPTY: never[] = [];
type Block = Record<string, any>;

/** What a session's log says about its work, for the side panel. */
function digest(entries: LogEntry[]) {
  const files = new Map<string, number>();
  const services = new Map<string, { service: Service; name: string; count: number }>();
  let todos: { content: string; status: string; activeForm?: string }[] | null = null;
  let subagents = 0;
  let brief: string | null = null;
  for (const e of entries) {
    if (e.kind === "prompt" && e.from === "main" && !brief) brief = e.text;
    if (e.kind !== "assistant") continue;
    for (const b of (e.message?.content ?? []) as Block[]) {
      if (b.type !== "tool_use") continue;
      if (b.name === "TodoWrite" && !e.parent) todos = b.input?.todos ?? null;
      if (b.name === "Task" || b.name === "Agent") {
        subagents++;
        continue;
      }
      const path = fileOf(b.name, b.input);
      if (path) files.set(path, (files.get(path) ?? 0) + 1);
      const service = serviceFor(b.name, b.input);
      const key = service.label;
      const cur = services.get(key);
      if (cur) cur.count++;
      else services.set(key, { service, name: service.label || toolTitle(b.name), count: 1 });
    }
  }
  return {
    files: [...files.entries()].reverse(),
    services: [...services.values()].sort((a, b) => b.count - a.count),
    todos,
    subagents,
    brief,
  };
}

export function ContextPanel({ task }: { task: Task }) {
  useRenderTimer("details");
  const [width, setWidth, initial] = useStoredWidth("context", 300, 240, 520);
  const over = useApp((s) => s.narrow);
  const entries = useApp((s) => s.logs[task.id]) ?? EMPTY;
  const d = useMemo(() => timed("digest", () => digest(entries)), [entries]);

  return (
    <>
      {!over && (
        <Resizer label="Resize the details panel" side="right" width={width} onWidth={setWidth} initial={initial} onCollapse={() => toggleContext(false)} />
      )}
      {/* In a small window it lies over the chat instead of squeezing it. */}
      <aside
        style={{ width, boxShadow: over ? "var(--c-shadow)" : undefined }}
        className={`flex flex-col bg-panel border-l border-line min-h-0 ${over ? "absolute right-0 inset-y-0 z-30" : "shrink-0"}`} aria-label="Session details">
        <div className="flex items-center gap-2 px-4 h-[53px] border-b border-line shrink-0">
          <p className="font-medium flex-1">Details</p>
          <IconButton label={`Hide the details panel (${shortcut("I")})`} onClick={() => toggleContext(false)}>
            <PanelRightClose />
          </IconButton>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-5 text-[13px]">
          <About task={task} />
          {task.agent === "claude" && <ContextMeter task={task} entries={entries} />}
          {canCarry(task) && <KeptNotes task={task} entries={entries} />}
          {task.role === "main" ? <MainContext task={task} entries={entries} /> : <ChildContext task={task} brief={d.brief} />}
          {d.todos && d.todos.length > 0 && (
            <Section title="To-dos" aside={`${d.todos.filter((t) => t.status === "completed").length} of ${d.todos.length}`}>
              <ul className="space-y-1">
                {d.todos.map((t, i) => (
                  <li key={i} className="flex items-start gap-2">
                    {t.status === "completed" ? (
                      <Check className="size-3.5 mt-[2px] text-run shrink-0" aria-label="Done" />
                    ) : t.status === "in_progress" ? (
                      <CircleDot className="size-3.5 mt-[2px] text-accent shrink-0" aria-label="In progress" />
                    ) : (
                      <Circle className="size-3.5 mt-[2px] text-muted shrink-0" aria-label="Not started" />
                    )}
                    <span className={t.status === "completed" ? "text-muted line-through" : ""}>{t.content}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {d.files.length > 0 && (
            <Section title="Files changed" aside={String(d.files.length)}>
              <ul className="space-y-0.5">
                {d.files.slice(0, 30).map(([path, n]) => (
                  <li key={path}>
                    <button
                      type="button"
                      title={`${path}. Opens in the Studio.`}
                      onClick={() => openFile({ taskId: task.id, path, name: nameOf(path) })}
                      className="group flex items-center gap-2 w-[calc(100%+12px)] min-w-0 rounded-md px-1.5 py-1 -mx-1.5 text-left hover:bg-raised"
                    >
                      <KindIcon kind={kindOf(path)} className="size-3.5 text-muted shrink-0" />
                      <span className="truncate font-mono text-[12px]">{nameOf(path)}</span>
                      <span className="truncate flex-1 text-[11.5px] text-muted">{shortPath(folderOf(path)).split(/[\\/]/).pop()}</span>
                      {n > 1 && <span className="text-[11.5px] text-muted">{n}×</span>}
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="mt-1.5 text-[12.5px] text-accent hover:underline" onClick={() => openStudio({ tab: "changes" })}>
                Go through the changes
              </button>
            </Section>
          )}
          {(d.services.length > 0 || d.subagents > 0) && (
            <Section title="Tools used">
              <div className="flex flex-wrap gap-1.5">
                {d.subagents > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line pl-1 pr-2.5 py-0.5">
                    <span className="grid place-items-center size-[18px] rounded-full bg-accent/14 text-accent-ink">
                      <Bot className="size-3" />
                    </span>
                    Subagents <span className="text-muted">{d.subagents}</span>
                  </span>
                )}
                {d.services.slice(0, 16).map(({ service, name, count }) => (
                  <span key={name} className="inline-flex items-center gap-1.5 rounded-full border border-line pl-1 pr-2.5 py-0.5">
                    <ServiceIcon service={service} size={18} />
                    {name} <span className="text-muted">{count}</span>
                  </span>
                ))}
              </div>
            </Section>
          )}
        </div>
      </aside>
    </>
  );
}

/** What every step sends, and what happens when that gets a lot. */
function ContextMeter({ task, entries }: { task: Task; entries: LogEntry[] }) {
  const use = useMemo(() => contextUse(entries, task.model), [entries, task.model]);
  const state = useApp((s) => s.live[task.id]?.state);
  const noting = useApp((s) => s.live[task.id]?.noting ?? false);
  const limit = useApp((s) => carryLimit(task, s.settings));
  const [error, setError] = useState("");
  const busy = noting || (state != null && BUSY.includes(state));
  const mayCarry = canCarry(task);
  const back = mayCarry ? task.earlier?.at(-1) : undefined;
  if (!use && !back && !noting) return null;

  const room = limit ?? use?.window ?? 0;
  const share = use && room ? Math.min(1, use.used / room) : 0;
  const pct = Math.round(share * 100);
  // On its way to a fresh session is no reason for alarm; a full window is.
  const tone = limit ? "bg-accent" : share >= 0.85 ? "bg-err" : share >= 0.7 ? "bg-wait" : "bg-accent";
  const run = (what: Promise<void>) => {
    setError("");
    what.catch((e) => setError(String(e)));
  };
  return (
    <Section title="Context" aside={!use ? undefined : use.compacted ? "just compacted" : `${tokens(use.used)} of ${tokens(room)}`}>
      {use && (
        <div className="h-1.5 rounded-full bg-line overflow-hidden" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className={`h-full rounded-full ${tone} transition-[width] duration-500`} style={{ width: `${Math.max(pct, use.used > 0 ? 2 : 0)}%` }} />
        </div>
      )}
      <p className="text-muted mt-1.5" role="status">
        {noting
          ? "Writing its notes, then it carries on fresh."
          : !use
            ? "In a fresh session. The count comes with the next reply."
            : use.compacted
              ? "Older turns were summarised. The count comes back with the next reply."
              : `Each step sends ${tokens(use.sent)} tokens${use.cached > 0 ? `, ${Math.round(use.cached * 100)}% from the cache` : ""}.${
                  limit ? ` At ${tokens(limit)} it carries on fresh by itself.` : ""
                }`}
      </p>
      {use && !use.compacted && !noting && (mayCarry || share >= 0.7) && (
        <div className="flex flex-wrap gap-2 mt-2">
          {mayCarry && (
            <SmallButton disabled={busy} title="Same chat, in a fresh session with its notes and your latest messages." onClick={() => run(api.carryOn(task.id))}>
              Carry on fresh
            </SmallButton>
          )}
          {share >= 0.7 && (
            <SmallButton disabled={busy} title="Claude summarises the older turns itself, in the same session." onClick={() => run(api.send(task.id, "/compact"))}>
              Compact now
            </SmallButton>
          )}
        </div>
      )}
      {back && !noting && (
        <button
          type="button"
          disabled={busy}
          title="Everything Claude read there is in its memory again, at the old size. What was said since stays in this chat."
          onClick={() => run(api.goBack(task.id))}
          className="mt-2 text-[12.5px] text-accent hover:underline disabled:opacity-50"
        >
          Go back to the session before{back.tokens ? ` (${tokens(back.tokens)})` : ""}
        </button>
      )}
      {error && <p className="text-err-ink mt-1.5">{error}</p>}
    </Section>
  );
}

function SmallButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className="shrink-0 rounded-md border border-line px-2 py-0.5 hover:bg-raised disabled:opacity-50" />;
}

const BY: Record<string, string> = { claude: "Written by Claude", log: "Taken from the log", you: "Changed by you" };

/** What the conversation takes along into a fresh session: yours to read, change and clear. */
function KeptNotes({ task, entries }: { task: Task; entries: LogEntry[] }) {
  const [notes, setNotes] = useState<Kept | null>(null);
  const [draft, setDraft] = useState<{ yours: string; kept: string } | null>(null);
  const [error, setError] = useState("");
  const times = useMemo(() => entries.filter((e) => e.kind === "carry" || (e.kind === "notice" && e.reset)).length, [entries]);
  useEffect(() => {
    let on = true;
    api.keptNotes(task.id).then((n) => on && setNotes(n), () => on && setNotes(null));
    return () => {
      on = false;
    };
  }, [task.id, times]);
  useEffect(() => setDraft(null), [task.id]);
  if (!notes) return null;

  const save = () => {
    if (!draft) return;
    setError("");
    api.saveKeptNotes(task.id, draft.yours, draft.kept).then(
      (n) => {
        setNotes(n);
        setDraft(null);
      },
      (e) => setError(String(e)),
    );
  };
  const box = "w-full rounded-lg border border-line bg-base px-2.5 py-2 text-[12.5px] leading-normal resize-y";
  const empty = !notes.yours.trim() && !notes.kept.trim();
  return (
    <Section title="Kept notes" aside={!draft && notes.kept.trim() && notes.at ? `${BY[notes.by] ?? "Saved"} ${ago(notes.at)}` : undefined}>
      {draft ? (
        <div className="space-y-2">
          <label className="block">
            <span className="block mb-1">Always keep</span>
            <textarea rows={4} className={box} value={draft.yours} onChange={(e) => setDraft({ ...draft, yours: e.target.value })} placeholder="What it should never lose, in your words. No passwords or keys." />
          </label>
          <label className="block">
            <span className="block mb-1">What it noted</span>
            <textarea rows={12} className={box} value={draft.kept} onChange={(e) => setDraft({ ...draft, kept: e.target.value })} placeholder="Filled in when the conversation carries on in a fresh session." />
          </label>
          <div className="flex justify-end gap-2">
            <SmallButton onClick={() => setDraft(null)}>Cancel</SmallButton>
            <SmallButton onClick={save}>Save</SmallButton>
          </div>
        </div>
      ) : (
        <>
          {empty ? (
            <p className="text-muted">Goals, decisions and open work it takes along when it carries on in a fresh session. Nothing yet.</p>
          ) : (
            <div className="rounded-lg border border-line bg-base px-3 py-2 max-h-[320px] overflow-y-auto text-[12.5px] space-y-2">
              {notes.yours.trim() && (
                <div>
                  <p className="text-muted">Always keep</p>
                  <Md text={notes.yours} />
                </div>
              )}
              {notes.kept.trim() && <Md text={notes.kept} />}
            </div>
          )}
          <button type="button" className="mt-1.5 text-[12.5px] text-accent hover:underline" onClick={() => setDraft({ yours: notes.yours, kept: notes.kept })}>
            {empty ? "Write something to keep" : "Change them"}
          </button>
        </>
      )}
      {error && <p className="text-err-ink mt-1.5">{error}</p>}
    </Section>
  );
}

function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="flex items-baseline gap-2 text-[12px] font-medium text-muted mb-1.5">
        <span className="flex-1">{title}</span>
        {aside && <span className="font-normal">{aside}</span>}
      </h2>
      {children}
    </section>
  );
}

function About({ task }: { task: Task }) {
  const live = useApp((s) => s.live[task.id]);
  const loaded = useApp((s) => s.connections?.local?.models?.[0]);
  const isMain = task.role === "main";
  return (
    <section style={scVar(task)} className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="swatch size-2.5 rounded-full shrink-0" />
        <p className="font-medium truncate flex-1">{isMain ? "Main session" : task.name}</p>
        <Lamp state={live?.state ?? "stopped"} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
        <dt className="text-muted">Agent</dt>
        <dd>{AGENT_INFO[task.agent].label}</dd>
        <dt className="text-muted">Model</dt>
        <dd className="truncate" title={task.model ?? loaded ?? undefined}>
          {task.model ?? (task.agent === "local" && loaded ? localModelName(loaded) : "Default")}
        </dd>
        <dt className="text-muted">Folder</dt>
        <dd className="truncate flex items-center gap-1" title={task.cwd}>
          <Folder className="size-3 text-muted shrink-0" />
          <Place task={task} />
        </dd>
        {task.totalCostUsd > 0 && (
          <>
            <dt className="text-muted">Spent</dt>
            <dd>${task.totalCostUsd.toFixed(2)}</dd>
          </>
        )}
      </dl>
      {!isMain && (
        <div className="flex items-center gap-1.5 pt-0.5" role="radiogroup" aria-label="Session colour">
          {Array.from({ length: PALETTE_SIZE }, (_, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={(task.color ?? 0) === i}
              aria-label={`Colour ${i + 1}`}
              onClick={() => void api.setColor(task.id, i)}
              className="size-4 rounded-full ring-offset-2 ring-offset-panel aria-checked:ring-2 ring-text/60 transition-transform hover:scale-110"
              style={{ background: `var(--s${i})` }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The main session: who it handed work to, and its shared notes. */
function MainContext({ task, entries }: { task: Task; entries: LogEntry[] }) {
  const tasks = useApp((s) => s.tasks);
  const live = useApp((s) => s.live);
  const children = useMemo(
    () => Object.values(tasks).filter((t) => t.parent === task.id && !t.archived).sort((a, b) => b.updatedAt - a.updatedAt),
    [tasks, task.id],
  );
  const now = useNow(children.some((c) => BUSY.includes(live[c.id]?.state ?? "")));
  const [notes, setNotes] = useState<string | null>(null);
  // Re-read the notes when the main session finishes a turn.
  const turns = entries.filter((e) => e.kind === "result").length;
  useEffect(() => {
    api.readNotes(task.id).then(setNotes, () => setNotes(null));
  }, [task.id, turns]);

  return (
    <>
      <Section title="Sessions it started" aside={children.length ? String(children.length) : undefined}>
        {children.length === 0 ? (
          <p className="text-muted">None yet. Ask it to start one, for example "look into the failing build in ~/code/app".</p>
        ) : (
          <ul className="space-y-0.5">
            {children.map((c) => (
              <li key={c.id} style={scVar(c)}>
                <button type="button" onClick={() => selectTask(c.id)} className="w-full flex items-start gap-2 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-raised text-left">
                  <span className="swatch w-[3px] h-8 rounded-full shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.name}</span>
                    <span className="block truncate text-[12px] text-muted">{sessionLine(c, live[c.id], now)}</span>
                  </span>
                  <span className="mt-1">
                    <Lamp state={live[c.id]?.state ?? "idle"} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Shared notes">
        {notes?.trim() ? (
          <div className="rounded-lg border border-line bg-base px-3 py-2 max-h-[320px] overflow-y-auto text-[12.5px]">
            <Md text={notes} />
          </div>
        ) : (
          <p className="text-muted">The main session keeps what it learns in NOTES.md. Nothing there yet.</p>
        )}
      </Section>
    </>
  );
}

function ChildContext({ task, brief }: { task: Task; brief: string | null }) {
  const parent = useApp((s) => (task.parent ? s.tasks[task.parent] : undefined));
  if (!parent && !brief) return null;
  return (
    <Section title="Started by">
      {parent && (
        <button type="button" onClick={() => selectTask(parent.id)} className="flex items-center gap-2 text-accent hover:underline mb-1.5">
          <Network className="size-3.5" />
          Main session
        </button>
      )}
      {brief && (
        <details className="rounded-lg border border-line bg-base px-3 py-2">
          <summary className="cursor-pointer select-none text-muted">The brief it was given</summary>
          <p className="whitespace-pre-wrap mt-1.5 text-[12.5px]">{brief}</p>
        </details>
      )}
    </Section>
  );
}
