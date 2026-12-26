import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Camera, Code2, Hand, ImagePlus } from "lucide-react";
import { api, type LiveState, type SlashCommand } from "../api";
import { AGENT_INFO } from "../agents";
import { getState, loadCommands, requestSignIn, useApp } from "../state";
import { IconButton } from "./ui";
import { MicButton } from "./MicButton";
import { ModelOffer } from "./ModelOffer";
import { needModel } from "../voiceModels";
import { flushDraft, getDraft, setDraft } from "../drafts";
import { sentPrompts, step, type Recall } from "../recall";
import { MOD, isWindows } from "../platform";
import {
  DEFAULT_MAX_SIDE,
  codeEnter,
  codeTab,
  fromCapture,
  getImages,
  inFence,
  readImage,
  readText,
  render,
  setImages,
  textIsEnough,
  withPictureText,
  wrapInCode,
  type Attachment,
  type Edit,
} from "../compose";
import { CapturePicker, CropDialog, PictureChip } from "./Pictures";
import { onAttachWindow } from "../commands";
import { onBox } from "../box";
import { APP } from "../name";

// Asked for once the window stands: a hint can wait.
const Nudge = lazy(() => import("./Nudge").then((m) => ({ default: m.Nudge })));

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
  const [images, setImagesState] = useState<Attachment[]>(() => getImages(taskId));
  const [caret, setCaret] = useState(0);
  const setImagesFor = (id: string, list: Attachment[]) => {
    setImages(id, list);
    if (shown.current === id) setImagesState(list);
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor was when the box lost focus, for speech typed in after. */
  const lastCaret = useRef<[number, number] | null>(null);
  /** Where Up has got to in the messages you sent here. */
  const recall = useRef<Recall | null>(null);
  /** A recalled message just went in: the cursor belongs at its front. */
  const toFront = useRef(false);
  const warmed = useRef(false);
  const remote = useApp((s) => s.commands[taskId]);
  const busy = state === "running" || state === "waiting" || state === "starting";
  const withEnter = useApp((s) => s.settings?.sendWithEnter ?? true);
  const agentLabel = useApp((s) => AGENT_INFO[s.tasks[taskId]?.agent ?? "claude"].label);
  const isLocal = useApp((s) => s.tasks[taskId]?.agent === "local");
  const takesImages = useApp((s) => (s.tasks[taskId]?.agent ?? "claude") === "claude");
  const coding = inFence(text, caret);
  const notices = useApp((s) => s.settings?.notices ?? false);
  const pics = useApp((s) => s.settings?.images);
  const maxSide = pics?.maxSide ?? DEFAULT_MAX_SIDE;
  const [cropping, setCropping] = useState<Attachment | null>(null);
  const [picking, setPicking] = useState(false);
  const [reading, setReading] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  // The box floats over the conversation; the conversation leaves room for it.
  useLayoutEffect(() => {
    const el = root.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const ro = new ResizeObserver(() => host.style.setProperty("--composer-h", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The box grows with what you type, up to 40% of the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    // Straight away, not on the next frame: a quick second Up needs it there.
    if (toFront.current) el.setSelectionRange(0, 0);
    toFront.current = false;
  }, [text, taskId]);

  /** Apply an edit from the code helpers and put the caret where it belongs. */
  const apply = (edit: Edit) => {
    setText(edit.text);
    setCaret(edit.caret);
    requestAnimationFrame(() => ref.current?.setSelectionRange(edit.caret, edit.caret));
  };

  const addImages = async (files: File[]) => {
    if (!files.length) return;
    if (!takesImages) {
      setError(`${agentLabel} sessions can't take images. Paste them into a Claude session.`);
      return;
    }
    const id = taskId;
    try {
      const read = await Promise.all(files.map((f) => readImage(f, maxSide)));
      setImagesFor(id, [...getImages(id), ...read]);
      setError(null);
      if (isWindows && (pics?.readText ?? true)) read.forEach((a) => void readItsText(id, a));
    } catch (e) {
      setError(`Couldn't read that image: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Swap one picture in a session's list for a newer copy of it. */
  const replace = (id: string, next: Attachment) =>
    setImagesFor(
      id,
      getImages(id).map((x) => (x.id === next.id ? next : x)),
    );

  /** OCR in the background; the chip shows it's reading. */
  const readItsText = async (id: string, a: Attachment) => {
    setReading((r) => new Set(r).add(a.id));
    try {
      const text = await readText(a);
      const now = getImages(id).find((x) => x.id === a.id);
      if (text && now) {
        const textOnly = (pics?.textWhenEnough ?? false) && textIsEnough(text);
        replace(id, { ...now, text, textOnly });
      }
    } catch {
      // No text is fine: the picture still goes.
    } finally {
      setReading((r) => {
        const n = new Set(r);
        n.delete(a.id);
        return n;
      });
    }
  };

  /** Change a picture; crops, size and marks need it made again. */
  const changePicture = async (id: string, a: Attachment, patch: Partial<Attachment>) => {
    const next = { ...a, ...patch };
    const redraw = "crop" in patch || "useOriginal" in patch || "showMarks" in patch;
    try {
      replace(id, redraw ? await render(next, maxSide) : next);
      // A new crop changes what the text should be.
      if ("crop" in patch && next.text?.source === "ocr" && isWindows) void readItsText(id, next);
    } catch (e) {
      setError(`Couldn't change that picture: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Picture a window and add it, with its text and marks. */
  const captureWindow = async (id: string, windowId: number) => {
    if (!takesImages) {
      setError(`${agentLabel} sessions can't take images. Capture into a Claude session.`);
      return;
    }
    setNotice("Capturing the window…");
    try {
      const cap = await api.captureWindow(windowId, pics?.readText ?? true, true);
      const a = await fromCapture(cap, maxSide, { textWhenEnough: pics?.textWhenEnough ?? false, marks: pics?.marks ?? false });
      setImagesFor(id, [...getImages(id), a]);
      setNotice(null);
      setError(null);
    } catch (e) {
      setNotice(null);
      setError(String(e));
    }
  };

  // "Capture <app>" said aloud lands here.
  // A viewer or a method put something in the box.
  useEffect(
    () =>
      onBox((id) => {
        if (id !== shown.current) return;
        setTextState(getDraft(id));
        setImagesState(getImages(id));
      }),
    [],
  );
  useEffect(() => onAttachWindow((target, windowId) => target === shown.current && void captureWindow(target, windowId)));

  useEffect(() => {
    // Each session keeps its own unsent text, with the cursor at its end.
    const draft = getDraft(taskId);
    recall.current = null;
    setTextState(draft);
    setImagesState(getImages(taskId));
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
    if ((!text.trim() && !images.length) || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      if (images.length || !(await runLocal(text))) {
        const id = taskId;
        const sentImages = images;
        const pictures = sentImages.filter((a) => !a.textOnly);
        await api.send(
          id,
          withPictureText(text, sentImages),
          pictures.map(({ mediaType, data, thumb }) => ({ mediaType, data, thumb })),
        );
        clearSent(id);
        // Keep any pasted while this one was going.
        setImagesFor(id, getImages(id).filter((a) => !sentImages.includes(a)));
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

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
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
    const el = e.currentTarget;
    const [from, to] = [el.selectionStart, el.selectionEnd];
    // Up with the cursor at the very front brings back what you sent here;
    // Down comes forward again. Anywhere else they move the cursor.
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing;
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && plain && from === 0 && to === 0) {
      const next = step(recall.current, e.key === "ArrowUp" ? -1 : 1, text, () => sentPrompts(getState().logs[taskId] ?? []));
      if (next) {
        e.preventDefault();
        recall.current = next.now;
        toFront.current = next.text !== text;
        setText(next.text);
        setCaret(0);
        // A recalled /command shouldn't open the menu, which takes the arrows.
        setMenuClosed(/^\/[\w:.-]*$/.test(next.text));
        return;
      }
    }
    // ` around a selection makes it `code` (or a ``` block over several lines).
    if (e.key === "`" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const edit = wrapInCode(text, from, to);
      if (edit) {
        e.preventDefault();
        apply(edit);
        return;
      }
    }
    // In a ``` block, Tab indents and Enter is a new line (Ctrl+Enter still sends).
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const edit = codeTab(text, from, to, e.shiftKey);
      if (edit) {
        e.preventDefault();
        apply(edit);
        return;
      }
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const edit = codeEnter(text, from, to);
      if (edit) {
        e.preventDefault();
        apply(edit);
        return;
      }
    }
    // Ctrl+Enter (Cmd+Enter on a Mac) always sends. Plain Enter sends too unless that's turned off;
    // Shift+Enter is always a new line. IME composition never sends.
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey || (withEnter && !e.shiftKey && !e.altKey))) {
      e.preventDefault();
      void send();
    }
  };

  const hint = coding
    ? `In a code block: Enter for a new line, ${MOD}+Enter to send`
    : `${withEnter ? "Enter to send, Shift+Enter for a new line" : `${MOD}+Enter to send`}${isLocal ? "" : ", / for commands"}${takesImages ? `, ${MOD}+V or drop to add a picture` : ""}`;

  return (
    <div ref={root} className="absolute inset-x-0 bottom-0 z-10 pointer-events-none">
      <div className="bg-linear-to-t from-base from-55% to-transparent pt-8 pb-3">
        <div className="max-w-[860px] mx-auto px-6 relative pointer-events-auto">
          {menuOpen && (
            <div
              role="listbox"
              aria-label="Commands and skills"
              className="absolute left-6 right-6 bottom-full mb-2 max-h-[300px] overflow-y-auto rounded-xl border border-line bg-panel shadow-xl py-1 z-10"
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
                  {c.local && <span className="text-[11px] text-accent shrink-0">{APP}</span>}
                </button>
              ))}
              {!remote?.length && (
                <p className="px-3 py-1.5 text-[12px] text-muted">
                  Your commands and skills appear once Claude Code has started in this folder.
                </p>
              )}
            </div>
          )}
          {cropping && (
            <CropDialog
              a={cropping}
              onClose={() => setCropping(null)}
              onDone={(crop) => {
                const a = getImages(taskId).find((x) => x.id === cropping.id);
                setCropping(null);
                if (a) void changePicture(taskId, a, { crop });
              }}
            />
          )}
          {picking && (
            <CapturePicker
              onClose={() => setPicking(false)}
              onPick={(w) => {
                setPicking(false);
                void captureWindow(taskId, w.id);
              }}
            />
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = "";
              void addImages(files);
            }}
          />
          {notices && !menuOpen && (
            <Suspense fallback={null}>
              <Nudge taskId={taskId} text={text} pictures={images.length} onError={setError} />
            </Suspense>
          )}
          <div
            className={`rounded-2xl border bg-panel shadow-[0_10px_34px_-12px_rgba(0,0,0,0.55)] transition-colors ${
              focused ? "border-accent/60" : "border-line"
            }`}
          >
            {images.length > 0 && (
              <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Pictures to send">
                {images.map((a) => (
                  <PictureChip
                    key={a.id}
                    a={a}
                    reading={reading.has(a.id)}
                    onChange={(patch) => void changePicture(taskId, a, patch)}
                    onRemove={() => setImagesFor(taskId, images.filter((x) => x !== a))}
                    onCrop={() => setCropping(a)}
                  />
                ))}
              </ul>
            )}
            <textarea
              data-message-box=""
              ref={ref}
              value={text}
              onFocus={() => {
                setFocused(true);
                warm();
              }}
              onBlur={(e) => {
                setFocused(false);
                lastCaret.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd];
              }}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
                if (!files.length) return;
                // A copied image can come with a file name or HTML too; the image is what's wanted.
                e.preventDefault();
                void addImages(files);
              }}
              onDragOver={(e) => {
                if ([...e.dataTransfer.items].some((i) => i.kind === "file" && i.type.startsWith("image/"))) e.preventDefault();
              }}
              onDrop={(e) => {
                const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
                if (!files.length) return;
                e.preventDefault();
                void addImages(files);
              }}
              onKeyDown={onKeyDown}
              rows={2}
              placeholder={
                busy ? `Add a follow-up. It's sent when ${agentLabel} finishes this step.` : isLocal ? `Message ${agentLabel}.` : `Message ${agentLabel}. Type / for commands and skills.`
              }
              className={`block w-full resize-none bg-transparent px-4 pt-3 pb-1 !outline-none placeholder:text-muted max-h-[40vh] ${
                coding ? "font-mono text-[13px]" : ""
              }`}
            />
            <div className="flex items-center gap-1 px-2 pb-2">
              {takesImages && (
                <>
                  {isWindows && (
                    <IconButton label="Capture a window" onClick={() => setPicking(true)} className="size-8 rounded-full">
                      <Camera />
                    </IconButton>
                  )}
                  <IconButton label="Add a picture from a file" onClick={() => fileInput.current?.click()} className="size-8 rounded-full">
                    <ImagePlus />
                  </IconButton>
                </>
              )}
              <MicButton compact onText={insertSpoken} onError={setError} />
              <span className="flex-1 min-w-0 truncate text-right text-[11.5px] text-muted px-2 inline-flex items-center justify-end gap-1" title={hint}>
                {coding && <Code2 className="size-3 shrink-0" aria-hidden />}
                <span className="truncate">{hint}</span>
              </span>
              {busy && (
                <IconButton label="Interrupt: stop this step" onClick={() => api.interrupt(taskId).catch((e) => setError(`Couldn't interrupt it: ${e}`))} className="size-8 rounded-full">
                  <Hand />
                </IconButton>
              )}
              <button
                type="button"
                onClick={() => void send()}
                disabled={(!text.trim() && !images.length) || sending}
                aria-label="Send"
                title="Send"
                className="grid place-items-center size-8 rounded-full bg-accent text-base hover:brightness-110 disabled:opacity-35 disabled:pointer-events-none transition [&_svg]:size-4"
              >
                <ArrowUp />
              </button>
            </div>
          </div>
          {notice && <p className="text-muted text-[13px] mt-1.5 px-2">{notice}</p>}
          {error &&
            (needModel(error) ? (
              <p className="mt-1.5 px-2">
                <ModelOffer {...needModel(error)!} onReady={() => setError(null)} />
              </p>
            ) : (
              <p className="text-err-ink text-[13px] mt-1.5 px-2 whitespace-pre-wrap">{error}</p>
            ))}
        </div>
      </div>
    </div>
  );
}
