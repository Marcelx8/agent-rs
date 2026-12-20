import { useEffect, useState } from "react";
import { MousePointerClick, OctagonX } from "lucide-react";
import { api, on, type ScreenAsk as Ask } from "../api";
import { Button } from "./ui";

/** The main session wants to click in another window: one yes/no card, and
 * the notice after Esc twice stopped screen actions. Always mounted. */
export function ScreenAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [left, setLeft] = useState(0);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    const offs = [
      on<Ask>("screen-ask", (a) => {
        setStopped(false);
        setAsk(a);
        setLeft(a.seconds);
      }),
      on<number>("screen-ask-done", (id) => setAsk((a) => (a && a.id === id ? null : a))),
      on<null>("screen-stopped", () => {
        setAsk(null);
        setStopped(true);
      }),
    ];
    return () => offs.forEach((p) => p.then((f) => f()));
  }, []);

  useEffect(() => {
    if (!ask) return;
    const t = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [ask]);

  const answer = (yes: boolean) => {
    if (!ask) return;
    void api.screenAnswer(ask.id, yes);
    setAsk(null);
  };

  useEffect(() => {
    if (!ask) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        answer(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (ask) {
    return (
      <div
        role="alertdialog"
        aria-labelledby="screen-ask-q"
        className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(520px,92vw)] rounded-lg border bg-panel p-3.5 shadow-xl ${
          ask.risky ? "border-err/70" : "border-wait/70"
        }`}
      >
        <div className="flex items-start gap-2.5">
          <MousePointerClick className={`size-4 mt-0.5 shrink-0 ${ask.risky ? "text-err" : "text-wait"}`} />
          <div className="flex-1 min-w-0">
            <p className="text-[12px] text-muted">The main session wants to act on your screen</p>
            <p id="screen-ask-q" className="font-medium mt-0.5 break-words">
              {ask.question}
            </p>
            {ask.risky && (
              <p className="text-[12px] text-err mt-1">This looks like it sends, deletes, pays or can't easily be undone.</p>
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 mt-3">
          <span className="text-[12px] text-muted mr-auto">No answer in {left} s counts as no. Esc says no.</span>
          {/* A risky click waits for a deliberate press, not a stray Enter. */}
          <Button onClick={() => answer(false)}>No</Button>
          <Button autoFocus={!ask.risky} tone={ask.risky ? "danger" : "primary"} onClick={() => answer(true)}>
            Yes, do it
          </Button>
        </div>
      </div>
    );
  }

  if (stopped) {
    return (
      <div
        role="status"
        className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(460px,92vw)] rounded-lg border border-line bg-panel p-3 shadow-xl flex items-center gap-2.5"
      >
        <OctagonX className="size-4 text-err shrink-0" />
        <p className="flex-1 text-[13px]">Screen actions stopped. The main session won't act on your screen until you message it.</p>
        <Button
          small
          onClick={() => {
            void api.screenResume();
            setStopped(false);
          }}
        >
          Go on
        </Button>
        <Button small tone="quiet" onClick={() => setStopped(false)}>
          Close
        </Button>
      </div>
    );
  }
  return null;
}
