import { useEffect, useMemo, useState } from "react";
import { boot, getState, selectTask, useApp } from "./state";
import { Rail } from "./components/Rail";
import { TaskView } from "./components/TaskView";
import { NewTask } from "./components/NewTask";
import { SettingsDialog } from "./components/SettingsDialog";
import { Button } from "./components/ui";

function useTheme(pref: string | undefined): string {
  const [sys, setSys] = useState(() => (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const f = () => setSys(mq.matches ? "light" : "dark");
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  const theme = !pref || pref === "system" ? sys : pref;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}

export default function App() {
  const ready = useApp((s) => s.ready);
  const tasks = useApp((s) => s.tasks);
  const selected = useApp((s) => s.selected);
  const pref = useApp((s) => s.settings?.theme);
  const theme = useTheme(pref);
  const [dialog, setDialog] = useState<"new" | "settings" | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    boot().catch((e) => setBootError(String(e)));
  }, []);

  const order = useMemo(
    () => Object.values(tasks).filter((t) => !t.archived).sort((a, b) => a.createdAt - b.createdAt).map((t) => t.id),
    [tasks],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setDialog("new");
      } else if (/^[1-9]$/.test(e.key)) {
        const id = order[Number(e.key) - 1];
        if (id) {
          e.preventDefault();
          selectTask(id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order]);

  const task = selected ? tasks[selected] : undefined;

  if (bootError) return <p className="p-6 text-err">agent-rs couldn't start: {bootError}</p>;
  if (!ready) return null;

  return (
    <div className="h-full flex">
      <Rail onNew={() => setDialog("new")} onSettings={() => setDialog("settings")} />
      {task ? (
        <TaskView key={task.id} task={task} themeKey={theme} />
      ) : (
        <main className="flex-1 grid place-items-center px-8">
          <div className="max-w-[460px] text-center">
            <h1 className="text-[20px] font-semibold mb-2">One lane per piece of work</h1>
            <p className="text-muted mb-5">
              Each task runs its own Claude Code session in its own folder, on your Claude login. Anything that wants your
              approval shows up under Needs you, whichever task it came from.
            </p>
            <Button tone="primary" onClick={() => setDialog("new")}>
              New task
            </Button>
            <p className="text-[12px] text-muted mt-3">Ctrl+N for a new task, Ctrl+1 to 9 to switch.</p>
          </div>
        </main>
      )}
      {dialog === "new" && <NewTask onClose={() => setDialog(null)} />}
      {dialog === "settings" && <SettingsDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

// For debugging in the webview console.
(window as any).__agentState = getState;
