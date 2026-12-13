import { useSyncExternalStore } from "react";
import {
  api,
  on,
  type Agent,
  type AgentStatus,
  type Backend,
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
  claudeLogin: { check: null, checking: false },
  commands: {},
  signIn: null,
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
    on<{ taskId: string; text: string }>("task-delta", ({ taskId, text }) =>
      set((s) => ({ streaming: { ...s.streaming, [taskId]: (s.streaming[taskId] ?? "") + text } })),
    ),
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
  const first = tasks.find((t) => !t.archived);
  if (first) await selectTask(first.id);
  void refreshAgents();
}
