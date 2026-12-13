import { useEffect, useState } from "react";
import { Monitor, Moon, Settings2, Sun, UsersRound } from "lucide-react";
import { AGENTS, api, type Settings } from "../api";
import { AGENT_INFO } from "../agents";
import { LEVELS } from "../format";
import { setSettings, useApp } from "../state";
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
    await api.saveSettings(s);
    setSettings(s);
    onClose();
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

      <div className="grid grid-cols-2 gap-3">
        <Field label="Agent for new tasks">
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
        <Field label="Trust level for new chats">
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
        <Field label="Run new tasks in">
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
