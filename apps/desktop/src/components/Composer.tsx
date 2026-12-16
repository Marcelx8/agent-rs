import { useEffect, useMemo, useRef, useState } from "react";
import { CircleStop, Hand, SendHorizontal, Slash } from "lucide-react";
import { api, type LiveState, type SlashCommand } from "../api";
import { AGENT_INFO } from "../agents";
import { loadCommands, requestSignIn, useApp } from "../state";
import { Button } from "./ui";
import { MicButton } from "./MicButton";
import { ModelOffer } from "./ModelOffer";
import { needModel } from "../voiceModels";
import { flushDraft, getDraft, setDraft } from "../drafts";
import { MOD } from "../platform";

/** Commands agent-rs handles itself; Claude's own versions only work in its terminal screen. */
const LOCAL: (SlashCommand & { local: true })[] = [
  { name: "model", description: "Switch this session's model, e.g. /model sonnet", argumentHint: "<alias>", local: true },
  { name: "login", description: "Sign in to Claude again, for every session", local: true },
  { name: "clear", description: "Start a new conversation in this session", local: true },
];

type Item = SlashCommand & { local?: boolean };

export function Composer({ taskId, state }: { taskId: string; state: LiveState }) {
  const [text, setTextState] = useState(() => getDraft(taskId));
  /** The session the box is showing; replies can land after a switch. */
  const shown = useRef(taskId);
  shown.current = taskId;
  const setText = (v: string) => {
    setTextState(v);
    setDraft(taskId, v);
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor was when the box lost focus, for speech typed in after. */
  const lastCaret = useRef<[number, number] | null>(null);
  const warmed = useRef(false);
  const remote = useApp((s) => s.commands[taskId]);
  const busy = state === "running" || state === "waiting" || state === "starting";
  const withEnter = useApp((s) => s.settings?.sendWithEnter ?? true);
  const agentLabel = useApp((s) => AGENT_INFO[s.tasks[taskId]?.agent ?? "claude"].label);
  const isLocal = useApp((s) => s.tasks[taskId]?.agent === "local");
  const live = busy || state === "idle";

  useEffect(() => {
    // Each session keeps its own unsent text, with the cursor at its end.
    const draft = getDraft(taskId);
    setTextState(draft);
    requestAnimationFrame(() => ref.current?.setSelectionRange(draft.length, draft.length));
    return () => flushDraft(taskId);
  }, [taskId]);

  useEffect(() => {
    ref.current?.focus();
    setError(null);
    setNotice(null);
    warmed.current = false;
    void loadCommands(taskId).catch(() => {});
  }, [taskId]);

  // "/name" with no space yet opens the menu.
  const query = /^\/([\w:.-]*)$/.exec(text)?.[1];
  const items = useMemo<Item[]>(() => {
    if (query === undefined) return [];
    const own = new Set(LOCAL.map((c) => c.name));
    const all: Item[] = [...LOCAL, ...(remote ?? []).filter((c) => !own.has(c.name))];
    const q = query.toLowerCase();
    return all
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, 50);
  }, [query, remote]);
  const menuOpen = items.length > 0 && !menuClosed;

  useEffect(() => {
    setMenuIndex(0);
    if (query === undefined) setMenuClosed(false);
  }, [query]);

  // What you said goes in where the cursor is, with a space either side as needed.
  const insertSpoken = (spoken: string) => {
    const el = ref.current;
    const sel = el && document.activeElement === el ? [el.selectionStart, el.selectionEnd] : lastCaret.current;
    const at = Math.min(sel?.[0] ?? text.length, text.length);
    const end = Math.min(sel?.[1] ?? text.length, text.length);
    const before = text.slice(0, at);
    const after = text.slice(end);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const tail = after && !/^\s/.test(after) ? " " : "";
    const next = before + lead + spoken + tail + after;
    setText(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const caret = (before + lead + spoken).length;
      el.setSelectionRange(caret, caret);
    });
  };

  const warm = () => {
    // Start Claude Code in the background so commands, skills and hooks are
    // loaded before the first message, like opening a terminal tab.
    if (warmed.current || state !== "stopped") return;
    warmed.current = true;
    void api.warmSession(taskId).catch(() => {});
  };

  /** Handle agent-rs's own commands. True when the text was one of them. */
  const runLocal = async (raw: string): Promise<boolean> => {
    const m = /^\/(model|login|clear)\b\s*([\s\S]*)$/.exec(raw.trim());
    if (!m) return false;
    const [, cmd, arg] = m;
    if (cmd === "login") {
      requestSignIn("claude");
    } else if (cmd === "clear") {
      await api.newConversation(taskId);
    } else if (!arg.trim()) {
      setNotice("Type a model after /model, such as opus, sonnet or haiku, or use the model menu above.");
      return true;
    } else {
      const v = arg.trim();
      await api.setModel(taskId, v === "default" ? null : v);
    }
    clearSent(taskId);
    return true;
  };

  /** Empty the box for a message that went, even if you've moved on. */
  const clearSent = (id: string) => {
    setDraft(id, "");
    if (shown.current === id) setTextState("");
  };

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      if (!(await runLocal(text))) {
        await api.send(taskId, text);
        clearSent(taskId);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  const pick = (c: Item) => {
    setText(`/${c.name} `);
    setMenuClosed(true);
    ref.current?.focus();
  };

  return (
    <div className="border-t border-line bg-panel">
      <div className="max-w-[860px] mx-auto px-6 py-3 relative">
        {menuOpen && (
          <div
            role="listbox"
            aria-label="Commands and skills"
            className="absolute left-6 right-6 bottom-full mb-1 max-h-[300px] overflow-y-auto rounded-lg border border-line bg-panel shadow-xl py-1 z-10"
          >
            {items.map((c, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === menuIndex}
                key={c.name}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(c);
                }}
                onMouseEnter={() => setMenuIndex(i)}
                className={`w-full text-left px-3 py-1.5 flex items-baseline gap-3 ${i === menuIndex ? "bg-raised" : ""}`}
              >
                <span className="font-mono text-[13px] shrink-0">
                  /{c.name}
                  {c.argumentHint ? <span className="text-muted"> {c.argumentHint}</span> : null}
                </span>
                <span className="text-[12.5px] text-muted truncate flex-1">{c.description}</span>
                {c.local && <span className="text-[11px] text-accent shrink-0">agent-rs</span>}
              </button>
            ))}
            {!remote?.length && (
              <p className="px-3 py-1.5 text-[12px] text-muted">
                Your commands and skills appear once Claude Code has started in this folder.
              </p>
            )}
          </div>
        )}
        <textarea
          ref={ref}
          value={text}
          onFocus={warm}
          onBlur={(e) => (lastCaret.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd])}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (menuOpen) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = items.length;
                setMenuIndex((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey)) {
                e.preventDefault();
                pick(items[menuIndex]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setMenuClosed(true);
                return;
              }
            }
            // Ctrl+Enter (Cmd+Enter on a Mac) always sends. Plain Enter sends too unless that's turned off;
            // Shift+Enter is always a new line. IME composition never sends.
            if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey || (withEnter && !e.shiftKey && !e.altKey))) {
              e.preventDefault();
              void send();
            }
          }}
          rows={3}
          placeholder={
            busy ? `Add a follow-up. It's sent when ${agentLabel} finishes this step.` : isLocal ? `Message ${agentLabel}.` : `Message ${agentLabel}. Type / for commands and skills.`
          }
          className="w-full resize-y min-h-[64px] max-h-[40vh] rounded-md border border-line bg-base px-3 py-2 outline-none focus:border-accent placeholder:text-muted"
        />
        <div className="flex items-center gap-2 mt-2">
          <Button tone="primary" onClick={send} disabled={!text.trim() || sending}>
            <SendHorizontal />
            Send
          </Button>
          <MicButton onText={insertSpoken} onError={setError} />
          <span className="text-[12px] text-muted flex items-center gap-1">
            {withEnter ? (
              <>
                <kbd>Enter</kbd>
                <span className="mx-1">to send,</span>
                <kbd>Shift</kbd> <kbd>Enter</kbd>
                <span className="mx-1">for a new line{isLocal ? "" : ","}</span>
              </>
            ) : (
              <>
                <kbd>{MOD}</kbd> <kbd>Enter</kbd>
                <span className="mx-1">to send{isLocal ? "" : ","}</span>
              </>
            )}
            {!isLocal && (
              <>
                <Slash className="size-3" aria-hidden />
                <span>for commands</span>
              </>
            )}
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
        {notice && <p className="text-muted text-[13px] mt-2">{notice}</p>}
        {error &&
          (needModel(error) ? (
            <p className="mt-2">
              <ModelOffer {...needModel(error)!} onReady={() => setError(null)} />
            </p>
          ) : (
            <p className="text-err text-[13px] mt-2 whitespace-pre-wrap">{error}</p>
          ))}
      </div>
    </div>
  );
}
