import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { holdSettings } from "../state";

type Tone = "plain" | "primary" | "quiet" | "danger" | "wait";

const tones: Record<Tone, string> = {
  plain: "bg-raised border-line text-text hover:border-muted",
  primary: "bg-accent border-accent text-base font-medium hover:opacity-90",
  quiet: "bg-transparent border-transparent text-muted hover:text-text hover:bg-raised",
  danger: "bg-transparent border-line text-err-ink hover:border-err",
  wait: "bg-wait border-wait text-[#1a1f2b] font-medium hover:opacity-90",
};

export function Button({
  tone = "plain",
  small,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; small?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border transition-colors disabled:opacity-40 disabled:pointer-events-none [&_svg]:size-[15px] [&_svg]:shrink-0 ${
        small ? "h-7 px-2 text-[13px]" : "h-8 px-3"
      } ${tones[tone]} ${className}`}
    />
  );
}

/** A square icon button with a tooltip. */
export function IconButton({
  label,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={`inline-grid place-items-center size-7 rounded-md text-muted hover:text-text hover:bg-raised transition-colors disabled:opacity-40 [&_svg]:size-4 ${className}`}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[13px] font-medium mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-muted mt-1">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full h-8 rounded-md border border-line bg-base px-2.5 text-text placeholder:text-muted outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/35 disabled:opacity-45";

/**
 * A text box whose words count once you're done with them: on Enter, when
 * the keyboard leaves it, or when it goes away. Not on every letter.
 */
export function TextInput({
  value,
  onCommit,
  className = "",
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const last = useRef({ draft, value, onCommit });
  last.current = { draft, value, onCommit };
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const l = last.current;
    if (l.draft !== l.value) l.onCommit(l.draft);
  };
  useEffect(() => commit, []);
  return (
    <input
      {...rest}
      className={`${inputClass} ${className}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && commit()}
    />
  );
}

const FOCUSABLE = "button, input, select, textarea, a[href], summary, [tabindex]";

/** What Tab can reach inside `box`, in order. */
function stops(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0,
  );
}

/**
 * A dialog over the app. The keyboard stays inside while it's open and goes
 * back to where it was when it closes. With `panes`, the children lay out
 * and scroll themselves in a box that keeps its size.
 */
export function Dialog({
  title,
  icon,
  onClose,
  children,
  footer,
  wide,
  panes,
}: {
  title: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** "roomy" for ones with a drawing in them. */
  panes?: boolean | "roomy";
}) {
  const box = useRef<HTMLDivElement>(null);
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    // With the keyboard on something above the dialog, like the screen yes
    // card, Esc answers that and leaves the dialog open.
    const f = (e: KeyboardEvent) => {
      const at = document.activeElement;
      const above = at && at !== document.body && !box.current?.contains(at);
      if (e.key === "Escape" && !above) onClose();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  useEffect(() => {
    // An input with autoFocus has the keyboard already.
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => {
      const now = document.activeElement;
      if (from?.isConnected && (!now || now === document.body)) from.focus();
    };
  }, [from]);
  const keepInside = (e: ReactKeyboardEvent) => {
    if (e.key !== "Tab" || !box.current) return;
    const all = stops(box.current);
    if (!all.length) return e.preventDefault();
    const at = document.activeElement;
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (at === edge || (e.shiftKey && at === box.current)) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0]).focus();
    }
  };
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={keepInside}
        className={`rise w-full !outline-none ${
          panes ? `${panes === "roomy" ? "max-w-[1120px] h-[min(800px,calc(100vh-48px))]" : "max-w-[880px] h-[min(680px,calc(100vh-48px))]"} flex flex-col` : wide ? "max-w-[780px]" : "max-w-[540px]"
        } rounded-xl border border-line bg-panel`}
        style={{ boxShadow: "var(--c-shadow)" }}
      >
        <div className={`flex items-center gap-2.5 px-5 ${panes ? "py-3 border-b border-line" : "pt-4 pb-2"}`}>
          {icon && <span className="text-muted [&_svg]:size-[18px]">{icon}</span>}
          <h2 className="flex-1 text-[16px] font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        {panes ? (
          <div className="flex-1 min-h-0">{children}</div>
        ) : (
          <div className="px-5 py-2 space-y-4 max-h-[74vh] overflow-y-auto">{children}</div>
        )}
        {footer ? (
          <div className={`flex items-center justify-end gap-2 px-5 ${panes ? "py-3 border-t border-line" : "py-4"}`}>{footer}</div>
        ) : (
          !panes && <div className="h-4" />
        )}
      </div>
    </div>
  );
}

export function Lamp({ state }: { state?: string }) {
  return <span className="lamp" data-state={state ?? "idle"} aria-hidden />;
}

/** A pill that names a state, with its own small icon. */
export function Pill({ tone = "muted", children }: { tone?: "muted" | "run" | "wait" | "err"; children: ReactNode }) {
  const c = {
    muted: "text-muted border-line",
    run: "text-run border-run/40",
    wait: "text-wait border-wait/40",
    err: "text-err-ink border-err/40",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 h-[22px] text-[12px] whitespace-nowrap [&_svg]:size-3 ${c}`}>
      {children}
    </span>
  );
}

/**
 * One setting: its name and what it does on the left, its control on the
 * right. `wide` puts the control underneath, for ones that need the room.
 * Rows sit in a Group, which draws the lines between them.
 */
export function Row({
  label,
  hint,
  wide,
  disabled,
  children,
}: {
  label: string;
  hint?: ReactNode;
  wide?: boolean;
  disabled?: boolean;
  /** The control, given ids to take its name and description from. */
  children: (ids: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const about = hint ? `${id}-about` : undefined;
  return (
    <div data-setting={label} className={`py-3 ${wide ? "space-y-2" : `flex gap-6 ${hint ? "items-start" : "items-center"}`}`}>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className={`block text-[13.5px] ${disabled ? "text-muted" : ""}`}>
          {label}
        </label>
        {hint && (
          <p id={about} className="text-[12.5px] leading-snug text-muted mt-0.5 max-w-[72ch]">
            {hint}
          </p>
        )}
      </div>
      <div className={wide ? "" : "shrink-0"}>{children({ id, "aria-describedby": about })}</div>
    </div>
  );
}

/** Settings that belong together, with a line between each. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      {title && <h4 className="text-[12.5px] font-medium text-muted border-b border-line pb-1.5">{title}</h4>}
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

/** An on/off setting. Its name flips it too. */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <Row label={label} hint={hint} disabled={disabled}>
      {(ids) => (
        <button
          {...ids}
          type="button"
          role="switch"
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className={`mt-0.5 relative block h-5 w-9 rounded-full transition-colors disabled:opacity-45 ${checked ? "bg-accent" : "bg-muted/45"}`}
        >
          <span className={`absolute top-1/2 -translate-y-1/2 size-3.5 rounded-full shadow transition-[left] ${checked ? "left-[19px] bg-[var(--c-knob)]" : "left-[3px] bg-white"}`} />
        </button>
      )}
    </Row>
  );
}

/** A few choices side by side, one of them picked. Arrow keys move between them. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
}) {
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = (options.findIndex((o) => o.value === value) + by + options.length) % options.length;
    onChange(options[next].value);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="inline-flex rounded-md border border-line p-0.5 bg-base">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={`h-7 px-3 rounded inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap [&_svg]:size-[14px] ${
            o.value === value ? "bg-raised text-text shadow-[0_0_0_1px_var(--c-line)]" : "text-muted hover:text-text"
          }`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One drag is one change, however long it rests on the way. It ends wherever the pointer is let go. */
function holdDrag() {
  const end = () => {
    for (const e of ENDS) window.removeEventListener(e, end);
    holdSettings(false);
  };
  holdSettings(true);
  for (const e of ENDS) window.addEventListener(e, end);
}
const ENDS = ["pointerup", "pointercancel", "blur"];

/** A setting on a scale, with its value beside its name. */
export function Slider({
  label,
  hint,
  value,
  min,
  max,
  step,
  show,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  show: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <Row label={label} hint={hint}>
      {(ids) => (
        <div className="w-[220px]">
          <input
            {...ids}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            aria-valuetext={show(value)}
            onPointerDown={holdDrag}
            onChange={(e) => onChange(+e.target.value)}
            className="block w-full accent-[var(--c-accent)]"
          />
          <p className="text-right text-[12px] tabular-nums text-muted">{show(value)}</p>
        </div>
      )}
    </Row>
  );
}
