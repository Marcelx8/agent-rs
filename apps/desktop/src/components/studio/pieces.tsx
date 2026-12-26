// Small controls the Studio's makers share: a slider on one line, a colour, and a list of mistakes.
import { Check, Redo2, RotateCcw, TriangleAlert, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui";
import type { Draft } from "./draft";
import { Tool } from "./parts";

/** Undo, redo, whether your change is in the file, and the way back. */
export function Changes({ draft }: { draft: Draft }) {
  const { saved, changed } = draft;
  const done = saved === "saved" || (changed && !saved);
  return (
    <>
      <Tool label="Undo (Ctrl+Z)" onClick={draft.undo} disabled={!draft.canUndo}>
        <Undo2 />
      </Tool>
      <Tool label="Redo (Ctrl+Y)" onClick={draft.redo} disabled={!draft.canRedo}>
        <Redo2 />
      </Tool>
      {changed && (
        <Tool label="Put the file back to how it was before your changes" onClick={draft.restore}>
          <RotateCcw />
        </Tool>
      )}
      <span role="status" title="Your changes go into the file by themselves. Opening and looking changes nothing." className={`flex items-center gap-1 px-1 text-[12px] whitespace-nowrap ${saved === "failed" ? "text-err-ink" : "text-muted"}`}>
        {done && <Check className="size-3.5" aria-hidden />}
        {saved === "saving" ? "Saving…" : saved === "failed" ? "Not saved" : changed ? "Saved in the file" : done ? "As it was" : "Saves as you go"}
      </span>
    </>
  );
}

/** A small choice that stays pressed. */
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] ${on ? "border-accent text-accent-ink bg-accent/10" : "border-line text-muted hover:text-text hover:border-muted"}`}>
      {children}
    </button>
  );
}

export function Dial({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 h-8 text-[12.5px]">
      <span className="w-[62px] shrink-0 text-muted truncate">{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="flex-1 min-w-0" />
      <span className="w-12 shrink-0 text-right tabular-nums">{show(value)}</span>
    </label>
  );
}

export function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <span className="relative size-6 rounded-md border border-line overflow-hidden shrink-0 focus-within:ring-2 focus-within:ring-accent/50" style={{ background: value }}>
      <input type="color" aria-label={label} title={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute -inset-2 size-10 opacity-0 cursor-pointer" />
    </span>
  );
}

/** What couldn't be read. The rest still works. */
export function Problems({ list, tell }: { list: string[]; tell: () => void }) {
  if (!list.length) return null;
  return (
    <div className="flex items-start gap-2 px-3 py-2 text-[12.5px] border-b border-line text-wait">
      <TriangleAlert className="size-4 shrink-0 mt-0.5" aria-hidden />
      <div className="flex-1 min-w-0">
        {list.slice(0, 3).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        {list.length > 3 && <p>And {list.length - 3} more.</p>}
      </div>
      <Button small onClick={tell}>
        Ask to fix {list.length === 1 ? "it" : "these"}
      </Button>
    </div>
  );
}
