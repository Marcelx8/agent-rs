import type { ButtonHTMLAttributes, ReactNode } from "react";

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
      className={`inline-flex items-center gap-1.5 rounded-md border transition-colors disabled:opacity-40 disabled:pointer-events-none ${
        small ? "px-2 py-0.5 text-[13px]" : "px-3 py-1.5"
      } ${tones[tone]} ${className}`}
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
  "w-full rounded-md border border-line bg-base px-2.5 py-1.5 text-text placeholder:text-muted focus:border-accent outline-none";

export function Dialog({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div role="dialog" aria-label={title} className="w-full max-w-[520px] rounded-xl border border-line bg-panel shadow-2xl">
        <h2 className="px-5 pt-4 pb-2 text-[16px] font-semibold">{title}</h2>
        <div className="px-5 py-2 space-y-4 max-h-[70vh] overflow-y-auto">{children}</div>
        <div className="flex justify-end gap-2 px-5 py-4">{footer}</div>
      </div>
    </div>
  );
}

export function Lamp({ state }: { state?: string }) {
  return <span className="lamp" data-state={state ?? "idle"} aria-hidden />;
}
