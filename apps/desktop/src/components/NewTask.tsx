import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type Backend, type Level, type Mode } from "../api";
import { selectTask, useApp } from "../state";
import { folderName, LEVELS } from "../format";
import { Button, Dialog, Field, inputClass } from "./ui";

export function NewTask({ onClose }: { onClose: () => void }) {
  const settings = useApp((s) => s.settings);
  const [cwd, setCwd] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("chat");
  const [backend, setBackend] = useState<Backend>(settings?.defaultBackend ?? { kind: "native" });
  const [model, setModel] = useState(settings?.defaultModel ?? "");
  const [level, setLevel] = useState<Level>(settings?.defaultLevel ?? "ask");
  const [wsl, setWsl] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => setWsl(false));
  }, []);

  const pick = async () => {
    const dir = await open({ directory: true, multiple: false, title: "Choose the folder Claude Code works in" });
    if (typeof dir === "string") setCwd(dir);
  };

  const create = async () => {
    setError(null);
    try {
      const t = await api.createTask({
        name: name.trim() || folderName(cwd),
        cwd,
        mode,
        backend,
        model: model.trim() || null,
        level,
      });
      await selectTask(t.id);
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <Dialog
      title="New task"
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" onClick={create} disabled={!cwd.trim()}>
            Create task
          </Button>
        </>
      }
    >
      <Field label="Folder" hint={backend.kind === "wsl" ? "A Linux path like /home/you/project, or a \\\\wsl$ path." : undefined}>
        <div className="flex gap-2">
          <input className={inputClass} value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="C:\\code\\my-project" />
          <Button onClick={pick}>Browse</Button>
        </div>
      </Field>
      <Field label="Name">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder={cwd ? folderName(cwd) : "Fix the login bug"} />
      </Field>
      <Field label="How to show it">
        <div className="grid grid-cols-2 gap-2">
          <Choice on={mode === "chat"} onClick={() => setMode("chat")} title="Chat" text="Messages and approvals in this app, with trust levels." />
          <Choice on={mode === "terminal"} onClick={() => setMode("terminal")} title="Terminal" text="Claude Code's own screen, exactly as in a terminal." />
        </div>
      </Field>
      {wsl && (
        <Field label="Run Claude Code in">
          <div className="grid grid-cols-2 gap-2">
            <Choice on={backend.kind === "native"} onClick={() => setBackend({ kind: "native" })} title="Windows" text="The claude installed on Windows." />
            <Choice on={backend.kind === "wsl"} onClick={() => setBackend({ kind: "wsl", distro: null })} title="WSL" text="The claude installed inside WSL." />
          </div>
        </Field>
      )}
      {mode === "chat" && (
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
      <Field label="Model" hint="Leave empty to use Claude Code's default. Aliases like sonnet or opus work.">
        <input className={inputClass} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Default" />
      </Field>
      {error && <p className="text-err text-[13px]">{error}</p>}
    </Dialog>
  );
}

function Choice({ on, onClick, title, text }: { on: boolean; onClick: () => void; title: string; text: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`text-left rounded-md border px-3 py-2 ${on ? "border-accent bg-raised" : "border-line hover:border-muted"}`}
    >
      <span className="block font-medium">{title}</span>
      <span className="block text-[12px] text-muted">{text}</span>
    </button>
  );
}
