import { useEffect, useState } from "react";
import { MousePointerClick, RefreshCw, ScanEye, X } from "lucide-react";
import { api, type Routine, type ScreenAct, type ScreenActResult, type ScreenLook, type WindowInfo } from "../api";
import { closeScreen, openScreen, useApp } from "../state";
import { Button, Dialog, inputClass } from "./ui";
import { APP } from "../name";

/** What a look found, shown the way the main session reads it, and a row to
 * try one action on it yourself. A debug view: typing here goes into the
 * window you picked, never into a password field, terminal or Run box. */
export function ScreenDialog() {
  const look = useApp((s) => s.screen.look);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [inside, setInside] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listWindows()
      .then(setWindows)
      .catch(() => setWindows([]));
  }, []);

  const run = async (within: number | null) => {
    setBusy(true);
    setError(null);
    try {
      openScreen(await api.screenLook(within ? null : pick, within));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const within = Number.parseInt(inside, 10);
  const canWithin = look !== null && within >= 1 && within <= look.controls.length;

  return (
    <Dialog title="Screen reading" icon={<ScanEye />} onClose={closeScreen} wide>
      <p className="text-[12px] text-muted">
        What {APP} reads from a window's accessibility tree, exactly as the main session would get it. Password fields
        show their name, never their value. Below the list you can try an action yourself, typing included. A press or key
        that sends, deletes or pays asks you first, and so does typed text with a line break.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${inputClass} flex-1 min-w-[220px]`}
          value={pick ?? ""}
          onChange={(e) => setPick(e.target.value ? Number(e.target.value) : null)}
          aria-label="Window to read"
        >
          <option value="">The window behind {APP}</option>
          {windows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title} ({w.app})
            </option>
          ))}
        </select>
        <Button tone="primary" onClick={() => run(null)} disabled={busy}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
          Look
        </Button>
        <input
          className={`${inputClass} w-[72px]`}
          inputMode="numeric"
          placeholder="No."
          value={inside}
          onChange={(e) => setInside(e.target.value.replace(/\D/g, ""))}
          aria-label="Control number to look inside"
        />
        <Button onClick={() => run(within)} disabled={busy || !canWithin}>
          Look inside
        </Button>
      </div>
      {error && <p className="text-[13px] text-err-ink">{error}</p>}
      {look && <Summary look={look} />}
      {look && <ActRow look={look} />}
      {look ? (
        <pre className="max-h-[48vh] overflow-auto rounded-md border border-line bg-raised p-3 text-[12px] leading-[1.5] whitespace-pre-wrap">
          {look.list}
        </pre>
      ) : (
        !error && <p className="text-[13px] text-muted">Pick a window and press Look.</p>
      )}
      <Remembered />
    </Dialog>
  );
}

/** Steps the main session kept under the user's words, run again by voice. */
function Remembered() {
  const [list, setList] = useState<Routine[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api
      .screenRoutines()
      .then(setList)
      .catch(() => setList([]));
  useEffect(() => {
    void load();
  }, []);

  const forget = async (said: string) => {
    setError(null);
    try {
      await api.screenForgetRoutine(said);
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  if (!list) return null;
  return (
    <section aria-labelledby="remembered-h" className="space-y-1.5">
      <h3 id="remembered-h" className="text-[13px] font-medium">
        Remembered steps
      </h3>
      {list.length === 0 ? (
        <p className="text-[12px] text-muted">
          None yet. When the main session finishes a few screen steps you'll want again, it can keep them under your words;
          saying those words by voice then runs them here, asking you once.
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {list.map((r) => (
            <li key={r.said} className="flex items-center gap-2 px-2.5 py-1.5">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] truncate">"{r.said}"</p>
                <p className="text-[12px] text-muted truncate">
                  {r.app}, {r.steps.length} {r.steps.length === 1 ? "step" : "steps"}
                  {r.runs > 0 ? `, run ${r.runs} ${r.runs === 1 ? "time" : "times"}` : ""}
                </p>
              </div>
              <Button small tone="quiet" onClick={() => void forget(r.said)} aria-label={`Forget "${r.said}"`}>
                <X />
                Forget
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-[12px] text-err-ink">{error}</p>}
    </section>
  );
}

function Summary({ look }: { look: ScreenLook }) {
  const facts = [
    `state ${look.state}`,
    `${look.controls.length} controls`,
    `${look.text.length} text lines`,
    `${look.seen} elements walked`,
    `${look.ms} ms`,
    `about ${look.tokens} tokens`,
  ];
  return (
    <div className="space-y-0.5">
      <p className="text-[14px] font-medium truncate">
        {look.title || "Untitled window"} <span className="text-muted font-normal">{look.app}</span>
      </p>
      <p className="text-[12px] text-muted">{facts.join(", ")}</p>
      {look.capped && (
        <p className="text-[12px] text-wait">
          The list stopped at a limit. Type a control's number and press Look inside to see what's in it.
        </p>
      )}
    </div>
  );
}

const ACTIONS: ScreenAct["action"][] = [
  "press",
  "toggle",
  "expand",
  "collapse",
  "select",
  "focus",
  "scroll",
  "set",
  "type",
  "key",
];

/** Try one action on the current look, as the main session would. */
function ActRow({ look }: { look: ScreenLook }) {
  const [action, setAction] = useState<ScreenAct["action"]>("press");
  const [target, setTarget] = useState("");
  const [direction, setDirection] = useState<NonNullable<ScreenAct["direction"]>>("down");
  const [dryRun, setDryRun] = useState(false);
  const [text, setText] = useState("");
  const [keys, setKeys] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const t = target.trim();
  const off = /^o\d+$/i.test(t);
  const needsDir = action === "scroll" && !off;
  const writes = action === "set" || action === "type";
  const valid =
    (t === "" ? action === "scroll" || action === "key" : /^o?\d+$/i.test(t)) &&
    (!off || action === "scroll") &&
    (action !== "type" || text !== "") &&
    (action !== "key" || keys.trim() !== "");

  const send = async (confirmed: boolean) => {
    setBusy(true);
    setSaid(null);
    setConfirm(null);
    try {
      const r: ScreenActResult = await api.screenAct(
        {
          action,
          target: t || null,
          state: look.state,
          direction: needsDir ? direction : null,
          dryRun,
          text: writes ? text : null,
          keys: action === "key" ? keys : null,
        },
        confirmed,
      );
      if (r.confirm) {
        setConfirm(r.confirm);
        return;
      }
      setSaid({ text: r.said, ok: r.done || dryRun });
      // The window after the action (or now, when the list was out of date).
      if (r.look) openScreen(r.look);
    } catch (e) {
      setSaid({ text: String(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-line p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <MousePointerClick className="size-4 text-muted" />
        <select
          className={`${inputClass} w-[120px]`}
          value={action}
          onChange={(e) => setAction(e.target.value as ScreenAct["action"])}
          aria-label="Action"
        >
          {ACTIONS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <input
          className={`${inputClass} w-[88px]`}
          placeholder={action === "scroll" ? "No., oN or none" : action === "key" ? "No. or none" : "No."}
          value={target}
          onChange={(e) => setTarget(e.target.value.replace(/[^0-9oO]/g, ""))}
          aria-label="Control number, or o-number for an off-screen control"
        />
        {action === "key" && (
          <input
            className={`${inputClass} w-[120px]`}
            placeholder="ctrl+s, enter"
            value={keys}
            onChange={(e) => setKeys(e.target.value)}
            aria-label="Key to press, e.g. ctrl+s"
          />
        )}
        {needsDir && (
          <select
            className={`${inputClass} w-[96px]`}
            value={direction}
            onChange={(e) => setDirection(e.target.value as typeof direction)}
            aria-label="Scroll direction"
          >
            {(["down", "up", "left", "right"] as const).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-1.5 text-[13px] text-muted">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
          Dry run
        </label>
        <Button onClick={() => send(false)} disabled={busy || !valid}>
          {dryRun ? "Check" : "Do it"}
        </Button>
        <span className="text-[12px] text-muted">on {look.state}</span>
      </div>
      {writes && (
        <textarea
          className={`${inputClass} w-full min-h-[60px] font-mono text-[12.5px]`}
          placeholder={action === "set" ? "The field's new text (empty clears it)" : "Text to type; a line break presses Enter"}
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          aria-label={action === "set" ? "The field's new text" : "Text to type"}
        />
      )}
      {confirm && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-err/50 px-2.5 py-2">
          <p className="flex-1 text-[13px]">{confirm}</p>
          <Button small onClick={() => setConfirm(null)}>
            No
          </Button>
          <Button small tone="danger" onClick={() => send(true)} disabled={busy}>
            Yes, do it
          </Button>
        </div>
      )}
      {said && <p className={`text-[13px] whitespace-pre-wrap ${said.ok ? "text-text" : "text-err-ink"}`}>{said.text}</p>}
    </div>
  );
}
