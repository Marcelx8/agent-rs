import { useEffect, useState } from "react";
import { Monitor, Moon, Settings2, Sun, UsersRound } from "lucide-react";
import { AGENTS, api, type Settings } from "../api";
import { AGENT_INFO } from "../agents";
import { LEVELS } from "../format";
import { setSettings, useApp } from "../state";
import { selectTask } from "../state";
import { Button, Dialog, Field, inputClass } from "./ui";

const THEMES = [
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
] as const;

export function SettingsDialog({ onClose, onAgents }: { onClose: () => void; onAgents: () => void }) {
  const current = useApp((s) => s.settings);
  const [s, setS] = useState<Settings | null>(current);
  const [wsl, setWsl] = useState(false);
  const [info, setInfo] = useState<{ build: string; dataDir: string } | null>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  if (!s) return null;

  const save = async () => {
    const switched = current && current.localOnly !== s.localOnly;
    await api.saveSettings(s);
    setSettings(s);
    onClose();
    // The main session follows "Run everything locally", so reopen it on the right agent.
    if (switched) {
      const main = await api.openMainSession().catch(() => null);
      if (main) await selectTask(main.id);
    }
  };

  return (
    <Dialog
      title="Settings"
      icon={<Settings2 />}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="text-[13px] font-medium mb-1.5">Theme</legend>
        <div className="inline-flex rounded-md border border-line p-0.5 bg-base" role="radiogroup" aria-label="Theme">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={s.theme === value}
              onClick={() => setS({ ...s, theme: value })}
              className={`h-7 px-3 rounded inline-flex items-center gap-1.5 text-[13px] [&_svg]:size-[14px] ${
                s.theme === value ? "bg-raised text-text" : "text-muted hover:text-text"
              }`}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2.5">
        <Toggle
          checked={s.sendWithEnter}
          onChange={(v) => setS({ ...s, sendWithEnter: v })}
          label="Send with Enter"
          hint={s.sendWithEnter ? "Enter sends, Shift+Enter starts a new line. Ctrl+Enter also sends." : "Ctrl+Enter sends, Enter starts a new line."}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Agent for new sessions">
          <select
            className={inputClass}
            value={s.defaultAgent}
            onChange={(e) => setS({ ...s, defaultAgent: e.target.value as Settings["defaultAgent"] })}
          >
            {AGENTS.map((a) => (
              <option key={a} value={a}>
                {AGENT_INFO[a].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trust level for new sessions">
          <select
            className={inputClass}
            value={s.defaultLevel}
            onChange={(e) => setS({ ...s, defaultLevel: e.target.value as Settings["defaultLevel"] })}
          >
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {wsl && (
        <Field label="Run new sessions in">
          <select
            className={inputClass}
            value={s.defaultBackend.kind}
            onChange={(e) =>
              setS({
                ...s,
                defaultBackend: e.target.value === "wsl" ? { kind: "wsl", distro: null } : { kind: "native" },
              })
            }
          >
            <option value="native">Windows</option>
            <option value="wsl">WSL</option>
          </select>
        </Field>
      )}

      <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
        <legend className="px-1 text-[13px] font-medium">Local model</legend>
        <Field label="llama-server address" hint="Start llama-server yourself; agent-rs only talks to it.">
          <input className={inputClass} value={s.localUrl} onChange={(e) => setS({ ...s, localUrl: e.target.value })} placeholder="http://127.0.0.1:8080" />
        </Field>
        <Toggle
          checked={s.localOnly}
          onChange={(v) => setS({ ...s, localOnly: v })}
          label="Run everything locally"
          hint="New sessions and the main session use the local model instead of Claude. For when Claude is off or not connected. Local sessions can't read or change files."
        />
      </fieldset>

      <div className="rounded-lg border border-line px-3 py-2.5 flex items-center gap-3">
        <UsersRound className="size-4 text-muted shrink-0" />
        <p className="flex-1 text-[13px] text-muted">Sign-in, default models and where each agent is installed live in Agents.</p>
        <Button small onClick={onAgents}>
          Open Agents
        </Button>
      </div>

      {info && (
        <p className="text-[12px] text-muted">
          Build {info.build}. Tasks and logs are kept in {info.dataDir}.
        </p>
      )}
    </Dialog>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex gap-3 items-start cursor-pointer">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`mt-0.5 relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-raised border border-line"}`}
      >
        <span className={`absolute top-1/2 -translate-y-1/2 size-3.5 rounded-full bg-white shadow transition-[left] ${checked ? "left-[18px]" : "left-[3px]"}`} />
      </button>
      <span onClick={() => onChange(!checked)}>
        <span className="block text-[13px]">{label}</span>
        <span className="block text-[12px] text-muted">{hint}</span>
      </span>
    </label>
  );
}
