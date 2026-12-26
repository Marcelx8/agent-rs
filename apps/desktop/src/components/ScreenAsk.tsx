import { useEffect, useState } from "react";
import { Keyboard, ListOrdered, MousePointerClick, OctagonX } from "lucide-react";
import { api, on, type ScreenAsk as Ask } from "../api";
import { runPlan } from "../commands";
import { whyStopped, type Why } from "../correction";
import { getState } from "../state";
import { Button } from "./ui";
import { APP } from "../name";

const STOPPED: Record<Why, string> = {
  esc: "Screen actions stopped. The main session won't act on your screen until you message it.",
  mouse: `Paused: you moved the mouse, so ${APP} handed control back. Go on picks the task up again.`,
  key: `Paused: you pressed a key, so ${APP} handed control back. Go on picks the task up again.`,
  voice: "Paused: you said stop. Go on picks the task up again.",
  limit: "Stopped at its limit with parts of the list left. Go on picks the list up again.",
};

/** The main session wants to click or type in another window: one yes/no
 * card (with the exact text when it types, or every step of a chain), and
 * the notice after Esc twice or the user's own mouse or keys stopped screen
 * actions. Always mounted. */
export function ScreenAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [left, setLeft] = useState(0);
  const [stopped, setStopped] = useState<Why | null>(null);

  useEffect(() => {
    const offs = [
      on<Ask>("screen-ask", (a) => {
        setStopped(null);
        setAsk(a);
        setLeft(a.seconds);
      }),
      on<number>("screen-ask-done", (id) => setAsk((a) => (a && a.id === id ? null : a))),
      on<string | null>("screen-stopped", (why) => {
        setAsk(null);
        setStopped(whyStopped(why));
      }),
      // Picked up again by voice: there's nothing left to go on with here.
      on("screen-going-on", () => setStopped(null)),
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
    const typing = ask.text != null;
    const chain = ask.steps != null && ask.steps.length > 0;
    const Icon = chain ? ListOrdered : typing ? Keyboard : MousePointerClick;
    const lead = ask.planner
      ? ask.start
        ? "Voice task for the screen"
        : `For your voice task “${ask.planner}”`
      : ask.routine
      ? "Your remembered steps"
      : chain
        ? `The main session wants to do ${ask.steps?.length} steps on your screen`
        : typing
          ? "The main session wants to type on your screen"
          : "The main session wants to act on your screen";
    return (
      <div
        role="alertdialog"
        aria-labelledby="screen-ask-q"
        className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(520px,92vw)] rounded-lg border bg-panel p-3.5 shadow-xl ${
          ask.risky ? "border-err/70" : "border-wait/70"
        }`}
      >
        <div className="flex items-start gap-2.5">
          <Icon className={`size-4 mt-0.5 shrink-0 ${ask.risky ? "text-err-ink" : "text-wait"}`} />
          <div className="flex-1 min-w-0">
            <p className="text-[12px] text-muted">{lead}</p>
            <p id="screen-ask-q" className="font-medium mt-0.5 break-words">
              {ask.question}
            </p>
            {ask.picture && (
              <img
                src={`data:image/png;base64,${ask.picture}`}
                alt="The place it would click, ringed in red"
                className="mt-1.5 max-w-full rounded-md border border-line"
              />
            )}
            {typing && (
              <pre
                aria-label="The exact text"
                className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-base px-2 py-1.5 font-mono text-[12.5px]"
              >
                {ask.text === "" ? "(nothing: this clears the field)" : ask.text}
              </pre>
            )}
            {chain && (
              <ol aria-label="The steps" className="mt-1.5 space-y-0.5 text-[13px] max-h-48 overflow-auto">
                {ask.steps?.map((line, i) => (
                  <li key={i} className="break-words">
                    {line}
                  </li>
                ))}
              </ol>
            )}
            {chain && (
              <p className="text-[12px] text-muted mt-1">
                One yes covers every step. Keep your hands off the mouse and keys until it's done: touching them pauses it.
              </p>
            )}
            {ask.start && (
              <p className="text-[12px] text-muted mt-1">
                After this yes it clicks on its own, one step at a time. It asks again before it types, presses keys, or does anything that sends, deletes or pays. If a window has no names for its buttons, Claude gets a picture of that window. Touching the mouse or keys stops it. To change it, hold your voice key and say what you want instead. If you asked for more than one thing, it works through them as a list.
              </p>
            )}
            {typing && ask.text?.includes("\n") && (
              <p className="text-[12px] text-muted mt-1">Each line break presses Enter.</p>
            )}
            {ask.risky && (
              <p className="text-[12px] text-err-ink mt-1">This looks like it sends, deletes, pays or can't easily be undone.</p>
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 mt-3">
          <span className="text-[12px] text-muted mr-auto">No answer in {left} s counts as no. Esc says no.</span>
          {/* A risky click, a click by position (the picture needs a look),
              typing (you may be typing here yourself) or a chain, whose steps
              can type too, waits for a deliberate press, not a stray Enter. */}
          <Button onClick={() => answer(false)}>No</Button>
          <Button autoFocus={!ask.risky && !typing && !chain && !ask.picture} tone={ask.risky ? "danger" : "primary"} onClick={() => answer(true)}>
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
        <OctagonX className="size-4 text-err-ink shrink-0" />
        <p className="flex-1 text-[13px]">{STOPPED[stopped]}</p>
        <Button
          small
          onClick={() => {
            setStopped(null);
            void api
              .screenResume()
              .then(({ main, plan }) => {
                if (plan) return runPlan(plan, {}, true);
                // The main session's turn ended with the pause: ask it to carry on.
                const id = main && Object.values(getState().tasks).find((t) => t.role === "main")?.id;
                if (id) return api.send(id, "Go on with what you were doing on screen.", []);
              })
              .catch(() => {});
          }}
        >
          Go on
        </Button>
        <Button small tone="quiet" onClick={() => setStopped(null)}>
          Close
        </Button>
      </div>
    );
  }
  return null;
}
