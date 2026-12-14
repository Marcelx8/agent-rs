import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";

type Tone = "plain" | "primary" | "quiet" | "danger" | "wait";

const tones: Record<Tone, string> = {
  plain: "bg-raised border-line text-text hover:border-muted",
  primary: "bg-accent border-accent text-base font-medium hover:opacity-90",
  quiet: "bg-transparent border-transparent text-muted hover:text-text hover:bg-raised",
  danger: "bg-transparent border-line text-err hover:border-err",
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
  "w-full h-8 rounded-md border border-line bg-base px-2.5 text-text placeholder:text-muted focus:border-accent outline-none";

export function Dialog({
  title,
  icon,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label={title}
        className={`rise w-full ${wide ? "max-w-[780px]" : "max-w-[540px]"} rounded-xl border border-line bg-panel`}
        style={{ boxShadow: "var(--c-shadow)" }}
      >
        <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
          {icon && <span className="text-muted [&_svg]:size-[18px]">{icon}</span>}
          <h2 className="flex-1 text-[16px] font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <div className="px-5 py-2 space-y-4 max-h-[74vh] overflow-y-auto">{children}</div>
        {footer ? <div className="flex justify-end gap-2 px-5 py-4">{footer}</div> : <div className="h-4" />}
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
    err: "text-err border-err/40",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 h-[22px] text-[12px] whitespace-nowrap [&_svg]:size-3 ${c}`}>
      {children}
    </span>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex gap-3 items-start cursor-pointer">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`mt-0.5 relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-raised border border-line"}`}
      >
        <span className={`absolute top-1/2 -translate-y-1/2 size-3.5 rounded-full bg-white shadow transition-[left] ${checked ? "left-[18px]" : "left-[3px]"}`} />
      </button>
      <span onClick={() => onChange(!checked)}>
        <span className="block text-[13px]">{label}</span>
        <span className="block text-[12px] text-muted">{hint}</span>
      </span>
    </label>
  );
}
