import { useEffect, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { api, type Task } from "../api";
import { AGENT_INFO } from "../agents";
import { useXterm } from "../useXterm";
import { AgentMark } from "./AgentMark";
import { Button } from "./ui";

/** The agent's own screen for a terminal task. */
export function TerminalPane({ task, running, themeKey }: { task: Task; running: boolean; themeKey: string }) {
  const { host, term, replay } = useXterm(task.id, themeKey);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const label = AGENT_INFO[task.agent].label;

  const open = async () => {
    const t = term.current;
    if (!t) return;
    setOpening(true);
    setError(null);
    try {
      replay(await api.ptyOpen(task.id, t.cols, t.rows));
    } catch (e) {
      setError(String(e));
    } finally {
      setOpening(false);
    }
  };

  // Re-attach on mount when the terminal is already running.
  useEffect(() => {
    if (running) void open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  return (
    <div className="relative flex-1 min-h-0 bg-base">
      <div ref={host} className="absolute inset-0" />
      {!running && (
        <div className="absolute inset-0 grid place-items-center bg-base/90">
          <div className="text-center max-w-[440px] px-6 flex flex-col items-center">
            <AgentMark agent={task.agent} size={40} />
            <p className="text-[15px] font-medium mt-4 mb-1">
              {task.started ? `${label} is closed` : `${label} isn't running here yet`}
            </p>
            <p className="text-muted mb-5">
              {task.started
                ? task.agent === "codex"
                  ? "Open it again to pick up the latest Codex conversation in this folder."
                  : "Open it again to pick up the same conversation."
                : `This opens ${label}'s own screen in this folder, on your ${AGENT_INFO[task.agent].maker} login. It asks for approvals there.`}
            </p>
            <Button tone="primary" onClick={open} disabled={opening}>
              {task.started ? <RotateCcw /> : <Play />}
              {task.started ? `Resume ${label}` : `Start ${label}`}
            </Button>
            {error && <p className="text-err-ink text-[13px] mt-3 whitespace-pre-wrap">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
