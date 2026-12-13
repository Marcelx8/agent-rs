import { memo, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Ask, LogEntry } from "../api";
import { money, toolSummary, toolTitle } from "../format";
import { AskCard } from "./AskCard";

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

export function Transcript({ entries, streaming, pending, active }: { entries: LogEntry[]; streaming: string; pending: Ask[]; active: boolean }) {
  const { results, decisions, autos, settledBefore, sessionFrom } = useMemo(() => build(entries), [entries]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.requestId)), [pending]);
  const flagged = useMemo(() => {
    const m = new Map<string, LogEntry>();
    // auto_allowed entries don't carry the tool_use id; match by tool and input.
    autos.forEach((a) => m.set(a.toolName + JSON.stringify(a.input), a));
    return m;
  }, [autos]);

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
        {entries.map((e, i) => (
          <Row key={i} e={e} settled={!active || i < settledBefore || i < sessionFrom} current={i >= sessionFrom} results={results} decisions={decisions} pendingIds={pendingIds} pending={pending} flagged={flagged} />
        ))}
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
      return (
        <div className="rounded-lg bg-raised border border-line px-3.5 py-2.5 whitespace-pre-wrap">{e.text}</div>
      );
    case "assistant":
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
      return <ResultRow r={e.result} />;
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

function ResultRow({ r }: { r: any }) {
  if (!r) return null;
  const secs = r.duration_ms ? Math.round(r.duration_ms / 1000) : null;
  const parts = [
    r.is_error ? "Stopped with an error" : "Done",
    secs != null ? `${secs}s` : null,
    r.num_turns ? `${r.num_turns} turns` : null,
    money(r.total_cost_usd ?? 0) || null,
  ].filter(Boolean);
  return (
    <>
    {r.is_error && r.result && <p className="text-err text-[13px] whitespace-pre-wrap">{r.result}</p>}
    <div className={`flex items-center gap-3 text-[12.5px] ${r.is_error ? "text-err" : "text-muted"}`}>
      <span className="h-px flex-1 bg-line" />
      <span>{parts.join(", ")}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
    </>
  );
}
