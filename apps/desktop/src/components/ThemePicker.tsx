import type { KeyboardEvent } from "react";
import { PALETTES, paletteOf } from "../themes";

const COLUMNS = 3;

/** The colour themes as small pictures of the app, orb included. Arrow keys move between them. */
export function ThemePicker({ value, onChange, ...ids }: { id: string; "aria-describedby"?: string; value: string; onChange: (v: string) => void }) {
  const picked = paletteOf(value).value;
  // The pictures show dark or light, whichever the app is in.
  const mode = document.documentElement.dataset.theme ?? "dark";
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = (PALETTES.findIndex((p) => p.value === picked) + by + PALETTES.length) % PALETTES.length;
    onChange(PALETTES[next].value);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div {...ids} role="radiogroup" aria-label="Colour theme" onKeyDown={onKeyDown} className="grid grid-cols-3 gap-x-3 gap-y-2.5 pt-0.5">
      {PALETTES.map((p) => {
        const on = p.value === picked;
        return (
          <button key={p.value} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(p.value)} className="group rounded-lg text-left">
            <Picture mode={mode} palette={p.value} on={on} />
            <span className={`block px-0.5 pt-1.5 text-[13px] ${on ? "text-text font-medium" : "text-muted group-hover:text-text"}`}>{p.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A tiny agent-rs. The two attributes give it that theme's colours, whatever the page has. */
function Picture({ mode, palette, on }: { mode: string; palette: string; on: boolean }) {
  const c = (name: string) => ({ background: `var(--c-${name})` });
  return (
    <span className={`block rounded-lg p-[3px] ring-inset transition-shadow ${on ? "ring-2 ring-accent" : "ring-1 ring-transparent group-hover:ring-muted/60"}`}>
      <span data-theme={mode} data-palette={palette} aria-hidden className="relative flex h-[76px] rounded-[9px] overflow-hidden border" style={{ ...c("base"), borderColor: "var(--c-line)" }}>
        <span className="w-[34%] p-1.5 space-y-1.5 border-r" style={{ ...c("panel"), borderColor: "var(--c-line)" }}>
          <span className="block h-3 rounded-[4px]" style={{ background: "color-mix(in srgb, var(--c-accent) 26%, transparent)" }} />
          {["run", "wait", "muted"].map((lamp, i) => (
            <span key={lamp} className="flex items-center gap-1">
              <span className="size-[5px] rounded-full" style={c(lamp)} />
              <span className="h-[3px] rounded-full opacity-50" style={{ ...c("muted"), width: ["62%", "44%", "54%"][i] }} />
            </span>
          ))}
        </span>
        <span className="flex-1 p-2 space-y-1.5">
          <span className="block h-[3px] w-[72%] rounded-full opacity-85" style={c("text")} />
          <span className="block h-[3px] w-[54%] rounded-full opacity-85" style={c("text")} />
          <span className="block h-[3px] w-[38%] rounded-full opacity-60" style={c("muted")} />
          <span className="block h-[11px] w-[34px] !mt-2.5 rounded-[4px]" style={c("accent")} />
        </span>
        <span
          className="absolute right-2 bottom-2 size-[26px] rounded-full"
          style={{
            background: "radial-gradient(circle at 50% 55%, var(--orb-live) 0 7%, transparent 42%), radial-gradient(circle at 35% 28%, var(--orb-glass-1), var(--orb-glass-2) 55%, var(--orb-glass-3))",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--orb-live) 55%, transparent), 0 0 9px color-mix(in srgb, var(--orb-live) 45%, transparent)",
          }}
        />
      </span>
    </span>
  );
}
