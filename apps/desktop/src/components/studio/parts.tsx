import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AudioLines, Box, Drum, File, FileCode2, FileText, Film, Globe, Image, MoreHorizontal, Shapes, Table2, PersonStanding, Workflow } from "lucide-react";
import { api, type Opened, type Task } from "../../api";
import { addToBox } from "../../box";
import { readImage } from "../../compose";
import { getState, studioFull, type StudioFile } from "../../state";
import type { Kind } from "../../studio";
import { IconButton } from "../ui";

const ICONS: Record<Kind, typeof File> = {
  page: Globe,
  model: Box,
  video: Film,
  audio: AudioLines,
  image: Image,
  table: Table2,
  data: Table2,
  doc: FileText,
  code: FileCode2,
  other: File,
  beat: Drum,
  scene: Shapes,
  character: PersonStanding,
  flow: Workflow,
};
export function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  const I = ICONS[kind];
  return <I className={className} aria-hidden />;
}

/** A picture on its way to the message box, stopping at the mark-up step first. */
export interface Shot {
  blob: Blob;
  name: string;
  note: string;
}

interface Ctx {
  task: Task;
  /** Puts words in this session's message box. */
  tell: (text: string) => void;
  /** Takes a picture to the mark-up step. */
  shoot: (shot: Shot) => void;
  /** Says something went wrong, under the header. */
  fail: (e: unknown) => void;
}
export const StudioContext = createContext<Ctx | null>(null);
export const useStudio = () => useContext(StudioContext)!;

/** Adds a note, or a picture with one, to the session's message box. */
export async function toBox(taskId: string, text: string, shot?: { blob: Blob; name: string }) {
  const side = getState().settings?.images.maxSide;
  const pic = shot && (await readImage(new window.File([shot.blob], shot.name, { type: shot.blob.type }), side));
  addToBox(taskId, text, pic ? [pic] : []);
  if (!getState().studio.full) focusBox();
}

/** To the message box, with the cursor after the note so you can go on typing. */
export function focusBox() {
  studioFull(false);
  setTimeout(() => {
    const box = document.querySelector<HTMLTextAreaElement>("textarea[data-message-box]");
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, 30);
}

/**
 * A file, kept as it is on disk: when a session changes it, it's opened
 * again. `version` goes up each time, `gone` says it was deleted.
 */
export function useFile(file: StudioFile) {
  const [got, setGot] = useState<{ opened: Opened; version: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const { taskId, path } = file;
  const again = useRef<() => void>(() => {});

  useEffect(() => {
    let live = true;
    let at: string | null = null; // what's shown now
    let next: string | null = null; // seen once, waiting for it to settle
    let version = 0;
    setGot(null);
    setError(null);
    setGone(false);
    const open = async () => {
      try {
        const opened = await api.studioOpen(taskId, path);
        const now = (await api.studioStat(taskId, path)).join();
        if (!live) return;
        at = now;
        setGot({ opened, version: ++version });
        setError(null);
        setGone(false);
      } catch (e) {
        if (live) setError(String(e));
      }
    };
    again.current = open;
    void open();
    const timer = setInterval(async () => {
      if (at == null || document.hidden) return;
      try {
        const now = (await api.studioStat(taskId, path)).join();
        if (!live) return;
        setGone(false);
        if (now === at) next = null;
        // The same twice: whoever is writing it is done.
        else if (now === next) {
          next = null;
          await open();
        } else next = now;
      } catch {
        if (live) setGone(true);
      }
    }, 700);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [taskId, path]);

  return { opened: got?.opened ?? null, version: got?.version ?? 0, error, gone, reload: useCallback(() => again.current(), []) };
}

/** Where a note says something is: its path in the session's folder, or in full. */
export const whereIs = (o: Opened, task: Task) => (o.taskId === task.id ? o.path : o.full);

/** A row of tools under the header. */
export function Bar({ children, bottom }: { children: ReactNode; bottom?: boolean }) {
  return <div className={`flex flex-wrap items-center gap-1 px-3 min-h-10 py-1 shrink-0 ${bottom ? "border-t" : "border-b"} border-line text-[13px]`}>{children}</div>;
}
export const Gap = () => <span className="flex-1" />;

/** An icon button that stays pressed. */
export function Tool({ label, on, onClick, children, disabled }: { label: string; on?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <IconButton label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={on ? "!bg-raised !text-accent" : ""}>
      {children}
    </IconButton>
  );
}

/** Small facts in a row, separated by space, not by dots. */
export function Facts({ items }: { items: (string | null | undefined | false)[] }) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted tabular-nums">
      {items.filter(Boolean).map((t, i) => (
        <span key={i}>{t}</span>
      ))}
    </p>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="h-full grid place-items-center p-8 text-center">
      <div className="max-w-[340px]">
        <div className="mx-auto mb-3 grid place-items-center size-11 rounded-xl bg-raised text-muted [&_svg]:size-5">{icon}</div>
        <p className="font-medium mb-1">{title}</p>
        <div className="text-[13px] text-muted space-y-3">{children}</div>
      </div>
    </div>
  );
}

/** A menu that closes on a click elsewhere or Esc. */
export function Menu({ label, icon = <MoreHorizontal />, items }: { label: string; icon?: ReactNode; items: ({ label: string; icon?: ReactNode; run: () => void } | false)[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), e.preventDefault(), setOpen(false));
    // A click inside a page's frame reaches the app only as losing the keyboard.
    const left = () => setOpen(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("blur", left);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
      window.removeEventListener("blur", left);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <IconButton label={label} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        {icon}
      </IconButton>
      {open && (
        <div role="menu" className="absolute right-0 top-full mt-1 z-30 min-w-[210px] rounded-lg border border-line bg-panel p-1" style={{ boxShadow: "var(--c-shadow)" }}>
          {items.map(
            (i) =>
              i && (
                <button
                  key={i.label}
                  type="button"
                  role="menuitem"
                  onClick={() => (setOpen(false), i.run())}
                  className="w-full flex items-center gap-2 rounded-md px-2 h-8 text-left text-[13px] hover:bg-raised [&_svg]:size-[15px] [&_svg]:shrink-0 [&_svg]:text-muted"
                >
                  {i.icon}
                  {i.label}
                </button>
              ),
          )}
        </div>
      )}
    </div>
  );
}

/** A colour of the theme, for what draws on a canvas. */
export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't make the picture."))), "image/png"));
