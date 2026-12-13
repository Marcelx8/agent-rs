import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { api, decodeBase64, on, type Task } from "../api";
import { Button } from "./ui";

function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { background: v("--c-base"), foreground: v("--c-text"), cursor: v("--c-run"), selectionBackground: v("--c-line") };
}

/** The real Claude Code screen for a terminal task. */
export function TerminalPane({ task, running, themeKey }: { task: Task; running: boolean; themeKey: string }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  // One xterm per mounted task view. The process keeps running when you switch away.
  useEffect(() => {
    const t = new Terminal({
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 5000,
      theme: themeColors(),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    f.fit();
    term.current = t;
    fit.current = f;
    const sub = t.onData((d) => api.ptyWrite(task.id, d).catch(() => {}));
    const subBin = t.onBinary((d) => api.ptyWrite(task.id, d).catch(() => {}));
    const un = on<{ taskId: string; data: string }>("pty-data", (p) => {
      if (p.taskId === task.id) t.write(decodeBase64(p.data));
    });
    const ro = new ResizeObserver(() => {
      try {
        f.fit();
        api.ptyResize(task.id, t.cols, t.rows).catch(() => {});
      } catch {
        /* hidden */
      }
    });
    ro.observe(host.current!);
    return () => {
      sub.dispose();
      subBin.dispose();
      un.then((u) => u());
      ro.disconnect();
      t.dispose();
      term.current = null;
    };
  }, [task.id]);

  useEffect(() => {
    if (term.current) term.current.options.theme = themeColors();
  }, [themeKey]);

  const open = async () => {
    const t = term.current;
    if (!t) return;
    setOpening(true);
    setError(null);
    try {
      const r = await api.ptyOpen(task.id, t.cols, t.rows);
      if (r.attached && r.replay) {
        t.reset();
        t.write(decodeBase64(r.replay));
      }
      t.focus();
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
        <div className="absolute inset-0 grid place-items-center bg-base/85">
          <div className="text-center max-w-[420px] px-6">
            <p className="text-[15px] font-medium mb-1">{task.started ? "The terminal is closed" : "Claude Code isn't running here yet"}</p>
            <p className="text-muted mb-4">
              {task.started
                ? "Open it again to pick up the same conversation."
                : "This opens Claude Code's own screen in this folder, on your Claude login."}
            </p>
            <Button tone="primary" onClick={open} disabled={opening}>
              {task.started ? "Resume Claude Code" : "Start Claude Code"}
            </Button>
            {error && <p className="text-err text-[13px] mt-3 whitespace-pre-wrap">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
