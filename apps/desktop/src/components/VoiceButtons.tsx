import { Loader2, Pause, Play, RotateCcw, Square, Volume2 } from "lucide-react";
import { clearVoiceError, pause, play, resume, stop, usePlayerFor } from "../voice";
import { needModel } from "../voiceModels";
import { ModelOffer } from "./ModelOffer";

/** Read a reply aloud: play, pause and carry on, replay from the start, stop. */
export function VoiceButtons({ id, text, always }: { id: string; text: string; always: boolean }) {
  const p = usePlayerFor(id);
  const active = p.phase !== "idle";
  const btn =
    "size-7 grid place-items-center rounded-full text-muted hover:text-text hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent";
  return (
    <div
      className={`mt-1.5 ml-1 flex items-center gap-0.5 transition-opacity ${
        active || p.error || always ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover/reply:opacity-100 focus-within:opacity-100"
      }`}
    >
      <span className="mx-1 h-4 w-px bg-line" aria-hidden />
      {!active && (
        <button className={btn} title="Read aloud" aria-label="Read aloud" onClick={() => void play(id, text)}>
          <Volume2 className="size-4" />
        </button>
      )}
      {p.phase === "loading" && (
        <button className={btn} title="Pause" aria-label="Pause" onClick={() => void pause()}>
          <Loader2 className="size-4 animate-spin" />
        </button>
      )}
      {p.phase === "playing" && (
        <button className={btn} title="Pause" aria-label="Pause" onClick={() => void pause()}>
          <Pause className="size-4" />
        </button>
      )}
      {p.phase === "paused" && (
        <button className={btn} title="Carry on" aria-label="Carry on" onClick={() => void resume()}>
          <Play className="size-4" />
        </button>
      )}
      {active && (
        <>
          <button className={btn} title="Replay from the start" aria-label="Replay from the start" onClick={() => void play(id, text)}>
            <RotateCcw className="size-3.5" />
          </button>
          <button className={btn} title="Stop" aria-label="Stop reading" onClick={stop}>
            <Square className="size-3" />
          </button>
          {p.count > 1 && (
            <span className="ml-1 text-[11.5px] tabular-nums text-muted" aria-live="polite">
              {p.at + 1} of {p.count}
            </span>
          )}
        </>
      )}
      {p.error && needModel(p.error) && (
        <span className="ml-1">
          <ModelOffer
            {...needModel(p.error)!}
            onReady={() => {
              clearVoiceError();
              void play(id, text);
            }}
          />
        </span>
      )}
      {p.error && !needModel(p.error) && (
        <button className="ml-1 max-w-[520px] text-left text-[12px] text-err-ink hover:underline" title="Dismiss" onClick={clearVoiceError}>
          {p.error}
        </button>
      )}
    </div>
  );
}
