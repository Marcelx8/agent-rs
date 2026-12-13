import { useSyncExternalStore } from "react";
import { api, on, type Agent, type AgentStatus, type Backend, type Live, type LogEntry, type ModelOption, type Settings, type Task } from "./api";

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
  ready: boolean;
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

export async function selectTask(id: string | null) {
  set({ selected: id });
  if (id && !state.logs[id]) {
    const entries = await api.history(id);
    set((s) => ({ logs: { ...s.logs, [id]: entries } }));
  }
}

export function setSettings(settings: Settings) {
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

export const modelsKey = (agent: Agent, backend: Backend) => `${agent}:${backendKey(backend)}`;

let booting: Promise<void> | null = null;

/** Subscribe to events and load tasks. Safe to call more than once. */
export function boot(): Promise<void> {
  booting ??= start();
  return booting;
}

async function start() {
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
    on<{ taskId: string; entry: LogEntry }>("task-log", ({ taskId, entry }) =>
      set((s) => {
        const streaming =
          entry.kind === "assistant" || entry.kind === "result" || entry.kind === "session_end"
            ? { ...s.streaming, [taskId]: "" }
            : s.streaming;
        const log = s.logs[taskId];
        return { streaming, logs: log ? { ...s.logs, [taskId]: [...log, entry] } : s.logs };
      }),
    ),
    on<{ taskId: string; text: string }>("task-delta", ({ taskId, text }) =>
      set((s) => ({ streaming: { ...s.streaming, [taskId]: (s.streaming[taskId] ?? "") + text } })),
    ),
  ]);
  const [tasks, live, settings] = await Promise.all([api.listTasks(), api.liveStates(), api.getSettings()]);
  set({
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    live: Object.fromEntries(live.map((l) => [l.taskId, l])),
    settings,
    ready: true,
  });
  const first = tasks.find((t) => !t.archived);
  if (first) await selectTask(first.id);
  void refreshAgents();
}
