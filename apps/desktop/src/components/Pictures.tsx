import { useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, Crop, FileText, Hash, Loader2, Maximize2, Search, X } from "lucide-react";
import { api, type WindowInfo } from "../api";
import { costLabel, type Attachment, type Rect } from "../compose";
import { Button, Dialog, inputClass } from "./ui";

const n = (v: number) => v.toLocaleString();

/**
 * One picture waiting to go: its thumbnail, what it will cost, and what can
 * be done to it before it's sent.
 */
export function PictureChip({
  a,
  reading,
  onChange,
  onRemove,
  onCrop,
}: {
  a: Attachment;
  reading: boolean;
  onChange: (patch: Partial<Attachment>) => void;
  onRemove: () => void;
  onCrop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLLIElement>(null);
  const { now, was } = costLabel(a);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  const cost = a.textOnly ? "Text only" : now < was ? `≈ ${n(now)}, was ${n(was)}` : `≈ ${n(now)}`;
  return (
    <li ref={box} className="relative group/thumb">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={`${a.name}. ${a.textOnly ? "Only its text is sent." : `About ${n(now)} tokens as sent.`} Click for options.`}
        className="block rounded-md border border-line bg-base overflow-hidden hover:border-muted focus-visible:border-accent"
      >
        <img src={a.thumb} alt={a.name} className={`h-16 max-w-[120px] object-cover ${a.textOnly ? "opacity-40" : ""}`} />
        <span className="flex items-center gap-1 px-1.5 h-5 text-[11px] text-muted tabular-nums bg-panel border-t border-line whitespace-nowrap">
          {reading && <Loader2 className="size-3 animate-spin" aria-label="Reading its text" />}
          {a.textOnly && <FileText className="size-3" aria-hidden />}
          {cost}
        </span>
      </button>
      <button
        type="button"
        aria-label={`Remove ${a.name}`}
        title="Remove"
        onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 grid place-items-center size-5 rounded-full bg-panel border border-line text-muted hover:text-text opacity-0 group-hover/thumb:opacity-100 focus:opacity-100 [&_svg]:size-3"
      >
        <X />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 mb-2 z-20 w-[290px] rounded-lg border border-line bg-panel p-3 space-y-2.5 text-[13px]" style={{ boxShadow: "var(--c-shadow)" }}>
          <p className="font-medium truncate" title={a.name}>
            {a.name}
          </p>
          <p className="text-[12px] text-muted">
            Sent at {n(a.w)} × {n(a.h)}. Claude counts about width × height ÷ 750 tokens a picture.
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button small onClick={() => (setOpen(false), onCrop())}>
              <Crop />
              {a.crop ? "Change crop" : "Crop"}
            </Button>
          </div>
          <Check checked={a.useOriginal} disabled={a.textOnly} onChange={(v) => onChange({ useOriginal: v })} icon={<Maximize2 />}>
            Send original size
            <span className="block text-[12px] text-muted">For fine detail. About {n(was)} tokens.</span>
          </Check>
          {a.text && (
            <Check checked={a.textOnly} onChange={(v) => onChange({ textOnly: v })} icon={<FileText />}>
              Send only its text
              <span className="block text-[12px] text-muted">
                {n(a.text.words)} words, {a.text.source === "window" ? "from the window itself" : "read from the picture"}.
              </span>
            </Check>
          )}
          {a.marks?.length ? (
            <Check checked={a.showMarks} disabled={a.textOnly} onChange={(v) => onChange({ showMarks: v })} icon={<Hash />}>
              Number its buttons and fields
              <span className="block text-[12px] text-muted">{a.marks.length} marked, with a key sent along.</span>
            </Check>
          ) : null}
          {a.text && (
            <details>
              <summary className="cursor-pointer text-[12px] text-muted hover:text-text">Show the text</summary>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11.5px] rounded border border-line bg-base p-2">{a.text.body}</pre>
            </details>
          )}
          {!a.text && reading && <p className="text-[12px] text-muted">Reading its text…</p>}
        </div>
      )}
    </li>
  );
}

function Check({
  checked,
  disabled,
  onChange,
  icon,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className={`flex gap-2 items-start ${disabled ? "opacity-40 pointer-events-none" : "cursor-pointer"}`}>
      <input type="checkbox" className="mt-0.5 accent-[var(--c-accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-muted mt-0.5 [&_svg]:size-3.5" aria-hidden>
        {icon}
      </span>
      <span>{children}</span>
    </label>
  );
}

/** Drag a box over the picture to keep just that part. */
export function CropDialog({ a, onDone, onClose }: { a: Attachment; onDone: (crop: Rect | undefined) => void; onClose: () => void }) {
  const img = useRef<HTMLImageElement>(null);
  const [box, setBox] = useState<Rect | null>(a.crop ?? null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const src = useMemo(() => `data:${a.source.mediaType};base64,${a.source.data}`, [a.source]);

  /** Pointer position in the source picture's pixels. */
  const at = (e: React.PointerEvent) => {
    const r = img.current!.getBoundingClientRect();
    const k = a.source.w / r.width;
    return {
      x: Math.round(Math.max(0, Math.min(r.width, e.clientX - r.left)) * k),
      y: Math.round(Math.max(0, Math.min(r.height, e.clientY - r.top)) * k),
    };
  };
  const toRect = (p: { x: number; y: number }, q: { x: number; y: number }): Rect => ({
    x: Math.min(p.x, q.x),
    y: Math.min(p.y, q.y),
    w: Math.abs(p.x - q.x),
    h: Math.abs(p.y - q.y),
  });
  const pct = (r: Rect) => ({
    left: `${(r.x / a.source.w) * 100}%`,
    top: `${(r.y / a.source.h) * 100}%`,
    width: `${(r.w / a.source.w) * 100}%`,
    height: `${(r.h / a.source.h) * 100}%`,
  });
  const usable = box && box.w >= 16 && box.h >= 16;

  return (
    <Dialog
      title="Crop the picture"
      icon={<Crop />}
      onClose={onClose}
      wide
      footer={
        <>
          {a.crop && (
            <Button tone="quiet" onClick={() => onDone(undefined)}>
              Use the whole picture
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={!usable} onClick={() => usable && onDone(box)}>
            Crop
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">Drag over the part to keep. Less picture costs fewer tokens.</p>
      <div
        className="relative select-none touch-none mx-auto w-fit cursor-crosshair"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = at(e);
          setBox({ ...drag.current, w: 0, h: 0 });
        }}
        onPointerMove={(e) => drag.current && setBox(toRect(drag.current, at(e)))}
        onPointerUp={() => (drag.current = null)}
      >
        <img ref={img} src={src} alt={a.name} draggable={false} className="block max-h-[60vh] max-w-full rounded border border-line" />
        {box && box.w > 0 && (
          <>
            <div className="absolute inset-0 bg-black/45 pointer-events-none" style={{ clipPath: clipOutside(box, a.source.w, a.source.h) }} />
            <div className="absolute border-2 border-accent pointer-events-none" style={pct(box)} />
          </>
        )}
      </div>
      {box && box.w > 0 && (
        <p className="text-[12px] text-muted tabular-nums text-center">
          {n(box.w)} × {n(box.h)}
        </p>
      )}
    </Dialog>
  );
}

/** A clip path that shades everything but the box. */
function clipOutside(r: Rect, w: number, h: number): string {
  const x1 = (r.x / w) * 100;
  const y1 = (r.y / h) * 100;
  const x2 = ((r.x + r.w) / w) * 100;
  const y2 = ((r.y + r.h) / h) * 100;
  return `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${x1}% ${y1}%, ${x1}% ${y2}%, ${x2}% ${y2}%, ${x2}% ${y1}%, ${x1}% ${y1}%)`;
}

/** Pick an open window to capture. */
export function CapturePicker({ onPick, onClose }: { onPick: (w: WindowInfo) => void; onClose: () => void }) {
  const [list, setList] = useState<WindowInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    api.listWindows().then(setList, (e) => setError(String(e)));
  }, []);
  const shown = (list ?? []).filter((w) => `${w.title} ${w.app}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Dialog title="Capture a window" icon={<AppWindow />} onClose={onClose}>
      <p className="text-[13px] text-muted">
        The window is pictured as it is now, cropped to its frame, with its text read on this computer. It must be open, not minimised.
      </p>
      <label className="relative block">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted" aria-hidden />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a window" className={`${inputClass} pl-8`} />
      </label>
      {error && <p className="text-err-ink text-[13px]">{error}</p>}
      {!list && !error && (
        <p className="text-muted text-[13px] flex items-center gap-2">
          <Loader2 className="size-3.5 animate-spin" /> Looking for windows…
        </p>
      )}
      <ul className="max-h-[50vh] overflow-y-auto -mx-1">
        {shown.map((w) => (
          <li key={w.id}>
            <button type="button" onClick={() => onPick(w)} className="w-full text-left px-2 py-1.5 rounded-md hover:bg-raised flex items-baseline gap-2">
              <span className="truncate flex-1">{w.title}</span>
              <span className="text-[12px] text-muted shrink-0">{w.app}</span>
            </button>
          </li>
        ))}
        {list && !shown.length && <li className="px-2 py-1.5 text-muted text-[13px]">No window matches.</li>}
      </ul>
    </Dialog>
  );
}
