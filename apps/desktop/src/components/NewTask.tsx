import { useEffect, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, MessageSquareText, Plus, SquareTerminal } from "lucide-react";
import { AGENTS, api, type Agent, type Backend, type Level, type Mode } from "../api";
import { AGENT_INFO, statusLine } from "../agents";
import { refreshAgents, requestSignIn, selectTask, useApp } from "../state";
import { folderName, LEVELS } from "../format";
import { AgentMark } from "./AgentMark";
import { ModelPicker } from "./ModelPicker";
import { Button, Dialog, Field, inputClass } from "./ui";
import { isMac } from "../platform";

export function NewTask({ onClose, onAgents }: { onClose: () => void; onAgents: () => void }) {
  const settings = useApp((s) => s.settings);
  const statuses = useApp((s) => s.agents);
  const checking = useApp((s) => s.checkingAgents);
  const [agent, setAgent] = useState<Agent>(settings?.defaultAgent ?? "claude");
  const [cwd, setCwd] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("chat");
  const [backend, setBackend] = useState<Backend>(settings?.defaultBackend ?? { kind: "native" });
  const [model, setModel] = useState(settings?.agents[agent]?.defaultModel ?? "");
  const [level, setLevel] = useState<Level>(settings?.defaultLevel ?? "ask");
  const [wsl, setWsl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => setWsl(false));
  }, []);
  useEffect(() => {
    void refreshAgents(backend);
  }, [backend]);

  const info = AGENT_INFO[agent];
  const status = statuses[agent];
  const local = useApp((s) => s.connections?.local);
  // A local model has no terminal screen of its own; a CLI without stream-json has no chat.
  const effectiveMode: Mode = agent === "local" ? "chat" : info.chat ? mode : "terminal";

  const chooseAgent = (a: Agent) => {
    setAgent(a);
    setModel(settings?.agents[a]?.defaultModel ?? "");
  };

  const pick = async () => {
    const dir = await open({ directory: true, multiple: false, title: `Choose the folder ${info.label} works in` });
    if (typeof dir === "string") setCwd(dir);
  };

  const create = async () => {
    // A second press while the first is on its way would start a second session.
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const t = await api.createTask({
        name: name.trim() || folderName(cwd),
        cwd,
        agent,
        mode: effectiveMode,
        backend,
        model: model.trim() || null,
        level,
      });
      await selectTask(t.id);
      onClose();
    } catch (e) {
      setError(String(e));
      setStarting(false);
    }
  };

  return (
    <Dialog
      title="New session"
      icon={<Plus />}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" onClick={create} disabled={!cwd.trim() || starting}>
            Start session
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="text-[13px] font-medium mb-1.5">Agent</legend>
        <div className="grid grid-cols-2 gap-2">
          {AGENTS.map((a) => {
            const s = statuses[a];
            const isLocal = a === "local";
            const on = agent === a;
            return (
              <button
                key={a}
                type="button"
                aria-pressed={on}
                title={statusLine(s, checking)}
                onClick={() => chooseAgent(a)}
                className={`text-left rounded-lg border px-2.5 py-2 flex gap-2.5 items-center transition-colors ${
                  on ? "border-accent bg-raised" : "border-line hover:border-muted"
                }`}
              >
                <AgentMark agent={a} size={28} off={isLocal ? !local?.running : s?.state === "missing"} />
                <span className="min-w-0">
                  <span className="block font-medium leading-tight">{AGENT_INFO[a].label}</span>
                  <span
                    className={`block text-[12px] truncate ${
                      (isLocal ? local?.running : s?.state === "signed_in") ? "text-run" : s?.state === "missing" ? "text-err-ink" : "text-muted"
                    }`}
                  >
                    {isLocal ? (local?.running ? "Running" : "Not running") : s?.state === "signed_in" ? "Signed in" : statusLine(s, checking)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {agent === "local" && !local?.running && (
          <p className="text-[12.5px] text-wait mt-2">
            Nothing answers at {settings?.localUrl}. Start llama-server first; local sessions can't read or change files.
          </p>
        )}
        {agent !== "local" && status && status.state !== "signed_in" && status.state !== "unknown" && (
          <p className="text-[12.5px] text-wait mt-2">
            {status.state === "missing"
              ? `${info.label} isn't installed here. `
              : status.state === "rejected"
                ? `${info.label} didn't accept the saved login. `
                : `${info.label} isn't signed in yet. `}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-text"
              onClick={() => (status.state === "rejected" ? requestSignIn(agent) : onAgents())}
            >
              {status.state === "missing" ? "See how to install it" : status.state === "rejected" ? "Sign in again" : "Sign in"}
            </button>
          </p>
        )}
      </fieldset>

      <Field label="Folder" hint={backend.kind === "wsl" ? "A Linux path like /home/you/project." : undefined}>
        <div className="flex gap-2">
          <input className={inputClass} value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={isMac ? "/Users/you/code/my-project" : "C:\\code\\my-project"} />
          <Button onClick={pick}>
            <FolderOpen />
            Browse
          </Button>
        </div>
      </Field>
      <Field label="Name">
        <input
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={cwd ? folderName(cwd) : "Fix the login bug"}
        />
      </Field>

      <fieldset>
        <legend className="text-[13px] font-medium mb-1.5">How it shows</legend>
        <div className="grid grid-cols-2 gap-2">
          <Choice
            on={effectiveMode === "chat"}
            disabled={!info.chat}
            onClick={() => setMode("chat")}
            icon={<MessageSquareText />}
            title="Chat"
            text={
              agent === "local"
                ? "Messages in this app. A local model only talks: it can't read or change files."
                : info.chat
                  ? "Messages and approvals in this app, with trust levels."
                  : `Claude Code only. ${info.label} asks for approval in its own screen.`
            }
          />
          <Choice
            on={effectiveMode === "terminal"}
            disabled={agent === "local"}
            onClick={() => setMode("terminal")}
            icon={<SquareTerminal />}
            title="Terminal"
            text={agent === "local" ? "Not for local models: llama-server has no screen of its own." : `${info.label}'s own screen, as in any terminal.`}
          />
        </div>
      </fieldset>

      {wsl && (
        <fieldset>
          <legend className="text-[13px] font-medium mb-1.5">Run it in</legend>
          <div className="grid grid-cols-2 gap-2">
            <Choice
              on={backend.kind === "native"}
              onClick={() => setBackend({ kind: "native" })}
              title="Windows"
              text={`${info.label} as installed on Windows.`}
            />
            <Choice
              on={backend.kind === "wsl"}
              onClick={() => setBackend({ kind: "wsl", distro: null })}
              title="WSL"
              text={`${info.label} as installed inside WSL.`}
            />
          </div>
        </fieldset>
      )}

      <div className={`grid gap-3 ${effectiveMode === "chat" && agent !== "local" ? "grid-cols-2" : "grid-cols-1"}`}>
        <Field label="Model">
          <ModelPicker agent={agent} backend={backend} value={model} onChange={setModel} />
        </Field>
        {effectiveMode === "chat" && agent !== "local" && (
          <Field label="Trust level" hint={LEVELS.find((l) => l.value === level)?.hint}>
            <select className={inputClass} value={level} onChange={(e) => setLevel(e.target.value as Level)}>
              {LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {error && <p className="text-err-ink text-[13px]">{error}</p>}
    </Dialog>
  );
}

function Choice({
  on,
  onClick,
  title,
  text,
  icon,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  title: string;
  text: string;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      disabled={disabled}
      className={`text-left rounded-lg border px-3 py-2 transition-colors disabled:opacity-55 disabled:cursor-not-allowed ${
        on ? "border-accent bg-raised" : "border-line hover:border-muted"
      }`}
    >
      <span className="flex items-center gap-1.5 font-medium [&_svg]:size-[15px] [&_svg]:text-muted">
        {icon}
        {title}
      </span>
      <span className="block text-[12px] text-muted mt-0.5">{text}</span>
    </button>
  );
}
