import { Ban, Check, Circle, Loader2, Mic, X } from "lucide-react";
import type { Part } from "../checklist";
import { dismissPill, usePill } from "../commands";
import { selectTask } from "../state";
import { ModelOffer } from "./ModelOffer";

/** A longer screen task's parts, ticked off as they're done. */
function Parts({ parts }: { parts: Part[] }) {
  const at = parts.findIndex((p) => p.state === "todo");
  return (
    <ol aria-label="The list" className="mt-1.5 space-y-0.5 max-h-60 overflow-auto">
      {parts.map((p, i) => {
        const Icon = p.state === "done" ? Check : p.state === "blocked" ? Ban : Circle;
        const tone = p.state === "done" ? "text-run" : p.state === "blocked" ? "text-err-ink" : "text-muted/60";
        const how = p.state === "done" ? "done" : p.state === "blocked" ? "blocked" : i === at ? "now" : "to do";
        return (
          <li key={i} aria-current={i === at ? "step" : undefined} className="flex items-start gap-2 leading-snug">
            <Icon className={`size-3.5 mt-0.5 shrink-0 ${tone}`} aria-label={how} />
            <span className={`min-w-0 break-words ${i === at ? "" : "text-muted"}`}>
              {p.text}
              {p.why && <span className="text-muted"> ({p.why})</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * What a voice command is doing: listening (with a level that lights up when
 * the speech detector hears a voice), working it out, then what happened.
 * Sits near the top middle of the window, clear of the message box.
 */
export function CommandPill({ onSettings }: { onSettings: () => void }) {
  const p = usePill();
  if (p.phase === "idle") return null;
  const listening = p.phase === "listening";
  const parts = p.phase === "thinking" && p.parts?.length ? p.parts : null;
  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none" role="status" aria-live="polite" aria-atomic={!parts}>
      <div
        className={`pointer-events-auto flex items-center gap-2.5 max-w-[min(560px,90vw)] ${p.settings || parts ? "rounded-2xl" : "rounded-full"} border px-3.5 py-2 bg-panel shadow-[var(--c-shadow)] text-[13px] ${
          p.phase === "error" ? "border-err/50" : listening && p.speech ? "border-run/60" : "border-line"
        }`}
      >
        {listening ? (
          <>
            <Mic className={`size-4 shrink-0 ${p.speech ? "text-run" : "text-muted"}`} aria-hidden />
            <span className="flex items-end gap-[3px] h-4" aria-hidden>
              {[0.55, 1, 0.75, 0.9, 0.6].map((k, i) => (
                <span
                  key={i}
                  className={`w-[3px] rounded-full transition-[height] duration-75 ${p.speech ? "bg-run" : "bg-muted/60"}`}
                  style={{ height: `${Math.max(3, Math.round(16 * Math.min(1, p.level * k * 1.6)))}px` }}
                />
              ))}
            </span>
            <span className="text-muted">{p.speech ? "Listening" : p.ready ? "Hold the key and talk" : "Starting the mic…"}</span>
          </>
        ) : parts ? (
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Loader2 className="size-4 shrink-0 animate-spin text-muted" aria-hidden />
              <span className="truncate text-muted">{p.text}</span>
            </div>
            <Parts parts={parts} />
          </div>
        ) : p.phase === "thinking" ? (
          <>
            <Loader2 className="size-4 shrink-0 animate-spin text-muted" aria-hidden />
            <span className="truncate text-muted">{p.text || "Working out what you said…"}</span>
          </>
        ) : (
          <>
            {p.need ? (
              <ModelOffer id={p.need} message={p.text} />
            ) : p.open ? (
              <button className="truncate hover:underline text-left" onClick={() => void selectTask(p.open!)}>
                {p.text}
              </button>
            ) : p.settings ? (
              <>
                <span className="text-err-ink leading-snug">{p.text}</span>
                <button
                  className="shrink-0 rounded-full border border-line px-2.5 py-0.5 hover:bg-raised"
                  onClick={() => {
                    dismissPill();
                    onSettings();
                  }}
                >
                  Change key
                </button>
              </>
            ) : (
              <span className={`truncate ${p.phase === "error" ? "text-err-ink" : ""}`}>{p.text}</span>
            )}
            <button className="grid place-items-center size-5 shrink-0 rounded-full text-muted hover:text-text" onClick={dismissPill} aria-label="Close">
              <X className="size-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
