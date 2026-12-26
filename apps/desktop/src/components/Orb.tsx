// The companion orb: the only thing in its see-through, always-on-top window.
// It shows the state the main window sends it and answers three things:
// a click opens agent-rs again, a drag moves it, the small buttons pause the mic
// and keep the place it was dragged to. The orb is in the middle of the window,
// and the caption goes to the side where the screen has room for it.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Mic, MicOff, OctagonX, Pause, Pin, TriangleAlert } from "lucide-react";
import { api } from "../api";
import type { OrbState } from "../companion";
import { OrbCanvas } from "../orb/OrbCanvas";
import { BEAD } from "../orb/paint";
import { captionSpot, GAP, type CaptionSpot, type Room } from "../orbSpot";
import { APP } from "../name";

const START: OrbState = { phase: "starting", level: 0, caption: "", mode: "wake", wakeWord: "Hey Claude", theme: "dark", palette: "" };

const WORDS: Record<OrbState["phase"], string> = {
  starting: "Starting the mic",
  listening: "Waiting for the wake words",
  awake: "Listening",
  hearing: "Hearing you",
  thinking: "Working on it",
  speaking: "Answering",
  asking: "Waiting for your answer",
  paused: "Paused",
  stopped: "Stopped acting on your screen",
  error: "Something went wrong",
};

/** The caption's place in the window, and the corner that points at the orb. */
function place(c: CaptionSpot): { style: CSSProperties; corner: string } {
  const out = `calc(50% + ${GAP}px)`;
  const level = "calc(50% - 28px)";
  const max = { maxWidth: c.width };
  if (c.side === "above") return { style: { ...max, left: "50%", transform: "translateX(-50%)", bottom: out }, corner: "" };
  if (c.side === "below") return { style: { ...max, left: "50%", transform: "translateX(-50%)", top: out }, corner: "" };
  const up = c.grow === "up";
  return {
    style: { ...max, [c.side === "left" ? "right" : "left"]: out, [up ? "bottom" : "top"]: level },
    corner: c.side === "left" ? (up ? "rounded-br-md" : "rounded-tr-md") : up ? "rounded-bl-md" : "rounded-tl-md",
  };
}

export function Orb() {
  const [s, setS] = useState<OrbState>(START);
  const [at, setAt] = useState<CaptionSpot>({ side: "left", grow: "up", width: 254 });
  const [home, setHome] = useState(true);
  const [shown, setShown] = useState("");
  const orb = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);

  useEffect(() => {
    const offs = [
      listen<OrbState>("companion-state", ({ payload }) => setS(payload)),
      listen<Room>("companion-room", ({ payload }) => {
        const next = captionSpot(payload);
        setAt((was) => (was.side === next.side && was.grow === next.grow && was.width === next.width ? was : next));
        setHome(payload.home);
      }),
    ];
    // Only once it can hear them: both are answered straight away.
    void Promise.all(offs).then(() => {
      void emitTo("main", "companion-ready").catch(() => {});
      void api.companionReport("ready", "the orb is drawn").catch(() => {});
    });
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, []);

  // Before the drawing below looks up its colours.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.dataset.palette = s.palette;
  }, [s.theme, s.palette]);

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

  const { style, corner } = place(at);
  const label = `${WORDS[s.phase]}. Click to open ${APP}, drag to move.`;

  return (
    <div className="h-full w-full relative select-none" style={{ fontFamily: "var(--font-sans)" }}>
      <div
        aria-live="polite"
        style={style}
        className={`absolute text-balance rounded-2xl ${corner} bg-panel/95 border border-line px-3.5 py-2 text-[13px] leading-snug text-text shadow-[var(--c-shadow)] transition-opacity duration-500 ${
          s.caption ? "opacity-100" : "opacity-0"
        }`}
      >
        <span className="line-clamp-4">{s.caption || shown}</span>
      </div>

      {/* The drawing is bigger than the bead, for its glow. Only the bead takes clicks. */}
      <div aria-hidden className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
        <OrbCanvas phase={s.phase} level={s.level} palette={s.palette} />
      </div>

      <div ref={orb} className="group absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: BEAD * 2, height: BEAD * 2 }}>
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
          className="relative grid place-items-center size-full rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
        >
          <Glyph phase={s.phase} />
        </button>
        {s.phase !== "error" && (
          <button
            type="button"
            aria-label={s.phase === "paused" ? "Start listening again" : "Pause listening"}
            title={s.phase === "paused" ? "Start listening again" : "Pause listening"}
            onClick={() => void emitTo("main", "companion-pause").catch(() => {})}
            className={`absolute top-0 left-0 grid place-items-center size-6 rounded-full bg-raised border border-line text-muted hover:text-text transition-opacity ${
              s.phase === "paused" ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            {s.phase === "paused" ? <Mic className="size-3.5" /> : <Pause className="size-3.5" />}
          </button>
        )}
        {!home && (
          <button
            type="button"
            aria-label="Start here from now on"
            title="Start here from now on"
            onClick={() => void emitTo("main", "companion-keep").catch(() => {})}
            className="absolute top-0 right-0 grid place-items-center size-6 rounded-full bg-raised border border-line text-muted hover:text-text transition-opacity opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Pin className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/** A sign in the middle for the states that colour alone shouldn't carry. */
function Glyph({ phase }: { phase: OrbState["phase"] }) {
  const at = "relative size-6 drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]";
  if (phase === "asking") return <span aria-hidden className={`${at} grid place-items-center text-[22px] font-semibold leading-none text-[#f2b84b]`}>?</span>;
  if (phase === "paused") return <MicOff aria-hidden className={`${at} text-[#b6bfd2]`} />;
  if (phase === "stopped") return <OctagonX aria-hidden className={`${at} text-[#f0847b]`} />;
  if (phase === "error") return <TriangleAlert aria-hidden className={`${at} text-[#f0847b]`} />;
  return null;
}
