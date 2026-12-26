import { useLayoutEffect, useSyncExternalStore } from "react";
import { parseReply } from "./session";
import { fileOf, nameOf, shownAt, type Shown } from "./studio";
import { createSaver, type SaveStatus } from "./settingsSaver";
import {
  api,
  on,
  type Agent,
  type AgentStatus,
  type Backend,
  type Connections,
  type Live,
  type LogEntry,
  type LoginCheck,
  type Method,
  type ModelOption,
  type ScreenLook,
  type Settings,
  type SlashCommand,
  type Task,
  type Run,
} from "./api";

interface State {
  tasks: Record<string, Task>;
  live: Record<string, Live>;
  /** Logs of tasks that were opened, keyed by task id. */
  logs: Record<string, LogEntry[]>;
  /** Text being written right now, per task. */
  streaming: Record<string, string>;
  selected: string | null;
  /** A message to scroll to, once its session is drawn. */
  jump: { taskId: string; ts: number } | null;
  settings: Settings | null;
  /** How the last change to the settings went. */
  save: { status: SaveStatus; canUndo: boolean };
  /** Why the voice command key doesn't work, when another app has it. */
  keyError: string | null;
  /** Sign-in state per agent, for the default backend. */
  agents: Partial<Record<Agent, AgentStatus>>;
  checkingAgents: boolean;
  /** Model lists, keyed "agent:backend". */
  models: Record<string, ModelOption[]>;
  /** Claude's login, from a real request this run. */
  claudeLogin: { check: LoginCheck | null; checking: boolean };
  /** Slash commands and skills per task, from Claude itself. */
  commands: Record<string, SlashCommand[]>;
  /** Open the Agents dialog straight into this agent's sign-in. */
  signIn: Agent | null;
  /** The right-hand panel with the selected session's details. */
  contextOpen: boolean;
  /** The window is too small for the details panel to sit beside the chat. */
  narrow: boolean;
  /** The left-hand list of sessions; closed, it shrinks to a strip of icons. */
  railOpen: boolean;
  connections: Connections | null;
  checkingConnections: boolean;
  /** The Studio beside the chat, and what each session last had open in it. */
  studio: { open: boolean; full: boolean; at: Record<string, StudioAt> };
  /** What happened across all sessions, newest last. */
  /** Methods at work, and the ones that finished. */
  runs: Record<string, Run>;
  /** The Methods window: which page is open, or null. */
  methods: MethodsAt | null;
  /** The window that makes things in 3D, or null. */
  build: BuildAt | null;
  feed: FeedItem[];
  /** The screen-reading panel: open, with the latest look if there is one. */
  screen: { open: boolean; look: ScreenLook | null };
  /** When the activity list was last opened. */
  feedSeen: number;
  ready: boolean;
}

export interface BuildAt {
  taskId: string;
  /** A drawing to work from. */
  picture?: { url: string; name: string };
  /** Opens on a new builder with this in it. */
  own?: { name: string; makes: "character" | "scene"; start: string };
}

export type MethodsAt =
  | { page: "library" | "learn" | "runs" | "skills"; id?: string }
  /** One that isn't saved, ready to start: `from` is the session whose message it came from. */
  | { page: "try"; id?: undefined; method: Method; idea: string; folder: string; from: string };

export type FeedKind = "started" | "finished" | "needs_you" | "error" | "ended" | "new";
export interface FeedItem {
  ts: number;
  taskId: string;
  kind: FeedKind;
  text: string;
}

/** A file on disk: in a session's folder, or one you picked (no session, its path is a number). */
export interface StudioFile {
  taskId: string | null;
  path: string;
  name: string;
}
/** Something from a reply that has no file: a mock, a diagram, a chart or a table. */
export interface Snippet {
  title: string;
  html?: string;
  mermaid?: string;
  chart?: string;
  markdown?: string;
}
export type StudioTab = "files" | "changes" | "site" | "design";
/** Something asked of the Design tab from outside it: by a reply, a voice command or the main session. */
export interface DesignAsk {
  /** The session whose folder it's about. */
  taskId: string;
  path?: string;
  /** A page to fill in. The user presses Read. */
  address?: string;
  theme?: string;
  change?: { name: string; value: string }[];
  then?: "undo" | "redo" | "keep";
}
export interface StudioAt {
  tab: StudioTab;
  /** The button pressed above the list of files, "Pictures" for one. Kept while a file is open. */
  filter?: string | null;
  file?: StudioFile | null;
  snippet?: Snippet | null;
  /** The page of a dev server you're on. */
  site?: string;
  design?: DesignAsk | null;
  /** The session whose design system is open, when it isn't this one: the main session can show any. */
  designOf?: string;
  /** A few versions of one thing, side by side. */
  takes?: { title: string; files: StudioFile[] } | null;
}

/** Under this width the details panel would squeeze the chat. */
const small = window.matchMedia("(max-width: 1080px)");

let state: State = {
  tasks: {},
  live: {},
  logs: {},
  streaming: {},
  selected: null,
  jump: null,
  settings: null,
  save: { status: { phase: "idle" }, canUndo: false },
  keyError: null,
  agents: {},
  checkingAgents: false,
  models: {},
  claudeLogin: { check: null, checking: false },
  commands: {},
  signIn: null,
  contextOpen: !small.matches && localStorage.getItem("agentrs.context") !== "closed",
  narrow: small.matches,
  railOpen: localStorage.getItem("agentrs.rail") !== "closed",
  connections: null,
  checkingConnections: false,
  studio: { open: false, full: false, at: {} },
  screen: { open: false, look: null },
  runs: {},
  methods: null,
  build: null,
  feed: loadFeed(),
  feedSeen: Number(localStorage.getItem("agentrs.feedSeen") ?? 0),
  ready: false,
};
const subs = new Set<() => void>();

function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  subs.forEach((f) => f());
}

export function useApp<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => pick(state),
  );
}

export const getState = () => state;

const FEED_KEEP = 200;
function loadFeed(): FeedItem[] {
  try {
    const v = JSON.parse(localStorage.getItem("agentrs.feed") ?? "[]");
    return Array.isArray(v) ? v.filter((f: FeedItem) => f?.kind !== "started").slice(-FEED_KEEP) : [];
  } catch {
    return [];
  }
}
let feedSave: number | undefined;
function saveFeedSoon() {
  clearTimeout(feedSave);
  feedSave = window.setTimeout(() => localStorage.setItem("agentrs.feed", JSON.stringify(state.feed)), 1500);
}
function pushFeed(item: FeedItem) {
  set((s) => ({ feed: [...s.feed.slice(-(FEED_KEEP - 1)), item] }));
  saveFeedSoon();
}
export function markFeedSeen() {
  const now = Date.now();
  localStorage.setItem("agentrs.feedSeen", String(now));
  set({ feedSeen: now });
}
export function clearFeed() {
  localStorage.removeItem("agentrs.feed");
  set({ feed: [] });
}

const BUSY_STATES = ["running", "waiting", "starting"];
/** Turn a change of a session's state into a line for the activity list. */
function feedFor(prev: Live | undefined, l: Live, task: Task | undefined): FeedItem | null {
  if (!task) return null;
  const was = prev?.state ?? "idle";
  const ts = l.since || Date.now();
  const base = { ts, taskId: l.taskId };
  // A turn starting is shown live on the session's row; the feed keeps what you'd come back for.
  if (l.state === "waiting" && was !== "waiting") {
    const a = l.pending[0];
    return { ...base, kind: "needs_you", text: a ? `Wants to use ${a.toolName}` : "Waiting on you" };
  }
  if (!BUSY_STATES.includes(was)) return null;
  // Opening a saved conversation goes starting -> idle without a turn.
  if (l.state === "idle" && was === "starting") return null;
  if (l.state === "idle") {
    const said = (task.lastResult ?? "").replace(/<\/?[a-z][\w-]*[^>]*>/gi, " ").replace(/\s+/g, " ").trim();
    return { ...base, kind: "finished", text: said ? `Replied: ${said.slice(0, 120)}` : "Finished its turn" };
  }
  if (l.state === "error") return { ...base, kind: "error", text: l.error ?? "Stopped with an error" };
  if (l.state === "stopped") return { ...base, kind: "ended", text: "Ended" };
  return null;
}

/** When this run of the app started, to tell a saved conversation from one started now. */
export const BOOTED_AT = Date.now();

/** Entries that arrive while a session's history is still being read. */
const arriving = new Map<string, LogEntry[]>();
/** Most entries kept in memory per session; older ones stay on disk. */
const KEEP = 5000;

export async function selectTask(id: string | null) {
  set({ selected: id });
  // Reopen on the same session next time.
  if (id) localStorage.setItem("agentrs.selected", id);
  if (id && !state.logs[id] && !arriving.has(id)) {
    arriving.set(id, []);
    const t0 = performance.now();
    let entries: LogEntry[];
    try {
      entries = await api.history(id);
    } catch (e) {
      arriving.delete(id);
      throw e;
    }
    // Whatever came in meanwhile is newer than the read, unless the read
    // already caught it (entries are saved before they're sent).
    const late = arriving.get(id) ?? [];
    arriving.delete(id);
    const lastTs = entries.length ? entries[entries.length - 1].ts : 0;
    const seen = new Set(entries.filter((e) => e.ts === lastTs).map((e) => JSON.stringify(e)));
    const extra = late.filter((e) => e.ts > lastTs || (e.ts === lastTs && !seen.has(JSON.stringify(e))));
    if (extra.length) entries = [...entries, ...extra];
    const loaded = performance.now();
    set((s) => ({ logs: { ...s.logs, [id]: entries } }));
    afterPaint(() =>
      api.perfMark(
        "opened a session",
        `${entries.length} entries, read ${Math.round(loaded - t0)} ms, drawn ${Math.round(performance.now() - loaded)} ms`,
      ),
    );
  }
}

/** Open a session at something that was said in it. */
export async function openAt(taskId: string, ts: number) {
  set({ jump: { taskId, ts } });
  await selectTask(taskId);
}

/** The message is on screen (or isn't there any more). */
export function jumped() {
  set({ jump: null });
}

/** Run once the browser has painted what was just rendered. */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

export function setSettings(settings: Settings) {
  set({ settings });
}

const saver = createSaver<Settings>({
  read: () => state.settings!,
  show: setSettings,
  write: api.saveSettings,
  onStatus: (status, canUndo) => set({ save: { status, canUndo } }),
  onSaved: (before, now) => {
    if (!now.voice.commands) set({ keyError: null });
    // The voice command key may be taken by another app: ask, so it can say so.
    else if (before.voice.hotkey !== now.voice.hotkey || !before.voice.commands || state.keyError)
      api.setVoiceHotkey().then(
        () => set({ keyError: null }),
        (e) => set({ keyError: String(e) }),
      );
  },
});

/** Change some settings: they show at once and are saved a moment later. */
export const changeSettings = saver.change;
/** Save what is waiting now. False when it couldn't be saved. */
/** True while a slider is dragged: the drag is saved once, when it ends. */
export const holdSettings = saver.hold;
export const flushSettings = saver.flush;
export const undoSettings = saver.undo;
export const retrySettings = saver.retry;
export const freshSettings = saver.fresh;

const backendKey = (b: Backend) => (b.kind === "wsl" ? `wsl:${b.distro ?? ""}` : "native");

/** Check every agent's install and sign-in on a backend. */
export async function refreshAgents(backend?: Backend) {
  const b = backend ?? state.settings?.defaultBackend ?? { kind: "native" };
  set({ checkingAgents: true });
  try {
    const list = await api.agentStatuses(b);
    set({ agents: Object.fromEntries(list.map((s) => [s.agent, s])) });
  } finally {
    set({ checkingAgents: false });
  }
}

/** The agent's models on a backend, fetched once per session. */
export async function loadModels(agent: Agent, backend: Backend): Promise<ModelOption[]> {
  const key = `${agent}:${backendKey(backend)}`;
  const have = state.models[key];
  if (have) return have;
  const list = await api.listModels(agent, backend);
  set((s) => ({ models: { ...s.models, [key]: list } }));
  return list;
}

export function toggleContext(open?: boolean) {
  // The Studio takes the panel's place while it's open.
  const next = open ?? (state.studio.open || !state.contextOpen);
  if (next && state.studio.open) closeStudio();
  // In a small window it's a quick look, not a choice to remember.
  if (!state.narrow) localStorage.setItem("agentrs.context", next ? "open" : "closed");
  set({ contextOpen: next });
}

small.addEventListener("change", () =>
  set({ narrow: small.matches, contextOpen: !small.matches && localStorage.getItem("agentrs.context") !== "closed" }),
);

/** Open the screen-reading panel, with a look to show if there is one. */
export function openMethods(at: MethodsAt = { page: "library" }) {
  set({ methods: at });
}

export function closeMethods() {
  set({ methods: null });
}

export const openBuild = (at: BuildAt) => set({ build: at });
export const closeBuild = () => set({ build: null });

export function openScreen(look?: ScreenLook) {
  set((s) => ({ screen: { open: true, look: look ?? s.screen.look } }));
}

export function closeScreen() {
  set((s) => ({ screen: { ...s.screen, open: false } }));
}

export function toggleRail(open?: boolean) {
  const next = open ?? !state.railOpen;
  localStorage.setItem("agentrs.rail", next ? "open" : "closed");
  set({ railOpen: next });
}

/** Open the Studio on something, for the session it belongs to or the one you're in. */
export function openStudio(at?: Partial<StudioAt>, opts: { full?: boolean; taskId?: string } = {}) {
  const id = opts.taskId ?? state.selected;
  if (!id) return;
  set((s) => {
    const was = s.studio.at[id] ?? { tab: "files" as const };
    // One thing at a time: a file, a snippet or a few takes.
    const next = at && ("file" in at || "snippet" in at || "takes" in at) ? { file: null, snippet: null, takes: null } : at?.design ? { designOf: at.design.taskId } : {};
    return { studio: { open: true, full: opts.full ?? s.studio.full, at: { ...s.studio.at, [id]: { ...was, ...next, ...at } } } };
  });
}
export const openFile = (file: StudioFile, opts?: { full?: boolean; taskId?: string }) => openStudio({ tab: "files", file }, opts);
/** Something a reply points at: a file of that session, or a page of a dev server. */
export function openShown(taskId: string, what: Shown, opts?: { full?: boolean; taskId?: string }) {
  if ("path" in what && isDesign(what.path)) return openStudio({ tab: "design", design: { taskId, path: what.path } }, { taskId, ...opts });
  if ("site" in what) openStudio({ tab: "site", site: what.site }, { taskId, ...opts });
  else openFile({ taskId, path: what.path, name: nameOf(what.path) }, { taskId, ...opts });
}
/** Files that say a design system rather than hold content. */
const isDesign = (path: string) => /\.(?:tokens|resolver)\.json$|(?:^|[/\\])DESIGN\.md$/i.test(path);
/** Puts what a session just made beside the chat, unless you're busy with something there. */
async function showNew(taskId: string, lines: string[]) {
  const what = lines.map(shownAt).find((x) => x);
  if (!what || !state.settings?.studioAuto || small.matches) return;
  if ("path" in what) {
    try {
      await api.studioStat(taskId, what.path);
    } catch {
      return; // it isn't there, or it's outside the folder
    }
  }
  const { open, full, at } = state.studio;
  const now = at[taskId];
  // Mid-review, or choosing between takes: the card under the reply waits.
  if (state.selected !== taskId || (open && (full || now?.takes || now?.tab === "changes"))) return;
  openShown(taskId, what);
}
/** A character or a scene a session is writing, by the call that writes it. Once it's in, the session gets a picture of it. */
const writing = new Map<string, string>();
function watchMade(taskId: string, entry: LogEntry) {
  if (entry.kind !== "assistant" && entry.kind !== "tool_result") return;
  const blocks = entry.message?.content;
  if (!Array.isArray(blocks)) return;
  for (const b of blocks as { type: string; id: string; name: string; input: unknown; tool_use_id: string; is_error?: boolean }[]) {
    const path = b.type === "tool_use" ? fileOf(b.name, b.input) : null;
    if (path && /\.(character|scene)\.json$/i.test(path)) writing.set(b.id, path);
    const wrote = b.type === "tool_result" && writing.get(b.tool_use_id);
    if (!wrote) continue;
    writing.delete(b.tool_use_id);
    if (!b.is_error) void import("./looks").then((m) => m.look(taskId, wrote));
  }
}
/** A diagram, chart, table or mock from a reply, over the whole window. */
export const openSnippet = (snippet: Snippet) => openStudio({ tab: "files", snippet }, { full: true });
export function closeStudio() {
  set((s) => ({ studio: { ...s.studio, open: false, full: false } }));
}
export function studioFull(full: boolean) {
  set((s) => ({ studio: { ...s.studio, full } }));
}

/** Check the network, providers and the local model. */
export async function refreshConnections() {
  if (state.checkingConnections) return;
  set({ checkingConnections: true });
  try {
    const connections = await api.connections();
    set({ connections });
  } catch {
    /* keep the last result */
  } finally {
    set({ checkingConnections: false });
  }
}

export function requestSignIn(agent: Agent | null) {
  set({ signIn: agent });
}

/** Commands and skills Claude offers in a task's folder. */
export async function loadCommands(taskId: string, fresh = false): Promise<SlashCommand[]> {
  const have = state.commands[taskId];
  if (have && !fresh) return have;
  const list = await api.taskCommands(taskId);
  set((s) => ({ commands: { ...s.commands, [taskId]: list } }));
  return list;
}

/** Use Claude's login once, for real. */
export async function checkClaudeLogin() {
  set((s) => ({ claudeLogin: { ...s.claudeLogin, checking: true } }));
  try {
    await api.checkClaudeLogin();
  } finally {
    set((s) => ({ claudeLogin: { ...s.claudeLogin, checking: false } }));
  }
}

export const modelsKey = (agent: Agent, backend: Backend) => `${agent}:${backendKey(backend)}`;

// Tokens arrive many times a second; draw them at most once a frame so a
// long reply doesn't re-render the chat for every token.
const pendingDeltas = new Map<string, string>();
let frame = 0;
function queueDelta(taskId: string, text: string) {
  pendingDeltas.set(taskId, (pendingDeltas.get(taskId) ?? "") + text);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const batch = new Map(pendingDeltas);
    pendingDeltas.clear();
    set((s) => {
      const streaming = { ...s.streaming };
      batch.forEach((t, id) => (streaming[id] = (streaming[id] ?? "") + t));
      return { streaming };
    });
  });
}

let booting: Promise<void> | null = null;

/** Subscribe to events and load tasks. Safe to call more than once. */
export function boot(): Promise<void> {
  booting ??= start();
  return booting;
}

/** Set when the app was started with AGENTRS_PERF, to print timings. */
let perfOn = false;
/** Render time per part since the last timing was printed (perf mode only). */
const perfTimes: Record<string, number> = {};

/** Time a component's render and commit, including its children (perf mode only). */
/* One shared clock for elapsed times, ticking only while something shows one. */
let clockNow = Date.now();
let clockTimer: number | undefined;
const clockSubs = new Set<() => void>();
function subscribeClock(cb: () => void) {
  clockSubs.add(cb);
  if (clockTimer === undefined) {
    clockNow = Date.now();
    clockTimer = window.setInterval(() => {
      clockNow = Date.now();
      clockSubs.forEach((f) => f());
    }, 1000);
  }
  return () => {
    clockSubs.delete(cb);
    if (clockSubs.size === 0 && clockTimer !== undefined) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}
const noClock = () => () => {};

/** The time now, updated every second while `on`; 0 when off. */
export function useNow(on: boolean): number {
  return useSyncExternalStore(on ? subscribeClock : noClock, () => (on ? clockNow : 0));
}

export function useRenderTimer(name: string) {
  const t0 = performance.now();
  useLayoutEffect(() => {
    if (perfOn) perfTimes[name] = (perfTimes[name] ?? 0) + performance.now() - t0;
  });
}

/** Run `fn`, adding its time to the next printed timing (perf mode only). */
export function timed<T>(name: string, fn: () => T): T {
  if (!perfOn) return fn();
  const t0 = performance.now();
  const out = fn();
  perfTimes[name] = (perfTimes[name] ?? 0) + performance.now() - t0;
  return out;
}

function takeTimes() {
  const parts = Object.entries(perfTimes).map(([k, v]) => `${k} ${Math.round(v)}`);
  for (const k of Object.keys(perfTimes)) delete perfTimes[k];
  return parts.length ? `; render ms: ${parts.join(", ")}` : "";
}

async function start() {
  perfOn = await api.perfMark("page loaded");
  await Promise.all([
    on<Task>("task-updated", (t) => {
      if (!state.tasks[t.id] && t.parent && state.ready)
        pushFeed({ ts: Date.now(), taskId: t.id, kind: "new", text: "Started by the main session" });
      set((s) => ({ tasks: { ...s.tasks, [t.id]: t } }));
    }),
    on<Run>("run-updated", (r) => set((s) => ({ runs: { ...s.runs, [r.id]: r } }))),
    on<{ id: string }>("run-deleted", ({ id }) =>
      set((s) => {
        const runs = { ...s.runs };
        delete runs[id];
        return { runs };
      }),
    ),
    on<{ taskId: string }>("task-deleted", ({ taskId }) =>
      set((s) => {
        const drop = <T,>(of: Record<string, T>) => {
          const left = { ...of };
          delete left[taskId];
          return left;
        };
        return {
          tasks: drop(s.tasks),
          live: drop(s.live),
          logs: drop(s.logs),
          streaming: drop(s.streaming),
          commands: drop(s.commands),
          selected: s.selected === taskId ? null : s.selected,
        };
      }),
    ),
    on<Live>("task-live", (l) => {
      const item = feedFor(state.live[l.taskId], l, state.tasks[l.taskId]);
      set((s) => ({ live: { ...s.live, [l.taskId]: l } }));
      if (item) pushFeed(item);
    }),
    on<{ taskId: string; entry: LogEntry }>("task-log", ({ taskId, entry }) => {
      if (perfOn && taskId === state.selected) {
        const t0 = performance.now();
        const n = state.logs[taskId]?.length ?? 0;
        afterPaint(() => api.perfMark("drew a new entry", `${Math.round(performance.now() - t0)} ms with ${n} entries${takeTimes()}`));
      }
      // A local turn just ended, well or badly: llama-server may have come or
      // gone, so bring the connections icon up to date.
      watchMade(taskId, entry);
      if (entry.kind === "assistant" && !entry.parent && !entry.error) {
        const said = ((entry.message?.content ?? []) as { type: string; text?: string }[]).filter((b) => b.type === "text").at(-1)?.text;
        const show = said ? parseReply(said).show : [];
        if (show.length) void showNew(taskId, show);
      }
      if (state.tasks[taskId]?.agent === "local" && (entry.kind === "result" || entry.tone === "err")) void refreshConnections();
      set((s) => {
        const done = entry.kind === "assistant" || entry.kind === "result" || entry.kind === "session_end";
        if (done) pendingDeltas.delete(taskId);
        const streaming = done ? { ...s.streaming, [taskId]: "" } : s.streaming;
        const log = s.logs[taskId];
        if (!log) {
          arriving.get(taskId)?.push(entry);
          return { streaming };
        }
        const next = log.length >= KEEP + 500 ? [...log.slice(-KEEP), entry] : [...log, entry];
        return { streaming, logs: { ...s.logs, [taskId]: next } };
      });
    }),
    on<{ check?: LoginCheck | null; checking?: boolean }>("claude-login", (p) =>
      set((s) => {
        const claudeLogin = {
          check: p.check !== undefined ? p.check : s.claudeLogin.check,
          checking: p.checking ?? false,
        };
        // Keep the Agents status in step with what Claude just said.
        const cur = s.agents.claude;
        const agents =
          cur && claudeLogin.check && cur.state !== "missing"
            ? {
                ...s.agents,
                claude: {
                  ...cur,
                  checked: claudeLogin.check,
                  state: claudeLogin.check.ok ? (cur.state === "rejected" ? "signed_in" : cur.state) : "rejected",
                } as AgentStatus,
              }
            : s.agents;
        return { claudeLogin, agents };
      }),
    ),
    on<{ taskId: string }>("claude-caps", ({ taskId }) => {
      void loadCommands(taskId, true);
      // The CLI's own model list replaces the built-in one.
      set((s) => {
        const models = { ...s.models };
        for (const k of Object.keys(models)) if (k.startsWith("claude:")) delete models[k];
        return { models };
      });
    }),
    // The main session's show_file.
    on<{ taskId: string; path?: string; site?: string; design?: Omit<DesignAsk, "taskId"> }>("studio-show", ({ taskId, path, site, design }) => {
      const at = state.selected ?? taskId;
      if (design) return openStudio({ tab: "design", design: { ...design, taskId } }, { taskId: at });
      openShown(taskId, site ? { site } : { path: path ?? "" }, { taskId: at });
    }),
    on<{ taskId: string; text: string }>("task-delta", ({ taskId, text }) => queueDelta(taskId, text)),
    on<{ taskId: string }>("task-delta-reset", ({ taskId }) => {
      pendingDeltas.delete(taskId);
      set((s) => ({ streaming: { ...s.streaming, [taskId]: "" } }));
    }),
  ]);
  const [tasks, live, settings, login, runs] = await Promise.all([
    api.listTasks(),
    api.liveStates(),
    api.getSettings(),
    api.claudeLoginInfo(),
    api.runsList(),
  ]);
  set({
    claudeLogin: { check: login.check, checking: login.checking },
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    live: Object.fromEntries(live.map((l) => [l.taskId, l])),
    settings,
    runs: Object.fromEntries(runs.map((r) => [r.id, r])),
    ready: true,
  });
  // Come back where you left off: the last session you had open, else the main session.
  const remembered = tasks.find((t) => t.id === localStorage.getItem("agentrs.selected") && !t.archived);
  const first = remembered ?? tasks.find((t) => t.role === "main" && !t.archived) ?? tasks.find((t) => !t.archived);
  if (first) await selectTask(first.id);
  afterPaint(() => api.perfMark("ready", `page started ${Math.round(performance.now())} ms before this`));
  void refreshAgents();
  void refreshConnections();
  // Re-check when the network comes or goes, and now and then while the
  // window is in view; nothing runs while it's hidden.
  window.addEventListener("online", () => void refreshConnections());
  window.addEventListener("offline", () => void refreshConnections());
  setInterval(() => {
    if (document.visibilityState === "visible") void refreshConnections();
  }, 90_000);
}
