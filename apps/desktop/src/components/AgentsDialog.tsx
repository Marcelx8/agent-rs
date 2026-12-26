import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Blocks,
  Check as CheckIcon,
  ChevronDown,
  Copy,
  Cpu,
  ExternalLink,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CLI_AGENTS, api, decodeBase64, on, type Agent, type AgentConfig, type Backend, type Settings } from "../api";
import { AGENT_INFO, shortVersion, statusLine } from "../agents";
import { checkClaudeLogin, refreshAgents, setSettings, useApp } from "../state";
import { ago } from "../format";
import { useXterm } from "../useXterm";
import { AgentMark } from "./AgentMark";
import { ModelPicker } from "./ModelPicker";
import { Button, Dialog, Field, IconButton, inputClass, Pill } from "./ui";
import { APP } from "../name";

const INSTALL: Partial<Record<Agent, string>> = {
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
    draft.checkLoginOnStart !== settings.checkLoginOnStart ||
    draft.localUrl !== settings.localUrl;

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
          Each agent runs on its own login. {APP} starts the CLI's own sign-in and never sees a password or key.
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
        {CLI_AGENTS.map((a) => {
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
                  <p className="text-[12.5px] text-muted truncate" title={s?.state === "missing" ? s.detail ?? undefined : undefined}>
                    {s?.state === "missing"
                      ? "Not found on this computer. Install it, or give its place under the arrow."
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
                <IconButton aria-expanded={expanded} label={`${info.label}: ${expanded ? "hide" : "show"} model and program`} onClick={() => setOpen(expanded ? null : a)}>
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
                        label={`Check the login when ${APP} starts`}
                        hint="Sends one tiny request with Haiku, so an expired login shows up before your first task."
                      />
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
        <LocalRow url={draft.localUrl} onUrl={(localUrl) => setDraft({ ...draft, localUrl })} />
      </ul>

      {error && <p className="text-err-ink text-[13px]">{error}</p>}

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

/** llama.cpp: nothing to sign in to, just an address that answers or doesn't. */
/** True when the address points at this computer. */
export function isLoopback(url: string) {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "::1" || /^127\./.test(h);
  } catch {
    return true; // half-typed: no warning yet
  }
}

function LocalRow({ url, onUrl }: { url: string; onUrl: (v: string) => void }) {
  const info = useApp((s) => s.connections?.local);
  const [open, setOpen] = useState(false);
  const state = info?.running ? "running" : info?.loading ? "loading" : "off";
  return (
    <li className="bg-base/40">
      <div className="flex items-center gap-3 px-4 py-3">
        <AgentMark agent="local" size={34} off={state !== "running"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">{AGENT_INFO.local.label}</span>
            <span className="text-[12px] text-muted">{AGENT_INFO.local.maker}</span>
          </div>
          <p className="text-[12.5px] text-muted truncate">
            {state === "running" ? `${info?.models[0] ?? "A model"} at ${url}` : state === "loading" ? `Loading a model at ${url}` : `Nothing answering at ${url}`}
          </p>
        </div>
        {state === "running" ? <Pill tone="run">Running</Pill> : state === "loading" ? <Pill tone="wait">Loading</Pill> : <Pill>Not running</Pill>}
        <IconButton label={open ? "Hide settings" : "Settings"} onClick={() => setOpen(!open)}>
          <ChevronDown className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </IconButton>
      </div>
      {state !== "running" && (
        <div className="px-4 pb-3 -mt-1 pl-[62px] text-[12.5px] text-muted flex items-center gap-1.5">
          <Cpu className="size-3.5 shrink-0" />
          Start it yourself, for example <code className="font-mono text-text select-all">llama-server -m model.gguf --host 127.0.0.1 --port 8080</code>
        </div>
      )}
      {open && (
        <div className="px-4 pb-4 pl-[62px]">
          <Field label="llama-server address" hint={`Where ${APP} looks for your local model.`}>
            <input className={inputClass} value={url} onChange={(e) => onUrl(e.target.value)} placeholder="http://127.0.0.1:8080" />
          </Field>
          {!isLoopback(url) && (
            <p className="mt-2 text-[12.5px] text-wait flex items-start gap-1.5">
              <TriangleAlert className="size-3.5 mt-[2px] shrink-0" />
              This address isn't on this computer. Your conversations with the local model would travel over the network unencrypted, and anyone who can reach that server can use it.
            </p>
          )}
        </div>
      )}
    </li>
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
            <span className="text-err-ink flex items-center gap-1.5 min-w-0">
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
          {tokenVars.join(" and ")} {tokenVars.length > 1 ? "are" : "is"} set where {APP} started, and Claude uses it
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

/** Pull the sign-in link and prompts out of what the login program prints. */
interface Seen {
  url: string | null;
  wantsCode: boolean;
  success: boolean;
  failure: boolean;
  text: string;
}

function scan(raw: string): Seen {
  const osc = /\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]+)(?:\x07|\x1b\\)/g;
  const links: string[] = [];
  for (const m of raw.matchAll(osc)) if (/^https:\/\//.test(m[1])) links.push(m[1]);
  const text = raw
    .replace(osc, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-_]/g, "");
  for (const m of text.matchAll(/https:\/\/[^\s"'<>]+/g)) links.push(m[0]);
  const url = links.find((l) => /oauth|auth|login|device|accounts\.google/i.test(l)) ?? links[0] ?? null;
  const wantsCode = /paste (the )?code|enter (the )?(authorization )?code|code here/i.test(text);
  const success = /login successful|logged in|successfully (logged|signed)|signed in as/i.test(text);
  const failure = /(login|sign.?in|authentication) (failed|error)|invalid code|error:/i.test(text);
  return { url, wantsCode, success, failure, text };
}

type Step = "starting" | "browser" | "done" | "failed";

/**
 * The agent's own sign-in, shown as steps: open the page, paste the code if
 * there is one, done. The raw terminal stays one click away.
 */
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
  const [seen, setSeen] = useState<Seen>({ url: null, wantsCode: false, success: false, failure: false, text: "" });
  // Gemini's sign-in is its own full-screen program, so it starts with the terminal showing.
  const [showRaw, setShowRaw] = useState(agent === "gemini");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const status = useApp((s) => s.agents[agent]?.state);
  const box = useRef<HTMLElement>(null);

  // The steps open below the list, so bring them into view.
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  useEffect(() => {
    let alive = true;
    const t = term.current;
    if (!t) return;
    let buf = "";
    const dec = new TextDecoder();
    const feed = (bytes: Uint8Array) => {
      buf = (buf + dec.decode(bytes, { stream: true })).slice(-20000);
      setSeen(scan(buf));
    };
    // A sign-in restarted under the same key (React's dev double-mount, or
    // "Use a code") must not end this one, so exits are matched by generation.
    let mine: number | null = null;
    const exited = new Set<number>();
    const finish = () => {
      setEnded(true);
      void refreshAgents(backend);
    };
    const data = on<{ taskId: string; data: string }>("pty-data", (p) => {
      if (p.taskId === key) feed(decodeBase64(p.data));
    });
    api
      .loginOpen(agent, backend, deviceCode, t.cols, t.rows)
      .then((r) => {
        if (!alive) return;
        mine = r.generation;
        replay(r);
        if (r.attached && r.replay) feed(decodeBase64(r.replay));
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
      data.then((u) => u());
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

  const sendCode = async () => {
    const c = code.trim();
    if (!c) return;
    await api.ptyWrite(key, c + "\r").catch((e) => setError(String(e)));
    setCode("");
    setSent(true);
  };

  const step: Step = ended
    ? status === "signed_in" || seen.success
      ? "done"
      : "failed"
    : seen.url || seen.wantsCode
      ? "browser"
      : "starting";
  const label = AGENT_INFO[agent].label;

  return (
    <section ref={box} className="rounded-xl border border-line overflow-hidden scroll-mb-4" aria-label={`${label} sign-in`}>
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-raised border-b border-line">
        <AgentMark agent={agent} size={22} />
        <p className="flex-1 font-medium text-[13.5px]">Signing in to {label}</p>
        {agent === "codex" && !deviceCode && !ended && (
          <Button small tone="quiet" onClick={onDeviceCode}>
            Use a code instead
          </Button>
        )}
        <Button small tone={ended ? "primary" : "quiet"} onClick={close}>
          {ended ? "Done" : <X />}
          {ended ? null : "Cancel"}
        </Button>
      </div>

      {agent !== "gemini" && (
        <ol className="px-4 py-3.5 space-y-3 text-[13px]">
          <SignStep n={1} state={step === "starting" ? "now" : "done"} title="Start the sign-in">
            {step === "starting" && <span className="text-muted">Starting {label}'s own sign-in. Your browser should open in a moment.</span>}
          </SignStep>
          <SignStep
            n={2}
            state={step === "starting" ? "later" : step === "browser" ? "now" : "done"}
            title="Approve in your browser"
          >
            {step === "browser" && (
              <div className="space-y-2.5">
                <p className="text-muted">
                  Sign in on the page that opened and approve access. If no page opened, open it from here.
                </p>
                {seen.url && (
                  <div className="flex gap-2">
                    <Button small tone="primary" onClick={() => openUrl(seen.url!).catch((e) => setError(String(e)))}>
                      <ExternalLink />
                      Open the sign-in page
                    </Button>
                    <CopyLink url={seen.url} />
                  </div>
                )}
              </div>
            )}
          </SignStep>
          {(agent === "claude" || seen.wantsCode || deviceCode) && (
            <SignStep
              n={3}
              state={step === "done" ? "done" : step === "browser" ? "now" : "later"}
              title="Paste the code, if the page shows one"
            >
              {step === "browser" && (
                <div className="space-y-1.5">
                  <p className="text-muted">
                    If the browser can't hand the login back on its own, the page shows a code. Paste it here; it goes
                    straight to {label}.
                  </p>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendCode();
                    }}
                  >
                    <input
                      className={`${inputClass} font-mono flex-1`}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="Paste the code"
                      aria-label="Sign-in code"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Button small tone="primary" type="submit" disabled={!code.trim()}>
                      Send code
                    </Button>
                  </form>
                  {sent && !seen.failure && <p className="text-muted">Code sent. Waiting for {label} to confirm.</p>}
                  {sent && seen.failure && <p className="text-err-ink">{label} didn't accept that. Check the code, or open the page again for a new one.</p>}
                </div>
              )}
            </SignStep>
          )}
          {step === "done" && (
            <li className="flex items-center gap-2 text-run font-medium pl-[30px]">
              <ShieldCheck className="size-4" />
              You're signed in. Every {label} session uses this login.
            </li>
          )}
          {step === "failed" && (
            <li className="text-err-ink pl-[30px]">
              The sign-in ended before {label} confirmed it. Open the details below to see what it said, then try again.
            </li>
          )}
        </ol>
      )}
      {agent === "gemini" && (
        <p className="px-4 py-3 text-[13px] text-muted">{AGENT_INFO[agent].signIn}</p>
      )}

      <div className="border-t border-line">
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          aria-expanded={showRaw}
          className="w-full flex items-center gap-2 px-3.5 py-2 text-[12.5px] text-muted hover:text-text"
        >
          <SquareTerminal className="size-3.5" />
          {showRaw ? "Hide" : "Show"} what {label}'s sign-in prints
          <ChevronDown className={`size-3.5 ml-auto transition-transform ${showRaw ? "rotate-180" : ""}`} />
        </button>
        <div className={`relative bg-base ${showRaw ? "h-[260px]" : "h-0 overflow-hidden"}`}>
          <div ref={host} className="absolute inset-0" />
        </div>
      </div>
      {error && <p className="text-err-ink text-[13px] px-3.5 py-2">{error}</p>}
    </section>
  );
}

function SignStep({ n, state, title, children }: { n: number; state: "done" | "now" | "later"; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={`grid place-items-center size-[20px] shrink-0 rounded-full text-[11px] font-semibold mt-px ${
          state === "done" ? "bg-run/15 text-run" : state === "now" ? "bg-accent text-base" : "bg-raised text-muted"
        }`}
      >
        {state === "done" ? <CheckIcon className="size-3" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className={state === "later" ? "text-muted" : "font-medium"}>{title}</p>
        {children && <div className="mt-1">{children}</div>}
      </div>
    </li>
  );
}

function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      small
      tone="quiet"
      onClick={() =>
        navigator.clipboard.writeText(url).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        })
      }
    >
      {done ? <CheckIcon /> : <Copy />}
      {done ? "Copied" : "Copy the link"}
    </Button>
  );
}
