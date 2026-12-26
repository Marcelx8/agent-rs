import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ListRestart,
  Undo2,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  Circle,
  CircleDot,
  Eye,
  FoldVertical,
  Lightbulb,
  History,
  KeyRound,
  ListChecks,
  Map as MapIcon,
  Network,
  CircleAlert,
  RotateCcw,
  Timer,
  Unplug,
  Wifi,
  Zap,
  Route,
} from "lucide-react";
import { tokens } from "../context";
import { api, type Ask, type LogEntry, type Task } from "../api";
import { AGENT_INFO } from "../agents";
import { money, took, toolSummary, toolTitle } from "../format";
import { BOOTED_AT, refreshConnections, requestSignIn, changeSettings, jumped, selectTask, openFile, timed, useApp, useNow, useRenderTimer } from "../state";
import { ShownCards } from "./studio/Shown";
import { fileOf, isCreation, nameOf } from "../studio";
import { isRich, parseReply, REACTIONS, scVar } from "../session";
import { serviceFor, ServiceIcon } from "../services";
import { AskCard } from "./AskCard";
import { CodeBlock, Md } from "./Rich";
import { splitCode } from "../compose";
import { StreamMd } from "./StreamMd";
import { VoiceButtons } from "./VoiceButtons";
import { isFollowing, play } from "../voice";
import { follows, restAt, scrolled, type Hold } from "../scroll";
import { Button } from "./ui";
import { PieceGuard } from "./Crash";

type Block = Record<string, any>;
type Result = { text: string; isError: boolean };

/** Rows drawn at first; older ones come in with "Show earlier". */
/** Items drawn at first; more load as you scroll up. */
const WINDOW = 60;

interface Ctx {
  taskId: string;
  results: Map<string, Result>;
  decisions: Map<string, LogEntry>;
  /** Subagent activity, by the id of the Task call that started it. */
  children: Map<string, LogEntry[]>;
  pendingIds: Set<string>;
  pending: Ask[];
  flagged: Map<string, LogEntry>;
  /** The id of the newest to-do list; older ones fold up. */
  lastTodo: string | null;
  /** The AI's reaction to a message of yours, by that message's ts. */
  aiReacts: Map<number, string>;
}

/** One thing to draw: a log entry, or one block of an assistant message. */
type Item =
  | { key: string; type: "entry"; e: LogEntry; i: number }
  | { key: string; type: "text"; text: string; head: boolean; i: number }
  | { key: string; type: "thinking"; text: string; i: number }
  | { key: string; type: "tool"; b: Block; i: number };

function resultText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).join("\n");
  return c == null ? "" : JSON.stringify(c, null, 2);
}

/** A user line that isn't a tool result: command output, or the summary left after compaction. */
function userText(e: LogEntry): string | null {
  const c = e.message?.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c) || c.some((b: Block) => b.type === "tool_result")) return null;
  const t = c.filter((b: Block) => b.type === "text").map((b: Block) => b.text).join("\n");
  return t || null;
}

/** One result object per tool_result block, so rows drawn from it can skip redrawing. */
const resultCache = new WeakMap<Block, Result>();
function resultOf(b: Block): Result {
  let r = resultCache.get(b);
  if (!r) {
    r = { text: resultText(b.content), isError: !!b.is_error };
    resultCache.set(b, r);
  }
  return r;
}

function analyse(entries: LogEntry[]) {
  const results = new Map<string, Result>();
  const decisions = new Map<string, LogEntry>();
  const children = new Map<string, LogEntry[]>();
  const autos: LogEntry[] = [];
  let settledBefore = -1;
  let sessionFrom = 0;
  let lastTodo: string | null = null;
  const aiReacts = new Map<number, string>();
  const userReacts = new Map<number, string[]>();
  let lastPromptTs: number | null = null;
  entries.forEach((e, i) => {
    if (e.kind === "prompt") lastPromptTs = e.ts;
    if (e.kind === "reaction") userReacts.set(e.target, [...(userReacts.get(e.target) ?? []), e.emoji]);
    if (e.kind === "assistant" && !e.parent && lastPromptTs != null && !aiReacts.has(lastPromptTs)) {
      const first = ((e.message?.content ?? []) as Block[]).find((b) => b.type === "text" && b.text?.trim());
      const r = first ? parseReply(first.text).react : null;
      if (r) aiReacts.set(lastPromptTs, r);
    }
    if (e.kind === "result" || e.kind === "session_end") settledBefore = i;
    if (e.kind === "session_start") sessionFrom = i;
    if (e.parent && (e.kind === "assistant" || e.kind === "tool_result")) {
      const list = children.get(e.parent) ?? [];
      list.push(e);
      children.set(e.parent, list);
    }
    if (e.kind === "tool_result") {
      for (const b of (Array.isArray(e.message?.content) ? e.message.content : []) as Block[]) {
        if (b.type === "tool_result") results.set(b.tool_use_id, resultOf(b));
      }
    } else if (e.kind === "decision") decisions.set(e.requestId, e);
    else if (e.kind === "auto_allowed") autos.push(e);
    else if (e.kind === "assistant" && !e.parent) {
      for (const b of (e.message?.content ?? []) as Block[]) if (b.type === "tool_use" && b.name === "TodoWrite") lastTodo = b.id;
    }
  });
  const flagged = new Map<string, LogEntry>();
  // auto_allowed entries don't carry the tool_use id; match by tool and input.
  autos.forEach((a) => flagged.set(a.toolName + JSON.stringify(a.input), a));
  return { results, decisions, children, flagged, settledBefore, sessionFrom, lastTodo, aiReacts, userReacts };
}

/** Flatten the log into drawable items, top level only (subagents nest under their call). */
/** Is there anything to show once the lines meant for the app are out? */
function hasWords(text: string) {
  const r = parseReply(text);
  return !!(r.body || r.learn || r.show.length);
}

function itemize(entries: LogEntry[]): Item[] {
  const out: Item[] = [];
  // A failed resume says it once, on its own card: drop the start, stderr and exit lines before it.
  const folded = new Set<number>();
  entries.forEach((e, i) => {
    if (e.kind !== "resume_failed") return;
    for (let j = i - 1; j >= 0; j--) {
      const k = entries[j].kind;
      if (k !== "stderr" && k !== "session_end" && k !== "session_start") break;
      folded.add(j);
      if (k === "session_start") break;
    }
  });
  let head = true;
  entries.forEach((e, i) => {
    if (e.parent || folded.has(i)) return;
    if (e.kind === "prompt" || e.kind === "update" || e.kind === "result") head = true;
    if (e.kind === "assistant") {
      // An API error comes back as an assistant line; the result row or a card says it once.
      if (e.error) return;
      ((e.message?.content ?? []) as Block[]).forEach((b, j) => {
        if (b.type === "text" && b.text?.trim() && hasWords(b.text)) {
          out.push({ key: `${i}.${j}`, type: "text", text: b.text, head, i });
          head = false;
        } else if (b.type === "thinking" && b.thinking) out.push({ key: `${i}.${j}`, type: "thinking", text: b.thinking, i });
        else if (b.type === "tool_use") out.push({ key: `${i}.${j}`, type: "tool", b, i });
      });
      return;
    }
    if (e.kind === "tool_result" && !userText(e)) return;
    if (["init", "decision", "auto_allowed", "ask_cancelled"].includes(e.kind)) return;
    if (e.kind === "session_start" && !e.resume) return;
    // Reopening the app several times without a word in between says "Resumed" once.
    const last = out[out.length - 1];
    if (e.kind === "session_start" && last?.type === "entry" && last.e.kind === "session_start") return;
    out.push({ key: String(i), type: "entry", e, i });
  });
  return out;
}

export function Transcript({
  task,
  entries,
  streaming,
  pending,
  active,
}: {
  task: Task;
  entries: LogEntry[];
  streaming: string;
  pending: Ask[];
  active: boolean;
}) {
  useRenderTimer("transcript");
  const a = useMemo(() => timed("analyse", () => analyse(entries)), [entries]);
  const items = useMemo(() => timed("itemize", () => itemize(entries)), [entries]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.requestId)), [pending]);
  const [shown, setShown] = useState(WINDOW);
  useEffect(() => setShown(WINDOW), [task.id]);

  // Only the newest sign-in failure, crash or network error gets buttons.
  const lastProblem = useMemo(() => {
    let at = -1;
    entries.forEach((e, i) => {
      if (e.kind === "auth_error" || e.kind === "crash" || e.kind === "net_error" || e.kind === "resume_failed") at = i;
      else if (e.kind === "result" && !(e.result?.isError ?? e.result?.is_error)) at = -1;
    });
    return at;
  }, [entries]);
  // A result right after a sign-in failure or a dropped connection repeats its text.
  const quietResults = useMemo(() => {
    const set = new Set<number>();
    let problem = false;
    entries.forEach((e, i) => {
      if (e.kind === "auth_error" || e.kind === "net_error" || e.kind === "crash") problem = true;
      else if (e.kind === "prompt") problem = false;
      else if (e.kind === "result" && problem) {
        set.add(i);
        problem = false;
      }
    });
    return set;
  }, [entries]);
  const lastPrompt = useMemo(() => [...entries].reverse().find((e) => e.kind === "prompt")?.text as string | undefined, [entries]);
  // "Compacting" only shows until its boundary arrives.
  const compactingDone = useMemo(() => {
    const done = new Set<number>();
    let open: number | null = null;
    entries.forEach((e, i) => {
      if (e.kind === "system" && e.subtype === "compacting") open = i;
      if (e.kind === "system" && e.subtype === "compact_boundary" && open != null) {
        done.add(open);
        open = null;
      }
    });
    return done;
  }, [entries]);

  const ctx: Ctx = useMemo(
    () => ({
      taskId: task.id,
      results: a.results,
      decisions: a.decisions,
      children: a.children,
      pendingIds,
      pending,
      flagged: a.flagged,
      lastTodo: a.lastTodo,
      aiReacts: a.aiReacts,
    }),
    [task.id, a, pendingIds, pending],
  );

  // The view moves when you send and when the answer is done, not while it's
  // being written (see scroll.ts). A card that needs you still comes into view.
  const hold = useRef<Hold>("end");
  const lastReply = useRef<HTMLDivElement>(null);
  const easing = useRef(0);
  const lastSet = useRef(0);
  const boxOf = (b: HTMLElement) => ({ top: b.scrollTop, full: b.scrollHeight, view: b.clientHeight });
  const settle = (jump = false) => {
    const target = (b: HTMLElement) => {
      const el = lastReply.current;
      const reply = el ? el.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop : null;
      return restAt(hold.current, boxOf(b), reply);
    };
    const put = (b: HTMLElement, top: number) => {
      b.scrollTop = top;
      lastSet.current = b.scrollTop;
    };
    const box = scroller.current;
    if (!box) return;
    if (jump || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      cancelAnimationFrame(easing.current);
      easing.current = 0;
      put(box, target(box));
      return;
    }
    if (easing.current) return;
    const step = () => {
      const b = scroller.current;
      easing.current = 0;
      if (!b || hold.current === "free") return;
      const gap = target(b) - b.scrollTop;
      if (Math.abs(gap) < 1) return;
      const was = b.scrollTop;
      const far = Math.abs(gap) - 600;
      put(b, was + Math.sign(gap) * (far > 0 ? far : Math.max(1, Math.abs(gap) * 0.3)));
      // Stuck short of it (a rounded position): that's as close as it gets.
      if (b.scrollTop !== was) easing.current = requestAnimationFrame(step);
    };
    easing.current = requestAnimationFrame(step);
  };

  // Another session, or its history arriving: start at the bottom.
  const loaded = entries.length > 0;
  useLayoutEffect(() => {
    hold.current = "end";
    settle(true);
  }, [task.id, loaded]);
  // You sent something: show it, wherever you were.
  const sentAt = useMemo(() => [...entries].reverse().find((e) => e.kind === "prompt" && !e.from)?.ts, [entries]);
  useEffect(() => {
    hold.current = "end";
    settle();
  }, [sentAt]);
  // A card is waiting for your answer.
  useEffect(() => {
    if (pending.length && hold.current !== "free") {
      hold.current = "end";
      settle();
    }
  }, [pending.length]);
  // The turn is done: show its answer.
  const wasRunning = useRef(active);
  useEffect(() => {
    if (wasRunning.current && !active && hold.current !== "free") {
      hold.current = "reply";
      settle();
    }
    wasRunning.current = active;
  }, [active]);
  // Content that grows after it arrives (diagrams, charts, code) keeps its place.
  const content = useRef<HTMLDivElement>(null);
  const moves = useRef({ active, waiting: false });
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (heightBefore.current == null && follows(moves.current.active, moves.current.waiting, hold.current)) settle();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(easing.current);
      easing.current = 0;
    };
  }, [task.id]);

  // Loading earlier items keeps what you were reading where it was.
  const scroller = useRef<HTMLDivElement>(null);
  const heightBefore = useRef<number | null>(null);
  const showEarlier = () => {
    heightBefore.current = scroller.current?.scrollHeight ?? null;
    setShown((s) => s + WINDOW);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current != null) {
      el.scrollTop += el.scrollHeight - heightBefore.current;
      lastSet.current = el.scrollTop;
    }
    heightBefore.current = null;
  }, [shown]);

  // Opened at something that was said (from Ctrl+K): draw back to it, show it, light it up.
  const jump = useApp((s) => (s.jump?.taskId === task.id ? s.jump : null));
  useLayoutEffect(() => {
    if (!jump || !loaded) return;
    const at = items.findIndex((it) => (it.type === "text" || it.type === "entry") && entries[it.i].ts === jump.ts);
    if (at < 0) return jumped();
    const need = items.length - at + 8;
    if (need > shown) return setShown(need);
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>(`[data-ts="${jump.ts}"]`);
    if (box && el) {
      cancelAnimationFrame(easing.current);
      easing.current = 0;
      hold.current = "free";
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 72;
      lastSet.current = box.scrollTop;
      el.classList.remove("found");
      void el.offsetWidth;
      el.classList.add("found");
    }
    jumped();
  }, [jump, loaded, items, shown]);

  const hidden = Math.max(0, items.length - shown);
  const visible = hidden ? items.slice(hidden) : items;
  // Streaming text starts a new turn unless a reply already opened this one.
  let streamingHead = true;
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k];
    if (it.type === "text") {
      streamingHead = false;
      break;
    }
    if (it.type === "entry" && (it.e.kind === "prompt" || it.e.kind === "update")) break;
  }
  const settledAt = (i: number) => !active || i < a.settledBefore || i < a.sessionFrom;
  // Reactions sit under the newest reply; older replies show them on hover.
  const lastTextKey = [...items].reverse().find((it) => it.type === "text")?.key;
  // The answer to your last message, if it has one.
  const lastTurn = items.slice(items.map((it) => it.type === "entry" && it.e.kind === "prompt").lastIndexOf(true) + 1);
  const answerKey = [...lastTurn].reverse().find((it) => it.type === "text")?.key;
  // Read aloud: when a turn ends while you're watching, its last reply is read.
  const autoRead = useApp((s) => !!s.settings?.voice?.autoRead);
  const openedAt = useRef(Date.now());
  const wasActive = useRef(active);
  useEffect(() => {
    const ended = wasActive.current && !active;
    const started = !wasActive.current && active;
    wasActive.current = active;
    // A reply is on its way and will be read: load Kokoro now, not after it.
    if (started && autoRead) void api.voiceWarm("kokoro").catch(() => {});
    if (!ended || !autoRead || isFollowing(task.id)) return;
    const last = [...items].reverse().find((it) => it.type === "text");
    if (last?.type !== "text") return;
    const ts = entries[last.i]?.ts;
    if (ts == null || ts < openedAt.current) return;
    const { body } = parseReply(last.text, false);
    if (body) void play(`${task.id}:${ts}`, body);
  }, [active, autoRead, items, entries, task.id]);
  // Sent, and nothing back yet: say so, so a slow start doesn't look stuck.
  const lastItem = items[items.length - 1];
  const waitingSince =
    active && !streaming && pending.length === 0 && lastItem?.type === "entry" && (lastItem.e.kind === "prompt" || lastItem.e.kind === "update")
      ? lastItem.e.ts
      : null;
  moves.current = { active, waiting: waitingSince != null };

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        hold.current = scrolled(hold.current, boxOf(el), lastSet.current);
        lastSet.current = el.scrollTop;
        if (el.scrollTop < 300 && hidden > 0 && heightBefore.current == null) showEarlier();
      }}
      className="flex-1 min-h-0 overflow-y-auto"
    >
      <div ref={content} className="max-w-[880px] mx-auto px-6 pt-5 pb-[calc(var(--composer-h,140px)+12px)] space-y-2.5">
        {hidden > 0 && (
          <div className="text-center">
            <Button small tone="quiet" onClick={showEarlier}>
              Show earlier ({hidden})
            </Button>
          </div>
        )}
        {visible.map((it) => {
          if (it.type === "entry") {
            const e = it.e;
            if (e.kind === "auth_error")
              return <AuthErrorCard key={it.key} taskId={task.id} text={e.text} open={it.i === lastProblem && !active} retry={lastPrompt} />;
            if (e.kind === "resume_failed")
              return <ResumeFailedCard key={it.key} taskId={task.id} e={e} open={it.i === lastProblem && !active} />;
            if (e.kind === "crash" || e.kind === "net_error")
              return <TroubleCard key={it.key} taskId={task.id} e={e} open={it.i === lastProblem && !active} retry={e.retry ?? lastPrompt} />;
            if (e.kind === "system" && e.subtype === "compacting" && compactingDone.has(it.i)) return null;
            return (
              <PieceGuard key={it.key} what="this message" resetKey={e}>
                <div data-ts={e.kind === "prompt" ? e.ts : undefined} className="empty:hidden">
                  <EntryRow e={e} ctx={ctx} current={it.i >= a.sessionFrom} quiet={quietResults.has(it.i)} />
                </div>
              </PieceGuard>
            );
          }
          if (it.type === "text")
            return (
              <div key={it.key} ref={it.key === answerKey ? lastReply : undefined} data-ts={entries[it.i].ts} className="empty:hidden">
                <Reply
                  task={task}
                  text={it.text}
                  head={it.head}
                  target={entries[it.i].ts}
                  reacts={a.userReacts.get(entries[it.i].ts)}
                  showBar={!active && it.key === lastTextKey}
                />
              </div>
            );
          if (it.type === "thinking") return <Thinking key={it.key} text={it.text} />;
          return <ToolItem key={it.key} b={it.b} ctx={ctx} settled={settledAt(it.i)} />;
        })}
        {streaming && <Reply task={task} text={streaming} head={streamingHead} streaming />}
        {waitingSince != null ? (
          <Waiting task={task} since={waitingSince} />
        ) : (
          active && !streaming && pending.length === 0 && <Working task={task} />
        )}
        {!active && !streaming && <Restored task={task} entries={entries} hasProblem={lastProblem >= 0} />}
      </div>
    </div>
  );
}

// ---- Bubbles ----

/** A reply from the session, in its colour. Rich replies use the full width. */
const Reply = memo(function Reply({
  task,
  text,
  head,
  streaming,
  target,
  reacts,
  showBar,
}: {
  task: Task;
  text: string;
  head: boolean;
  streaming?: boolean;
  target?: number;
  reacts?: string[];
  showBar?: boolean;
}) {
  const { body, learn, show } = parseReply(text, streaming);
  if (!body && !learn && !show.length) return null;
  const wide = isRich(body);
  return (
    <div className="row group/reply flex flex-col items-start" style={scVar(task)}>
      {head && (
        <p className="flex items-center gap-1.5 text-[12px] text-muted mb-1 ml-1">
          <span className="swatch size-2 rounded-full" />
          <span className="font-medium text-text">{task.role === "main" ? "Main session" : task.name}</span>
          <span>{AGENT_INFO[task.agent].label}</span>
        </p>
      )}
      {body && (
        <div className={`bubble relative rounded-2xl rounded-tl-md px-4 py-2.5 ${wide ? "w-full" : "max-w-[min(680px,88%)]"}`}>
          {streaming ? <StreamMd text={body} /> : <Md text={body} />}
          {!!reacts?.length && (
            <span className="absolute -bottom-2.5 right-3 flex gap-0.5 rounded-full border border-line bg-panel px-1.5 text-[13px] leading-5" aria-label="Your reactions">
              {[...new Set(reacts)].join("")}
            </span>
          )}
        </div>
      )}
      {!!show.length && !streaming && <ShownCards taskId={task.id} lines={show} />}
      {learn && !streaming && <KeepChip text={learn} />}
      {target != null && !streaming && body && (
        <div className="flex flex-wrap items-center">
          <ReactionBar taskId={task.id} target={target} chosen={reacts} always={!!showBar} />
          <VoiceButtons id={`${task.id}:${target}`} text={body} always={!!showBar} />
        </div>
      )}
    </div>
  );
});

/** Quick feedback on a reply: each one tells the session what you mean, without typing. */
function ReactionBar({ taskId, target, chosen, always }: { taskId: string; target: number; chosen?: string[]; always: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div
      className={`mt-1.5 ml-1 flex items-center gap-0.5 transition-opacity ${
        always ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover/reply:opacity-100 focus-within:opacity-100"
      }`}
    >
      {REACTIONS.map((r) => {
        const on = chosen?.includes(r.emoji);
        return (
          <button
            key={r.emoji}
            title={r.label}
            aria-label={r.label}
            aria-pressed={on}
            disabled={busy != null}
            onClick={async () => {
              setBusy(r.emoji);
              setError(null);
              try {
                await api.react(taskId, r.emoji, target);
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(null);
              }
            }}
            className={`size-7 grid place-items-center rounded-full text-[14px] hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent ${
              on ? "bg-raised ring-1 ring-line" : ""
            } ${busy === r.emoji ? "animate-pulse" : ""}`}
          >
            {r.emoji}
          </button>
        );
      })}
      {error && <span className="ml-2 text-[12px] text-err-ink">{error}</span>}
    </div>
  );
}

/** The AI noticed a lasting preference: keep it, or not. Kept ones live in Settings. */
function KeepChip({ text }: { text: string }) {
  const settings = useApp((s) => s.settings);
  const key = `agentrs.learn.dismissed.${text}`;
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(key) === "1");
  const kept = settings?.learned?.some((l) => l.text.trim().toLowerCase() === text.trim().toLowerCase());
  if (dismissed && !kept) return null;
  return (
    <div className="mt-1.5 ml-1 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line px-3 py-1.5 text-[12.5px]">
      <Lightbulb className="size-3.5 text-muted" aria-hidden />
      <span className="text-muted">{kept ? "Kept:" : "Keep this for every session?"}</span>
      <span>{text}</span>
      {!kept && settings && (
        <>
          <Button
            small
            tone="quiet"
            onClick={() => changeSettings({ learned: [...(settings.learned ?? []), { text, at: Date.now() }] })}
          >
            Keep
          </Button>
          <Button
            small
            tone="quiet"
            onClick={() => {
              localStorage.setItem(key, "1");
              setDismissed(true);
            }}
          >
            No thanks
          </Button>
        </>
      )}
    </div>
  );
}

function UserBubble({ text, images, react }: { text: string; images?: string[]; react?: string }) {
  const pieces = useMemo(() => splitCode(text), [text]);
  return (
    <div className="row flex justify-end">
      <div className="relative max-w-[80%] min-w-0 rounded-2xl rounded-br-md bg-raised border border-line px-4 py-2.5 whitespace-pre-wrap prose-claude">
        {images && images.length > 0 && (
          <div className={`flex flex-wrap gap-2 justify-end ${text ? "mb-2" : ""}`}>
            {images.map((src, i) => (
              <img key={i} src={src} alt={`Pasted image ${i + 1}`} className="h-24 max-w-[180px] object-cover rounded-md border border-line bg-base" />
            ))}
          </div>
        )}
        {pieces.map((p, i) =>
          p.type === "text" ? (
            p.text
          ) : p.type === "code" ? (
            <code key={i}>{p.text}</code>
          ) : (
            <div key={i} className="whitespace-normal my-1 text-left [&_pre]:whitespace-pre">
              <CodeBlock lang={p.lang} code={p.code} />
            </div>
          ),
        )}
        {react && (
          <span
            className="absolute -bottom-2.5 left-3 rounded-full border border-line bg-panel px-1.5 text-[13px] leading-5"
            title="The AI's reaction"
            aria-label={`Reacted ${react}`}
          >
            {react}
          </span>
        )}
      </div>
    </div>
  );
}

/** A reaction you sent: shown on your side, short, like a message. */
function ReactionSent({ emoji }: { emoji: string }) {
  const r = REACTIONS.find((x) => x.emoji === emoji);
  return (
    <div className="row flex justify-end">
      <span className="rounded-full bg-raised border border-line px-3 py-1 text-[13px]">
        {emoji} <span className="text-muted">{r?.short}</span>
      </span>
    </div>
  );
}

function BriefBubble({ text }: { text: string }) {
  return (
    <div className="row flex flex-col items-start" style={{ ["--sc" as string]: "var(--c-accent)" }}>
      <p className="flex items-center gap-1.5 text-[12px] text-accent mb-1 ml-1">
        <Network className="size-3.5" />
        Brief from the main session
      </p>
      <div className="bubble rounded-2xl rounded-tl-md px-4 py-2.5 max-w-[88%] whitespace-pre-wrap">{text}</div>
    </div>
  );
}

/** What a method told this session: one line, with the whole brief a click away. */
function StageBrief({ text, stage }: { text: string; stage?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="row flex flex-col items-start" style={{ ["--sc" as string]: "var(--c-accent)" }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 text-[12.5px] text-accent ml-1 hover:underline underline-offset-2">
        <Route className="size-3.5" />
        {stage ? `Stage: ${stage}` : "From the method"}
        <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && <div className="bubble rounded-2xl rounded-tl-md px-4 py-2.5 mt-1.5 max-w-[88%] whitespace-pre-wrap text-[13.5px]">{text}</div>}
    </div>
  );
}

/** Before the first word of a reply arrives. */
function Waiting({ task, since }: { task: Task; since: number }) {
  const now = useNow(true) || Date.now();
  const secs = Math.max(0, Math.round((now - since) / 1000));
  if (secs < 2) return null;
  const label = AGENT_INFO[task.agent].label;
  const local = task.agent === "local";
  return (
    <div className="row flex items-center gap-2 text-[13px] text-muted" role="status" style={scVar(task)}>
      <span className="flex gap-1" aria-hidden>
        {[0, 1, 2].map((k) => (
          <span key={k} className="swatch size-1.5 rounded-full animate-pulse" style={{ animationDelay: `${k * 180}ms` }} />
        ))}
      </span>
      <span>
        {local ? `${label} is reading the conversation` : `Waiting for ${label}`}, {secs}s
        {local && secs >= 20 ? ". Long conversations take a while on a local model; Interrupt stops it." : ""}
      </span>
    </div>
  );
}

/** During a turn, between bursts of text: what it's doing and for how long. */
function Working({ task }: { task: Task }) {
  const live = useApp((s) => s.live[task.id]);
  const now = useNow(live?.state === "running");
  if (live?.state !== "running" || !live.since || !now || task.mode === "terminal") return null;
  const secs = (now - live.since) / 1000;
  if (secs < 3) return null;
  return (
    <div className="row flex items-center gap-2 text-[13px] text-muted" role="status" style={scVar(task)}>
      <span className="swatch size-1.5 rounded-full animate-pulse" aria-hidden />
      <span>
        {live.activity && live.stepSince
          ? `${live.activity} for ${took(now - live.stepSince)}, ${took(now - live.since)} into this turn`
          : `Working, ${took(now - live.since)} so far`}
      </span>
    </div>
  );
}

function Thinking({ text }: { text: string }) {
  return (
    <details className="row text-muted text-[13px] ml-1">
      <summary className="cursor-pointer select-none w-fit">Thinking</summary>
      <p className="whitespace-pre-wrap mt-1 pl-3 border-l-2 border-line">{text}</p>
    </details>
  );
}

// ---- Log entries that aren't replies ----

const EntryRow = memo(function EntryRow({ e, ctx, current, quiet }: { e: LogEntry; ctx: Ctx; current: boolean; quiet: boolean }) {
  switch (e.kind) {
    case "prompt":
      return e.from === "method" ? <StageBrief text={e.text} stage={e.stage} /> : e.from === "main" ? <BriefBubble text={e.text} /> : <UserBubble text={e.text} images={e.images} react={ctx.aiReacts.get(e.ts)} />;
    case "reaction":
      return e.sent ? <ReactionSent emoji={e.emoji} /> : null;
    case "update":
      return <UpdateCard e={e} />;
    case "tool_result":
      return <UserLine text={userText(e) ?? ""} />;
    case "ask": {
      const ask = e.ask as Ask;
      if (current && ctx.pendingIds.has(ask.requestId)) {
        const live = ctx.pending.find((p) => p.requestId === ask.requestId) ?? ask;
        return <AskCard ask={live} />;
      }
      const d = ctx.decisions.get(ask.requestId);
      const allowed = d && (d.decision === "allow" || d.decision === "always");
      return (
        <SystemLine
          text={
            d
              ? `${allowed ? "You allowed" : "You denied"} ${
                  d.decision === "always" ? `${d.alwaysKey ?? toolTitle(ask.toolName)} for the rest of this session` : toolTitle(ask.toolName)
                }${d.message ? `: "${d.message}"` : ""}`
              : `${toolTitle(ask.toolName)} was asked about, then the session ended.`
          }
        />
      );
    }
    case "result":
      return <ResultRow r={e.result} quiet={quiet} />;
    case "session_start":
      return e.resume ? <SystemLine text="Resumed the saved conversation." /> : null;
    case "session_end":
      return e.code === 0 || e.code == null ? null : <SystemLine text={`The session ended with exit code ${e.code}.`} tone="err" />;
    case "notice":
      return e.reset ? <Divider icon={<RotateCcw />} text={e.text || "New conversation"} /> : <SystemLine text={e.text} tone={e.tone === "err" ? "err" : undefined} icon={e.tone === "err" ? <CircleAlert /> : undefined} />;
    case "carry":
      return <CarriedOn e={e} />;
    case "system":
      if (e.subtype === "compact_boundary")
        return (
          <Divider
            icon={<FoldVertical />}
            text={`Conversation compacted${e.trigger === "auto" ? " to make room" : ""}${
              e.preTokens ? `, from about ${Math.round(e.preTokens / 1000)}k tokens` : ""
            }. Earlier details are summarised.`}
          />
        );
      if (e.subtype === "compacting") return <SystemLine text="Compacting the conversation to make room." icon={<FoldVertical className="animate-pulse" />} />;
      if (String(e.subtype).startsWith("task_"))
        return (
          <SystemLine
            icon={<Timer />}
            text={`Background task${e.status ? ` ${String(e.status).replace(/_/g, " ")}` : ""}${e.summary ? `: ${e.summary}` : ""}`}
          />
        );
      return null;
    case "stderr":
      return <p className="row font-mono text-[12px] text-muted whitespace-pre-wrap pl-1">{e.line}</p>;
    case "terminal_start":
      return <SystemLine text={e.resume ? "Terminal resumed." : "Terminal started."} />;
    case "terminal_end":
      return <SystemLine text="Terminal closed." />;
    default:
      return null;
  }
}, sameEntryRow);

/** A row redraws only when what it shows changed, not on every new log line. */
function sameEntryRow(p: { e: LogEntry; ctx: Ctx; current: boolean; quiet: boolean }, n: typeof p) {
  if (p.e !== n.e || p.current !== n.current || p.quiet !== n.quiet || p.ctx.taskId !== n.ctx.taskId) return false;
  if (n.e.kind === "prompt") return p.ctx.aiReacts.get(n.e.ts) === n.ctx.aiReacts.get(n.e.ts);
  if (n.e.kind === "ask") return p.ctx === n.ctx;
  return true;
}

/** Text Claude Code put in the user's turn: a slash command's output, or the summary after compaction. */
function UserLine({ text }: { text: string }) {
  const out = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text)?.[1];
  if (out != null)
    return out.trim() ? <pre className="row font-mono text-[12px] text-muted whitespace-pre-wrap pl-3 border-l-2 border-line ml-1">{out.trim()}</pre> : null;
  if (/^This session is being continued from a previous conversation/.test(text))
    return (
      <details className="row text-[13px] text-muted ml-1">
        <summary className="cursor-pointer select-none w-fit">What the summary kept</summary>
        <div className="mt-1 pl-3 border-l-2 border-line">
          <Md text={text} />
        </div>
      </details>
    );
  const name = /<command-name>(.*?)<\/command-name>/.exec(text)?.[1];
  return name ? <SystemLine text={`Ran ${name}`} /> : null;
}

/** Where the conversation went on in a fresh session: a quiet line, with the notes it took along. */
function CarriedOn({ e }: { e: LogEntry }) {
  const from = e.tokens ? ` from ${tokens(e.tokens)} tokens` : "";
  if (e.back) return <Divider icon={<Undo2 />} text={`Back in the session before${e.tokens ? `, at ${tokens(e.tokens)} tokens` : ""}`} />;
  return (
    <details className="group">
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden" title="Show the notes it took along">
        <Divider icon={<ListRestart />} text={`Carried on fresh${from}, with its notes and your latest messages`} />
      </summary>
      {e.text && (
        <div className="rounded-lg border border-line bg-panel px-3.5 py-2.5 mt-1 text-[13px]">
          <Md text={e.text} />
        </div>
      )}
    </details>
  );
}

function Divider({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="row flex items-center gap-3 text-[12.5px] text-muted py-1 [&_svg]:size-3.5 [&_svg]:shrink-0">
      <span className="h-px flex-1 bg-line" />
      {icon}
      <span className="text-center">{text}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function SystemLine({ text, tone, icon }: { text: string; tone?: "err"; icon?: ReactNode }) {
  return (
    <p className={`row flex items-start gap-1.5 text-[12.5px] pl-1 [&_svg]:size-3.5 [&_svg]:mt-0.5 [&_svg]:shrink-0 ${tone === "err" ? "text-err-ink" : "text-muted"}`}>
      {icon}
      {text}
    </p>
  );
}

// ---- Tool calls ----

const ToolItem = memo(function ToolItem({ b, ctx, settled }: { b: Block; ctx: Ctx; settled: boolean }) {
  const result = ctx.results.get(b.id);
  switch (b.name) {
    case "Task":
    case "Agent":
      return <SubagentCard b={b} ctx={ctx} result={result} settled={settled} />;
    case "TodoWrite":
      return <TodoCard todos={b.input?.todos ?? []} latest={b.id === ctx.lastTodo} />;
    case "ExitPlanMode":
      return <PlanCard plan={String(b.input?.plan ?? "")} result={result} />;
    case "EnterPlanMode":
      return <SystemLine icon={<MapIcon />} text="Switched to plan mode: it looks around and proposes a plan before changing anything." />;
    default: {
      const auto = ctx.flagged.get(b.name + JSON.stringify(b.input));
      return <ToolRow name={b.name} input={b.input} result={result} settled={settled} flagged={!!auto?.flagged} taskId={ctx.taskId} />;
    }
  }
}, sameToolItem);

/** Settled tool calls don't change; only the newest to-do list folding up does. */
function sameToolItem(p: { b: Block; ctx: Ctx; settled: boolean }, n: typeof p) {
  if (p.b !== n.b || !p.settled || !n.settled || p.ctx.taskId !== n.ctx.taskId) return p.ctx === n.ctx && p.b === n.b && p.settled === n.settled;
  return (p.b.id === p.ctx.lastTodo) === (n.b.id === n.ctx.lastTodo);
}

// Most rows of a long session; they redraw only when their own call or result changes.
const ToolRow = memo(function ToolRow({
  name,
  input,
  result,
  settled,
  flagged,
  taskId,
  compact,
}: {
  name: string;
  input: any;
  result?: Result;
  settled: boolean;
  flagged?: boolean;
  taskId?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = toolSummary(name, input);
  const service = serviceFor(name, input);
  const background = (name === "Bash" || name === "PowerShell") && input?.run_in_background;
  const file = fileOf(name, input);
  const preview = file && isCreation(file) && taskId;
  return (
    <div className={`row rounded-xl border ${flagged ? "border-wait/50" : "border-line"} ${compact ? "" : "bg-panel"}`}>
      <div className="flex items-center gap-2 pl-2 pr-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex-1 min-w-0 flex items-center gap-2 text-left" aria-expanded={open}>
          <ServiceIcon service={service} size={compact ? 18 : 22} />
          <span className="font-medium text-[13px] flex-none">{toolTitle(name)}</span>
          <span className="font-mono text-[12px] text-muted truncate flex-1">{summary}</span>
        </button>
        {background && (
          <span className="inline-flex items-center gap-1 text-[11.5px] text-accent flex-none">
            <Timer className="size-3" />
            In the background
          </span>
        )}
        {flagged && <span className="text-[11.5px] text-wait flex-none">For review</span>}
        {result?.isError && <span className="text-[11.5px] text-err-ink flex-none">Failed</span>}
        {!result && !settled && <span className="text-[11.5px] text-muted flex-none animate-pulse">Running</span>}
        {preview && (
          <button
            type="button"
            onClick={() => openFile({ taskId, path: file, name: nameOf(file) })}
            className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline flex-none [&_svg]:size-3.5"
          >
            <Eye />
            Open
          </button>
        )}
      </div>
      {open && (
        <div className="border-t border-line px-3 py-2 space-y-2">
          <pre className="font-mono text-[12px] whitespace-pre-wrap break-all max-h-56 overflow-auto">{JSON.stringify(input, null, 2)}</pre>
          {result && (
            <pre className={`font-mono text-[12px] whitespace-pre-wrap break-all max-h-72 overflow-auto ${result.isError ? "text-err-ink" : "text-muted"}`}>
              {result.text.slice(0, 20000) || "(no output)"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});

/** A subagent: its brief, its own steps folded inside, and what it came back with. */
function SubagentCard({ b, ctx, result, settled }: { b: Block; ctx: Ctx; result?: Result; settled: boolean }) {
  const [open, setOpen] = useState(false);
  const kids = ctx.children.get(b.id);
  const { steps, kidResults } = useMemo(() => {
    const steps: { key: string; text?: string; tool?: Block }[] = [];
    const kidResults = new Map<string, Result>();
    (kids ?? []).forEach((e, i) => {
      if (e.kind === "assistant") {
        ((e.message?.content ?? []) as Block[]).forEach((c, j) => {
          if (c.type === "tool_use") steps.push({ key: `${i}.${j}`, tool: c });
          else if (c.type === "text" && c.text?.trim()) steps.push({ key: `${i}.${j}`, text: c.text });
        });
      } else {
        for (const c of (Array.isArray(e.message?.content) ? e.message.content : []) as Block[])
          if (c.type === "tool_result") kidResults.set(c.tool_use_id, { text: resultText(c.content), isError: !!c.is_error });
      }
    });
    return { steps, kidResults };
  }, [kids]);
  const tools = steps.filter((s) => s.tool).length;
  const running = !result && !settled;
  const state = result ? (result.isError ? "Stopped with an error" : "Finished") : running ? "Working" : "Ended";
  const last = [...steps].reverse().find((s) => s.tool)?.tool;
  const kind = b.input?.subagent_type && b.input.subagent_type !== "general-purpose" ? String(b.input.subagent_type) : "Subagent";
  return (
    <div className="row rounded-xl border border-line bg-panel">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left">
        <span className="relative grid place-items-center size-[26px] shrink-0 rounded-[8px] bg-accent/14 text-accent-ink">
          <Bot className="size-[15px]" />
          {running && (
            <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
              <span className="lamp" data-state="running" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-[13px] shrink-0">{kind}</span>
            <span className="text-[13px] truncate">{b.input?.description}</span>
          </span>
          <span className={`block text-[12px] truncate ${result?.isError ? "text-err-ink" : "text-muted"}`}>
            {state}
            {tools ? `, ${tools} step${tools === 1 ? "" : "s"}` : ""}
            {running && last ? `. Now: ${toolTitle(last.name)} ${toolSummary(last.name, last.input)}` : ""}
          </span>
        </span>
        <ChevronRight className={`size-4 mt-1 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-line px-3 py-2.5 space-y-2">
          {b.input?.prompt && (
            <details className="text-[13px]">
              <summary className="cursor-pointer select-none text-muted w-fit">Its brief</summary>
              <p className="whitespace-pre-wrap mt-1 pl-3 border-l-2 border-line">{b.input.prompt}</p>
            </details>
          )}
          <div className="space-y-1.5 pl-3 border-l-2 border-accent/30">
            {steps.length === 0 && <p className="text-[12.5px] text-muted">{running ? "Starting" : "No steps were recorded."}</p>}
            {steps.map((s) =>
              s.tool ? (
                <ToolRow key={s.key} name={s.tool.name} input={s.tool.input} result={kidResults.get(s.tool.id)} settled={!running} compact taskId={ctx.taskId} />
              ) : (
                <div key={s.key} className="text-[13px] text-muted">
                  <Md text={s.text!} />
                </div>
              ),
            )}
          </div>
        </div>
      )}
      {result && !result.isError && result.text.trim() && (
        <div className="border-t border-line px-3.5 py-2.5 max-h-[340px] overflow-y-auto">
          <p className="text-[12px] text-muted mb-1">What it came back with</p>
          <Md text={result.text} />
        </div>
      )}
    </div>
  );
}

function TodoCard({ todos, latest }: { todos: { content: string; status: string; activeForm?: string }[]; latest: boolean }) {
  const done = todos.filter((t) => t.status === "completed").length;
  const [open, setOpen] = useState(latest);
  useEffect(() => setOpen(latest), [latest]);
  return (
    <div className="row rounded-xl border border-line bg-panel">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left">
        <ServiceIcon service={serviceFor("TodoWrite", {})} />
        <span className="font-medium text-[13px]">{latest ? "To-do list" : "Updated the to-do list"}</span>
        <span className="text-[12px] text-muted">
          {done} of {todos.length} done
        </span>
        <span className="ml-auto h-1.5 w-20 rounded-full bg-raised overflow-hidden" aria-hidden>
          <span className="block h-full bg-run rounded-full" style={{ width: `${todos.length ? (done / todos.length) * 100 : 0}%` }} />
        </span>
      </button>
      {open && (
        <ul className="border-t border-line px-3 py-2 space-y-1">
          {todos.map((t, i) => (
            <li key={i} className="flex items-start gap-2 text-[13px]">
              {t.status === "completed" ? (
                <Check className="size-3.5 mt-[3px] text-run shrink-0" aria-label="Done" />
              ) : t.status === "in_progress" ? (
                <CircleDot className="size-3.5 mt-[3px] text-accent shrink-0" aria-label="In progress" />
              ) : (
                <Circle className="size-3.5 mt-[3px] text-muted shrink-0" aria-label="Not started" />
              )}
              <span className={t.status === "completed" ? "text-muted line-through" : t.status === "in_progress" ? "font-medium" : ""}>
                {t.status === "in_progress" && t.activeForm ? t.activeForm : t.content}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlanCard({ plan, result }: { plan: string; result?: Result }) {
  const outcome = !result ? "Waiting for your go-ahead" : result.isError ? "You kept it in plan mode" : "You approved the plan";
  return (
    <div className="row rounded-xl border border-accent/40 bg-accent/5">
      <p className="flex items-center gap-2 px-3.5 pt-2.5 text-[13px]">
        <MapIcon className="size-4 text-accent" />
        <span className="font-medium">Plan</span>
        <span className={`text-[12px] ${result?.isError ? "text-wait" : result ? "text-run" : "text-muted"}`}>{outcome}</span>
      </p>
      <div className="px-3.5 py-2.5">
        <Md text={plan} />
      </div>
    </div>
  );
}

// ---- Problems ----

/** Claude refused the login: say so plainly and offer the fix. */
function AuthErrorCard({ taskId, text, open, retry }: { taskId: string; text: string; open: boolean; retry?: string }) {
  const check = useApp((s) => s.claudeLogin.check);
  const fixed = !!check?.ok;
  return (
    <div className="row rounded-xl border border-err/40 bg-err-wash px-3.5 py-3">
      <p className="flex items-center gap-2 font-medium">
        <KeyRound className="size-4 text-err-ink" />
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
          {retry && <SendAgain taskId={taskId} text={retry} primary={fixed} />}
        </div>
      )}
    </div>
  );
}

/** The CLI stopped mid-turn, or the network dropped. Nothing is lost: offer to carry on. */
function TroubleCard({ taskId, e, open, retry }: { taskId: string; e: LogEntry; open: boolean; retry?: string }) {
  const crash = e.kind === "crash";
  return (
    <div className="row rounded-xl border border-wait/40 bg-wait-wash px-3.5 py-3">
      <p className="flex items-center gap-2 font-medium">
        {crash ? <Zap className="size-4 text-wait" /> : <Unplug className="size-4 text-wait" />}
        {crash ? "The session stopped in the middle of a turn" : "The connection dropped"}
      </p>
      <p className="text-[13px] text-muted mt-1">
        {crash
          ? `The program exited${e.code != null ? ` with code ${e.code}` : ""}. The conversation is saved; sending again picks it up where it was.`
          : "Claude couldn't be reached for this turn. Nothing was lost."}
      </p>
      {!crash && e.text && <p className="font-mono text-[12px] text-muted mt-1.5 break-words">{e.text}</p>}
      {open && (
        <div className="flex gap-2 mt-2.5">
          {retry && <SendAgain taskId={taskId} text={retry} primary />}
          <Button small tone="quiet" onClick={() => void refreshConnections()}>
            <Wifi />
            Check connections
          </Button>
        </div>
      )}
    </div>
  );
}

function SendAgain({ taskId, text, primary, label = "Send again" }: { taskId: string; text: string; primary?: boolean; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <Button
        small
        tone={primary ? "primary" : "quiet"}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            await api.send(taskId, text);
          } catch (e) {
            setErr(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <RotateCcw />
        {label}
      </Button>
      {err && <span className="text-err-ink text-[12.5px] self-center">{err}</span>}
    </>
  );
}

/**
 * After the app was closed: say plainly that the conversation is saved and the next
 * message carries on, or that the app closed in the middle of a turn.
 */
function Restored({ task, entries, hasProblem }: { task: Task; entries: LogEntry[]; hasProblem: boolean }) {
  if (task.mode !== "chat" || !task.sessionId || hasProblem || entries.length === 0) return null;
  // Only about a conversation from an earlier run of the app.
  const before = entries.filter((e) => e.ts < BOOTED_AT);
  const since = entries.filter((e) => e.ts >= BOOTED_AT);
  if (before.length === 0 || since.some((e) => e.kind === "prompt")) return null;
  // Opening a session already resumes it, which shows its own line.
  const reopened = since.some((e) => e.kind === "session_start");
  let lastPrompt = -1;
  let lastResult = -1;
  before.forEach((e, i) => {
    if (e.kind === "prompt" || e.kind === "update") lastPrompt = i;
    // A turn you ended yourself isn't one the app cut short.
    if (
      e.kind === "result" ||
      e.kind === "auth_error" ||
      e.kind === "crash" ||
      e.kind === "net_error" ||
      e.kind === "resume_failed" ||
      (e.kind === "notice" && (e.ended || e.text === "Ended the session. Your next message picks the conversation back up."))
    )
      lastResult = i;
  });
  const cutOff = lastPrompt > lastResult;
  if (cutOff)
    return (
      <div className="row rounded-xl border border-line bg-panel px-3.5 py-3">
        <p className="flex items-center gap-2 font-medium">
          <History className="size-4 text-accent" />
          The app was closed while this session was working
        </p>
        <p className="text-[13px] text-muted mt-1">
          Everything up to that point is saved. Carrying on reopens the same conversation and asks it to finish what it was doing.
        </p>
        <div className="flex gap-2 mt-2.5">
          <SendAgain taskId={task.id} text="The app was closed while you were working. Carry on where you left off." primary label="Carry on" />
        </div>
      </div>
    );
  if (reopened) return null;
  return <Divider icon={<History />} text="Saved from last time. Your next message picks up this conversation where it left off." />;
}

/** Claude couldn't open the saved conversation: say what happens next. */
function ResumeFailedCard({ taskId, e, open }: { taskId: string; e: LogEntry; open: boolean }) {
  return (
    <div className="row rounded-xl border border-wait/40 bg-wait-wash px-3.5 py-3">
      <p className="flex items-center gap-2 font-medium">
        <History className="size-4 text-wait" />
        Couldn't pick up the saved conversation
      </p>
      <p className="text-[13px] text-muted mt-1">
        Claude no longer has it, for example because it was cleared or made on another computer. The history above stays here,
        but Claude won't remember it. Your next message starts a new conversation in the same folder.
      </p>
      {e.text && <p className="font-mono text-[12px] text-muted mt-1.5 break-words">{e.text}</p>}
      {open && e.retry && (
        <div className="flex gap-2 mt-2.5">
          <SendAgain taskId={taskId} text={e.retry} primary label="Send it in a new conversation" />
        </div>
      )}
    </div>
  );
}

/** A note from the app to the main session about one of its sessions. */
function UpdateCard({ e }: { e: LogEntry }) {
  const task = useApp((s) => (e.taskId ? s.tasks[e.taskId] : undefined));
  const body = String(e.text ?? "")
    .replace(/^\[agent-rs\]\s*/, "")
    .replace(/\s*Its reply:\s*<session-output>\n?/, "\n\n")
    .replace(/\n?<\/session-output>\s*$/, "");
  const [head, ...rest] = body.split("\n\n");
  return (
    <div className="row rounded-xl border border-line bg-panel px-3 py-2" style={scVar(task)}>
      <div className="flex items-center gap-2 text-[12.5px]">
        {task ? <span className="swatch size-2 rounded-full shrink-0" /> : <Network className="size-3.5 text-accent shrink-0" />}
        <span className="flex-1 text-muted">{head}</span>
        {task && (
          <button type="button" className="flex items-center gap-0.5 text-[12px] text-accent hover:underline shrink-0" onClick={() => selectTask(task.id)}>
            Open
            <ArrowUpRight className="size-3.5" />
          </button>
        )}
      </div>
      {rest.length > 0 && <p className="text-[13px] whitespace-pre-wrap mt-1 line-clamp-6">{rest.join("\n\n")}</p>}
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
    r.is_error ? "Stopped with an error" : raw.subtype === "interrupted" ? "Stopped" : "Done",
    secs != null ? `${secs}s` : null,
    r.num_turns ? `${r.num_turns} turn${r.num_turns === 1 ? "" : "s"}` : null,
    money(r.total_cost_usd ?? 0) || null,
  ].filter(Boolean);
  return (
    <>
      {r.is_error && r.result && !quiet && <p className="row text-err-ink text-[13px] whitespace-pre-wrap">{r.result}</p>}
      <div className={`row flex items-center gap-3 text-[12px] py-0.5 ${r.is_error ? "text-err-ink" : "text-muted"}`}>
        <span className="h-px flex-1 bg-line" />
        <ListChecks className="size-3.5 opacity-70" />
        <span>{parts.join(", ")}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
    </>
  );
}
