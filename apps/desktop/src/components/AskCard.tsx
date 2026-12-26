import { useState } from "react";
import { Check, X } from "lucide-react";
import { api, type Ask, type Decision } from "../api";
import { RISK_LABEL, toolSummary, toolTitle } from "../format";
import { Button, inputClass } from "./ui";

/** A permission ask from Claude Code. `compact` is the version in the rail. */
export function AskCard({ ask, taskName, compact, onOpen }: { ask: Ask; taskName?: string; compact?: boolean; onOpen?: () => void }) {
  const [denying, setDenying] = useState(false);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = toolSummary(ask.toolName, ask.input);
  const canAlways = ask.verdict === "ask";

  const answer = async (d: Decision, message?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.respond(ask.taskId, ask.requestId, d, message);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (denying || busy || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    // Ctrl+N and the like are the app's own.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "y") answer("allow");
    if (e.key === "n") {
      // The note opens before the letter lands, and would start with it.
      e.preventDefault();
      setDenying(true);
    }
  };

  return (
    <div
      tabIndex={0}
      onKeyDown={onKey}
      className={`rounded-lg border border-wait/60 bg-wait-wash ${compact ? "p-2.5" : "p-3.5"}`}
    >
      {compact && taskName && (
        <button type="button" onClick={onOpen} className="block text-[12px] text-muted hover:text-text mb-1 truncate max-w-full">
          {taskName}
        </button>
      )}
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="font-medium">{toolTitle(ask.toolName)}</span>
        <span className={`text-[12px] ${ask.risk === "irreversible" || ask.risk === "external" ? "text-err-ink" : "text-muted"}`}>
          {RISK_LABEL[ask.risk]}
        </span>
      </div>
      {!compact && ask.description && ask.description !== summary && <p className="text-muted mt-1">{ask.description}</p>}
      {summary && (
        <pre
          className={`font-mono text-[12.5px] mt-1.5 whitespace-pre-wrap break-all rounded-md bg-base/70 px-2 py-1.5 ${
            compact ? "max-h-16 overflow-hidden" : "max-h-64 overflow-auto"
          }`}
        >
          {summary}
        </pre>
      )}
      {!compact && ask.toolName === "Edit" && typeof ask.input.new_string === "string" && (
        <EditPreview oldText={String(ask.input.old_string ?? "")} newText={String(ask.input.new_string)} />
      )}
      {!compact && ask.toolName === "Write" && typeof ask.input.content === "string" && (
        <pre className="font-mono text-[12px] mt-1.5 max-h-48 overflow-auto rounded-md bg-base/70 px-2 py-1.5 whitespace-pre-wrap">
          {String(ask.input.content).slice(0, 4000)}
        </pre>
      )}
      {denying ? (
        <div className="mt-2 space-y-2">
          <input
            autoFocus
            className={inputClass}
            placeholder="Tell Claude why, or what to do instead (optional)"
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) answer("deny", why);
              if (e.key === "Escape") setDenying(false);
            }}
          />
          <div className="flex gap-2 flex-wrap">
            <Button small tone="danger" disabled={busy} onClick={() => answer("deny", why)}>
              Deny and let it continue
            </Button>
            <Button small tone="quiet" disabled={busy} onClick={() => answer("deny_and_stop", why)}>
              Deny and stop
            </Button>
            <Button small tone="quiet" onClick={() => setDenying(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex gap-2 flex-wrap">
          <Button small tone="wait" disabled={busy} onClick={() => answer("allow")}>
            <Check />
            Allow
          </Button>
          {canAlways && (
            <Button small className="!h-auto min-h-7 py-0.5 text-left" disabled={busy} onClick={() => answer("always")} title={`Allow ${alwaysWhat(ask)} for the rest of this task`}>
              {compact ? "Always" : `Always allow ${alwaysWhat(ask)} here`}
            </Button>
          )}
          <Button small tone="danger" disabled={busy} onClick={() => setDenying(true)}>
            <X />
            Deny
          </Button>
        </div>
      )}
      {error && <p className="text-err-ink text-[12px] mt-1.5">{error}</p>}
    </div>
  );
}

function alwaysWhat(ask: Ask): string {
  if (ask.toolName === "Bash" || ask.toolName === "PowerShell") {
    return ask.risk === "external" ? "commands that reach outside" : "commands that change local files";
  }
  return toolTitle(ask.toolName);
}

function EditPreview({ oldText, newText }: { oldText: string; newText: string }) {
  const clip = (s: string) => (s.length > 3000 ? s.slice(0, 3000) + "\n..." : s);
  return (
    <div className="mt-1.5 font-mono text-[12px] rounded-md overflow-hidden border border-line max-h-64 overflow-y-auto">
      {oldText && <pre className="px-2 py-1.5 whitespace-pre-wrap bg-err-wash">{clip(oldText)}</pre>}
      <pre className="px-2 py-1.5 whitespace-pre-wrap bg-[color-mix(in_srgb,var(--c-run)_12%,transparent)]">{clip(newText)}</pre>
    </div>
  );
}
