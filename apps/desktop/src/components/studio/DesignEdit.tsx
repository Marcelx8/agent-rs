import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Pipette, RotateCcw, X } from "lucide-react";
import { fromLch, parseColor, toHex, toLch, type Lch } from "../../design/color.ts";
import { firstOf, hasFont, type Fonts } from "../../design/fonts.ts";
import type { Raw } from "../../design/read.ts";
import { alsoIn, levelOf, type Color, type Edits, type Token, type View } from "../../design/view.ts";
import { Button, IconButton, TextInput } from "../ui";

const NAMES: Record<Token["kind"], string> = { color: "color", font: "font", size: "text size", weight: "weight", leading: "line height", tracking: "letter spacing", space: "spacing", radius: "corner", shadow: "shadow", time: "time", ease: "motion" };
type Set = (value: string, one: string) => void;

function Range({ label, value, min, max, step, show, track, thumb, onChange }: { label: string; value: number; min: number; max: number; step: number; show: string; track?: string; thumb?: string; onChange: (n: number) => void }) {
  return (
    <label className="grid grid-cols-[72px_1fr_44px] items-center gap-3 text-[12.5px]">
      <span className="text-muted">{label}</span>
      <input type="range" className="design-range rounded-md" aria-valuetext={show} min={min} max={max} step={step} value={value} style={{ "--track": track, "--thumb": thumb } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="text-right tabular-nums">{show}</span>
    </label>
  );
}
const ramp = (n: number, at: (k: number) => Lch) => `linear-gradient(to right, ${Array.from({ length: n + 1 }, (_, i) => toHex(fromLch(at(i / n)))).join(", ")})`;

function EditColor({ c, view, set }: { c: Color; view: View; set: Set }) {
  // A gray has no hue and black has no depth, so the sliders remember where they were.
  const [at, setAt] = useState({ hex: c.hex, lch: toLch(c.rgb), alpha: c.rgb[3] });
  useEffect(() => {
    if (at.hex !== c.hex) setAt({ hex: c.hex, lch: toLch(c.rgb), alpha: c.rgb[3] });
  }, [c.hex]);
  const [L, C, H] = at.lch;
  const go = (lch: Lch, alpha = at.alpha, one = "slide") => {
    const hex = toHex(fromLch(lch, alpha));
    setAt({ hex, lch, alpha });
    set(hex, one);
  };
  const typed = (t: string) => {
    const p = parseColor(t) ?? parseColor(`#${t}`);
    if (p) set(toHex(p), "");
  };
  const dropper = (window as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  const checks = view.checks.filter((k) => k.text.key === c.key || (k.on.key === c.key && k.alpha > 0.99)).slice(0, 6);
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="size-8 rounded-md border border-line shrink-0" style={{ backgroundImage: `linear-gradient(${c.hex}, ${c.hex})` }} />
        <TextInput key={c.key} aria-label="Color value" value={c.hex} onCommit={typed} spellCheck={false} className="!w-28 font-mono text-[13px]" />
        {dropper && (
          <IconButton label="Take a color from the screen" onClick={() => void new dropper().open().then((r) => typed(r.sRGBHex), () => {})}>
            <Pipette />
          </IconButton>
        )}
      </div>
      <div className="space-y-1.5">
        <Range label="Lightness" value={L} min={0} max={1} step={0.005} show={`${Math.round(L * 100)}%`} track={ramp(12, (k) => [k, C, H])} thumb={c.hex} onChange={(n) => go([n, C, H], at.alpha, "L")} />
        <Range label="Strength" value={Math.min(C, 0.32)} min={0} max={0.32} step={0.002} show={`${Math.round(C * 100)}`} track={ramp(10, (k) => [L, k * 0.32, H])} thumb={c.hex} onChange={(n) => go([L, n, H], at.alpha, "C")} />
        <Range label="Hue" value={H} min={0} max={360} step={1} show={`${Math.round(H)}°`} track={ramp(24, (k) => [Math.min(0.8, Math.max(0.55, L)), 0.14, k * 360])} thumb={c.hex} onChange={(n) => go([L, C, n], at.alpha, "H")} />
        {c.rgb[3] < 0.998 && <Range label="Shows" value={at.alpha} min={0.02} max={1} step={0.01} show={`${Math.round(at.alpha * 100)}%`} onChange={(n) => go(at.lch, n, "A")} />}
      </div>
      {!!checks.length && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Contrast">
          {checks.map((k, i) => {
            const bad = levelOf(k.ratio) !== "good";
            return (
              <li key={i} className={`inline-flex items-baseline gap-1.5 rounded-md border px-2 py-0.5 text-[12px] ${bad ? "border-err" : "border-line"}`}>
                <span className="text-muted">{k.text.key === c.key ? `on ${k.on.key}${k.alpha < 0.995 ? ` ${Math.round(k.alpha * 100)}%` : ""}` : `under ${k.text.key}`}</span>
                <span className="tabular-nums">{k.ratio.toFixed(1)}</span>
                {bad && <span>hard to read</span>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const COMMON = ["Segoe UI Variable", "Segoe UI", "Aptos", "Calibri", "Bahnschrift", "Verdana", "Trebuchet MS", "Georgia", "Cambria", "Constantia", "Sitka Text", "Palatino Linotype", "Cascadia Code", "Consolas", "Helvetica Neue", "Avenir Next", "Menlo", "Noto Sans", "DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono", "Liberation Sans", "Liberation Serif"];
const MONO = /mono|consol|code|menlo|courier/i;
function EditFont({ t, raw, fonts, set }: { t: Token; raw: Raw; fonts: Fonts; set: Set }) {
  const mono = MONO.test(t.key) || MONO.test(t.value);
  const names = useMemo(() => {
    const all = [...new Set([...raw.faces.map((f) => f.family), ...COMMON.filter(hasFont)])];
    return all.filter((n) => MONO.test(n) === mono).slice(0, 12);
  }, [raw, mono]);
  const rest = mono ? "ui-monospace, monospace" : /serif/.test(t.value) && !/sans-serif/.test(t.value) ? "serif" : "system-ui, sans-serif";
  return (
    <>
      <TextInput key={t.key} aria-label="Fonts, in the order they're tried" value={t.value} onCommit={(v) => v.trim() && set(v.trim(), "")} spellCheck={false} />
      <div className="flex flex-wrap gap-1.5">
        {names.map((n) => {
          const value = `"${n}", ${rest}`;
          return (
            <button key={n} type="button" aria-pressed={firstOf(t.value) === n} onClick={() => set(value, "")} style={{ fontFamily: fonts.use(value) }} className={`h-8 rounded-md border px-2.5 text-[13.5px] hover:border-muted ${firstOf(t.value) === n ? "border-accent" : "border-line"}`}>
              {n}
            </button>
          );
        })}
      </div>
    </>
  );
}

function EditLength({ t, set }: { t: Token; set: Set }) {
  const px = t.px ?? 0;
  const max = t.kind === "size" ? Math.max(96, px) : t.kind === "radius" ? Math.max(40, px) : Math.max(96, px);
  const rem = /rem/.test(t.decl.value);
  const write = (n: number) => (rem ? `${Number((n / 16).toFixed(4))}rem` : `${n}px`);
  return (
    <div className="space-y-2">
      <Range label={t.kind === "size" ? "Size" : t.kind === "radius" ? "Round" : "Gap"} value={px} min={t.kind === "size" ? 6 : 0} max={max} step={0.5} show={`${Math.round(px * 10) / 10}px`} onChange={(n) => set(write(n), "len")} />
      <TextInput key={t.key} aria-label="Value" value={t.written} onCommit={(v) => v.trim() && set(v.trim(), "")} spellCheck={false} className="!w-40 font-mono text-[13px]" />
    </div>
  );
}

/** What was pressed on the sheet, with the ways to change it. */
export function DesignEdit({ token: t, raw, view, edits, fonts, onSet, onClose, onOpen }: { token: Token; raw: Raw; view: View; edits: Edits; fonts: Fonts; onSet: (values: Edits, one: string) => void; onClose: () => void; onOpen?: (file: string) => void }) {
  const set: Set = (value, one) => onSet({ [t.decl.id]: value }, one && `${t.kind} ${t.key} ${one}`);
  const others = alsoIn(raw, t.decl).filter((x) => x.id !== view.theme.id);
  const edited = edits[t.decl.id] != null;
  const c = t.kind === "color" ? (t as Color) : null;
  return (
    <section aria-label={`Change ${t.key}`} className="flex flex-col gap-3 p-4 text-[13px]" onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), onClose())}>
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold">
          {t.key} <span className="font-normal text-muted">{NAMES[t.kind]}</span>
        </h3>
        {edited && (
          <Button small tone="quiet" onClick={() => set(t.decl.value, "")}>
            <RotateCcw />
            Put it back
          </Button>
        )}
        <IconButton label="Close (Esc)" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {c ? (
        <EditColor key={t.key} c={c} view={view} set={set} />
      ) : t.kind === "font" ? (
        <EditFont t={t} raw={raw} fonts={fonts} set={set} />
      ) : t.px != null && (t.kind === "size" || t.kind === "radius" || t.kind === "space") ? (
        <EditLength t={t} set={set} />
      ) : (
        <TextInput key={t.key} aria-label="Value" value={t.written} onCommit={(v) => v.trim() && set(v.trim(), "")} spellCheck={false} className="font-mono" />
      )}
      <div className="space-y-0.5 text-[12.5px] text-muted">
        {!!others.length && <p className="text-wait">Also changes {others.length > 3 ? `${others.length} other themes` : others.map((x) => x.name).join(" and ")}.</p>}
        <p>
          {t.decl.file ? (
            <>
              <code className="font-mono text-[12px] text-text">{t.decl.name}</code> in{" "}
              {onOpen && t.decl.line ? (
                <button type="button" className="underline underline-offset-2 hover:text-text" onClick={() => onOpen(t.decl.file)}>
                  {t.decl.file}, line {t.decl.line}
                </button>
              ) : (
                t.decl.file
              )}
            </>
          ) : (
            "Written straight into the styles, with no name of its own."
          )}
        </p>
        {c && <p>{c.why === "its name" ? "What it's for comes from its name." : "What it's for is worked out from how it's used."}</p>}
      </div>
    </section>
  );
}
