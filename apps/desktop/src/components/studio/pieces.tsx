// Small controls the Studio's makers share: a slider on one line, a colour, and a list of mistakes.
import { TriangleAlert } from "lucide-react";
import { Button } from "../ui";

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
