import { useEffect, useRef, useState } from "react";
import { Camera, ChevronLeft, ChevronRight, LayoutGrid, Pause, PenLine, Play, Repeat, Volume2, VolumeX } from "lucide-react";
import type { Opened } from "../../api";
import { isWindows } from "../../platform";
import { clock, pictureNote, sheetTimes, sizeText, timeNote } from "../../studio";
import { Button } from "../ui";
import { Bar, canvasBlob, Facts, Gap, Tool, useStudio, whereIs } from "./parts";
import { LoopChip, Speed, type Loop } from "./Loop";

/** The address to play from. Outside Windows the player can't read the app's own scheme, so it gets a copy. */
export function useMedia(url: string) {
  const [src, setSrc] = useState(isWindows ? url : "");
  useEffect(() => {
    if (isWindows) return setSrc(url);
    let made = "";
    let live = true;
    void fetch(url)
      .then((r) => r.blob())
      .then((b) => live && setSrc((made = URL.createObjectURL(b))));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  return src;
}

const seekTo = (v: HTMLVideoElement, t: number) =>
  new Promise<void>((ok) => {
    const done = () => (clearTimeout(slow), v.removeEventListener("seeked", done), ok());
    const slow = setTimeout(done, 3000);
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });

export function VideoView({ opened }: { opened: Opened }) {
  const { task, tell, shoot, fail } = useStudio();
  const video = useRef<HTMLVideoElement>(null);
  const src = useMedia(opened.url);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [long, setLong] = useState(0);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState<Loop>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [fps, setFps] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const where = whereIs(opened, task);
  const v = () => video.current!;

  // Follows each frame as it's shown, and learns the frame rate from the gaps.
  useEffect(() => {
    const el = video.current;
    if (!el || !("requestVideoFrameCallback" in el)) return;
    let id = 0;
    let last = -1;
    const gaps: number[] = [];
    const next = (_: number, m: VideoFrameCallbackMetadata) => {
      setAt(m.mediaTime);
      const gap = m.mediaTime - last;
      if (last >= 0 && gap > 0.005 && gap < 0.2 && gaps.length < 40) {
        gaps.push(gap);
        if (gaps.length === 12 || gaps.length === 40) {
          // The shortest gap seen is one frame; longer ones skipped some.
          const f = 1 / Math.min(...gaps);
          const known = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120].find((k) => Math.abs(k - f) / k < 0.02);
          setFps(known ?? Math.round(f * 10) / 10);
        }
      }
      last = m.mediaTime;
      id = el.requestVideoFrameCallback(next);
    };
    id = el.requestVideoFrameCallback(next);
    return () => el.cancelVideoFrameCallback(id);
  }, [src]);
  useEffect(() => {
    if (video.current) video.current.playbackRate = speed;
  }, [speed, src]);

  const toggle = () => (v().paused ? v().play().catch((e) => setError(String(e.message ?? e))) : v().pause());
  const move = (t: number) => {
    v().currentTime = Math.min(long, Math.max(0, t));
    setAt(v().currentTime);
  };
  const frame = (by: number) => {
    v().pause();
    move(v().currentTime + by / (fps || 30));
  };
  const mark = () => {
    if (from == null) return setFrom(at);
    const [a, b] = [Math.min(from, at), Math.max(from, at)];
    setFrom(null);
    if (b - a > 0.05) (setLoop({ from: a, to: b }), move(a));
  };
  const drop = () => (setLoop(null), setFrom(null));

  const still = async () => {
    try {
      v().pause();
      const c = document.createElement("canvas");
      c.width = v().videoWidth;
      c.height = v().videoHeight;
      c.getContext("2d")!.drawImage(v(), 0, 0);
      shoot({ blob: await canvasBlob(c), name: `${opened.name}-${clock(at, true).replace(/\W/g, "-")}.png`, note: pictureNote(where, `at ${clock(at, true)}`) });
    } catch (e) {
      fail(e);
    }
  };
  /** Nine moments in one picture: a session can look at pictures, not at video. */
  const sheet = async () => {
    const el = v();
    const back = el.currentTime;
    setBusy(true);
    try {
      el.pause();
      const w = 480;
      const h = Math.round((w * el.videoHeight) / el.videoWidth);
      const times = sheetTimes(loop?.from ?? 0, loop?.to ?? long, 9);
      const c = document.createElement("canvas");
      c.width = w * 3 + 16;
      c.height = h * 3 + 16;
      const g = c.getContext("2d")!;
      g.fillStyle = "#111";
      g.fillRect(0, 0, c.width, c.height);
      for (const [i, t] of times.entries()) {
        await seekTo(el, t);
        const [x, y] = [4 + (i % 3) * (w + 4), 4 + Math.floor(i / 3) * (h + 4)];
        g.drawImage(el, x, y, w, h);
        const label = clock(t, true);
        g.font = "600 18px system-ui";
        g.fillStyle = "rgba(0,0,0,.7)";
        g.fillRect(x + 8, y + h - 34, g.measureText(label).width + 14, 26);
        g.fillStyle = "#fff";
        g.fillText(label, x + 15, y + h - 15);
      }
      const span = loop ? `9 moments from ${clock(loop.from, true)} to ${clock(loop.to, true)}` : "9 moments from start to end";
      shoot({ blob: await canvasBlob(c), name: `${opened.name}-frames.png`, note: pictureNote(where, `${span}, each with its time`) });
    } catch (e) {
      fail(e);
    } finally {
      await seekTo(el, back);
      setBusy(false);
    }
  };

  const key = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /SELECT|INPUT|BUTTON/.test((e.target as HTMLElement).tagName) && e.key === " ") return;
    const does: Record<string, () => void> = {
      " ": toggle,
      k: toggle,
      ",": () => frame(-1),
      ".": () => frame(1),
      ArrowLeft: () => move(at - 5),
      ArrowRight: () => move(at + 5),
      Home: () => move(0),
      l: mark,
      m: () => setMuted((x) => !x),
    };
    const run = does[e.key];
    if (e.key === "Escape" && (loop || from != null)) (e.preventDefault(), e.stopPropagation(), drop());
    else if (run) (e.preventDefault(), run());
  };
  const pct = (t: number) => `${long ? (t / long) * 100 : 0}%`;

  return (
    <div className="flex-1 min-h-0 flex flex-col outline-none" tabIndex={-1} onKeyDown={key}>
      {error && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">{error}</p>}
      <div className="flex-1 min-h-0 bg-black grid place-items-center" onClick={toggle}>
        <video
          ref={video}
          src={src || undefined}
          crossOrigin="anonymous"
          preload="auto"
          playsInline
          muted={muted}
          className="max-w-full max-h-full min-h-0"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            setError(null);
            setLong(Number.isFinite(el.duration) ? el.duration : 0);
            setSize([el.videoWidth, el.videoHeight]);
          }}
          onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setLong(e.currentTarget.duration)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setAt(t);
            if (loop && !busy && !e.currentTarget.paused && t >= loop.to - 0.02) e.currentTarget.currentTime = loop.from;
          }}
          onEnded={() => loop && (move(loop.from), void v().play())}
          onError={() => src && setError("This video can't be played here. MP4 with H.264, and WebM, always work.")}
        />
      </div>
      <div className="px-3 pt-2.5 border-t border-line">
        <div className="relative h-4 flex items-center">
          {loop && <span className="absolute h-2 rounded bg-accent/35 pointer-events-none" style={{ left: pct(loop.from), width: pct(loop.to - loop.from) }} />}
          {from != null && <span className="absolute h-4 w-0.5 bg-accent pointer-events-none" style={{ left: pct(from) }} />}
          <input type="range" aria-label="Time" min={0} max={long || 1} step={0.01} value={at} onChange={(e) => move(Number(e.target.value))} className="w-full relative" />
        </div>
      </div>
      <Bar bottom>
        <Tool label={playing ? "Pause (Space)" : "Play (Space)"} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </Tool>
        <Tool label="One frame back (,)" onClick={() => frame(-1)}>
          <ChevronLeft />
        </Tool>
        <Tool label="One frame on (.)" onClick={() => frame(1)}>
          <ChevronRight />
        </Tool>
        <span className="text-[12.5px] tabular-nums mx-1">
          {clock(at, true)} <span className="text-muted">/ {clock(long, true)}</span>
        </span>
        <Tool label={muted ? "Sound on (M)" : "Sound off (M)"} on={muted} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX /> : <Volume2 />}
        </Tool>
        <Speed value={speed} onChange={setSpeed} />
        {loop ? (
          <LoopChip loop={loop} onClear={drop} />
        ) : (
          <Tool label={from == null ? "Repeat a piece: mark its start (L)" : "Mark the end (L)"} on={from != null} onClick={mark}>
            <Repeat />
          </Tool>
        )}
        <Gap />
        <Tool label={busy ? "Taking the frames…" : "Nine frames in one picture, so the session can see the video"} disabled={busy || !size} onClick={sheet}>
          <LayoutGrid />
        </Tool>
        <Tool label="Picture of this frame, to mark up and send" disabled={!size || busy} onClick={still}>
          <Camera />
        </Tool>
        <Button small onClick={() => (v().pause(), tell(loop ? timeNote(where, loop.from, loop.to) : timeNote(where, at)))}>
          <PenLine />
          Note here
        </Button>
      </Bar>
      <div className="px-3 pb-2">
        <Facts items={[size && `${size[0]} × ${size[1]}`, fps > 0 && `${fps} frames a second`, sizeText(opened.size)]} />
      </div>
    </div>
  );
}
