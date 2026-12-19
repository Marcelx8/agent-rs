// The companion orb: the only thing in its see-through, always-on-top window.
// It shows the state the main window sends it and answers three things:
// a click opens agent-rs again, a drag moves it, the small button pauses the mic.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Mic, MicOff, Pause } from "lucide-react";
import { api } from "../api";
import type { OrbState } from "../companion";

const START: OrbState = { phase: "starting", level: 0, caption: "", mode: "wake", wakeWord: "Hey Claude", theme: "dark" };

/** The lamp colour for each state, from the app's own palette. */
const LAMP: Record<OrbState["phase"], string> = {
  starting: "var(--c-muted)",
  listening: "var(--c-muted)",
  awake: "var(--c-accent)",
  hearing: "var(--c-run)",
  thinking: "var(--c-wait)",
  speaking: "var(--c-accent)",
  paused: "var(--c-muted)",
  error: "var(--c-err)",
};

const WORDS: Record<OrbState["phase"], string> = {
  starting: "Starting the mic",
  listening: "Waiting for the wake words",
  awake: "Listening",
  hearing: "Hearing you",
  thinking: "Working on it",
  speaking: "Answering",
  paused: "Paused",
  error: "Something went wrong",
};

export function Orb() {
  const [s, setS] = useState<OrbState>(START);
  const [shown, setShown] = useState("");
  const orb = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);

  useEffect(() => {
    const off = listen<OrbState>("companion-state", ({ payload }) => setS(payload));
    void emitTo("main", "companion-ready").catch(() => {});
    void api.companionReport("ready", "the orb is drawn").catch(() => {});
    return () => void off.then((f) => f());
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = s.theme;
  }, [s.theme]);

  // The caption stays a moment after the main window clears it, then fades.
  useEffect(() => {
    if (s.caption) setShown(s.caption);
  }, [s.caption]);

  // Tell the window where the orb is, so clicks elsewhere pass through.
  useLayoutEffect(() => {
    const send = () => {
      const r = orb.current?.getBoundingClientRect();
      if (r) void api.companionHits([{ x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 }]).catch(() => {});
    };
    send();
    window.addEventListener("resize", send);
    return () => window.removeEventListener("resize", send);
  }, []);

  const lamp = LAMP[s.phase];
  const pulse = s.phase === "hearing" ? 1 + s.level * 0.5 : s.phase === "awake" ? 1.08 : 1;
  const label = `${WORDS[s.phase]}. Click to open agent-rs, drag to move.`;

  return (
    <div className="h-full w-full relative select-none" style={{ fontFamily: "var(--font-sans)" }}>
      <div
        aria-live="polite"
        className={`absolute right-[96px] bottom-[26px] max-w-[260px] rounded-2xl rounded-br-md bg-panel/95 border border-line px-3.5 py-2 text-[13px] leading-snug text-text shadow-[var(--c-shadow)] transition-opacity duration-500 ${
          s.caption ? "opacity-100" : "opacity-0"
        }`}
      >
        <span className="line-clamp-4">{s.caption || shown}</span>
      </div>

      <div ref={orb} className="group absolute right-4 bottom-4 size-[68px]">
        <button
          type="button"
          aria-label={label}
          title={label}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            down.current = { x: e.screenX, y: e.screenY, dragged: false };
          }}
          onPointerMove={(e) => {
            const d = down.current;
            if (!d || d.dragged) return;
            if (Math.hypot(e.screenX - d.x, e.screenY - d.y) > 4) {
              d.dragged = true;
              void api.companionDrag().catch(() => {});
            }
          }}
          onPointerUp={() => {
            const d = down.current;
            down.current = null;
            if (d && !d.dragged) void api.companionHide();
          }}
          className="relative grid place-items-center size-full rounded-full bg-panel border border-line shadow-[var(--c-shadow)] outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {/* The lamp: a ring in the state's colour, swelling with your voice. */}
          <span
            aria-hidden
            className={`absolute inset-[5px] rounded-full transition-[transform,opacity,box-shadow] duration-150 ${
              s.phase === "listening" || s.phase === "paused" || s.phase === "starting" ? "opacity-60" : "opacity-100"
            }`}
            style={{
              border: `2px solid ${lamp}`,
              transform: `scale(${pulse})`,
              boxShadow: s.phase === "listening" || s.phase === "paused" ? "none" : `0 0 18px -2px ${lamp}`,
            }}
          />
          {s.phase === "thinking" && (
            <svg aria-hidden className="absolute inset-[5px] animate-spin [animation-duration:1.4s]" viewBox="0 0 58 58">
              <circle cx="29" cy="29" r="28" fill="none" stroke={lamp} strokeWidth="3" strokeLinecap="round" strokeDasharray="40 140" />
            </svg>
          )}
          <span aria-hidden className="relative" style={{ color: lamp }}>
            {s.phase === "speaking" ? (
              <Wave />
            ) : s.phase === "paused" || s.phase === "error" ? (
              <MicOff className="size-6" />
            ) : (
              <Mic className="size-6" />
            )}
          </span>
        </button>
        {s.phase !== "error" && (
          <button
            type="button"
            aria-label={s.phase === "paused" ? "Start listening again" : "Pause listening"}
            title={s.phase === "paused" ? "Start listening again" : "Pause listening"}
            onClick={() => void emitTo("main", "companion-pause").catch(() => {})}
            className={`absolute -top-1 -left-1 grid place-items-center size-6 rounded-full bg-raised border border-line text-muted hover:text-text transition-opacity ${
              s.phase === "paused" ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            {s.phase === "paused" ? <Mic className="size-3.5" /> : <Pause className="size-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
}

/** Bars moving while the answer is read out. */
function Wave() {
  return (
    <span className="flex items-center gap-[3px] h-6">
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className="w-[3px] rounded-full bg-current animate-pulse"
          style={{ height: `${[10, 20, 14, 18][i]}px`, animationDelay: `${i * 120}ms`, animationDuration: "700ms" }}
        />
      ))}
    </span>
  );
}
