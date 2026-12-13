import { memo, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpRight, KeyRound, Network, RotateCcw } from "lucide-react";
import { api, type Ask, type LogEntry } from "../api";
import { money, toolSummary, toolTitle } from "../format";
import { requestSignIn, selectTask, useApp } from "../state";
import { AskCard } from "./AskCard";
import { Button } from "./ui";

type Block = Record<string, any>;

/** Turn the raw log into rows to draw. Tool results are attached to their calls. */
function build(entries: LogEntry[]) {
  const results = new Map<string, { text: string; isError: boolean }>();
  const decisions = new Map<string, LogEntry>();
  const autos: LogEntry[] = [];
  // Tool calls made before this point finished, with or without a result line.
  let settledBefore = -1;
  // Asks from an earlier process can't be answered any more.
  let sessionFrom = 0;
  entries.forEach((e, i) => {
    if (e.kind === "result" || e.kind === "session_end") settledBefore = i;
    if (e.kind === "session_start") sessionFrom = i;
  });
  for (const e of entries) {
    if (e.kind === "tool_result") {
      for (const b of (e.message?.content ?? []) as Block[]) {
        if (b.type === "tool_result") results.set(b.tool_use_id, { text: resultText(b.content), isError: !!b.is_error });
      }
    } else if (e.kind === "decision") decisions.set(e.requestId, e);
    else if (e.kind === "auto_allowed") autos.push(e);
  }
  return { results, decisions, autos, settledBefore, sessionFrom };
}

function resultText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).join("\n");
  return c == null ? "" : JSON.stringify(c, null, 2);
}

export function Transcript({
  taskId,
  entries,
  streaming,
  pending,
  active,
}: {
  taskId: string;
  entries: LogEntry[];
  streaming: string;
  pending: Ask[];
  active: boolean;
}) {
  const { results, decisions, autos, settledBefore, sessionFrom } = useMemo(() => build(entries), [entries]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.requestId)), [pending]);
  const flagged = useMemo(() => {
    const m = new Map<string, LogEntry>();
    // auto_allowed entries don't carry the tool_use id; match by tool and input.
    autos.forEach((a) => m.set(a.toolName + JSON.stringify(a.input), a));
    return m;
  }, [autos]);
  // Only the newest sign-in failure gets buttons; a later turn settles it.
  const lastAuth = useMemo(() => {
    let at = -1;
    entries.forEach((e, i) => {
      if (e.kind === "auth_error") at = i;
      else if (e.kind === "result" && !(e.result?.isError ?? e.result?.is_error)) at = -1;
    });
    return at;
  }, [entries]);
  // A result right after a sign-in failure repeats its text.
  const marked = useMemo(() => {
    let auth = false;
    return entries.map((e) => {
      if (e.kind === "auth_error") auth = true;
      else if (e.kind === "prompt") auth = false;
      else if (e.kind === "result" && auth) {
        auth = false;
        return { ...e, afterAuth: true };
      }
      return e;
    });
  }, [entries]);
  const lastPrompt = useMemo(() => [...entries].reverse().find((e) => e.kind === "prompt")?.text as string | undefined, [entries]);

  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [entries.length, streaming, pending.length]);

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="flex-1 min-h-0 overflow-y-auto"
    >
      <div className="max-w-[860px] mx-auto px-6 py-5 space-y-3">
        {marked.map((e, i) =>
          e.kind === "auth_error" ? (
            <AuthErrorCard key={i} taskId={taskId} text={e.text} open={i === lastAuth && !active} retry={lastPrompt} />
          ) : (
          <Row key={i} e={e} settled={!active || i < settledBefore || i < sessionFrom} current={i >= sessionFrom} results={results} decisions={decisions} pendingIds={pendingIds} pending={pending} flagged={flagged} />
          ),
        )}
        {streaming && (
          <div className="prose-claude">
            <Markdown remarkPlugins={[remarkGfm]}>{streaming}</Markdown>
          </div>
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

const Row = memo(function Row({
  e,
  settled,
  current,
  results,
  decisions,
  pendingIds,
  pending,
  flagged,
}: {
  e: LogEntry;
  settled: boolean;
  current: boolean;
  results: Map<string, { text: string; isError: boolean }>;
  decisions: Map<string, LogEntry>;
  pendingIds: Set<string>;
  pending: Ask[];
  flagged: Map<string, LogEntry>;
}) {
  switch (e.kind) {
    case "prompt":
      return e.from === "main" ? (
        <div className="rounded-lg bg-raised border border-line px-3.5 py-2.5">
          <p className="flex items-center gap-1.5 text-[12px] text-accent mb-1">
            <Network className="size-3.5" />
            Brief from the main session
          </p>
          <p className="whitespace-pre-wrap">{e.text}</p>
        </div>
      ) : (
        <div className="rounded-lg bg-raised border border-line px-3.5 py-2.5 whitespace-pre-wrap">{e.text}</div>
      );
    case "update":
      return <UpdateCard e={e} />;
    case "assistant":
      // An API error comes back as an assistant line; the result row (or the
      // sign-in card) says it once.
      if (e.error) return null;
      return (
        <>
          {((e.message?.content ?? []) as Block[]).map((b, j) => {
            if (b.type === "text" && b.text?.trim())
              return (
                <div key={j} className="prose-claude">
                  <Markdown remarkPlugins={[remarkGfm]}>{b.text}</Markdown>
                </div>
              );
            if (b.type === "thinking" && b.thinking)
              return (
                <details key={j} className="text-muted text-[13px]">
                  <summary className="cursor-pointer select-none">Thinking</summary>
                  <p className="whitespace-pre-wrap mt-1">{b.thinking}</p>
                </details>
              );
            if (b.type === "tool_use") {
              const auto = flagged.get(b.name + JSON.stringify(b.input));
              return <ToolRow key={j} name={b.name} input={b.input} result={results.get(b.id)} settled={settled} flagged={!!auto?.flagged} />;
            }
            return null;
          })}
        </>
      );
    case "ask": {
      const ask = e.ask as Ask;
      if (current && pendingIds.has(ask.requestId)) {
        const live = pending.find((p) => p.requestId === ask.requestId) ?? ask;
        return <AskCard ask={live} />;
      }
      const d = decisions.get(ask.requestId);
      const allowed = d && (d.decision === "allow" || d.decision === "always");
      return (
        <p className="text-[13px] text-muted pl-1">
          {d
            ? `${allowed ? "You allowed" : "You denied"} ${d.decision === "always" ? `${d.alwaysKey ?? toolTitle(ask.toolName)} for the rest of this task` : toolTitle(ask.toolName)}${
                d.message ? `: "${d.message}"` : ""
              }`
            : `${toolTitle(ask.toolName)} was asked about, then the session ended.`}
        </p>
      );
    }
    case "result":
      return <ResultRow r={e.result} quiet={!!e.afterAuth} />;
    case "session_start":
      return e.resume ? <SystemLine text="Resumed the saved conversation." /> : null;
    case "session_end":
      return <SystemLine text={e.code === 0 || e.code == null ? "Session closed." : `Claude Code exited with code ${e.code}.`} tone={e.code ? "err" : undefined} />;
    case "notice":
      return <SystemLine text={e.text} />;
    case "stderr":
      return <p className="font-mono text-[12px] text-muted whitespace-pre-wrap pl-1">{e.line}</p>;
    case "terminal_start":
      return <SystemLine text={e.resume ? "Terminal resumed." : "Terminal started."} />;
    case "terminal_end":
      return <SystemLine text="Terminal closed." />;
    default:
      return null;
  }
});

/** Claude refused the login: say so plainly and offer the fix. */
function AuthErrorCard({ taskId, text, open, retry }: { taskId: string; text: string; open: boolean; retry?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const check = useApp((s) => s.claudeLogin.check);
  const fixed = !!check?.ok;
  return (
    <div className="rounded-lg border border-err/40 bg-err-wash px-3.5 py-3">
      <p className="flex items-center gap-2 font-medium">
        <KeyRound className="size-4 text-err" />
        Claude didn't accept your login
      </p>
      <p className="text-[13px] text-muted mt-1">
        {open
          ? fixed
            ? "Your login works now. Send the message again to carry on."
            : "The saved sign-in has expired or was replaced. Sign in again here and every session uses the new login."
          : "Claude refused the login for this turn."}
      </p>
      <p className="font-mono text-[12px] text-muted mt-1.5 break-words">{text}</p>
      {open && (
        <div className="flex gap-2 mt-2.5">
          {!fixed && (
            <Button small tone="primary" onClick={() => requestSignIn("claude")}>
              <KeyRound />
              Sign in again
            </Button>
          )}
          {retry && (
            <Button
              small
              tone={fixed ? "primary" : "quiet"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErr(null);
                try {
                  await api.send(taskId, retry);
                } catch (e) {
                  setErr(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RotateCcw />
              Send again
            </Button>
          )}
        </div>
      )}
      {err && <p className="text-err text-[12.5px] mt-1.5">{err}</p>}
    </div>
  );
}

/** A note from the app to the main session about one of its sessions. */
function UpdateCard({ e }: { e: LogEntry }) {
  const task = useApp((s) => (e.taskId ? s.tasks[e.taskId] : undefined));
  const body = String(e.text ?? "").replace(/^\[agent-rs\]\s*/, "");
  const [head, ...rest] = body.split("\n\n");
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2">
      <div className="flex items-center gap-2 text-[12.5px]">
        <Network className="size-3.5 text-accent shrink-0" />
        <span className="flex-1 text-muted">{head}</span>
        {task && (
          <button
            type="button"
            className="flex items-center gap-0.5 text-[12px] text-accent hover:underline shrink-0"
            onClick={() => selectTask(task.id)}
          >
            Open
            <ArrowUpRight className="size-3.5" />
          </button>
        )}
      </div>
      {rest.length > 0 && <p className="text-[13px] whitespace-pre-wrap mt-1 line-clamp-6">{rest.join("\n\n")}</p>}
    </div>
  );
}

function SystemLine({ text, tone }: { text: string; tone?: "err" }) {
  return <p className={`text-[12.5px] pl-1 ${tone === "err" ? "text-err" : "text-muted"}`}>{text}</p>;
}

function ToolRow({ name, input, result, settled, flagged }: { name: string; input: any; result?: { text: string; isError: boolean }; settled: boolean; flagged: boolean }) {
  const [open, setOpen] = useState(false);
  const summary = toolSummary(name, input);
  return (
    <div className={`rounded-md border ${flagged ? "border-wait/50" : "border-line"} bg-panel`}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-baseline gap-2 px-3 py-1.5 text-left">
        <span className="font-medium text-[13px] flex-none">{toolTitle(name)}</span>
        <span className="font-mono text-[12px] text-muted truncate flex-1">{summary}</span>
        {flagged && <span className="text-[11.5px] text-wait flex-none">For review</span>}
        {result?.isError && <span className="text-[11.5px] text-err flex-none">Failed</span>}
        {!result && !settled && <span className="text-[11.5px] text-muted flex-none">Running</span>}
      </button>
      {open && (
        <div className="border-t border-line px-3 py-2 space-y-2">
          <pre className="font-mono text-[12px] whitespace-pre-wrap break-all max-h-56 overflow-auto">{JSON.stringify(input, null, 2)}</pre>
          {result && (
            <pre className={`font-mono text-[12px] whitespace-pre-wrap break-all max-h-72 overflow-auto ${result.isError ? "text-err" : "text-muted"}`}>
              {result.text.slice(0, 20000) || "(no output)"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function ResultRow({ r: raw, quiet }: { r: any; quiet?: boolean }) {
  if (!raw) return null;
  // The log keeps the app's camelCase fields; read Claude's own names too.
  const r = {
    result: raw.result as string | null,
    is_error: raw.isError ?? raw.is_error,
    duration_ms: raw.durationMs ?? raw.duration_ms,
    num_turns: raw.numTurns ?? raw.num_turns,
    total_cost_usd: raw.totalCostUsd ?? raw.total_cost_usd,
  };
  const secs = r.duration_ms ? Math.round(r.duration_ms / 1000) : null;
  const parts = [
    r.is_error ? "Stopped with an error" : "Done",
    secs != null ? `${secs}s` : null,
    r.num_turns ? `${r.num_turns} turn${r.num_turns === 1 ? "" : "s"}` : null,
    money(r.total_cost_usd ?? 0) || null,
  ].filter(Boolean);
  return (
    <>
    {r.is_error && r.result && !quiet && <p className="text-err text-[13px] whitespace-pre-wrap">{r.result}</p>}
    <div className={`flex items-center gap-3 text-[12.5px] ${r.is_error ? "text-err" : "text-muted"}`}>
      <span className="h-px flex-1 bg-line" />
      <span>{parts.join(", ")}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
    </>
  );
}
