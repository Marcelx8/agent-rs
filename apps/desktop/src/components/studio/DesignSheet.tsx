import { createContext, memo, useContext, useState, type CSSProperties, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { contrast, over, toHex, toLch, type Rgb } from "../../design/color.ts";
import { firstOf, type Fonts } from "../../design/fonts.ts";
import type { Part, Raw, State, Theme } from "../../design/read.ts";
import { idOf } from "../../design/store.ts";
import { baseOf, fixFor, levelOf, look, lookOf, statesOf, twins, type Color, type Edits, type Group, type Token, type View } from "../../design/view.ts";

const BLACK: Rgb = [0, 0, 0, 1];
const WHITE: Rgb = [1, 1, 1, 1];
/** The colours the sheet writes its own words in: the system's, or the nearest that can be read. */
export function inks(v: View) {
  const base = baseOf(v.colors)?.rgb ?? (v.theme.mode === "dark" ? [0.1, 0.1, 0.12, 1] : WHITE);
  const fits = v.colors.filter((c) => c.group === "text" && contrast(c.rgb, base) >= 4.5).sort((a, b) => contrast(b.rgb, base) - contrast(a.rgb, base));
  const ink = fits[0]?.rgb ?? (contrast(WHITE, base) > contrast(BLACK, base) ? WHITE : BLACK);
  const soft = over([ink[0], ink[1], ink[2], 0.74], base);
  const note = [...fits].reverse().find((c) => c.uses > 0 && contrast(c.rgb, base) < contrast(ink, base) * 0.8 && toLch(c.rgb)[1] < 0.09)?.rgb ?? (contrast(soft, base) >= 4.5 ? soft : ink);
  const line = v.colors.find((c) => c.group === "line")?.rgb;
  const accent = v.colors.find((c) => c.group === "accent" && c.rgb[3] > 0.9);
  return { base: toHex(base), ink: toHex(ink), note: toHex(note), line: line ? toHex(line) : toHex(over([ink[0], ink[1], ink[2], 0.18], base)), accent: accent?.hex ?? toHex(ink) };
}
export const inkVars = (v: View) => {
  const i = inks(v);
  return { "--d-base": i.base, "--d-ink": i.ink, "--d-note": i.note, "--d-line": i.line, "--d-accent": i.accent } as CSSProperties;
};

interface On {
  raw: Raw;
  view: View;
  edits: Edits;
  fonts: Fonts;
  picked: string | null;
  pick: (t: Token) => void;
  set: (values: Edits) => void;
}
const Ctx = createContext<On | null>(null);
const useOn = () => useContext(Ctx)!;

/** Everything here can be pressed to change it. */
function Pick({ of, children, className = "", style, label }: { of: Token; children: ReactNode; className?: string; style?: CSSProperties; label?: string }) {
  const { pick, picked } = useOn();
  const on = picked === idOf(of);
  return (
    <button type="button" aria-label={label ?? `Change ${of.key}`} aria-pressed={on} title={of.name} onClick={() => pick(of)} style={style} className={`text-left rounded-[5px] ${on ? "outline-[1.5px] outline-offset-4 outline-(--d-ink)" : ""} ${className}`}>
      {children}
    </button>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section id={`design-${id}`} className="scroll-mt-3 pt-9">
      <h3 className="text-[19px] font-semibold leading-tight">{title}</h3>
      {note && <p className="mt-1 max-w-[62ch] text-[13px] text-(--d-note)">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const num = (n: number) => String(Math.round(n * 10) / 10);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// ---- Surfaces: the real ones, one inside the other ----

function Ratio({ text, on }: { text: Color; on: Rgb }) {
  const r = contrast(text.rgb, on);
  const poor = levelOf(r) !== "good";
  return (
    <Pick of={text} className="flex items-baseline gap-2" label={`Change ${text.key}, contrast ${r.toFixed(1)}${poor ? ", hard to read here" : ""}`}>
      <span className="text-[15px] font-medium" style={{ color: text.hex }}>
        {text.key}
      </span>
      <span className="inline-flex items-center gap-1 text-[12px] tabular-nums" style={{ color: text.hex }}>
        {poor && <TriangleAlert className="size-3 self-center" aria-hidden />}
        {r.toFixed(1)}
      </span>
    </Pick>
  );
}
function Layer({ all, at, texts, line, radius, under }: { all: Color[]; at: number; texts: Color[]; line: string; radius: string; under: Rgb }) {
  const c = all[at];
  const back = over(c.rgb, under);
  const ink = contrast(WHITE, back) > contrast(BLACK, back) ? "#ffffff" : "#000000";
  return (
    <div style={at ? { background: c.hex, borderRadius: radius, border: `1px solid ${line}` } : undefined} className={at ? "p-4" : ""}>
      <Pick of={c} className="flex items-baseline gap-2.5" style={{ color: ink }}>
        <span className="text-[13px] font-medium">{c.key}</span>
        <span className="font-(family-name:--d-mono) text-[12px] opacity-80">{c.hex}</span>
      </Pick>
      <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
        {texts.map((t) => (
          <Ratio key={t.key} text={t} on={back} />
        ))}
      </div>
      {all[at + 1] && (
        <div className="mt-4">
          <Layer all={all} at={at + 1} texts={texts} line={line} radius={radius} under={back} />
        </div>
      )}
    </div>
  );
}

// ---- Colours by the job they do ----

const JOBS: [Group, string][] = [["text", "Text"], ["accent", "Accent"], ["line", "Lines"], ["state", "States"], ["surface", "Surfaces"]];
function Sample({ c, base }: { c: Color; base: string }) {
  const box = "grid place-items-center w-11 h-8 shrink-0 rounded-[6px]";
  if (c.group === "text")
    return (
      <span className={`${box} text-[17px] font-semibold`} style={{ background: base, color: c.hex, boxShadow: "inset 0 0 0 1px var(--d-line)" }}>
        Aa
      </span>
    );
  if (c.group === "line") return <span className={box} style={{ background: base, border: `2px solid ${c.hex}` }} />;
  return <span className={box} style={{ backgroundImage: `linear-gradient(${c.hex}, ${c.hex})`, backgroundColor: base, boxShadow: "inset 0 0 0 1px var(--d-line)" }} />;
}
function ColorRow({ c, base }: { c: Color; base: string }) {
  const { edits, raw } = useOn();
  const uses = raw.from === "a picture" ? `${Math.max(1, Math.round(c.uses / 10))}% of the picture` : `used ${many(c.uses, "time")}`;
  const was = edits[c.decl.id] != null ? c.decl.value : null;
  return (
    <Pick of={c} className="flex items-center gap-3 w-full py-1.5">
      <Sample c={c} base={base} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{c.key}</span>
        <span className="block truncate text-[12px] text-(--d-note)">{was ? `was ${was}` : c.uses ? uses : "not used directly"}</span>
      </span>
      <span className="font-(family-name:--d-mono) text-[12px] text-(--d-note)">{c.hex}</span>
    </Pick>
  );
}
const Dab = ({ c }: { c: Color }) => <span className="block size-7 rounded-[5px]" style={{ backgroundImage: `linear-gradient(${c.hex}, ${c.hex})`, boxShadow: "inset 0 0 0 1px var(--d-line)" }} />;

/** Colors that share the start of their name, like s0 to s7 or chart-1 to chart-5, then the ones on their own. */
function familiesIn(colors: Color[]) {
  const by = new Map<string, Color[]>();
  for (const c of colors) {
    const start = /^([a-z]+?)-?\d+$/i.exec(c.key)?.[1] ?? c.key.split("-")[0];
    by.set(start, [...(by.get(start) ?? []), c]);
  }
  const some = [...by].filter(([, all]) => all.length > 1).map(([k, all]): [string, Color[]] => [/\d$/.test(all[0].key) ? `${all[0].key} to ${/\d+$/.exec(all[all.length - 1].key)?.[0] ?? all.length}` : k, all]);
  const lone = [...by].filter(([, all]) => all.length === 1).flatMap(([, all]) => all);
  return { lone, some };
}
function Colors() {
  const { view, raw } = useOn();
  const base = baseOf(view.colors)?.hex ?? inks(view).base;
  const rest = view.colors.filter((c) => c.group === "more");
  const others = familiesIn(rest.slice(0, 120));
  const same = twins(view.colors);
  const guessed = view.colors.filter((c) => c.why === "its uses" && c.group !== "more").length;
  return (
    <Section
      id="colors"
      title="Colors"
      note={raw.from === "a picture" ? "Read from the picture. What each one is for is worked out from how much of it they cover." : `The values are read from the source. What each one is for comes from its name${guessed ? `, or for ${guessed} of them from how the screens use it` : ""}.`}
    >
      <div className="space-y-3">
        {JOBS.map(([g, name]) => {
          const all = view.colors.filter((c) => c.group === g);
          return (
            !!all.length && (
              <div key={g} className="grid grid-cols-[72px_1fr] gap-x-3 border-t border-(--d-line) pt-2">
                <h4 className="pt-2 text-[13px] text-(--d-note)">{name}</h4>
                <div className="grid @[620px]:grid-cols-2 gap-x-8">
                  {all.map((c) => (
                    <ColorRow key={c.key} c={c} base={base} />
                  ))}
                </div>
              </div>
            )
          );
        })}
        {!!rest.length && (
          <div className="grid grid-cols-[72px_1fr] gap-x-3 border-t border-(--d-line) pt-3">
            <h4 className="pt-1 text-[13px] text-(--d-note)">Others</h4>
            <div className="space-y-2.5">
              {!!others.lone.length && (
                <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                  {others.lone.map((c) => (
                    <Pick key={c.key} of={c} label={`Change ${c.key}, ${c.hex}`} className="flex items-center gap-2 text-[13px]">
                      <Dab c={c} />
                      {c.key}
                    </Pick>
                  ))}
                </div>
              )}
              {others.some.map(([name, all]) => (
                <div key={name} className="flex items-start gap-3">
                  <span className="w-14 shrink-0 truncate pt-1 text-[13px]">{name}</span>
                  <div className="flex flex-wrap gap-2">
                    {all.map((c) => (
                      <Pick key={c.key} of={c} label={`Change ${c.key}, ${c.hex}`}>
                        <Dab c={c} />
                      </Pick>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {!!same.length && (
        <p className="mt-4 text-[13px] text-(--d-note)">
          {same.slice(0, 3).map(([a, b]) => `${a.key} and ${b.key}`).join(", ")} look the same. One would do.
        </p>
      )}
    </Section>
  );
}

// ---- What's hard to read ----

function Reading() {
  const { view, set } = useOn();
  const hard = view.checks.filter((c) => levelOf(c.ratio) !== "good");
  const good = view.checks.filter((c) => levelOf(c.ratio) === "good");
  const texts = [...new Map(hard.map((c) => [c.text.key, c.text])).values()].map((t) => ({ text: t, on: hard.filter((c) => c.text.key === t.key), fix: fixFor(view.checks, t) }));
  const where = (c: (typeof hard)[number]) => `${c.on.key}${c.alpha < 0.995 ? ` at ${Math.round(c.alpha * 100)}%` : ""}`;
  const chip = (c: (typeof hard)[number], i: number) => (
    <span key={i} className="inline-flex items-baseline gap-2 rounded-md px-2.5 py-1.5" style={{ background: toHex(c.back), color: c.text.hex, boxShadow: "inset 0 0 0 1px var(--d-line)" }}>
      <span className="text-[14px]">on {where(c)}</span>
      <span className="text-[12px] tabular-nums">{c.ratio.toFixed(1)}</span>
    </span>
  );
  const fixes = texts.filter((t) => t.fix);
  return (
    <Section
      id="reading"
      title={hard.length ? `${many(texts.length, "color")} ${texts.length === 1 ? "is" : "are"} hard to read as text` : "All the text is easy to read"}
      note={hard.length ? "Small text needs a contrast of 4.5 with what's behind it. Large text can do with 3." : good.length === 1 ? "The one combination found has a contrast of 4.5 or more." : `All ${good.length} combinations found have a contrast of 4.5 or more.`}
    >
      {texts.map(({ text, on, fix }) => (
        <div key={text.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-(--d-line) py-3">
          <Pick of={text} className="w-20 text-[13.5px] font-medium">
            {text.key}
          </Pick>
          <div className="flex flex-1 flex-wrap gap-2 min-w-40">{on.slice(0, 6).map(chip)}</div>
          {fix ? (
            <button type="button" onClick={() => set({ [text.decl.id]: fix })} className="inline-flex items-center gap-2 h-8 rounded-md border border-(--d-line) px-2.5 text-[13px] hover:border-(--d-ink)">
              <span className="size-3.5 rounded-full" style={{ background: fix }} aria-hidden />
              Try {fix}
            </button>
          ) : (
            <span className="text-[12.5px] text-(--d-note)">No one color reads on all of these</span>
          )}
        </div>
      ))}
      {fixes.length > 1 && (
        <button type="button" onClick={() => set(Object.fromEntries(fixes.map((f) => [f.text.decl.id, f.fix!])))} className="mt-2 h-8 rounded-md border border-(--d-line) px-3 text-[13px] hover:border-(--d-ink)">
          Try all {fixes.length}
        </button>
      )}
      {!!good.length && (
        <details className="mt-3 text-[13px]">
          <summary className="w-fit cursor-pointer rounded text-(--d-note)">Show the {many(good.length, "combination")} that read{good.length === 1 ? "s" : ""} well</summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {good.slice(0, 40).map((c, i) => (
              <span key={i} className="inline-flex items-baseline gap-2 rounded-md px-2.5 py-1.5" style={{ background: toHex(c.back), color: c.text.hex, boxShadow: "inset 0 0 0 1px var(--d-line)" }}>
                {c.text.key} on {where(c)} <span className="text-[12px] tabular-nums">{c.ratio.toFixed(1)}</span>
              </span>
            ))}
          </div>
        </details>
      )}
    </Section>
  );
}

// ---- Type ----

const WEIGHTS: Record<number, string> = { 100: "Thin", 200: "Extra light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold", 900: "Black" };
function Type() {
  const { view, fonts, raw } = useOn();
  if (raw.from === "a picture") return null;
  const sizes = [...view.sizes].filter((s) => s.uses || view.sizes.length <= 8).sort((a, b) => b.px - a.px);
  const loose = view.loose.sizes;
  const most = Math.max(1, ...loose.map(([, n]) => n));
  const weights = view.weights.map(([w]) => w).filter((w) => WEIGHTS[w]);
  const total = loose.reduce((a, [, n]) => a + n, 0);
  const body = fonts.use(view.body.font);
  return (
    <Section id="type" title="Type">
      <div className="space-y-6">
        {view.fonts.slice(0, 6).map((f) => (
          <div key={f.key} style={{ fontFamily: fonts.use(f.value) }}>
            <Pick of={f} className="block w-full">
              <span className="block text-[clamp(30px,8cqi,54px)] leading-[1.08] tracking-[-0.02em] font-medium break-words">{firstOf(f.value)}</span>
              <span className="mt-2 block text-[16px]">Il1 O0 rn m, 0123456789 &amp; @ # {"{ }"}</span>
            </Pick>
            <p className="mt-1.5 flex flex-wrap gap-x-4 text-[13.5px]">
              {weights.map((w) => (
                <span key={w} style={{ fontWeight: w }}>
                  {WEIGHTS[w]} {w}
                </span>
              ))}
            </p>
            <p className="mt-1 text-[12.5px] text-(--d-note)" style={{ fontFamily: body }}>
              {f.key}
              {fonts.ready && !fonts.real(f.value) ? `. ${firstOf(f.value)} isn't in the project or on this computer, so this is a stand-in.` : ""}
            </p>
          </div>
        ))}
        {!!sizes.length && (
          <div className="border-t border-(--d-line)">
            {sizes.slice(0, 14).map((s) => (
              <Pick key={s.key} of={s} className="grid grid-cols-[1fr_auto] items-baseline gap-4 w-full py-2 border-b border-(--d-line) !rounded-none">
                <span className="truncate" style={{ fontSize: Math.min(s.px, 72), lineHeight: 1.15, fontWeight: s.weight ? Number(s.weight) || undefined : undefined, letterSpacing: s.tracking }}>
                  Read from the source
                </span>
                <span className="text-[12.5px] text-(--d-note) tabular-nums">
                  {s.key}, {num(s.px)}px
                </span>
              </Pick>
            ))}
          </div>
        )}
        {!!loose.length && (
          <div>
            <h4 className="text-[14px] font-medium">{loose.length === 1 ? "One size is" : `${loose.length} sizes are`} written by hand</h4>
            <p className="mt-0.5 mb-3 text-[13px] text-(--d-note)">
              {many(total, "place")} in the code {total === 1 ? "sets" : "set"} a size that has no name, so {total === 1 ? "it doesn't" : "they don't"} follow a change here.
            </p>
            <div className="space-y-1">
              {[...loose].sort((a, b) => b[0] - a[0]).slice(0, 18).map(([px, n]) => (
                <div key={px} className="grid grid-cols-[92px_1fr_40px] items-center gap-3">
                  <span className="leading-none whitespace-nowrap" style={{ fontSize: Math.min(px, 26) }}>
                    {num(px)}px
                  </span>
                  <span className="h-2 rounded-full bg-(--d-ink) opacity-55" style={{ width: `${Math.max(1, (n / most) * 100)}%` }} aria-hidden />
                  <span className="text-right text-[12px] text-(--d-note) tabular-nums">{n}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

// ---- Space, corners, shadows ----

function Space() {
  const { view, raw } = useOn();
  if (raw.from === "a picture") return null;
  const gaps = view.spaceTokens.length
    ? view.spaceTokens.filter((s) => s.px).slice(0, 14).map((t) => ({ px: t.px!, t: t as Token | null, n: t.uses }))
    : [...view.spaces].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([px, n]) => ({ px, t: null, n })).sort((a, b) => a.px - b.px);
  const corners = view.radii.filter((r) => r.px != null || /%|9999/.test(r.value));
  const used = view.shadows;
  if (!gaps.length && !corners.length && !used.length) return null;
  const rowOf = (g: (typeof gaps)[number]) => (
    <>
      <span className="w-20 shrink-0 text-[13px] tabular-nums">{g.t ? `${g.t.key}, ${num(g.px)}` : `${num(g.px)}px`}</span>
      <span className="h-5 bg-(--d-accent)" style={{ width: Math.min(g.px, 260), maxWidth: "60%" }} aria-hidden />
      <span className="text-[12px] text-(--d-note)">{g.n ? many(g.n, "time") : ""}</span>
    </>
  );
  return (
    <Section id="space" title="Spacing, corners and shadows">
      <div className="grid @[620px]:grid-cols-2 gap-x-10 gap-y-7">
        {!!gaps.length && (
          <div>
            <p className="mb-3 text-[13px] text-(--d-note)">{view.spaceTokens.length ? "Named steps." : "No steps are named, so these are the gaps the screens use most."}</p>
            <div className="space-y-1.5">
              {gaps.map((g) =>
                g.t ? (
                  <Pick key={g.t.key} of={g.t} className="flex items-center gap-3 w-full">
                    {rowOf(g)}
                  </Pick>
                ) : (
                  <div key={g.px} className="flex items-center gap-3">
                    {rowOf(g)}
                  </div>
                ),
              )}
            </div>
          </div>
        )}
        <div className="space-y-7">
          {!!corners.length && (
            <div className="flex flex-wrap gap-x-4 gap-y-4">
              {corners.slice(0, 10).map((r) => (
                <Pick key={r.key} of={r}>
                  <span className="block size-16 border-t-2 border-l-2 border-(--d-ink)" style={{ borderTopLeftRadius: Math.min(r.px ?? 64, 64), background: "linear-gradient(135deg, color-mix(in srgb, var(--d-ink) 14%, transparent), transparent 70%)" }} />
                  <span className="mt-1.5 block text-[12.5px]">{r.key}</span>
                  <span className="block text-[12px] text-(--d-note) tabular-nums">{r.px != null && r.px < 999 ? `${num(r.px)}px` : "round"}</span>
                </Pick>
              ))}
            </div>
          )}
          {!!used.length && (
            <div className="flex flex-wrap gap-7 pb-3">
              {used.slice(0, 6).map((s) => (
                <Pick key={s.key} of={s} label={`Change shadow ${s.key}`}>
                  <span className="grid place-items-center w-24 h-16 rounded-lg text-[12.5px]" style={{ background: surfaceFor(view), boxShadow: s.value }}>
                    {s.key === "default" ? "shadow" : s.key}
                  </span>
                </Pick>
              ))}
            </div>
          )}
        </div>
      </div>
      {!!view.loose.radii.length && (
        <p className="mt-5 text-[13px] text-(--d-note)">
          {view.loose.radii.length} more {view.loose.radii.length === 1 ? "corner is" : "corners are"} written by hand: {view.loose.radii.slice(0, 10).map(([px]) => num(px)).join(", ")}px.
        </p>
      )}
      {!!view.motion.length && (
        <p className="mt-2 text-[13px] text-(--d-note)">
          Motion: {view.motion.slice(0, 8).map((m) => `${m.key} ${m.value}`).join(", ")}.
        </p>
      )}
    </Section>
  );
}
const surfaceFor = (v: View) => v.colors.filter((c) => c.group === "surface" && c.rgb[3] > 0.9)[1]?.hex ?? baseOf(v.colors)?.hex ?? "transparent";

// ---- Components, in each state ----

const STATES: Record<State, string> = { base: "Usual", hover: "Pointed at", focus: "With the keyboard", active: "Pressed", disabled: "Turned off" };
function Piece({ part, i, state }: { part: Part; i: number; state: State }) {
  const { view, fonts } = useOn();
  const v = part.variants[i];
  const css = lookOf(v, state, view) as CSSProperties;
  if (css.fontFamily) css.fontFamily = fonts.use(String(css.fontFamily));
  const icon = /icon/i.test(part.name);
  const style: CSSProperties = { ...css, transition: "none", cursor: "inherit", ...(part.tag === "input" ? { display: "inline-flex", alignItems: "center", width: 132, maxWidth: "100%" } : part.tag === "box" ? { minWidth: 120 } : {}) };
  return (
    <span style={style}>
      {icon ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M8 3v10M3 8h10" />
        </svg>
      ) : part.tag === "input" ? (
        "Some words"
      ) : (
        v.name
      )}
    </span>
  );
}
/** The components with a look of their own. A plain wrapper has nothing to draw. */
const partsIn = (raw: Raw, view: View) => raw.parts.filter((p) => p.variants.some((v) => Object.entries(lookOf(v, "base", view)).some(([k, x]) => /^(background|borderWidth|padding|height|boxShadow)/.test(k) && !/^(0|none|transparent)/.test(String(x)))));
/** How many text colors are hard to read somewhere. */
const hardIn = (view: View) => new Set(view.checks.filter((c) => levelOf(c.ratio) !== "good").map((c) => c.text.key)).size;
function Parts() {
  const { raw, view } = useOn();
  const [all, setAll] = useState(false);
  const parts = partsIn(raw, view);
  if (!parts.length) return null;
  const shown = all ? parts : parts.slice(0, 8);
  return (
    <Section id="parts" title="Components" note="Drawn from their own styles, in every state those styles describe.">
      <div className="space-y-6">
        {shown.map((p) => {
          const states = (["base", "hover", "focus", "active", "disabled"] as State[]).filter((s) => p.variants.some((v) => statesOf(v).includes(s)));
          return (
            <div key={`${p.file} ${p.name}`} className="border-t border-(--d-line) pt-3">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-[14px] font-medium">{p.name}</span>
                <span className="truncate text-[12px] text-(--d-note)">{p.file}</span>
              </p>
              {states.length === 1 ? (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {p.variants.slice(0, 20).map((v, i) => (
                    <Piece key={v.name} part={p} i={i} state="base" />
                  ))}
                </div>
              ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="border-separate border-spacing-0 text-left">
                  {states.length > 1 && (
                    <thead>
                      <tr className="text-[12px] text-(--d-note)">
                        {states.map((s) => (
                          <th key={s} scope="col" className="pr-6 pb-1 font-normal whitespace-nowrap">
                            {STATES[s]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {p.variants.slice(0, 10).map((v, i) => (
                      <tr key={v.name}>
                        {states.map((s) => (
                          <td key={s} className="pr-6 py-1.5 whitespace-nowrap">
                            {statesOf(v).includes(s) ? <Piece part={p} i={i} state={s} /> : <span className="sr-only">Same as usual</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          );
        })}
      </div>
      {parts.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-4 h-8 rounded-md border border-(--d-line) px-3 text-[13px] hover:border-(--d-ink)">
          Show {parts.length - shown.length} more
        </button>
      )}
    </Section>
  );
}

// ---- The sheet ----

export const DesignSheet = memo(function DesignSheet(on: On) {
  const { view, raw, fonts } = on;
  const surfaces = view.colors.filter((c) => c.group === "surface" && c.rgb[3] > 0.9).slice(0, 4);
  const texts = [...view.colors.filter((c) => c.group === "text").slice(0, 3), ...view.colors.filter((c) => c.group === "accent").slice(0, 1)];
  const line = view.colors.find((c) => c.group === "line")?.hex ?? "var(--d-line)";
  const r = [...view.radii].filter((x) => x.px && x.px <= 24).sort((a, b) => b.uses - a.uses)[0]?.px ?? (view.loose.radii.length ? 8 : 0);
  const hard = hardIn(view);
  const parts = partsIn(raw, view).length;
  const jump = (id: string, words: string) => (
    <button key={id} type="button" className="underline decoration-(--d-line) underline-offset-4 hover:decoration-(--d-ink) rounded-sm" onClick={() => document.getElementById(`design-${id}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>
      {words}
    </button>
  );
  const jumps = [
    jump("colors", many(view.colors.length, "color")),
    ...(view.checks.length ? [jump("reading", hard ? `${hard} hard to read` : "all easy to read")] : []),
    ...(view.fonts.length ? [jump("type", many(view.fonts.length, "font"))] : []),
    ...(raw.from !== "a picture" ? [jump("space", "spacing")] : []),
    ...(parts ? [jump("parts", many(parts, "component"))] : []),
  ];
  return (
    <Ctx.Provider value={on}>
      <div className="design-sheet @container min-h-full px-5 pt-5 pb-12 bg-(--d-base) text-(--d-ink)" style={{ ...inkVars(view), "--d-mono": view.mono ? fonts.use(view.mono) : "var(--font-mono)", fontFamily: fonts.use(view.body.font) } as CSSProperties}>
        <div className="mx-auto max-w-[880px]">
          <h2 className="text-[clamp(28px,7.5cqi,46px)] font-semibold leading-[1.05] tracking-[-0.02em] break-words">{raw.name}</h2>
          <p className="mt-2 mb-6 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">{jumps}</p>
          {!!surfaces.length && <Layer all={surfaces} at={0} texts={texts} line={line} radius={`${r}px`} under={surfaces[0].rgb} />}
          <Colors />
          {!!view.checks.length && <Reading />}
          <Type />
          <Space />
          <Parts />
        </div>
      </div>
    </Ctx.Provider>
  );
});

/** Every theme at once, each drawn in itself. */
export function DesignThemes({ raw, edits, now, fonts, onPick }: { raw: Raw; edits: Edits; now: Theme; fonts: Fonts; onPick: (t: Theme) => void }) {
  return (
    <div className="@container p-4">
      <div className="mx-auto max-w-[1100px] grid grid-cols-2 @[720px]:grid-cols-4 gap-3">
        {raw.themes.slice(0, 40).map((t) => {
          const v = look(raw, t, edits);
          const hard = hardIn(v);
          const dots = v.colors.filter((c) => (c.group === "accent" || c.group === "state") && c.rgb[3] > 0.9).slice(0, 5);
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === now.id}
              onClick={() => onPick(t)}
              className={`rounded-lg p-3 text-left bg-(--d-base) text-(--d-ink) border border-(--d-line) ${t.id === now.id ? "outline-2 outline-offset-2 outline-accent" : ""}`}
              style={{ ...inkVars(v), fontFamily: fonts.use(v.body.font) }}
            >
              <span className="block text-[14px] font-semibold">{t.name}</span>
              <span className="mt-2 block rounded-md p-2.5 border border-(--d-line)" style={{ background: surfaceFor(v) }}>
                <span className="block text-[13px]">Body text</span>
                <span className="block text-[12px] text-(--d-note)">Quieter text</span>
                <span className="mt-2 flex gap-1.5">
                  {dots.map((c) => (
                    <span key={c.key} className="size-4 rounded-full" style={{ background: c.hex }} />
                  ))}
                </span>
              </span>
              <span className="mt-2 block text-[12px] text-(--d-note)">{hard ? `${hard} hard to read` : "All easy to read"}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
