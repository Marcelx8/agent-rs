import { useEffect, useState } from "react";
import { Blocks, ChevronDown, KeyRound, LogIn, LogOut, RefreshCw, ShieldCheck, SquareTerminal, TriangleAlert, X } from "lucide-react";
import { AGENTS, api, on, type Agent, type AgentConfig, type Backend, type Settings } from "../api";
import { AGENT_INFO, shortVersion, statusLine } from "../agents";
import { checkClaudeLogin, refreshAgents, setSettings, useApp } from "../state";
import { ago } from "../format";
import { useXterm } from "../useXterm";
import { AgentMark } from "./AgentMark";
import { ModelPicker } from "./ModelPicker";
import { Button, Dialog, Field, IconButton, inputClass, Pill } from "./ui";

const INSTALL: Record<Agent, string> = {
  claude: "npm install -g @anthropic-ai/claude-code",
  codex: "npm install -g @openai/codex",
  gemini: "npm install -g @google/gemini-cli",
};

/** Sign in to each agent, see who it's signed in as, and set its defaults. */
export function AgentsDialog({
  onClose,
  themeKey,
  focus,
  signIn,
}: {
  onClose: () => void;
  themeKey: string;
  focus?: Agent;
  /** Start this agent's sign-in straight away. */
  signIn?: Agent;
}) {
  const settings = useApp((s) => s.settings);
  const statuses = useApp((s) => s.agents);
  const checking = useApp((s) => s.checkingAgents);
  const [backend, setBackend] = useState<Backend>(settings?.defaultBackend ?? { kind: "native" });
  const [wsl, setWsl] = useState(false);
  const [draft, setDraft] = useState<Settings | null>(settings);
  const [open, setOpen] = useState<Agent | null>(focus ?? null);
  const [login, setLogin] = useState<{ agent: Agent; deviceCode: boolean } | null>(
    signIn ? { agent: signIn, deviceCode: false } : null,
  );
  const claudeLogin = useApp((s) => s.claudeLogin);
  const [tokenVars, setTokenVars] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => {});
    api.claudeLoginInfo().then((i) => setTokenVars(i.tokenVars)).catch(() => {});
  }, []);
  useEffect(() => {
    void refreshAgents(backend);
  }, [backend]);

  if (!draft || !settings) return null;
  const dirty =
    JSON.stringify(draft.agents) !== JSON.stringify(settings.agents) ||
    draft.useLoginOnly !== settings.useLoginOnly ||
    draft.checkLoginOnStart !== settings.checkLoginOnStart;

  const setAgent = (a: Agent, patch: Partial<AgentConfig>) =>
    setDraft({ ...draft, agents: { ...draft.agents, [a]: { ...draft.agents[a], ...patch } } });

  const save = async () => {
    await api.saveSettings(draft);
    setSettings(draft);
    await refreshAgents(backend);
  };

  const signOut = async (a: Agent) => {
    setError(null);
    try {
      await api.signOut(a, backend);
    } catch (e) {
      setError(String(e));
    }
    await refreshAgents(backend);
  };

  return (
    <Dialog
      title="Agents"
      icon={<Blocks />}
      wide
      onClose={onClose}
      footer={
        dirty ? (
          <>
            <Button tone="quiet" onClick={() => setDraft(settings)}>
              Discard changes
            </Button>
            <Button tone="primary" onClick={save}>
              Save changes
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex items-center gap-3">
        <p className="flex-1 text-muted text-[13px]">
          Each agent runs on its own login. agent-rs starts the CLI's own sign-in and never sees a password or key.
        </p>
        {wsl && (
          <div className="flex rounded-md border border-line p-0.5 text-[13px]" role="group" aria-label="Where to check">
            {(["native", "wsl"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={backend.kind === k}
                onClick={() => setBackend(k === "wsl" ? { kind: "wsl", distro: null } : { kind: "native" })}
                className={`px-2.5 h-6 rounded ${backend.kind === k ? "bg-raised text-text" : "text-muted hover:text-text"}`}
              >
                {k === "wsl" ? "WSL" : "Windows"}
              </button>
            ))}
          </div>
        )}
        <IconButton label="Check again" onClick={() => refreshAgents(backend)} disabled={checking}>
          <RefreshCw className={checking ? "animate-spin" : ""} />
        </IconButton>
      </div>

      <ul className="rounded-lg border border-line divide-y divide-line overflow-hidden">
        {AGENTS.map((a) => {
          const s = statuses[a];
          const info = AGENT_INFO[a];
          const expanded = open === a;
          const cfg = draft.agents[a] ?? {};
          return (
            <li key={a} className="bg-base/40">
              <div className="flex items-center gap-3 px-4 py-3">
                <AgentMark agent={a} size={34} off={s?.state === "missing"} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{info.label}</span>
                    <span className="text-[12px] text-muted">{info.maker}</span>
                  </div>
                  <p className="text-[12.5px] text-muted truncate">
                    {s?.state === "missing"
                      ? s.detail ?? "Not found on PATH"
                      : s
                        ? [s.state === "signed_in" ? s.account : null, s.version ? `Version ${shortVersion(s.version)}` : null]
                            .filter(Boolean)
                            .join(", ") || info.account
                        : statusLine(s, checking)}
                  </p>
                </div>
                <StatePill state={s?.state} checking={checking && !s} />
                {s?.state === "signed_in" && a !== "gemini" && (
                  <Button small tone="quiet" onClick={() => signOut(a)}>
                    <LogOut />
                    Sign out
                  </Button>
                )}
                {s && s.state !== "missing" && (
                  <Button
                    small
                    tone={s.state === "signed_in" ? "plain" : "primary"}
                    onClick={() => setLogin({ agent: a, deviceCode: false })}
                  >
                    {s.state === "rejected" ? <KeyRound /> : <LogIn />}
                    {s.state === "signed_in" ? "Switch account" : s.state === "rejected" ? "Sign in again" : "Sign in"}
                  </Button>
                )}
                <IconButton label={expanded ? "Hide settings" : "Settings"} onClick={() => setOpen(expanded ? null : a)}>
                  <ChevronDown className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
                </IconButton>
              </div>
              {s?.state === "missing" && (
                <div className="px-4 pb-3 -mt-1 pl-[62px] text-[12.5px] text-muted">
                  Install it, then check again: <code className="font-mono text-text select-all">{INSTALL[a]}</code>
                </div>
              )}
              {a === "claude" && s && s.state !== "missing" && (
                <ClaudeLoginLine
                  source={s.source ?? null}
                  check={claudeLogin.check}
                  checking={claudeLogin.checking}
                  tokenVars={draft.useLoginOnly ? [] : tokenVars}
                />
              )}
              {expanded && (
                <div className="grid grid-cols-2 gap-3 px-4 pb-4 pl-[62px]">
                  <Field label="Default model for new tasks">
                    <ModelPicker
                      agent={a}
                      backend={backend}
                      value={cfg.defaultModel ?? ""}
                      onChange={(v) => setAgent(a, { defaultModel: v || null })}
                    />
                  </Field>
                  {backend.kind === "wsl" ? (
                    <Field label="Command inside WSL" hint="Runs in a login shell. Give a full path if it lives under nvm.">
                      <input
                        className={inputClass}
                        value={cfg.wslCommand ?? ""}
                        onChange={(e) => setAgent(a, { wslCommand: e.target.value || null })}
                        placeholder={a}
                      />
                    </Field>
                  ) : (
                    <Field label="Program on this machine" hint="Leave empty to find it on PATH.">
                      <input
                        className={inputClass}
                        value={cfg.nativeProgram ?? ""}
                        onChange={(e) => setAgent(a, { nativeProgram: e.target.value || null })}
                        placeholder={a}
                      />
                    </Field>
                  )}
                  {a === "claude" && (
                    <div className="col-span-2 space-y-2 pt-1">
                      <Check
                        checked={draft.useLoginOnly}
                        onChange={(v) => setDraft({ ...draft, useLoginOnly: v })}
                        label="Always use my /login"
                        hint={
                          tokenVars.length
                            ? `Ignores ${tokenVars.join(" and ")} from the app's environment, so sessions use the account you signed in with here.`
                            : "Ignores CLAUDE_CODE_OAUTH_TOKEN and ANTHROPIC_API_KEY if they're ever set, so sessions use the account you signed in with here."
                        }
                      />
                      <Check
                        checked={draft.checkLoginOnStart}
                        onChange={(v) => setDraft({ ...draft, checkLoginOnStart: v })}
                        label="Check the login when agent-rs starts"
                        hint="Sends one tiny request with Haiku, so an expired login shows up before your first task."
                      />
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {error && <p className="text-err text-[13px]">{error}</p>}

      {login && (
        <LoginTerminal
          key={`${login.agent}-${backend.kind}-${login.deviceCode}`}
          agent={login.agent}
          backend={backend}
          deviceCode={login.deviceCode}
          themeKey={themeKey}
          onDeviceCode={() => setLogin({ agent: login.agent, deviceCode: true })}
          onDone={() => {
            setLogin(null);
            void refreshAgents(backend);
          }}
        />
      )}
    </Dialog>
  );
}

function Check({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex gap-2.5 items-start cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-[3px] size-3.5 accent-[var(--c-accent)]"
      />
      <span>
        <span className="block text-[13px]">{label}</span>
        <span className="block text-[12px] text-muted">{hint}</span>
      </span>
    </label>
  );
}

/** Where Claude's credentials come from, and whether Claude accepted them. */
function ClaudeLoginLine({
  source,
  check,
  checking,
  tokenVars,
}: {
  source: string | null;
  check: { ok: boolean; at: number; message: string | null } | null;
  checking: boolean;
  tokenVars: string[];
}) {
  return (
    <div className="px-4 pb-3 -mt-1 pl-[62px] space-y-1 text-[12.5px]">
      {source && <p className="text-muted">Uses {source.charAt(0).toLowerCase() + source.slice(1)}.</p>}
      <div className="flex items-center gap-2">
        {checking ? (
          <span className="text-muted flex items-center gap-1.5">
            <RefreshCw className="size-3.5 animate-spin" />
            Checking with Claude
          </span>
        ) : check ? (
          check.ok ? (
            <span className="text-run flex items-center gap-1.5">
              <ShieldCheck className="size-3.5" />
              Claude accepted the login {ago(check.at)}
            </span>
          ) : (
            <span className="text-err flex items-center gap-1.5 min-w-0">
              <TriangleAlert className="size-3.5 shrink-0" />
              <span className="truncate" title={check.message ?? undefined}>
                Claude rejected the login {ago(check.at)}
                {check.message ? `: ${check.message}` : ""}
              </span>
            </span>
          )
        ) : (
          <span className="text-muted">Not used yet this run.</span>
        )}
        {!checking && (
          <button type="button" className="text-accent hover:underline shrink-0" onClick={() => void checkClaudeLogin()}>
            Check now
          </button>
        )}
      </div>
      {tokenVars.length > 0 && (
        <p className="text-wait flex items-start gap-1.5">
          <TriangleAlert className="size-3.5 shrink-0 mt-0.5" />
          {tokenVars.join(" and ")} {tokenVars.length > 1 ? "are" : "is"} set where agent-rs started, and Claude uses it
          before your /login. Turn on "Always use my /login" below to ignore it.
        </p>
      )}
    </div>
  );
}

function StatePill({ state, checking }: { state?: string; checking: boolean }) {
  if (checking || !state) return <Pill>Checking</Pill>;
  if (state === "signed_in") return <Pill tone="run">Signed in</Pill>;
  if (state === "rejected") return <Pill tone="err">Login rejected</Pill>;
  if (state === "signed_out") return <Pill tone="wait">Signed out</Pill>;
  if (state === "missing") return <Pill tone="err">Not installed</Pill>;
  return <Pill>Unknown</Pill>;
}

/** The agent's own sign-in, in a terminal inside the dialog. */
function LoginTerminal({
  agent,
  backend,
  deviceCode,
  themeKey,
  onDone,
  onDeviceCode,
}: {
  agent: Agent;
  backend: Backend;
  deviceCode: boolean;
  themeKey: string;
  onDone: () => void;
  onDeviceCode: () => void;
}) {
  const key = `login:${agent}`;
  const { host, term, replay } = useXterm(key, themeKey);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const t = term.current;
    if (!t) return;
    // A sign-in restarted under the same key (React's dev double-mount, or
    // "Use a code") must not end this one, so exits are matched by generation.
    let mine: number | null = null;
    const exited = new Set<number>();
    const finish = () => {
      setEnded(true);
      void refreshAgents(backend);
    };
    api
      .loginOpen(agent, backend, deviceCode, t.cols, t.rows)
      .then((r) => {
        if (!alive) return;
        mine = r.generation;
        replay(r);
        if (exited.has(mine)) finish();
      })
      .catch((e) => alive && setError(String(e)));
    const un = on<{ taskId: string; generation: number }>("pty-exit", (p) => {
      if (p.taskId !== key) return;
      if (mine === null) exited.add(p.generation);
      else if (p.generation === mine) finish();
    });
    return () => {
      alive = false;
      un.then((u) => u());
      // Closing the panel or the dialog ends a sign-in that's still open.
      api.ptyKill(key).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = async () => {
    if (!ended) await api.ptyKill(key).catch(() => {});
    onDone();
  };

  return (
    <section className="rounded-lg border border-line overflow-hidden" aria-label={`${AGENT_INFO[agent].label} sign-in`}>
      <div className="flex items-center gap-2.5 px-3 py-2 bg-raised border-b border-line">
        <SquareTerminal className="size-4 text-muted" />
        <AgentMark agent={agent} size={20} />
        <p className="flex-1 text-[12.5px] text-muted">{AGENT_INFO[agent].signIn}</p>
        {agent === "codex" && !deviceCode && !ended && (
          <Button small tone="quiet" onClick={onDeviceCode}>
            Use a code
          </Button>
        )}
        <Button small tone={ended ? "primary" : "quiet"} onClick={close}>
          {ended ? "Done" : <X />}
          {ended ? null : "Cancel"}
        </Button>
      </div>
      <div className="relative h-[280px] bg-base">
        <div ref={host} className="absolute inset-0" />
      </div>
      {error && <p className="text-err text-[13px] px-3 py-2">{error}</p>}
    </section>
  );
}
