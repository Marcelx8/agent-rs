import { useEffect, useState } from "react";
import { api, type Level, type Task } from "../api";
import { useApp } from "../state";
import { backendLabel, LEVELS, money } from "../format";
import { Composer } from "./Composer";
import { TerminalPane } from "./TerminalPane";
import { Transcript } from "./Transcript";
import { Button, inputClass, Lamp } from "./ui";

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
      {task.mode === "terminal" ? (
        <TerminalPane key={task.id} task={task} running={state === "running"} themeKey={themeKey} />
      ) : (
        <>
          {entries.length === 0 && !streaming ? (
            <div className="flex-1 grid place-items-center text-center px-8">
              <div className="max-w-[420px]">
                <p className="text-[15px] font-medium mb-1">Ready in {task.cwd}</p>
                <p className="text-muted">
                  Claude Code starts when you send the first message. When it wants to change something, you'll be asked here
                  and in the Needs you list.
                </p>
              </div>
            </div>
          ) : (
            <Transcript entries={entries} streaming={streaming} pending={pending} active={state === "running" || state === "waiting" || state === "starting"} />
          )}
          {!task.archived && <Composer taskId={task.id} state={state} />}
        </>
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

  const save = async () => {
    setEditing(false);
    if (name.trim() && name !== task.name) await api.renameTask(task.id, name);
    else setName(task.name);
  };

  const remove = async () => {
    setMenu(false);
    if (window.confirm(`Delete "${task.name}" and its log from agent-rs? Claude Code's own copy of the conversation stays on disk.`)) {
      await api.deleteTask(task.id);
    }
  };

  return (
    <header className="border-b border-line bg-panel px-5 py-3">
      <div className="flex items-center gap-3">
        <Lamp state={state} />
        {editing ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") {
                setName(task.name);
                setEditing(false);
              }
            }}
            className={`${inputClass} max-w-[360px] py-0.5 text-[16px] font-semibold`}
          />
        ) : (
          <h1 className="text-[16px] font-semibold truncate cursor-text" onDoubleClick={() => setEditing(true)} title="Double-click to rename">
            {task.name}
          </h1>
        )}
        <span className="flex-1" />
        {task.mode === "chat" && (
          <select
            aria-label="Trust level"
            value={task.level}
            onChange={(e) => api.setLevel(task.id, e.target.value as Level)}
            className="rounded-md border border-line bg-base px-2 py-1 text-[13px]"
            title={LEVELS.find((l) => l.value === task.level)?.hint}
          >
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        )}
        {task.mode === "terminal" && state === "running" && (
          <Button small tone="quiet" onClick={() => api.ptyKill(task.id)}>
            Close terminal
          </Button>
        )}
        <div className="relative">
          <Button small tone="quiet" onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
            More
          </Button>
          {menu && (
            <div className="absolute right-0 top-8 z-20 w-56 rounded-lg border border-line bg-panel shadow-xl py-1" onMouseLeave={() => setMenu(false)}>
              <MenuItem onClick={() => { setMenu(false); setEditing(true); }}>Rename</MenuItem>
              {task.alwaysAllow.length > 0 && (
                <MenuItem onClick={() => { setMenu(false); api.forgetAlwaysAllow(task.id); }}>
                  Ask again for {task.alwaysAllow.join(", ")}
                </MenuItem>
              )}
              <MenuItem onClick={() => { setMenu(false); api.archiveTask(task.id, !task.archived); }}>
                {task.archived ? "Restore from archive" : "Archive"}
              </MenuItem>
              <MenuItem danger onClick={remove}>
                Delete
              </MenuItem>
            </div>
          )}
        </div>
      </div>
      <p className="text-[12.5px] text-muted mt-0.5 pl-[21px] truncate">
        {[task.cwd, backendLabel(task), task.model, money(task.totalCostUsd)].filter(Boolean).join(", ")}
      </p>
      {error && state === "error" && <p className="text-err text-[13px] mt-1 pl-[21px]">{error}</p>}
    </header>
  );
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`block w-full text-left px-3 py-1.5 text-[13px] hover:bg-raised ${danger ? "text-err" : ""}`}>
      {children}
    </button>
  );
}
