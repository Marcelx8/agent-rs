import { useLayoutEffect, useSyncExternalStore } from "react";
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
  type ModelOption,
  type Settings,
  type SlashCommand,
  type Task,
} from "./api";

interface State {
  tasks: Record<string, Task>;
  live: Record<string, Live>;
  /** Logs of tasks that were opened, keyed by task id. */
  logs: Record<string, LogEntry[]>;
  /** Text being written right now, per task. */
  streaming: Record<string, string>;
  selected: string | null;
  settings: Settings | null;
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
  /** The left-hand list of sessions; closed, it shrinks to a strip of icons. */
  railOpen: boolean;
  connections: Connections | null;
  checkingConnections: boolean;
  /** A file or snippet shown in the preview window. */
  preview: Preview | null;
  ready: boolean;
}

export interface Preview {
  title: string;
  /** A file in the task's folder, read through the app. */
  taskId?: string;
  path?: string;
  /** Or the markup itself, from a code block. */
  html?: string;
  /** A diagram, chart or table from a reply, opened larger. */
  mermaid?: string;
  chart?: string;
  markdown?: string;
}

let state: State = {
  tasks: {},
  live: {},
  logs: {},
  streaming: {},
  selected: null,
  settings: null,
  agents: {},
  checkingAgents: false,
  models: {},
  claudeLogin: { check: null, checking: false },
  commands: {},
  signIn: null,
  contextOpen: localStorage.getItem("agentrs.context") !== "closed",
  railOpen: localStorage.getItem("agentrs.rail") !== "closed",
  connections: null,
  checkingConnections: false,
  preview: null,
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

/** When this run of the app started, to tell a saved conversation from one started now. */
export const BOOTED_AT = Date.now();

export async function selectTask(id: string | null) {
  set({ selected: id });
  // Reopen on the same session next time.
  if (id) localStorage.setItem("agentrs.selected", id);
  if (id && !state.logs[id]) {
    const t0 = performance.now();
    const entries = await api.history(id);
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

/** Run once the browser has painted what was just rendered. */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

export function setSettings(settings: Settings) {
  set({ settings });
}

/** Save settings and show them. */
export async function saveSettings(settings: Settings) {
  await api.saveSettings(settings);
  set({ settings });
}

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
  const next = open ?? !state.contextOpen;
  localStorage.setItem("agentrs.context", next ? "open" : "closed");
  set({ contextOpen: next });
}

export function toggleRail(open?: boolean) {
  const next = open ?? !state.railOpen;
  localStorage.setItem("agentrs.rail", next ? "open" : "closed");
  set({ railOpen: next });
}

export function showPreview(p: Preview | null) {
  set({ preview: p });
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
    on<Task>("task-updated", (t) => set((s) => ({ tasks: { ...s.tasks, [t.id]: t } }))),
    on<{ taskId: string }>("task-deleted", ({ taskId }) =>
      set((s) => {
        const tasks = { ...s.tasks };
        delete tasks[taskId];
        return { tasks, selected: s.selected === taskId ? null : s.selected };
      }),
    ),
    on<Live>("task-live", (l) => set((s) => ({ live: { ...s.live, [l.taskId]: l } }))),
    on<{ taskId: string; entry: LogEntry }>("task-log", ({ taskId, entry }) => {
      if (perfOn && taskId === state.selected) {
        const t0 = performance.now();
        const n = state.logs[taskId]?.length ?? 0;
        afterPaint(() => api.perfMark("drew a new entry", `${Math.round(performance.now() - t0)} ms with ${n} entries${takeTimes()}`));
      }
      // A local turn just ended, well or badly: llama-server may have come or
      // gone, so bring the connections icon up to date.
      if (state.tasks[taskId]?.agent === "local" && (entry.kind === "result" || entry.tone === "err")) void refreshConnections();
      set((s) => {
        const done = entry.kind === "assistant" || entry.kind === "result" || entry.kind === "session_end";
        if (done) pendingDeltas.delete(taskId);
        const streaming = done ? { ...s.streaming, [taskId]: "" } : s.streaming;
        const log = s.logs[taskId];
        return { streaming, logs: log ? { ...s.logs, [taskId]: [...log, entry] } : s.logs };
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
    on<{ taskId: string; text: string }>("task-delta", ({ taskId, text }) => queueDelta(taskId, text)),
    on<{ taskId: string }>("task-delta-reset", ({ taskId }) => {
      pendingDeltas.delete(taskId);
      set((s) => ({ streaming: { ...s.streaming, [taskId]: "" } }));
    }),
  ]);
  const [tasks, live, settings, login] = await Promise.all([
    api.listTasks(),
    api.liveStates(),
    api.getSettings(),
    api.claudeLoginInfo(),
  ]);
  set({
    claudeLogin: { check: login.check, checking: login.checking },
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    live: Object.fromEntries(live.map((l) => [l.taskId, l])),
    settings,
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
