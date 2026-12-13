import { useEffect, useState } from "react";
import { api, type Backend, type Settings } from "../api";
import { setSettings, useApp } from "../state";
import { Button, Dialog, Field, inputClass } from "./ui";

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const current = useApp((s) => s.settings);
  const [s, setS] = useState<Settings | null>(current);
  const [probe, setProbe] = useState<Record<string, string>>({});
  const [wsl, setWsl] = useState(false);
  const [info, setInfo] = useState<{ build: string; dataDir: string } | null>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  if (!s) return null;

  const test = async (key: string, backend: Backend) => {
    setProbe((p) => ({ ...p, [key]: "Checking..." }));
    try {
      const v = await api.probeClaude(backend, s.paths);
      setProbe((p) => ({ ...p, [key]: `Found Claude Code ${v}` }));
    } catch (e) {
      setProbe((p) => ({ ...p, [key]: `Not found: ${e}` }));
    }
  };

  const save = async () => {
    await api.saveSettings(s);
    setSettings(s);
    onClose();
  };

  return (
    <Dialog
      title="Settings"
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
      <Field label="Theme">
        <select className={inputClass} value={s.theme} onChange={(e) => setS({ ...s, theme: e.target.value as Settings["theme"] })}>
          <option value="system">Match the system</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </Field>
      <Field label="Claude Code on this machine" hint="Leave empty to find claude on PATH. You can point at claude.exe, claude.cmd or cli.js.">
        <div className="flex gap-2">
          <input
            className={inputClass}
            value={s.paths.nativeProgram ?? ""}
            onChange={(e) => setS({ ...s, paths: { ...s.paths, nativeProgram: e.target.value || null } })}
            placeholder="claude"
          />
          <Button onClick={() => test("native", { kind: "native" })}>Test</Button>
        </div>
        {probe.native && <span className="block text-[12px] mt-1 text-muted">{probe.native}</span>}
      </Field>
      {wsl && (
        <Field
          label="Claude Code inside WSL"
          hint="Runs through a login shell so your PATH loads. If claude lives under nvm and isn't found, give its full path."
        >
          <div className="flex gap-2">
            <input
              className={inputClass}
              value={s.paths.wslCommand ?? ""}
              onChange={(e) => setS({ ...s, paths: { ...s.paths, wslCommand: e.target.value || null } })}
              placeholder="claude"
            />
            <Button onClick={() => test("wsl", { kind: "wsl", distro: null })}>Test</Button>
          </div>
          {probe.wsl && <span className="block text-[12px] mt-1 text-muted">{probe.wsl}</span>}
        </Field>
      )}
      <Field label="Default model for new tasks">
        <input
          className={inputClass}
          value={s.defaultModel ?? ""}
          onChange={(e) => setS({ ...s, defaultModel: e.target.value || null })}
          placeholder="Claude Code's default"
        />
      </Field>
      {info && (
        <p className="text-[12px] text-muted">
          Build {info.build}. Tasks and logs are kept in {info.dataDir}.
        </p>
      )}
    </Dialog>
  );
}
