import { useEffect, useState } from "react";
import { RefreshCw, ScanEye } from "lucide-react";
import { api, type ScreenLook, type WindowInfo } from "../api";
import { closeScreen, openScreen, useApp } from "../state";
import { Button, Dialog, inputClass } from "./ui";

/** What a look found, shown the way the main session reads it. A debug view:
 * nothing here clicks or types. */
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
        What agent-rs reads from a window's accessibility tree, exactly as the main session would get it. Read only: nothing
        is clicked or typed. Password fields show their name, never their value.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${inputClass} flex-1 min-w-[220px]`}
          value={pick ?? ""}
          onChange={(e) => setPick(e.target.value ? Number(e.target.value) : null)}
          aria-label="Window to read"
        >
          <option value="">The window behind agent-rs</option>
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
      {error && <p className="text-[13px] text-err">{error}</p>}
      {look && <Summary look={look} />}
      {look ? (
        <pre className="max-h-[48vh] overflow-auto rounded-md border border-line bg-raised p-3 text-[12px] leading-[1.5] whitespace-pre-wrap">
          {look.list}
        </pre>
      ) : (
        !error && <p className="text-[13px] text-muted">Pick a window and press Look.</p>
      )}
    </Dialog>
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
