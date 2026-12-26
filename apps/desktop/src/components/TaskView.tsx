import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  Box,
  ChevronDown,
  CircleStop,
  Folder,
  MoreHorizontal,
  Network,
  PanelRight, Shapes,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api, type Level, type Task } from "../api";
import { AGENT_INFO } from "../agents";
import { closeStudio, openStudio, toggleContext, useApp } from "../state";
import { localModelName } from "../session";
import { scVar } from "../session";
import { backendLabel, LEVELS, money } from "../format";
import { AgentMark } from "./AgentMark";
import { Composer } from "./Composer";
import { ModelPicker } from "./ModelPicker";
import { Place } from "./Place";
import { RunStrip } from "./RunViews";
import { Transcript } from "./Transcript";
import { Button, IconButton, inputClass, Lamp } from "./ui";
import { shortcut } from "../platform";
import { APP } from "../name";

// The terminal (and xterm) loads only when a terminal session opens.
const TerminalPane = lazy(() => import("./TerminalPane").then((m) => ({ default: m.TerminalPane })));

const EMPTY: never[] = [];

export function TaskView({ task, themeKey }: { task: Task; themeKey: string }) {
  const live = useApp((s) => s.live[task.id]);
  const entries = useApp((s) => s.logs[task.id]) ?? EMPTY;
  const streaming = useApp((s) => s.streaming[task.id]) ?? "";
  const state = live?.state ?? "stopped";
  const pending = live?.pending ?? EMPTY;

  return (
    <section className="flex-1 min-w-0 flex flex-col">
      <Header task={task} state={state} error={live?.error ?? null} />
      {task.run && <RunStrip task={task} />}
      {task.mode === "terminal" ? (
        <Suspense fallback={<div className="flex-1" />}>
          <TerminalPane key={task.id} task={task} running={state === "running"} themeKey={themeKey} />
        </Suspense>
      ) : (
        <div className="relative flex-1 min-h-0 flex flex-col">
          {entries.length === 0 && !streaming ? (
            <div className="flex-1 grid place-items-center text-center px-8 pb-[var(--composer-h,140px)]">
              <div className="max-w-[420px] flex flex-col items-center">
                <AgentMark agent={task.agent} size={40} />
                {task.role === "main" ? (
                  <>
                    <p className="text-[15px] font-medium mt-3 mb-1">Your main session</p>
                    <p className="text-muted">
                      Tell it what you're working on. It starts sessions in your project folders, sends them briefs, follows
                      their progress and reports back here. Approvals still come to you.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-[15px] font-medium mt-3 mb-1">Ready in {task.cwd}</p>
                    <p className="text-muted">
                      {AGENT_INFO[task.agent].label} starts when you send the first message. When it wants to change something,
                      you'll be asked here and in the Needs you list.
                    </p>
                  </>
                )}
              </div>
            </div>
          ) : (
            <Transcript task={task} entries={entries} streaming={streaming} pending={pending} active={state === "running" || state === "waiting" || state === "starting"} />
          )}
          {!task.archived && <Composer taskId={task.id} state={state} />}
        </div>
      )}
    </section>
  );
}

function Header({ task, state, error }: { task: Task; state: string; error: string | null }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(task.name);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    setName(task.name);
    setEditing(false);
    setMenu(false);
  }, [task.id, task.name]);

  /** The box is closed once: Enter or Esc takes it away, and its leaving counts as a blur too. */
  const open = useRef(false);
  const rename = () => {
    open.current = true;
    setEditing(true);
  };
  const save = async () => {
    if (!open.current) return;
    open.current = false;
    setEditing(false);
    if (name.trim() && name !== task.name) await api.renameTask(task.id, name);
    else setName(task.name);
  };

  const remove = async () => {
    setMenu(false);
    if (window.confirm(`Delete "${task.name}" and its log from ${APP}? ${AGENT_INFO[task.agent].label}'s own copy of the conversation stays on disk.`)) {
      await api.deleteTask(task.id);
    }
  };

  const running = state === "running" || state === "starting" || state === "waiting";

  return (
    <header className="@container shrink-0 z-20 border-b border-line bg-panel px-5 py-2.5 relative" style={scVar(task)}>
      <span className="swatch absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full" aria-hidden />
      <div className="flex items-center gap-3 min-h-8">
        <span className="relative shrink-0">
          <AgentMark agent={task.agent} size={30} />
          <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
            <Lamp state={state} />
          </span>
        </span>
        <div className="min-w-[110px] flex-1">
          {editing ? (
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
                if (e.key === "Escape") {
                  open.current = false;
                  setName(task.name);
                  setEditing(false);
                }
              }}
              className={`${inputClass} max-w-[360px] text-[15px] font-semibold`}
            />
          ) : (
            <h1
              className="text-[15px] font-semibold truncate leading-tight cursor-text"
              onDoubleClick={rename}
              title="Double-click to rename"
            >
              {task.name}
            </h1>
          )}
          <p className="flex items-center gap-3 text-[12px] text-muted mt-0.5 min-w-0 overflow-hidden whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0">
            {task.role === "main" ? (
              <span className="inline-flex items-center gap-1 min-w-0 text-accent" title={`Its notes: NOTES.md in ${task.cwd}`}>
                <Network />
                <span className="truncate">Hands out work</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 min-w-0" title={task.cwd}>
                <Folder />
                <Place task={task} />
              </span>
            )}
            <span className="shrink-0 @max-[820px]:hidden">{AGENT_INFO[task.agent].label}{task.backend.kind === "wsl" ? ` in ${backendLabel(task)}` : ""}</span>
            {task.readsOnly && (
              <span className="shrink-0" title="A checking session: it has no tools that change files.">
                Reads only
              </span>
            )}
            {money(task.totalCostUsd) && <span className="shrink-0">{money(task.totalCostUsd)} so far</span>}
          </p>
        </div>

        <ModelChip task={task} busy={running} />
        {task.mode === "chat" && task.agent !== "local" && (
          <label className="relative inline-flex items-center" title={LEVELS.find((l) => l.value === task.level)?.hint}>
            <ShieldCheck className="absolute left-2 size-3.5 text-muted pointer-events-none" />
            <select
              aria-label="Trust level"
              value={task.level}
              onChange={(e) => api.setLevel(task.id, e.target.value as Level)}
              className="h-7 rounded-md border border-line bg-base pl-7 pr-2 text-[13px] @max-[600px]:w-7 @max-[600px]:pr-0"
            >
              {LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {task.mode === "chat" && !task.archived && state !== "stopped" && (
          <Button small tone="quiet" aria-label="End session" onClick={() => api.stop(task.id)} title="End session: stops the Claude Code process. Sending again resumes the conversation.">
            <CircleStop />
            <span className="whitespace-nowrap @max-[680px]:hidden">End session</span>
          </Button>
        )}
        {task.mode === "terminal" && state === "running" && (
          <Button small tone="quiet" aria-label="Close terminal" title="Close terminal" onClick={() => api.ptyKill(task.id)}>
            <CircleStop />
            <span className="whitespace-nowrap @max-[680px]:hidden">Close terminal</span>
          </Button>
        )}
        <StudioToggle />
        <ContextToggle />
        <div className="relative">
          <IconButton label="More" onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
            <MoreHorizontal />
          </IconButton>
          {menu && (
            <Popover onClose={() => setMenu(false)} className="w-60 py-1">
              <MenuItem icon={<Pencil />} onClick={() => { setMenu(false); rename(); }}>Rename</MenuItem>
              {task.alwaysAllow.length > 0 && (
                <MenuItem icon={<RotateCcw />} onClick={() => { setMenu(false); api.forgetAlwaysAllow(task.id); }}>
                  Ask again for {task.alwaysAllow.join(", ")}
                </MenuItem>
              )}
              <MenuItem
                icon={task.archived ? <ArchiveRestore /> : <Archive />}
                onClick={() => { setMenu(false); api.archiveTask(task.id, !task.archived); }}
              >
                {task.archived ? "Restore from archive" : "Archive"}
              </MenuItem>
              <div className="my-1 border-t border-line" />
              <MenuItem icon={<Trash2 />} danger onClick={remove}>
                Delete
              </MenuItem>
            </Popover>
          )}
        </div>
      </div>
      {error && state === "error" && <p className="text-err-ink text-[13px] mt-1.5 pl-[42px]">{error}</p>}
    </header>
  );
}

function StudioToggle() {
  const open = useApp((s) => s.studio.open);
  return (
    <IconButton label={`${open ? "Close" : "Open"} the Studio (${shortcut("O")})`} onClick={() => (open ? closeStudio() : openStudio())} aria-pressed={open}>
      <Shapes />
    </IconButton>
  );
}

function ContextToggle() {
  const open = useApp((s) => s.contextOpen && !s.studio.open);
  return (
    <IconButton label={`${open ? "Hide" : "Show"} the details panel (${shortcut("I")})`} onClick={() => toggleContext()} aria-pressed={open}>
      <PanelRight />
    </IconButton>
  );
}

/** The model a task runs on, with a picker to change it for the next start. */
function ModelChip({ task, busy }: { task: Task; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(task.model ?? "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue(task.model ?? "");
    setError(null);
  }, [task.model, open]);

  const apply = async () => {
    try {
      await api.setModel(task.id, value.trim() || null);
      setOpen(false);
    } catch (e) {
      setError(String(e));
    }
  };

  // A local session uses whatever llama-server has loaded: name it.
  const loaded = useApp((s) => s.connections?.local?.models?.[0]);
  const name = task.model ?? (task.agent === "local" && loaded ? localModelName(loaded) : "Default model");
  return (
    <div className="relative">
      <Button small tone="quiet" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={`Model: ${name}`} aria-label={`Model: ${name}`}>
        <Box />
        <span className="max-w-[160px] @max-[640px]:hidden truncate">{name}</span>
        <ChevronDown className="!size-3 opacity-60" />
      </Button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="w-72 p-3 space-y-2">
          <p className="text-[13px] font-medium">Model for this task</p>
          <ModelPicker agent={task.agent} backend={task.backend} value={value} onChange={setValue} />
          <p className="text-[12px] text-muted">
            {busy ? "Stop the current turn first. " : ""}It applies from the next start; the conversation carries on.
          </p>
          {error && <p className="text-[12px] text-err-ink">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button small tone="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button small tone="primary" onClick={apply} disabled={busy || (value.trim() || null) === task.model}>
              Use this model
            </Button>
          </div>
        </Popover>
      )}
    </div>
  );
}

function Popover({ children, onClose, className = "" }: { children: ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className={`absolute right-0 top-9 z-30 rounded-lg border border-line bg-panel shadow-[var(--c-shadow)] rise ${className}`}>
      {children}
    </div>
  );
}

function MenuItem({ children, onClick, danger, icon }: { children: ReactNode; onClick: () => void; danger?: boolean; icon?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2 w-full text-left px-3 py-1.5 text-[13px] hover:bg-raised [&_svg]:size-[14px] [&_svg]:shrink-0 ${
        danger ? "text-err-ink" : "[&_svg]:text-muted"
      }`}
    >
      {icon}
      {children}
    </button>
  );
}
