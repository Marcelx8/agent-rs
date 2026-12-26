import { useEffect, useRef, useState } from "react";
import { Activity, Pause, PenLine, Play, ZoomIn, ZoomOut } from "lucide-react";
import WaveSurfer from "wavesurfer.js";
import Regions from "wavesurfer.js/plugins/regions";
import Timeline from "wavesurfer.js/plugins/timeline";
import Hover from "wavesurfer.js/plugins/hover";
import Spectrogram from "wavesurfer.js/plugins/spectrogram";
import type { Opened } from "../../api";
import { lufsText, peakText, soundNote, type SoundFacts } from "../../sound";
import { clock, sizeText, timeNote } from "../../studio";
import { Button } from "../ui";
import { Bar, css, Facts, Tool, useStudio, whereIs } from "./parts";
import { LoopChip, Speed, type Loop } from "./Loop";
import { useMedia } from "./Video";

/** Up to here the whole sound is read at full quality, to measure it and to draw its pitch. */
const WHOLE = 600;

export function SoundView({ opened }: { opened: Opened }) {
  const { task, tell } = useStudio();
  const src = useMedia(opened.url);
  const host = useRef<HTMLDivElement>(null);
  const wave = useRef<WaveSurfer | null>(null);
  const regions = useRef<ReturnType<typeof Regions.create> | null>(null);
  const spectro = useRef<ReturnType<typeof Spectrogram.create> | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [long, setLong] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [loop, setLoop] = useState<Loop>(null);
  const [pitch, setPitch] = useState(false);
  const [facts, setFacts] = useState<SoundFacts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const again = useRef<Loop>(null);
  again.current = loop;
  const where = whereIs(opened, task);

  useEffect(() => {
    if (!src || !host.current) return;
    let live = true;
    let worker: Worker | null = null;
    let ws: WaveSurfer | null = null;
    setReady(false);
    setFacts(null);
    setLoop(null);
    setPitch(false);
    setError(null);
    const media = new Audio();
    media.crossOrigin = "anonymous";
    media.preload = "auto";
    const start = () => {
      if (!live || ws || !host.current) return;
      const whole = Number.isFinite(media.duration) && media.duration <= WHOLE;
      const marks = Regions.create();
      const muted = css("--c-muted");
      const accent = css("--c-accent");
      const text = css("--c-text");
      ws = WaveSurfer.create({
        container: host.current,
        media,
        height: 150,
        waveColor: muted,
        progressColor: accent,
        cursorColor: text,
        barWidth: 2,
        barGap: 1.5,
        barRadius: 2,
        normalize: false,
        sampleRate: whole ? 44100 : 8000,
        plugins: [marks, Timeline.create({ style: { color: muted, fontSize: "11px" } }), Hover.create({ lineColor: text, labelBackground: css("--c-raised"), labelColor: text, labelSize: 11, formatTimeCallback: (t: number) => clock(t, true) })],
      });
      wave.current = ws;
      regions.current = marks;
      const see = `color-mix(in srgb, ${accent} 24%, transparent)`;
      marks.enableDragSelection({ color: see });
      marks.on("region-created", (r) => {
        for (const o of marks.getRegions()) if (o !== r) o.remove();
        setLoop({ from: r.start, to: r.end });
        ws?.setTime(r.start);
      });
      marks.on("region-updated", (r) => setLoop({ from: r.start, to: r.end }));
      ws.on("play", () => setPlaying(true));
      ws.on("pause", () => setPlaying(false));
      ws.on("timeupdate", (t) => {
        setAt(t);
        const l = again.current;
        if (l && ws!.isPlaying() && t >= l.to) ws!.setTime(l.from);
      });
      ws.on("finish", () => {
        const l = again.current;
        if (l) (ws!.setTime(l.from), void ws!.play());
      });
      ws.on("error", (e) => live && setError(String((e as Error)?.message ?? e)));
      ws.on("ready", (d) => {
        if (!live) return;
        setLong(d);
        setReady(true);
        const data = ws!.getDecodedData();
        if (!data || !whole) return;
        worker = new Worker(new URL("../../sound.worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = (e: MessageEvent<SoundFacts>) => {
          if (live) setFacts(e.data);
          worker?.terminate();
        };
        const channels = Array.from({ length: data.numberOfChannels }, (_, i) => data.getChannelData(i).slice());
        worker.postMessage({ channels, rate: data.sampleRate }, channels.map((c) => c.buffer));
      });
    };
    media.addEventListener("loadedmetadata", start);
    media.addEventListener("error", () => live && setError("This sound can't be played here. MP3, WAV and OGG always work."));
    media.src = src;
    return () => {
      live = false;
      worker?.terminate();
      ws?.destroy();
      media.pause();
      media.removeAttribute("src");
      wave.current = null;
      spectro.current = null;
    };
  }, [src]);

  useEffect(() => {
    if (ready) wave.current?.setPlaybackRate(speed, true);
  }, [speed, ready]);
  useEffect(() => {
    if (ready) wave.current?.zoom(zoom);
  }, [zoom, ready]);
  useEffect(() => {
    const ws = wave.current;
    if (!ws || !ready) return;
    if (pitch) spectro.current = ws.registerPlugin(Spectrogram.create({ height: 160, labels: true, labelsColor: css("--c-text"), labelsBackground: "transparent", labelsHzColor: css("--c-muted"), scale: "mel", fftSamples: 1024 }));
    else {
      spectro.current?.destroy();
      spectro.current = null;
    }
  }, [pitch, ready]);

  const toggle = () => void wave.current?.playPause().catch((e) => setError(String(e.message ?? e)));
  const move = (t: number) => wave.current?.setTime(Math.min(long, Math.max(0, t)));
  const drop = () => (regions.current?.clearRegions(), setLoop(null));
  const width = host.current?.clientWidth || 600;
  const closer = (by: number) => {
    const least = long ? width / long : 1;
    const next = Math.max(zoom || least, least) * by;
    setZoom(next <= least * 1.05 ? 0 : Math.min(1200, next));
  };

  const key = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (/SELECT|INPUT|BUTTON/.test((e.target as HTMLElement).tagName) && e.key === " ")) return;
    if (e.key === "Escape" && loop) (e.preventDefault(), e.stopPropagation(), drop());
    else if (e.key === " " || e.key === "k") (e.preventDefault(), toggle());
    else if (e.key === "ArrowLeft") (e.preventDefault(), move(at - 2));
    else if (e.key === "ArrowRight") (e.preventDefault(), move(at + 2));
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col outline-none" tabIndex={-1} onKeyDown={key}>
      <Bar>
        <Tool label={playing ? "Pause (Space)" : "Play (Space)"} disabled={!ready} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </Tool>
        <span className="text-[12.5px] tabular-nums mx-1">
          {clock(at, true)} <span className="text-muted">/ {clock(long, true)}</span>
        </span>
        <Speed value={speed} onChange={setSpeed} />
        <Tool label="Wider" disabled={!ready} onClick={() => closer(2)}>
          <ZoomIn />
        </Tool>
        <Tool label="Narrower" disabled={!ready || !zoom} onClick={() => closer(0.5)}>
          <ZoomOut />
        </Tool>
        <Tool label={long > WHOLE ? "Pitch over time is for sounds up to 10 minutes" : "Pitch over time"} on={pitch} disabled={!ready || long > WHOLE} onClick={() => setPitch((p) => !p)}>
          <Activity />
        </Tool>
      </Bar>
      {error && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">{error}</p>}
      <div className="flex-1 min-h-0 overflow-auto bg-base p-4">
        <div ref={host} className="min-h-[150px]" />
        {ready && (
          <div className="mt-2 flex flex-wrap items-center gap-2 min-h-8">
            <Button small onClick={() => (wave.current?.pause(), tell(loop ? timeNote(where, loop.from, loop.to) : timeNote(where, at)))}>
              <PenLine />
              {loop ? "Write about this piece" : `Write about ${clock(at, true)}`}
            </Button>
            {loop ? <LoopChip loop={loop} onClear={drop} /> : <p className="text-[12px] text-muted">Drag over a piece to repeat it.</p>}
          </div>
        )}
        {facts && (
          <div className="mt-5 max-w-[560px]">
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ["Loudness", lufsText(facts.lufs), "Integrated, the way streaming services count it. Spotify and YouTube play at about −14 LUFS, podcasts often at −16."],
                ["Peak", peakText(facts.peak), "The loudest sample. Leave 1 dB of room so it survives being turned into MP3."],
                ["Clipping", facts.clips.length ? `${facts.clips.length} ${facts.clips.length === 1 ? "place" : "places"}` : "None", "Where the wave is cut flat at the top."],
                ["Silence", facts.silences.length ? `${clock(facts.silences.reduce((a, [f, t]) => a + t - f, 0), true)}` : "None", "Half a second or more with nothing to hear, added up."],
              ].map(([name, value, title]) => (
                <div key={name} title={title}>
                  <dt className="text-[12px] text-muted">{name}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12.5px]">
              {facts.clips.slice(0, 6).map((t) => (
                <Button key={t} small tone="danger" onClick={() => move(t - 0.2)}>
                  Clips at {clock(t, true)}
                </Button>
              ))}
              {facts.silences.slice(0, 4).map(([a, b]) => (
                <Button key={a} small tone="quiet" onClick={() => move(a)}>
                  Silent {clock(a, true)} to {clock(b, true)}
                </Button>
              ))}
              <Button small onClick={() => tell(soundNote(where, facts, clock))}>
                Give the session these numbers
              </Button>
            </div>
          </div>
        )}
      </div>
      <Bar bottom>
        <Facts items={[facts && (facts.channels === 1 ? "Mono" : facts.channels === 2 ? "Stereo" : `${facts.channels} channels`), sizeText(opened.size), !ready && !error && "Reading the sound…", ready && !facts && long <= WHOLE && "Measuring…"]} />
      </Bar>
    </div>
  );
}
