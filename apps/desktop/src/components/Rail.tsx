import { useMemo, useState } from "react";
import {
  Orbit,
  BellRing,
  BookOpen,
  ChevronRight,
  Keyboard,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Route,
  ScanEye,
  Search,
  Settings2,
  SquareTerminal,
} from "lucide-react";
import { AGENTS, type Task } from "../api";
import { AGENT_INFO, statusLine } from "../agents";
import { openMethods, openScreen, selectTask, toggleRail, useApp, useNow, useRenderTimer } from "../state";
import { money } from "../format";
import { BUSY, sessionLine } from "../status";
import { scVar } from "../session";
import { AgentMark } from "./AgentMark";
import { AskCard } from "./AskCard";
import { RunCard } from "./RunViews";
import { waitingRuns } from "../methods";
import { ActivityButton } from "./Activity";
import { ConnectionsButton } from "./Connections";
import { Resizer, useStoredWidth } from "./Panels";
import { IconButton, Lamp } from "./ui";
import { MOD, isMac, shortcut } from "../platform";
import type { SectionId } from "./settingsIndex";
import { startCompanion, stopCompanion, useCompanionOn } from "../companion";
import mark from "../mark.webp";
import { APP } from "../name";

interface Props {
  onNew: () => void;
  onSettings: (section?: SectionId) => void;
  onAgents: () => void;
  onShortcuts: () => void;
  onGuide: () => void;
  onMain: () => void;
  onFind: () => void;
}

function useLanes() {
  const tasks = useApp((s) => s.tasks);
  const live = useApp((s) => s.live);
  const runs = useApp((s) => s.runs);
  const yours = useMemo(() => waitingRuns(runs), [runs]);
  const lanes = useMemo(() => {
    // Lanes keep their place; Ctrl+1..9 (Cmd on a Mac) follow this order.
    const all = Object.values(tasks).sort((a, b) => a.createdAt - b.createdAt);
    const main = all.find((t) => t.role === "main" && !t.archived);
    const active = all.filter((t) => !t.archived && t.role !== "main");
    const archived = all.filter((t) => t.archived);
    const asks = Object.values(live).flatMap((l) => (tasks[l.taskId] ? l.pending : []));
    return { main, active, archived, asks };
  }, [tasks, live]);
  return { ...lanes, yours };
}

export function Rail(props: Props) {
  useRenderTimer("rail");
  const open = useApp((s) => s.railOpen);
  const [width, setWidth, initial] = useStoredWidth("rail", 276, 220, 440);
  if (!open) return <Strip {...props} />;
  return (
    <>
      <aside style={{ width }} className="flex-none flex flex-col bg-panel min-h-0 border-r border-line">
        <Full {...props} />
      </aside>
      <Resizer label="Resize the session list" side="left" width={width} onWidth={setWidth} initial={initial} onCollapse={() => toggleRail(false)} />
    </>
  );
}

function Full({ onNew, onSettings, onAgents, onShortcuts, onGuide, onMain, onFind }: Props) {
  const statuses = useApp((s) => s.agents);
  const checking = useApp((s) => s.checkingAgents);
  const selected = useApp((s) => s.selected);
  const tasks = useApp((s) => s.tasks);
  const [showArchived, setShowArchived] = useState(false);
  const { main, active, archived, asks, yours } = useLanes();
  const ready = AGENTS.filter((a) => statuses[a]?.state === "signed_in").length;

  return (
    <>
      <div className="flex items-center gap-1 pl-3.5 pr-2 pt-3.5 pb-2">
        <img src={mark} alt="" className="size-5 mr-1" draggable={false} />
        <span className="font-semibold text-[15px] tracking-tight flex-1">{APP}</span>
        <CompanionButton />
        <ActivityButton />
        <ConnectionsButton onAgents={onAgents} onSettings={() => onSettings("local")} />
        <IconButton label="Hide the session list" onClick={() => toggleRail(false)}>
          <PanelLeftClose />
        </IconButton>
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={onFind}
          className="w-full h-8 flex items-center gap-2 rounded-lg border border-line bg-base px-2.5 text-[13px] text-muted hover:text-text hover:border-muted transition-colors"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="flex-1 truncate text-left">Find or do something</span>
          <kbd className="!text-[10.5px]">{MOD} K</kbd>
        </button>
      </div>

      <div className="px-3 pb-3">
        <MainCard main={main} onMain={onMain} />
      </div>

      {asks.length + yours.length > 0 && (
        <section aria-label="Needs you" className="px-3 pb-3">
          <h2 className="flex items-center gap-2 px-1 pb-2 text-[13px] font-medium text-wait">
            <BellRing className="size-3.5" />
            Needs you ({asks.length + yours.length})
          </h2>
          <div className="space-y-2 max-h-[40vh] overflow-y-auto pr-0.5">
            {asks.map((a) => (
              <AskCard key={a.requestId} ask={a} compact taskName={tasks[a.taskId]?.name} onOpen={() => selectTask(a.taskId)} />
            ))}
            {yours.map((r) => (
              <RunCard key={r.id} run={r} />
            ))}
          </div>
        </section>
      )}

      <div className="flex items-center gap-1 pl-4 pr-2 pb-1">
        <h2 className="flex-1 text-[12px] font-medium text-muted">Sessions</h2>
        <IconButton label={`New session (${shortcut("N")}). ${shortcut("T")} opens one in your last folder straight away.`} onClick={onNew}>
          <Plus />
        </IconButton>
      </div>
      <nav aria-label="Sessions" className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
        {active.length === 0 && (
          <button
            type="button"
            onClick={onNew}
            className="w-full text-left rounded-xl border border-dashed border-line px-3 py-2.5 text-[13px] text-muted hover:text-text hover:border-muted"
          >
            Start a session for each thing you're working on, or ask the main session to start them for you.
          </button>
        )}
        {active.map((t, i) => (
          <SessionItem key={t.id} t={t} i={i} selected={selected === t.id} fromMain={!!main && t.parent === main.id} />
        ))}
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
                  className={`w-full text-left rounded-lg px-2.5 py-1.5 text-muted truncate ${selected === t.id ? "bg-raised text-text" : "hover:bg-raised/60"}`}
                >
                  {t.name}
                </button>
              ))}
          </div>
        )}
      </nav>

      <div className="@container border-t border-line px-2 py-2 flex items-center gap-0.5">
        <button
          type="button"
          onClick={onAgents}
          className="flex-1 min-w-0 flex items-center gap-2 rounded-lg px-2 h-8 hover:bg-raised text-[13px] text-muted hover:text-text"
          aria-label="Agents and sign-in"
          title={AGENTS.map((a) => `${AGENT_INFO[a].label}: ${statusLine(statuses[a], checking)}`).join("\n")}
        >
          <span className="flex gap-0.5">
            {AGENTS.map((a) => (
              <AgentMark key={a} agent={a} size={18} off={statuses[a]?.state !== "signed_in"} />
            ))}
          </span>
          {/* In a narrow list the greyed marks say it on their own. */}
          <span className="ml-auto text-[12px] whitespace-nowrap hidden @min-[310px]:inline">
            {checking && Object.keys(statuses).length === 0
              ? "Checking agents"
              : `${ready} of ${AGENTS.length} ready`}
          </span>
        </button>
        <IconButton label="Methods" onClick={() => openMethods()}>
          <Route />
        </IconButton>
        <IconButton label="Screen reading" onClick={() => openScreen()}>
          <ScanEye />
        </IconButton>
        <IconButton label="Guide" onClick={onGuide}>
          <BookOpen />
        </IconButton>
        <IconButton label={`Keyboard shortcuts (${shortcut("/")})`} onClick={onShortcuts}>
          <Keyboard />
        </IconButton>
        <IconButton label={`Settings (${shortcut(",")})`} onClick={() => onSettings()}>
          <Settings2 />
        </IconButton>
      </div>
    </>
  );
}

/** Companion mode: shrink agent-rs to a floating orb that listens hands-free. */
function CompanionButton() {
  const on = useCompanionOn();
  if (isMac) return null;
  return (
    <IconButton
      label={on ? "Companion is on. Click to turn it off." : `Companion mode: shrink ${APP} to a floating orb you can talk to`}
      onClick={() => void (on ? stopCompanion() : startCompanion())}
      aria-pressed={on}
      className={on ? "!text-accent-ink bg-accent/12" : ""}
    >
      <Orbit />
    </IconButton>
  );
}

/** The main session sits apart from the others: it's the one you talk to. */
function MainCard({ main, onMain }: { main?: Task; onMain: () => void }) {
  const selected = useApp((s) => s.selected);
  const live = useApp((s) => (main ? s.live[main.id] : undefined));
  const busyKids = useApp((s) =>
    main
      ? Object.values(s.tasks).filter(
          (t) => t.parent === main.id && !t.archived && ["running", "starting", "waiting"].includes(s.live[t.id]?.state ?? ""),
        ).length
      : 0,
  );
  const waitingKids = useApp((s) =>
    main ? Object.values(s.tasks).filter((t) => t.parent === main.id && !t.archived && s.live[t.id]?.state === "waiting").length : 0,
  );
  const isSel = !!main && selected === main.id;
  const now = useNow(!!main && BUSY.includes(live?.state ?? ""));
  return (
    <button
      type="button"
      onClick={() => (main ? selectTask(main.id) : onMain())}
      title={`Main session (${shortcut("M")})`}
      className={`w-full text-left rounded-xl px-3 py-2.5 flex gap-3 items-center border transition-colors ${
        isSel ? "border-accent/70 bg-accent/12" : "border-accent/30 bg-accent/6 hover:bg-accent/10 hover:border-accent/50"
      }`}
    >
      <span className="relative shrink-0 grid place-items-center size-8 rounded-[10px] bg-accent/18 text-accent-ink">
        <Network className="size-[17px]" />
        {main && (
          <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
            <Lamp state={live?.state ?? "idle"} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="font-medium">Main session</span>
          <kbd className="!text-[10.5px] ml-auto">{MOD} M</kbd>
        </span>
        <span className="block text-[12px] text-muted truncate">
          {!main
            ? "Start here: it hands out work and keeps track"
            : live && BUSY.includes(live.state)
              ? sessionLine(main, live, now)
              : waitingKids
                ? `${waitingKids} of its sessions need${waitingKids > 1 ? "" : "s"} you`
                : busyKids
                  ? `${busyKids} session${busyKids > 1 ? "s" : ""} working for it`
                  : "Hands out work and keeps track"}
        </span>
      </span>
    </button>
  );
}

function SessionItem({ t, i, selected, fromMain }: { t: Task; i: number; selected: boolean; fromMain: boolean }) {
  const l = useApp((s) => s.live[t.id]);
  const state = l?.state ?? "idle";
  const now = useNow(BUSY.includes(state));
  return (
    <button
      type="button"
      onClick={() => selectTask(t.id)}
      style={scVar(t)}
      className={`relative w-full text-left rounded-xl pl-3.5 pr-2.5 py-2 mb-0.5 flex gap-2.5 items-start ${selected ? "bg-raised" : "hover:bg-raised/60"}`}
      title={i < 9 ? shortcut(String(i + 1)) : undefined}
    >
      {/* The session's colour, as on its chat bubbles. */}
      <span className={`swatch absolute left-1 top-2 bottom-2 w-[3px] rounded-full ${selected ? "" : "opacity-70"}`} />
      <span className="relative shrink-0 mt-0.5">
        <AgentMark agent={t.agent} size={22} />
        <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
          <Lamp state={state} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={`truncate ${selected ? "font-medium" : ""}`}>{t.name}</span>
          {t.mode === "terminal" && <SquareTerminal className="size-3.5 shrink-0 text-muted" aria-label="Terminal session" />}
          {fromMain && (
            <span title="Started by the main session" className="shrink-0 text-accent">
              <Network className="size-3" aria-label="Started by the main session" />
            </span>
          )}
        </span>
        <span
          className={`block text-[12px] truncate ${state === "waiting" ? "text-wait" : state === "error" ? "text-err-ink" : "text-muted"}`}
          title={sessionLine(t, l, now)}
        >
          {sessionLine(t, l, now)}
          {money(t.totalCostUsd) && !BUSY.includes(state) ? `, ${money(t.totalCostUsd)}` : ""}
        </span>
      </span>
    </button>
  );
}

/** The session list folded away: one icon per session, in its colour. */
function Strip({ onNew, onSettings, onAgents, onShortcuts, onGuide, onMain, onFind }: Props) {
  const selected = useApp((s) => s.selected);
  const live = useApp((s) => s.live);
  const { main, active, asks, yours } = useLanes();
  return (
    <aside className="w-[56px] flex-none flex flex-col items-center gap-1 bg-panel border-r border-line py-3 min-h-0">
      <IconButton label="Show the session list" onClick={() => toggleRail(true)}>
        <PanelLeftOpen />
      </IconButton>
      <IconButton label={`Find or do something (${shortcut("K")})`} onClick={onFind}>
        <Search />
      </IconButton>
      <CompanionButton />
      <ConnectionsButton onAgents={onAgents} onSettings={() => onSettings("local")} />
      <ActivityButton />
      <div className="w-6 border-t border-line my-1.5" />
      <button
        type="button"
        onClick={() => (main ? selectTask(main.id) : onMain())}
        title={`Main session (${shortcut("M")})`}
        aria-label="Main session"
        className={`relative grid place-items-center size-9 rounded-[10px] text-accent-ink ${
          main && selected === main.id ? "bg-accent/22 ring-1 ring-accent/70" : "bg-accent/12 hover:bg-accent/20"
        }`}
      >
        <Network className="size-[17px]" />
        {main && (
          <span className="absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-panel leading-none">
            <Lamp state={live[main.id]?.state ?? "idle"} />
          </span>
        )}
      </button>
      {asks.length + yours.length > 0 && (
        <span className="mt-1 rounded-full bg-wait px-1.5 text-[11px] font-semibold text-[#1a1f2b]" title={`${asks.length + yours.length} waiting on you`}>
          {asks.length + yours.length}
        </span>
      )}
      <nav aria-label="Sessions" className="w-full flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col items-center gap-1.5 py-2">
        {active.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => selectTask(t.id)}
            title={t.name}
            aria-label={t.name}
            style={scVar(t)}
            className={`relative grid place-items-center size-9 rounded-[10px] ${selected === t.id ? "tint ring-1 ring-[var(--sc)]" : "hover:bg-raised"}`}
          >
            <AgentMark agent={t.agent} size={24} />
            <span className="swatch absolute left-0 top-2 bottom-2 w-[3px] rounded-full" />
            <span className="absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-panel leading-none">
              <Lamp state={live[t.id]?.state ?? "idle"} />
            </span>
          </button>
        ))}
        <IconButton label={`New session (${shortcut("N")})`} onClick={onNew}>
          <Plus />
        </IconButton>
      </nav>
      <IconButton label="Methods" onClick={() => openMethods()}>
        <Route />
      </IconButton>
      <IconButton label="Screen reading" onClick={() => openScreen()}>
        <ScanEye />
      </IconButton>
      <IconButton label="Guide" onClick={onGuide}>
        <BookOpen />
      </IconButton>
      <IconButton label={`Keyboard shortcuts (${shortcut("/")})`} onClick={onShortcuts}>
        <Keyboard />
      </IconButton>
      <IconButton label={`Settings (${shortcut(",")})`} onClick={() => onSettings()}>
        <Settings2 />
      </IconButton>
    </aside>
  );
}
