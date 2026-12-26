import { useState } from "react";
import { Field, inputClass } from "./ui";

/** An amount in dollars, kept in cents. */
export function CostLimit({ cents, onChange, label, hint, autoFocus }: { cents: number | null; onChange: (c: number | null) => void; label: string; hint?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(cents ? String(cents / 100) : "");
  return (
    <Field label={label} hint={hint}>
      <span className="flex items-center gap-2">
        <span className="text-muted">$</span>
        <input
          autoFocus={autoFocus}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            const t = e.target.value.replace(",", ".").replace(/[^\d.]/g, "");
            setText(t);
            const n = Math.round(Number(t) * 100);
            onChange(n > 0 ? Math.min(n, 100_000) : null);
          }}
          className={`${inputClass} !w-28`}
          placeholder="No limit"
        />
      </span>
    </Field>
  );
}
