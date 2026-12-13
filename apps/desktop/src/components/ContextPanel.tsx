import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Bot, Check, Circle, CircleDot, Eye, FileText, Folder, Network, PanelRightClose } from "lucide-react";
import { api, type LogEntry, type Task } from "../api";
import { AGENT_INFO } from "../agents";
import { selectTask, showPreview, toggleContext, useApp } from "../state";
import { canPreview, localModelName, PALETTE_SIZE, scVar } from "../session";
import { serviceFor, ServiceIcon, type Service } from "../services";
import { toolTitle } from "../format";
import { Resizer, useStoredWidth } from "./Panels";
import { Md } from "./Rich";
import { IconButton, Lamp } from "./ui";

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
      const path = b.input?.file_path;
      if ((b.name === "Write" || b.name === "Edit" || b.name === "MultiEdit") && typeof path === "string") {
        files.set(path, (files.get(path) ?? 0) + 1);
      }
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
  const [width, setWidth, initial] = useStoredWidth("context", 300, 240, 520);
  const entries = useApp((s) => s.logs[task.id]) ?? EMPTY;
  const d = useMemo(() => digest(entries), [entries]);

  return (
    <>
      <Resizer label="Resize the details panel" side="right" width={width} onWidth={setWidth} initial={initial} onCollapse={() => toggleContext(false)} />
      <aside style={{ width }} className="shrink-0 flex flex-col bg-panel border-l border-line min-h-0" aria-label="Session details">
        <div className="flex items-center gap-2 px-4 h-[53px] border-b border-line shrink-0">
          <p className="font-medium flex-1">Details</p>
          <IconButton label="Hide the details panel (Ctrl+I)" onClick={() => toggleContext(false)}>
            <PanelRightClose />
          </IconButton>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-5 text-[13px]">
          <About task={task} />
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
                  <li key={path} className="group flex items-center gap-2 min-w-0 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-raised">
                    <FileText className="size-3.5 text-muted shrink-0" />
                    <span className="truncate flex-1 font-mono text-[12px]" title={path}>
                      {path.replace(/^.*[\\/]/, "")}
                    </span>
                    {n > 1 && <span className="text-[11.5px] text-muted">{n}×</span>}
                    {canPreview(path) && (
                      <IconButton label={`Preview ${path.replace(/^.*[\\/]/, "")}`} className="size-6" onClick={() => showPreview({ title: path.replace(/^.*[\\/]/, ""), taskId: task.id, path })}>
                        <Eye />
                      </IconButton>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {(d.services.length > 0 || d.subagents > 0) && (
            <Section title="Tools used">
              <div className="flex flex-wrap gap-1.5">
                {d.subagents > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line pl-1 pr-2.5 py-0.5">
                    <span className="grid place-items-center size-[18px] rounded-full bg-accent/14 text-accent">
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
          {task.cwd}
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
                <button type="button" onClick={() => selectTask(c.id)} className="w-full flex items-center gap-2 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-raised text-left">
                  <span className="swatch w-[3px] h-4 rounded-full shrink-0" />
                  <span className="truncate flex-1">{c.name}</span>
                  <Lamp state={live[c.id]?.state ?? "stopped"} />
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
