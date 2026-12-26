import { Repeat } from "lucide-react";
import { clock } from "../../studio";
import { Button } from "../ui";

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
export function Speed({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <select aria-label="Speed" title="Speed" value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-7 rounded-md border border-line bg-panel px-1 text-[12.5px] tabular-nums">
      {SPEEDS.map((s) => (
        <option key={s} value={s}>
          {s}×
        </option>
      ))}
    </select>
  );
}

export type Loop = { from: number; to: number } | null;

export function LoopChip({ loop, onClear }: { loop: Loop; onClear: () => void }) {
  return (
    loop && (
      <Button small tone="quiet" onClick={onClear} title="Stop repeating this piece (Esc)">
        <Repeat />
        {clock(loop.from, true)} to {clock(loop.to, true)}
      </Button>
    )
  );
}
