import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  boot,
  closeMethods,
  closeScreen,
  freshSettings,
  getState,
  openMethods,
  openScreen,
  requestSignIn,
  retrySettings,
  selectTask,
  closeStudio,
  openStudio,
  studioFull,
  toggleContext,
  toggleRail,
  useApp,
} from "./state";
import { Rail } from "./components/Rail";
import { TaskView } from "./components/TaskView";
import { AgentMark } from "./components/AgentMark";
import { ContextPanel } from "./components/ContextPanel";
import { ScreenAsk } from "./components/ScreenAsk";
import { FindBox, askingYes, type Action } from "./components/FindBox";
import { keepSpot, KEPT, startCompanion, stopCompanion, useCompanionOn } from "./companion";
import { nudge } from "./nudge";
import { homeOf } from "./methods";
import { CommandPill } from "./components/CommandPill";
import { startVoiceCommands } from "./commands";
import { offerActions, WHAT } from "./hear";
import type { Spoken } from "./spoken";
import { filesLook, setFilesLook, VIEW_NAMES, VIEWS } from "./files";
import { Button, Dialog } from "./components/ui";
import { SECTIONS, type SectionId } from "./components/settingsIndex";
import { AGENTS, api, type Method } from "./api";
import { AGENT_INFO, statusLine } from "./agents";
import { Archive, ArchiveRestore, Blocks, BookOpen, CircleStop, FileDiff, Files, FolderTree, Globe, Keyboard, LayoutGrid, Mic, Network, Orbit, Palette, PanelLeft, PanelRight, Pin, Plus, Route, ScanEye, Settings2, Shapes, WandSparkles } from "lucide-react";
import { MOD, hasMod, isMac, shortcut } from "./platform";
import { paletteOf } from "./themes";
import { APP } from "./name";
import { RECIPES } from "./comfy/recipes";

// Loaded the first time they open, to keep start-up light.
const SettingsDialog = lazy(() => import("./components/SettingsDialog").then((m) => ({ default: m.SettingsDialog })));
const NewTask = lazy(() => import("./components/NewTask").then((m) => ({ default: m.NewTask })));
const AgentsDialog = lazy(() => import("./components/AgentsDialog").then((m) => ({ default: m.AgentsDialog })));
const Studio = lazy(() => import("./components/studio/Studio").then((m) => ({ default: m.Studio })));
const ScreenDialog = lazy(() => import("./components/ScreenDialog").then((m) => ({ default: m.ScreenDialog })));
const MethodsDialog = lazy(() => import("./components/MethodsDialog").then((m) => ({ default: m.MethodsDialog })));
const SayDialog = lazy(() => import("./components/SayDialog").then((m) => ({ default: m.SayDialog })));
const GuideDialog = lazy(() => import("./components/GuideDialog").then((m) => ({ default: m.GuideDialog })));

type DialogName = "new" | "settings" | "agents" | "shortcuts" | "guide" | "say";

const SHORTCUTS: [string[], string][] = [
  [[MOD, "K"], "Find a session, an action, a setting or anything that was said"],
  [[MOD, "M"], "Open the main session"],
  [[MOD, "T"], "New session in the folder you used last"],
  [[MOD, "N"], "New session, choosing folder and agent"],
  [[MOD, "1"], "Switch to a session by its place in the list, 1 to 9"],
  [[MOD, "B"], "Show or hide the session list"],
  [[MOD, "I"], "Show or hide the details panel"],
  [[MOD, "O"], "Open or close the Studio, to look at what a session makes"],
  [[MOD, ","], "Settings"],
  [["Enter"], `Send, or ${shortcut("Enter")} if you changed it in Settings`],
  [["/"], "Commands and skills, at the start of a message"],
  [["Esc"], "Close a dialog or menu"],
  [[MOD, "/"], "Show these shortcuts"],
];

/** Puts the theme and its colours on the page. Returns both as one word, for what has to redraw. */
function useTheme(pref: string | undefined, palette: string | undefined): string {
  const [sys, setSys] = useState(() => (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const f = () => setSys(mq.matches ? "light" : "dark");
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  const theme = !pref || pref === "system" ? sys : pref;
  const colours = paletteOf(palette).value;
  // Before any other effect: a terminal reads its colours off the page when these change.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.palette = colours;
  }, [theme, colours]);
  return `${theme} ${colours}`;
}

/** Something that went wrong, in the corner until you close it. */
function Notice({ children, onRetry, onClose }: { children: ReactNode; onRetry?: () => void; onClose: () => void }) {
  return (
    <div role="alert" className="max-w-[420px] rounded-md border border-err/40 bg-panel px-3 py-2 text-[13px] text-err-ink shadow-lg">
      {children}
      {onRetry && (
        <button type="button" className="ml-3 text-text hover:underline" onClick={onRetry}>
          Try again
        </button>
      )}
      <button type="button" className="ml-3 text-muted hover:text-text" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

export default function App() {
  const ready = useApp((s) => s.ready);
  const tasks = useApp((s) => s.tasks);
  const selected = useApp((s) => s.selected);
  const pref = useApp((s) => s.settings?.theme);
  const palette = useApp((s) => s.settings?.palette);
  const screenOpen = useApp((s) => s.screen.open);
  const methodsAt = useApp((s) => s.methods);
  const theme = useTheme(pref, palette);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [finding, setFinding] = useState(false);
  const [goto, setGoto] = useState<{ section?: SectionId; find?: { label: string } }>({});
  const openSettings = (section?: SectionId, label?: string) => {
    setGoto({ section, find: label ? { label } : undefined });
    setDialog("settings");
  };
  const statuses = useApp((s) => s.agents);
  const checking = useApp((s) => s.checkingAgents);
  const [bootError, setBootError] = useState<string | null>(null);
  const signIn = useApp((s) => s.signIn);
  const [quickError, setQuickError] = useState<string | null>(null);

  // "Sign in again" anywhere opens the Agents dialog on Claude's sign-in.
  useEffect(() => {
    if (signIn) setDialog("agents");
  }, [signIn]);

  useEffect(() => {
    boot()
      .then(startVoiceCommands)
      .catch((e) => setBootError(String(e)));
    // A damaged settings or session file was set aside on start: say so once.
    api
      .appInfo()
      .then((i) => i.recovered?.length && setQuickError(i.recovered.join(" ")))
      .catch(() => {});
  }, []);

  const order = useMemo(
    () => Object.values(tasks).filter((t) => !t.archived).sort((a, b) => a.createdAt - b.createdAt).map((t) => t.id),
    [tasks],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !hasMod(e)) return;
      if (e.key.toLowerCase() === "k" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        // A yes card comes first.
        if (!askingYes()) setFinding(true);
        return;
      }
      // What you're looking at in front comes first: the others act on what's behind it.
      if (dialog === "settings" || finding || methodsAt) return;
      if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        void quickSession();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        void openMain();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setDialog("new");
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleRail();
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        toggleContext();
      } else if (e.key.toLowerCase() === "o" && !e.shiftKey) {
        // Never the webview's own "open a file".
        e.preventDefault();
        if (getState().studio.open) closeStudio();
        else openStudio();
      } else if (e.key === ",") {
        e.preventDefault();
        openSettings();
      } else if (e.key === "/") {
        e.preventDefault();
        setDialog((d) => (d === "shortcuts" ? null : "shortcuts"));
      } else if (/^[1-9]$/.test(e.key)) {
        const id = order[Number(e.key) - 1];
        if (id) {
          e.preventDefault();
          selectTask(id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, dialog, finding, methodsAt]);

  /** Like a new terminal tab: a Claude chat in the last folder, no questions. */
  async function quickSession() {
    const st = getState();
    const recent = Object.values(st.tasks)
      .filter((t) => !t.archived && t.role !== "main" && t.backend.kind === (st.settings?.defaultBackend.kind ?? "native"))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!recent || !st.settings) {
      setDialog("new");
      return;
    }
    setQuickError(null);
    const agent = st.settings.localOnly ? "local" : "claude";
    try {
      const t = await api.createTask({
        name: "",
        cwd: homeOf(recent, st.runs),
        agent,
        mode: "chat",
        backend: recent.backend,
        model: st.settings.agents[agent]?.defaultModel ?? null,
        level: st.settings.defaultLevel,
      });
      await selectTask(t.id);
    } catch (e) {
      setQuickError(String(e));
    }
  }

  async function openMain() {
    try {
      const t = await api.openMainSession();
      await selectTask(t.id);
    } catch (e) {
      setQuickError(String(e));
    }
  }

  const task = selected ? tasks[selected] : undefined;
  const contextOpen = useApp((s) => s.contextOpen);
  const studioOpen = useApp((s) => s.studio.open);
  const railOpen = useApp((s) => s.railOpen);
  const state = useApp((s) => (selected ? s.live[selected]?.state : undefined));
  const saving = useApp((s) => s.save.status);
  const companionOn = useCompanionOn();
  // Another place picked in Settings, or undone there: the orb goes to it.
  const orbSpot = useApp((s) => s.settings?.voice.companionSpot);
  useEffect(() => {
    if (companionOn && orbSpot) void api.companionPlace(orbSpot).catch(() => {});
  }, [companionOn, orbSpot]);

  /** Close what is open over the sessions, before the Ctrl+K box goes somewhere else. */
  const clear = () => {
    studioFull(false);
    closeMethods();
    closeScreen();
  };

  // Each method by name, read again whenever the box opens: a project can have its own.
  const [methodList, setMethodList] = useState<Method[]>([]);
  useEffect(() => {
    if (finding) void api.methodsList(task?.cwd).then(setMethodList).catch(() => {});
  }, [finding]);

  const showFiles = () => openStudio({ tab: "files", file: null, snippet: null, takes: null });
  const act = (what: () => Promise<unknown>) => () => void what().catch((e) => setQuickError(String(e)));
  // What a page or dialog answers to by voice, and whether it's the one open.
  const says = (name: DialogName, ...say: string[]) => ({ say, on: dialog === name, close: () => setDialog(null) });
  const page = (p: "library" | "runs" | "learn" | "skills", ...say: string[]) => ({ say, on: methodsAt?.page === p, close: closeMethods });
  const actions = useMemo<Action[]>(() => {
    const list: (Action | false | undefined)[] = [
      task?.role !== "main" && { id: "main", label: "Open the main session", words: "coordinator", icon: <Network />, keys: shortcut("M"), say: ["main session"], run: () => void openMain() },
      { id: "quick", label: "New session in the folder you used last", words: "start create chat", icon: <Plus />, keys: shortcut("T"), run: () => void quickSession() },
      { id: "new", label: "New session, choosing folder and agent", words: "start create chat terminal claude codex gemini", icon: <Plus />, keys: shortcut("N"), run: () => setDialog("new") },
      task && task.mode === "chat" && !task.archived && state !== "stopped" && {
        id: "end", label: `End "${task.name}"`, words: "stop session this", icon: <CircleStop />, run: act(() => api.stop(task.id)),
      },
      task && task.role !== "main" && {
        id: "archive",
        label: `${task.archived ? "Restore" : "Archive"} "${task.name}"`,
        words: "hide session this unarchive",
        icon: task.archived ? <ArchiveRestore /> : <Archive />,
        run: act(() => api.archiveTask(task.id, !task.archived)),
      },
      { id: "rail", label: `${railOpen ? "Hide" : "Show"} the session list`, words: "sidebar panel left toggle", icon: <PanelLeft />, keys: shortcut("B"), say: ["session list", "sessions", "sidebar", "side list"], on: railOpen, run: () => toggleRail() },
      task && { id: "details", label: `${contextOpen && !studioOpen ? "Hide" : "Show"} the details panel`, words: "context sidebar right toggle", icon: <PanelRight />, keys: shortcut("I"), say: ["details", "details panel"], on: contextOpen && !studioOpen, run: () => toggleContext() },
      task && { id: "studio", label: studioOpen ? "Close the Studio" : "Open the Studio", words: "preview view look files made creations 3d video sound pictures data toggle", icon: <Shapes />, keys: shortcut("O"), say: ["studio"], on: studioOpen, run: () => (studioOpen ? closeStudio() : openStudio()) },
      task && { id: "creations", label: "What this session made", words: "studio files pages models video sound images tables documents creations", icon: <Files />, say: ["files", "creations"], run: showFiles },
      ...(task ? VIEWS.map((v) => ({ id: `files-${v}`, label: `Show files as ${VIEW_NAMES[v].toLowerCase()}`, words: "studio view thumbnail grid tile rows creations layout", icon: <LayoutGrid />, run: () => (setFilesLook({ view: v }), showFiles()) })) : []),
      task && { id: "files-folders", label: "Group files by folder, or stop", words: "studio creations sort view", icon: <FolderTree />, run: () => (setFilesLook({ folders: !filesLook().folders }), showFiles()) },
      task && { id: "changes", label: "Go through the code changes", words: "git diff review commit branch studio", icon: <FileDiff />, say: ["changes", "code changes"], run: () => openStudio({ tab: "changes" }) },
      task && { id: "site", label: "Show a dev server", words: "localhost site web preview browser vite next studio", icon: <Globe />, say: ["dev server"], run: () => openStudio({ tab: "site" }) },
      task && { id: "design", label: "Show the design system", words: "colors fonts type spacing tokens theme palette contrast components css tailwind design.md studio", icon: <Palette />, say: ["design system"], run: () => openStudio({ tab: "design" }) },
      ...(task ? RECIPES.filter((r) => r.ask).map((r) => ({
        id: `make-${r.id}`,
        label: r.ask!,
        words: `new studio workflow ${r.words}`,
        icon: <WandSparkles />,
        run: act(async () => (await import("./comfy/make")).startRecipe(task.id, r.id)),
      })) : []),
      !isMac && {
        id: "companion",
        label: companionOn ? "Turn the companion off" : "Turn the companion on",
        words: "orb float hands-free voice listen",
        icon: <Orbit />,
        say: ["companion", "companion mode", "orb"],
        on: companionOn,
        run: act(async () => (companionOn ? stopCompanion() : startCompanion())),
      },
      companionOn && {
        id: "orb-spot",
        label: "Start the orb where it is now",
        words: "companion position place default keep pin corner screen",
        icon: <Pin />,
        does: ["start here", "start here from now on", "start here next time", "always start here", "stay here", "keep this spot", "remember this spot"],
        done: KEPT,
        anywhere: true,
        run: act(keepSpot),
      },
      { id: "methods", label: "Methods", words: "workflow agentic process spec plan test loop critics takes stages practice graph branch parallel side by side join harness cost limit", icon: <Route />, ...page("library", "methods"), run: () => openMethods() },
      { id: "runs", label: "Method runs", words: "workflow progress stages waiting", icon: <Route />, ...page("runs", "method runs", "runs"), run: () => openMethods({ page: "runs" }) },
      { id: "learn", label: "Learn how to work with agents", words: "methods practices agentic context brief guide help", icon: <Route />, ...page("learn", "learn page", "learning page"), run: () => openMethods({ page: "learn" }) },
      { id: "skills", label: "Skills", words: "reuse repeat slash command claude teach kept habit draft", icon: <Route />, ...page("skills", "skills", "skills page"), run: () => openMethods({ page: "skills" }) },
      { id: "screen", label: "Screen reading", words: "look windows buttons accessibility routines", icon: <ScanEye />, say: ["screen reading"], on: screenOpen, close: closeScreen, run: () => openScreen() },
      { id: "agents", label: "Agents and sign-in", words: "login account claude codex gemini model", icon: <Blocks />, ...says("agents", "agents", "agents page", "sign in"), run: () => setDialog("agents") },
      { id: "settings", label: "Settings", words: "preferences options", icon: <Settings2 />, keys: shortcut(","), ...says("settings", "settings", "preferences", "options"), run: () => openSettings() },
      { id: "guide", label: "Guide", words: "help docs manual how", icon: <BookOpen />, ...says("guide", "guide", "help", "manual"), run: () => setDialog("guide") },
      { id: "say", label: "What can I say?", words: "voice commands speak talk phrases help", icon: <Mic />, ...says("say", WHAT), run: () => setDialog("say") },
      { id: "shortcuts", label: "Keyboard shortcuts", words: "keys help", icon: <Keyboard />, keys: shortcut("/"), ...says("shortcuts", "keyboard shortcuts", "shortcuts"), run: () => setDialog("shortcuts") },
      ...methodList.map((m) => ({
        id: `method-${m.id}`,
        label: `Method: ${m.name}`,
        words: `workflow start use ${m.goodFor.join(" ")}`,
        icon: <Route />,
        run: () => openMethods({ page: "library", id: m.id }),
      })),
    ];
    return list.filter((a): a is Action => !!a);
  }, [task, state, railOpen, contextOpen, studioOpen, companionOn, methodList, dialog, methodsAt, screenOpen]);

  // The same list by voice, with what has no button of its own.
  const spoken = useRef<() => Spoken[]>(() => []);
  spoken.current = () => {
    const open = dialog || methodsAt || screenOpen || finding || studioOpen;
    const shut = () => (finding ? setFinding(false) : dialog ? setDialog(null) : screenOpen ? closeScreen() : methodsAt ? closeMethods() : closeStudio());
    return [
      ...nudge(),
      ...actions,
      { label: "Search", say: ["search", "search box"], on: finding, run: () => setFinding(true), close: () => setFinding(false) },
      ...SECTIONS.map((x) => ({ label: x.title, say: [`${x.title.toLowerCase()} settings`], run: () => (clear(), openSettings(x.id)) })),
      ...(open ? [{ label: "Close", say: ["this", "that", "it"], on: true, run: shut }] : []),
    ];
  };
  useEffect(() => offerActions(() => spoken.current()), []);

  if (bootError) return <p className="p-6 text-err-ink">{APP} couldn't start: {bootError}</p>;
  if (!ready) return null;

  return (
    <div className="relative h-full flex">
      <Rail
        onNew={() => setDialog("new")}
        onSettings={openSettings}
        onAgents={() => setDialog("agents")}
        onShortcuts={() => setDialog("shortcuts")}
        onGuide={() => setDialog("guide")}
        onMain={openMain}
        onFind={() => setFinding(true)}
      />
      {task ? (
        <div className="relative flex flex-1 min-w-0">
          <TaskView key={task.id} task={task} themeKey={theme} />
          {studioOpen ? (
            <Suspense fallback={null}>
              <Studio key={theme} task={task} />
            </Suspense>
          ) : (
            contextOpen && <ContextPanel task={task} />
          )}
        </div>
      ) : (
        <main className="flex-1 grid place-items-center px-8">
          <div className="max-w-[520px] w-full">
            <h1 className="text-[22px] font-semibold tracking-tight mb-2">Start with the main session</h1>
            <p className="text-muted mb-6">
              Tell the main session what you're working on. It opens a session per piece of work, each in its own folder on
              your own login, and keeps track of them. Anything that wants your approval shows up under Needs you.
            </p>
            <div className="grid grid-cols-4 gap-2 mb-6">
              {AGENTS.map((a) => {
                const st = statuses[a];
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => (st?.state === "rejected" ? requestSignIn(a) : setDialog("agents"))}
                    className="text-left rounded-lg border border-line bg-panel px-3 py-3 hover:border-muted transition-colors"
                  >
                    <AgentMark agent={a} size={34} off={st?.state === "missing"} />
                    <span className="block font-medium mt-2.5 leading-tight">{AGENT_INFO[a].label}</span>
                    <span
                      className={`block text-[12px] truncate ${
                        st?.state === "signed_in"
                          ? "text-run"
                          : st?.state === "missing" || st?.state === "rejected"
                            ? "text-err-ink"
                            : "text-muted"
                      }`}
                    >
                      {statusLine(st, checking)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-3">
              <Button tone="primary" onClick={openMain}>
                <Network />
                Open the main session
              </Button>
              <Button tone="plain" onClick={() => setDialog("new")}>
                <Plus />
                New session
              </Button>
              <Button tone="quiet" onClick={() => setDialog("shortcuts")}>
                <Keyboard />
                Shortcuts
              </Button>
            </div>
          </div>
        </main>
      )}
      <CommandPill onSettings={() => openSettings("commands")} />
      <Suspense fallback={null}>
        {dialog === "new" && <NewTask onClose={() => setDialog(null)} onAgents={() => setDialog("agents")} />}
        {dialog === "settings" && <SettingsDialog {...goto} onClose={() => setDialog(null)} onAgents={() => setDialog("agents")} onMain={openMain} />}
        {dialog === "agents" && (
          <AgentsDialog
            onClose={() => {
              setDialog(null);
              requestSignIn(null);
            }}
            themeKey={theme}
            focus={signIn ?? undefined}
            signIn={signIn ?? undefined}
          />
        )}
        {dialog === "guide" && <GuideDialog onClose={() => setDialog(null)} />}
        {dialog === "say" && <SayDialog onClose={() => setDialog(null)} />}
        {screenOpen && <ScreenDialog />}
        {methodsAt && <MethodsDialog at={methodsAt} />}
      </Suspense>
      {finding && (
        <FindBox
          actions={actions}
          onSetting={(at, label) => {
            clear();
            openSettings(at, label);
          }}
          onLeave={() => {
            clear();
            setDialog(null);
          }}
          onClose={() => setFinding(false)}
        />
      )}
      {/* After the dialogs, so a yes the screen is waiting for is never under one. */}
      <ScreenAsk />
      <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
        {quickError && <Notice onClose={() => setQuickError(null)}>{quickError}</Notice>}
        {saving.phase === "failed" && dialog !== "settings" && (
          <Notice onClose={freshSettings} onRetry={() => void retrySettings()}>
            A setting couldn't be saved, so it's back to how it was: {saving.error}
          </Notice>
        )}
      </div>
      {dialog === "shortcuts" && (
        <Dialog title="Keyboard shortcuts" icon={<Keyboard />} onClose={() => setDialog(null)}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2.5 items-center">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={what} className="contents">
                <dt className="flex gap-1">
                  {keys.map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </dt>
                <dd className="text-[13px]">{what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </div>
  );
}

// For debugging in the webview console.
(window as any).__agentState = getState;
