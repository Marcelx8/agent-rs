import { useEffect, useRef, useState } from "react";
import { Cpu, Globe, Network, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { CLI_AGENTS, api } from "../api";
import { AGENT_INFO, statusLine } from "../agents";
import { refreshAgents, refreshConnections, setSettings, useApp } from "../state";
import { ago } from "../format";
import { AgentMark } from "./AgentMark";
import { Button, IconButton } from "./ui";

type Health = "good" | "partial" | "down" | "unknown";

function useHealth(): Health {
  const c = useApp((s) => s.connections);
  const claude = useApp((s) => s.agents.claude?.state);
  const localOnly = useApp((s) => s.settings?.localOnly);
  if (!c) return "unknown";
  const local = c.local.running;
  if (localOnly) return local ? "good" : "down";
  if (!c.online) return local ? "partial" : "down";
  return claude === "signed_in" ? "good" : "partial";
}

const DOT: Record<Health, string> = {
  good: "var(--c-run)",
  partial: "var(--c-wait)",
  down: "var(--c-err)",
  unknown: "var(--c-muted)",
};

const SUMMARY: Record<Health, string> = {
  good: "Connected",
  partial: "Partly connected",
  down: "Can't reach any model",
  unknown: "Checking connections",
};

/** The network icon in the sidebar, with the connections panel under it. */
export function ConnectionsButton({ onAgents, onSettings }: { onAgents: () => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const health = useHealth();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void refreshConnections();
    void refreshAgents();
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <IconButton label={`${SUMMARY[health]}. Show connections`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="relative">
          {health === "down" ? <WifiOff /> : <Wifi />}
          <span
            className="absolute -right-0.5 -bottom-0.5 size-[7px] rounded-full ring-2 ring-panel"
            style={{ background: DOT[health] }}
          />
        </span>
      </IconButton>
      {open && (
        <ConnectionsPanel
          health={health}
          onAgents={() => {
            setOpen(false);
            onAgents();
          }}
          onSettings={() => {
            setOpen(false);
            onSettings();
          }}
        />
      )}
    </div>
  );
}

function ConnectionsPanel({ health, onAgents, onSettings }: { health: Health; onAgents: () => void; onSettings: () => void }) {
  const c = useApp((s) => s.connections);
  const checking = useApp((s) => s.checkingConnections);
  const agents = useApp((s) => s.agents);
  const settings = useApp((s) => s.settings);
  const checkingAgents = useApp((s) => s.checkingAgents);
  const claudeOut = agents.claude && agents.claude.state !== "signed_in";

  const useLocalOnly = async () => {
    if (!settings) return;
    const next = { ...settings, localOnly: true };
    await api.saveSettings(next);
    setSettings(next);
  };

  return (
    <div
      role="dialog"
      aria-label="Connections"
      className="absolute left-0 top-9 z-40 w-[340px] rounded-xl border border-line bg-panel shadow-[var(--c-shadow)] rise text-[13px]"
    >
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-2">
        <span className="size-2 rounded-full" style={{ background: DOT[health] }} />
        <p className="flex-1 font-medium">{SUMMARY[health]}</p>
        <span className="text-[12px] text-muted">{c ? `Checked ${ago(c.checkedAt)}` : ""}</span>
        <IconButton
          label="Check again"
          onClick={() => {
            void refreshConnections();
            void refreshAgents();
          }}
          disabled={checking}
        >
          <RefreshCw className={checking ? "animate-spin" : ""} />
        </IconButton>
      </div>

      <Section icon={c?.online === false ? <WifiOff /> : <Globe />} title="Internet">
        {!c ? (
          <p className="text-muted">Checking</p>
        ) : (
          <ul className="space-y-1">
            {c.hosts.map((h) => (
              <li key={h.host} className="flex items-center gap-2">
                <span className="size-1.5 rounded-full shrink-0" style={{ background: h.ok ? "var(--c-run)" : "var(--c-err)" }} />
                <span className="flex-1 truncate" title={h.host}>
                  {h.name}
                </span>
                <span className={`text-[12px] ${h.ok ? "text-muted" : "text-err"}`} title={h.error ?? undefined}>
                  {h.ok ? `${h.ms} ms` : h.error ?? "No answer"}
                </span>
              </li>
            ))}
            {c.proxy && <li className="text-[12px] text-muted">Through the proxy at {c.proxy}</li>}
          </ul>
        )}
      </Section>

      <Section icon={<Network />} title="Agents and logins" action={<button className="text-accent hover:underline" onClick={onAgents}>Open Agents</button>}>
        <ul className="space-y-1.5">
          {CLI_AGENTS.map((a) => {
            const s = agents[a];
            const tone =
              s?.state === "signed_in" ? "text-run" : s?.state === "missing" || s?.state === "rejected" ? "text-err" : "text-muted";
            return (
              <li key={a} className="flex items-center gap-2">
                <AgentMark agent={a} size={20} off={s?.state !== "signed_in"} />
                <span className="flex-1 min-w-0">
                  <span className="block leading-tight">{AGENT_INFO[a].label}</span>
                  <span className={`block text-[12px] truncate ${tone}`}>{statusLine(s, checkingAgents)}</span>
                </span>
                <span className="text-[12px] text-muted truncate max-w-[90px]" title="Default model for new sessions">
                  {settings?.agents[a]?.defaultModel || "Default"}
                </span>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section icon={<Cpu />} title="Local model (llama.cpp)" action={<button className="text-accent hover:underline" onClick={onSettings}>Settings</button>}>
        {!c ? (
          <p className="text-muted">Checking</p>
        ) : c.local.running ? (
          <>
            <p className="text-run">Running at {c.local.url}</p>
            {c.local.models.length > 0 && <p className="text-muted text-[12px] truncate">{c.local.models.join(", ")}</p>}
          </>
        ) : (
          <>
            <p className={c.local.loading ? "text-wait" : "text-muted"}>
              {c.local.loading ? "Loading its model" : `Not running at ${c.local.url}`}
            </p>
            {!c.local.loading && <StartHint url={c.local.url} />}
          </>
        )}
        {settings?.localOnly ? (
          <p className="text-[12px] text-accent mt-1">Local-only mode is on: every session runs on this model.</p>
        ) : (
          claudeOut &&
          c?.local.running && (
            <div className="mt-2 rounded-lg bg-raised px-2.5 py-2">
              <p className="text-[12px] text-muted mb-1.5">Claude isn't signed in, but your local model is running.</p>
              <Button small tone="primary" onClick={useLocalOnly}>
                Run everything locally
              </Button>
            </div>
          )
        )}
      </Section>

      <Section icon={<Network />} title="Main session's tools" last>
        <p className={c?.toolsServer ? "text-muted" : "text-err"}>
          {c ? (c.toolsServer ? `Listening on ${c.toolsServer}, for this computer only` : "Didn't start. Restart agent-rs.") : "Checking"}
        </p>
      </Section>
    </div>
  );
}

function Section({
  icon,
  title,
  action,
  children,
  last,
}: {
  icon: React.ReactNode;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  last?: boolean;
}) {
  return (
    <section className={`px-3.5 py-2.5 border-t border-line ${last ? "pb-3" : ""}`}>
      <h3 className="flex items-center gap-1.5 text-[12px] text-muted mb-1.5 [&_svg]:size-3.5">
        {icon}
        <span className="flex-1">{title}</span>
        {action && <span className="text-[12px]">{action}</span>}
      </h3>
      {children}
    </section>
  );
}

/** The command that starts llama-server where the app looks for it. */
function StartHint({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  let port = "8080";
  try {
    port = new URL(url).port || port;
  } catch {
    /* keep the default */
  }
  const cmd = `llama-server -m your-model.gguf --jinja --host 127.0.0.1 --port ${port}`;
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-raised px-2.5 py-1.5">
      <code className="flex-1 truncate text-[11.5px]" title={cmd}>
        {cmd}
      </code>
      <button
        className="text-[12px] text-accent shrink-0"
        onClick={() => {
          void navigator.clipboard.writeText(cmd);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
