import { useMemo, useState } from "react";
import { BellRing, ChevronRight, Keyboard, Network, Plus, Settings2, SquareTerminal } from "lucide-react";
import { AGENTS } from "../api";
import { AGENT_INFO, statusLine } from "../agents";
import { selectTask, useApp } from "../state";
import { ago, folderName, money } from "../format";
import { AgentMark } from "./AgentMark";
import { AskCard } from "./AskCard";
import { Button, IconButton, Lamp } from "./ui";

export function Rail({
  onNew,
  onSettings,
  onAgents,
  onShortcuts,
  onMain,
}: {
  onNew: () => void;
  onSettings: () => void;
  onAgents: () => void;
  onShortcuts: () => void;
  onMain: () => void;
}) {
  const tasks = useApp((s) => s.tasks);
  const statuses = useApp((s) => s.agents);
  const checking = useApp((s) => s.checkingAgents);
  const live = useApp((s) => s.live);
  const selected = useApp((s) => s.selected);
  const [showArchived, setShowArchived] = useState(false);

  const { main, active, archived } = useMemo(() => {
    // Lanes keep their place; Ctrl+1..9 follow this order.
    const all = Object.values(tasks).sort((a, b) => a.createdAt - b.createdAt);
    return {
      main: all.find((t) => t.role === "main" && !t.archived),
      active: all.filter((t) => !t.archived && t.role !== "main"),
      archived: all.filter((t) => t.archived),
    };
  }, [tasks]);
  const mainLive = main ? live[main.id] : undefined;
  const busyKids = main
    ? active.filter((t) => t.parent === main.id && ["running", "starting", "waiting"].includes(live[t.id]?.state ?? "")).length
    : 0;

  const asks = useMemo(
    () => Object.values(live).flatMap((l) => (tasks[l.taskId] ? l.pending : [])),
    [live, tasks],
  );

  return (
    <aside className="w-[280px] flex-none flex flex-col border-r border-line bg-panel min-h-0">
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <span className="font-semibold text-[15px] tracking-tight">agent-rs</span>
        <Button small tone="primary" onClick={onNew} title="New task (Ctrl+N). Ctrl+T opens a Claude session in your last folder.">
          <Plus />
          New task
        </Button>
      </div>

      {asks.length > 0 && (
        <section aria-label="Needs you" className="px-3 pb-3">
          <h2 className="flex items-center gap-2 px-1 pb-2 text-[13px] font-medium text-wait">
            <BellRing className="size-3.5" />
            Needs you ({asks.length})
          </h2>
          <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-0.5">
            {asks.map((a) => (
              <AskCard
                key={a.requestId}
                ask={a}
                compact
                taskName={tasks[a.taskId]?.name}
                onOpen={() => selectTask(a.taskId)}
              />
            ))}
          </div>
        </section>
      )}

      <div className="px-2 pb-2">
        {main ? (
          <button
            type="button"
            onClick={() => selectTask(main.id)}
            className={`w-full text-left rounded-md px-2.5 py-2 flex gap-2.5 items-center border ${
              selected === main.id ? "bg-raised border-accent/50" : "border-line hover:bg-raised/60"
            }`}
            title="Main session (Ctrl+M)"
          >
            <span className="relative shrink-0 grid place-items-center size-[22px] rounded-md bg-accent/15 text-accent">
              <Network className="size-3.5" />
              <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
                <Lamp state={mainLive?.state ?? "idle"} />
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block ${selected === main.id ? "font-medium" : ""}`}>Main session</span>
              <span className="block text-[12px] text-muted truncate">
                {mainLive?.state === "running"
                  ? "Working"
                  : busyKids
                    ? `${busyKids} session${busyKids > 1 ? "s" : ""} working for it`
                    : "Hands out work and keeps track"}
              </span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onMain}
            className="w-full text-left rounded-md px-2.5 py-2 flex gap-2.5 items-center border border-dashed border-line text-muted hover:text-text hover:border-muted"
            title="Ctrl+M"
          >
            <Network className="size-4 shrink-0" />
            <span className="text-[13px]">Open the main session</span>
          </button>
        )}
      </div>

      <nav aria-label="Tasks" className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
        {active.length === 0 && (
          <p className="px-2 py-3 text-muted text-[13px]">No tasks yet. Start one for each thing you're working on.</p>
        )}
        {active.map((t, i) => {
          const l = live[t.id];
          const state = l?.state ?? "idle";
          const isSel = selected === t.id;
          return (
            <button
              type="button"
              key={t.id}
              onClick={() => selectTask(t.id)}
              className={`w-full text-left rounded-md px-2.5 py-2 mb-0.5 flex gap-2.5 items-start ${
                isSel ? "bg-raised" : "hover:bg-raised/60"
              }`}
              title={i < 9 ? `Ctrl+${i + 1}` : undefined}
            >
              <span className="relative shrink-0 mt-0.5">
                <AgentMark agent={t.agent} size={22} />
                <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
                  <Lamp state={state} />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className={`truncate ${isSel ? "font-medium" : ""}`}>{t.name}</span>
                  {t.mode === "terminal" && (
                    <SquareTerminal className="size-3.5 shrink-0 text-muted" aria-label="Terminal task" />
                  )}
                  {main && t.parent === main.id && (
                    <span title="Started by the main session" className="shrink-0 text-accent">
                      <Network className="size-3" aria-label="Started by the main session" />
                    </span>
                  )}
                </span>
                <span className="block text-[12px] text-muted truncate">
                  {l?.authError
                    ? "Sign in again to carry on"
                    : state === "waiting"
                    ? `Waiting on you: ${l?.pending.length ?? 0}`
                    : state === "running"
                      ? t.mode === "terminal"
                        ? `Terminal open, ${t.model ?? "default model"}`
                        : "Working"
                      : state === "error"
                        ? "Stopped with an error"
                        : [folderName(t.cwd), t.model, ago(t.updatedAt)].filter(Boolean).join(", ")}
                  {money(t.totalCostUsd) && state !== "waiting" ? `, ${money(t.totalCostUsd)}` : ""}
                </span>
              </span>
            </button>
          );
        })}
        {archived.length > 0 && (
          <div className="mt-3">
            <button
              type="button"
              className="flex items-center gap-1 px-2.5 py-1 text-[12px] text-muted hover:text-text"
              onClick={() => setShowArchived((v) => !v)}
              aria-expanded={showArchived}
            >
              <ChevronRight className={`size-3.5 transition-transform ${showArchived ? "rotate-90" : ""}`} />
              Archived ({archived.length})
            </button>
            {showArchived &&
              archived.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => selectTask(t.id)}
                  className={`w-full text-left rounded-md px-2.5 py-1.5 text-muted truncate ${
                    selected === t.id ? "bg-raised text-text" : "hover:bg-raised/60"
                  }`}
                >
                  {t.name}
                </button>
              ))}
          </div>
        )}
      </nav>

      <div className="border-t border-line px-2 py-2 flex items-center gap-1">
        <button
          type="button"
          onClick={onAgents}
          className="flex-1 flex items-center gap-2 rounded-md px-2 h-8 hover:bg-raised text-[13px] text-muted hover:text-text"
          title={AGENTS.map((a) => `${AGENT_INFO[a].label}: ${statusLine(statuses[a], checking)}`).join("\n")}
        >
          <span className="flex gap-0.5">
            {AGENTS.map((a) => (
              <span key={a} className="relative">
                <AgentMark agent={a} size={20} off={statuses[a]?.state !== "signed_in"} />
              </span>
            ))}
          </span>
          Agents
          <span className="ml-auto text-[12px] whitespace-nowrap">
            {checking && Object.keys(statuses).length === 0
              ? "Checking"
              : `${AGENTS.filter((a) => statuses[a]?.state === "signed_in").length} of ${AGENTS.length} ready`}
          </span>
        </button>
        <IconButton label="Keyboard shortcuts (Ctrl+/)" onClick={onShortcuts}>
          <Keyboard />
        </IconButton>
        <IconButton label="Settings" onClick={onSettings}>
          <Settings2 />
        </IconButton>
      </div>
    </aside>
  );
}
