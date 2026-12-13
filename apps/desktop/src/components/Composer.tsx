import { useEffect, useRef, useState } from "react";
import { CircleStop, Hand, SendHorizontal } from "lucide-react";
import { api, type LiveState } from "../api";
import { Button } from "./ui";

export function Composer({ taskId, state }: { taskId: string; state: LiveState }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const busy = state === "running" || state === "waiting" || state === "starting";
  const live = busy || state === "idle";

  useEffect(() => {
    ref.current?.focus();
    setError(null);
  }, [taskId]);

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.send(taskId, text);
      setText("");
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border-t border-line bg-panel">
      <div className="max-w-[860px] mx-auto px-6 py-3">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void send();
            }
          }}
          rows={3}
          placeholder={busy ? "Add a follow-up. It's sent when Claude finishes this step." : "What should Claude do here?"}
          className="w-full resize-y min-h-[64px] max-h-[40vh] rounded-md border border-line bg-base px-3 py-2 outline-none focus:border-accent placeholder:text-muted"
        />
        <div className="flex items-center gap-2 mt-2">
          <Button tone="primary" onClick={send} disabled={!text.trim() || sending}>
            <SendHorizontal />
            Send
          </Button>
          <span className="text-[12px] text-muted">
            <kbd>Ctrl</kbd> <kbd>Enter</kbd>
          </span>
          <span className="flex-1" />
          {busy && (
            <Button tone="quiet" small onClick={() => api.interrupt(taskId)}>
              <Hand />
              Interrupt
            </Button>
          )}
          {live && (
            <Button tone="quiet" small onClick={() => api.stop(taskId)} title="End the Claude Code process. Sending again resumes the conversation.">
              <CircleStop />
              End session
            </Button>
          )}
        </div>
        {error && <p className="text-err text-[13px] mt-2 whitespace-pre-wrap">{error}</p>}
      </div>
    </div>
  );
}
