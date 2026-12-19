import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, X } from "lucide-react";
import { api } from "../api";
import { record, type Recording } from "../mic";

type Phase = "idle" | "starting" | "listening" | "typing";

/**
 * Speak instead of typing: click to listen, click again to have Whisper type
 * it into the prompt where the cursor is. Escape throws the recording away.
 */
export function MicButton({
  onText,
  onError,
  compact,
}: {
  onText: (text: string) => void;
  onError: (e: string | null) => void;
  /** A round icon, for the floating message box. */
  compact?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [since, setSince] = useState(0);
  const [, tick] = useState(0);
  const rec = useRef<Recording | null>(null);

  useEffect(() => {
    if (phase !== "listening") return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", esc, true);
    return () => {
      clearInterval(t);
      window.removeEventListener("keydown", esc, true);
    };
  }, [phase]);
  useEffect(() => () => rec.current?.cancel(), []);

  const start = async () => {
    onError(null);
    setPhase("starting");
    try {
      rec.current = await record(setLevel, () => void finish());
      setSince(Date.now());
      setPhase("listening");
      // Load Whisper while you talk, so typing it out doesn't wait for it.
      void api.voiceWarm("whisper").catch(() => {});
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      setPhase("idle");
    }
  };

  const finish = async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setPhase("typing");
    try {
      const wav = await r.finish();
      if (wav.length < 16000) {
        onError("That was too short to hear. Hold on a moment longer next time.");
        return;
      }
      const text = await api.sttTranscribe(wav);
      if (text.trim()) onText(text.trim());
      else onError("Whisper didn't hear any words.");
    } catch (e) {
      onError(String(e));
    } finally {
      setPhase("idle");
      setLevel(0);
    }
  };

  const cancel = () => {
    rec.current?.cancel();
    rec.current = null;
    setPhase("idle");
    setLevel(0);
  };

  const secs = phase === "listening" ? Math.floor((Date.now() - since) / 1000) : 0;
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  if (phase === "listening")
    return (
      <span className={`inline-flex items-center gap-1.5 border border-err/50 bg-err-wash pl-2 pr-1 h-8 text-[13px] ${compact ? "rounded-full" : "rounded-md"}`}>
        <span className="relative size-2.5" aria-hidden>
          <span className="absolute inset-0 rounded-full bg-err" style={{ transform: `scale(${1 + level * 1.4})`, opacity: 0.35 }} />
          <span className="absolute inset-0 rounded-full bg-err" />
        </span>
        <span className="tabular-nums" aria-live="polite">
          Listening {clock}
        </span>
        <button
          className="ml-1 inline-flex items-center gap-1 rounded px-2 h-6 bg-raised hover:bg-base text-[12.5px]"
          onClick={() => void finish()}
          title="Stop and type it out"
        >
          <Square className="size-3" />
          Done
        </button>
        <button className="grid place-items-center size-6 rounded text-muted hover:text-text" onClick={cancel} title="Throw it away (Esc)" aria-label="Throw the recording away">
          <X className="size-3.5" />
        </button>
      </span>
    );

  return (
    <button
      type="button"
      onClick={() => void start()}
      disabled={phase !== "idle"}
      title={phase === "typing" ? "Typing out what you said" : "Speak instead of typing"}
      aria-label={phase === "typing" ? "Typing out what you said" : "Speak instead of typing"}
      className={`inline-flex items-center gap-1.5 h-8 text-[13px] text-muted hover:text-text hover:bg-raised disabled:pointer-events-none ${
        compact ? (phase === "typing" ? "rounded-full px-2.5" : "rounded-full w-8 justify-center") : "rounded-md border border-line px-2.5"
      }`}
    >
      {phase === "idle" ? <Mic className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
      {phase === "typing" && <span>Typing it out…</span>}
    </button>
  );
}
