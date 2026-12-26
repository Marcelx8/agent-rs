import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Stage } from "../api";
import { explain } from "../graph";

/** What a method does, stage by stage, in plain words. It's worked out from the stages, so it's always true and costs nothing. */
export function HowItRuns({ stages, start = false, onPick }: { stages: Stage[]; start?: boolean; onPick?: (i: number) => void }) {
  const [open, setOpen] = useState(start);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 h-8 text-[13.5px] font-medium hover:text-accent">
        <ChevronRight className={`size-4 text-muted shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        Explain it step by step
      </button>
      {open && (
        <ol className="mt-1 ml-[7px] border-l border-line pl-4 space-y-2.5 max-w-[70ch] text-[13.5px] leading-relaxed">
          {explain(stages).map(({ at, say }) => {
            const s = stages[at];
            const name = s.name || `Stage ${at + 1}`;
            return (
              <li key={s.id || at}>
                {onPick ? (
                  <button type="button" onClick={() => onPick(at)} className="font-medium hover:text-accent">
                    {name}
                  </button>
                ) : (
                  <span className="font-medium">{name}</span>
                )}
                <p>{say}</p>
                {s.why && <p className="text-muted">{s.why}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
