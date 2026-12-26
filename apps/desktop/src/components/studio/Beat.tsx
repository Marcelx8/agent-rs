import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AudioLines, ChevronLeft, ChevronRight, Copy, Download, FileMusic, Headphones, PenLine, Play, Plus, Redo2, Square, Trash2, Undo2, Volume2, VolumeX } from "lucide-react";
import { api, type Opened } from "../../api";
import { addTrack, BAR, copyPart, dropPart, dropTrack, DRUMS, harder, hold, isDrum, noteName, partOf, readBeat, rowsFor, shift, songTime, stepsOf, toggle, TONES, withBars, withHard, withTrack, writeBeat, type Beat, type Note, type Part, type Sound, type Track } from "../../beat/beat";
import { Player, songAt, type Where } from "../../beat/player";
import { hearBeat, SAYS } from "../../beat/say";
import { midi } from "../../beat/synth";
import { getPill, onPill } from "../../commands";
import { offer } from "../../controls";
import { openFile } from "../../state";
import { clock } from "../../studio";
import { Button, IconButton, Segments, TextInput } from "../ui";
import { useDraft } from "./draft";
import { Bar, Facts, Gap, Menu, Tool, useStudio, whereIs } from "./parts";
import { Dial, Problems } from "./pieces";

const read = (text: string) => {
  const { beat, problems } = readBeat(text);
  return { value: beat, problems };
};
const SOUND_NAMES: Record<Sound, string> = {
  kick: "Kick", snare: "Snare", clap: "Clap", hat: "Closed hat", openhat: "Open hat", rim: "Rim", tom: "Tom", shaker: "Shaker", crash: "Crash", cowbell: "Cowbell",
  bass: "Bass", sub: "Sub bass", keys: "Electric piano", piano: "Piano", pluck: "Pluck", pad: "Pad", lead: "Lead", bell: "Bell", organ: "Organ", strings: "Strings",
};
const NONE: Note[] = [];
const PLAYS = [
  { value: "part", label: "This part" },
  { value: "song", label: "Song" },
] as const;
/** Room for a track's name and its two buttons, and the least a step may be wide. */
const HEAD = 168;
const LEAST = 13;
const percent = (v: number) => `${Math.round(v * 100)}%`;

export function BeatView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, fail } = useStudio();
  const { value: beat, problems, change, undo, redo, canUndo, canRedo } = useDraft(opened, version, read, writeBeat);
  const [slot, setSlot] = useState(0);
  const [aside, setLoose] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [only, setOnly] = useState<string[]>([]);
  const [mode, setMode] = useState<"part" | "song">("part");
  const [playing, setPlaying] = useState(false);
  const [page, setPage] = useState(0);
  const [making, setMaking] = useState<string | null>(null);
  const [wide, setWide] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const songHead = useRef<HTMLSpanElement>(null);
  const player = useRef<Player | null>(null);
  const where = whereIs(opened, task);

  // The part in front of you: one from the song, or one that isn't in it.
  const loose = beat && aside && partOf(beat, aside) ? aside : null;
  const partName = beat ? (loose ?? (beat.song[Math.min(slot, beat.song.length - 1)] ?? beat.parts[0].name)) : "";
  const part = beat && partOf(beat, partName);
  const track = beat?.tracks.find((t) => t.name === picked) ?? null;
  const solo = useMemo(() => only.filter((n) => beat?.tracks.some((t) => t.name === n)), [only, beat?.tracks]);
  const room = Math.max(1, Math.floor((wide - HEAD) / (BAR * LEAST)));
  const bars = part ? (room >= part.bars ? part.bars : room >= 4 ? 4 : room >= 2 ? 2 : 1) : 1;
  const pages = part ? Math.ceil(part.bars / bars) : 1;
  const from = Math.min(page, pages - 1) * bars * BAR;
  const steps = part ? Math.min(bars * BAR, stepsOf(part) - from) : BAR;

  useEffect(() => {
    const p = new Player();
    p.onstop = () => setPlaying(false);
    p.onerror = fail;
    player.current = p;
    // Quieter while you talk.
    p.duck(getPill().phase === "listening");
    const off = onPill(() => p.duck(getPill().phase === "listening"));
    return () => {
      off();
      p.close();
      player.current = null;
    };
  }, [fail]);
  useEffect(() => void (beat && player.current?.set(beat, solo)), [beat, solo]);
  // Sound files of your own sit beside the beat.
  const ownFiles = beat?.tracks.map((t) => t.file).filter(Boolean).join("|");
  useEffect(() => {
    const dir = opened.path.replace(/[^\\/]*$/, "");
    for (const f of new Set(ownFiles?.split("|").filter(Boolean)))
      api.studioOpen(opened.taskId, dir + f).then((o) => player.current?.file(f, o.url), () => fail(`There's no sound file "${f}" beside this beat, so its built-in sound plays.`));
  }, [ownFiles, opened.path, opened.taskId, fail]);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWide(e.contentRect.width));
    o.observe(grid.current!);
    return () => o.disconnect();
  }, []);

  const play = (as: "part" | "song", at?: { part?: string; slot?: number; step?: number }) => {
    if (!beat) return;
    setMode(as);
    setPlaying(true);
    const what = as === "song" ? { song: at?.slot ?? (loose ? 0 : slot) } : { part: at?.part ?? partName };
    player.current?.play(what, at?.step).catch(fail);
  };
  const stop = () => (player.current?.stop(), setPlaying(false));
  const show = (name: string) => {
    if (!beat) return;
    const at = beat.song[slot] === name ? slot : beat.song.indexOf(name);
    if (at >= 0) (setSlot(at), setLoose(null));
    else setLoose(name);
    setPage(0);
  };

  // The line that moves over the steps. It's drawn straight to the screen, not through React.
  const see = useRef({ from, steps, bars, partName, mode, slot, loose, beat });
  see.current = { from, steps, bars, partName, mode, slot, loose, beat };
  useEffect(() => {
    if (!playing) {
      if (head.current) head.current.style.opacity = "0";
      if (songHead.current) songHead.current.style.opacity = "0";
      return;
    }
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const w: Where | null = player.current?.now() ?? null;
      const s = see.current;
      if (!w || !s.beat) return;
      if (s.mode === "song" && w.slot >= 0 && (w.slot !== s.slot || s.loose)) (setSlot(w.slot), setLoose(null));
      const inPage = w.part === s.partName && w.step >= s.from && w.step < s.from + s.steps;
      if (w.part === s.partName && !inPage) setPage(Math.floor(w.step / (s.bars * BAR)));
      if (head.current) {
        head.current.style.opacity = inPage ? "1" : "0";
        head.current.style.left = `calc(${HEAD}px + (100% - ${HEAD}px) * ${(w.step - s.from) / s.steps})`;
      }
      const p = partOf(s.beat, w.part);
      if (time.current && p) time.current.textContent = clock((w.slot >= 0 ? songAt(s.beat, w.slot) : 0) + (w.step * 60) / s.beat.bpm / 4, true);
      if (songHead.current && p) {
        const all = s.beat.song.reduce((n, x) => n + (partOf(s.beat!, x)?.bars ?? 0), 0);
        const before = s.beat.song.slice(0, Math.max(0, w.slot)).reduce((n, x) => n + (partOf(s.beat!, x)?.bars ?? 0), 0);
        songHead.current.style.opacity = w.slot >= 0 ? "1" : "0";
        songHead.current.style.left = `${((before + w.step / BAR) / all) * 100}%`;
      }
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const make = async (what: "wav" | "mid") => {
    if (!beat) return;
    setMaking(what === "wav" ? "0%" : "…");
    try {
      const bytes = what === "mid" ? midi(beat) : await player.current!.wav(beat, solo, (n) => setMaking(percent(n)));
      const made = await api.studioExport(opened, what, bytes);
      // Notes have nothing to look at here: they're for dragging into a music program.
      if (what === "mid") await api.studioOutside(made.taskId, made.path, true);
      else openFile({ taskId: made.taskId, path: made.path, name: made.name });
    } catch (e) {
      fail(e);
    }
    setMaking(null);
  };

  const hear = (text: string): string | null => {
    const h = beat && hearBeat(beat, text, { part: partName, track: picked });
    if (!h) return null;
    if ("beat" in h) {
      if (h.beat !== beat) change(h.beat);
      if (h.track) setPicked(h.track);
      if (h.part) {
        const at = h.beat.song.indexOf(h.part);
        if (at >= 0) setSlot(at);
        setLoose(at >= 0 ? null : h.part);
        setPage(0);
      }
      if (/back$/.test(h.said)) setOnly([]);
    } else if ("play" in h) {
      if (h.play === "stop") {
        if (!player.current?.playing) return null;
        stop();
      } else if (h.play === "song") play("song", { slot: 0 });
      else if (h.play === "part") (show(h.part!), play("part", { part: h.part }));
      else play(mode);
    } else if ("only" in h) setOnly(h.only);
    else if (h.act === "undo" || h.act === "redo") return (h.act === "undo" ? undo : redo)() ? h.said : `Nothing to ${h.act}`;
    else if (h.act === "show") {
      if (h.part) show(h.part);
      if (h.track) setPicked(h.track);
    } else void make(h.act);
    return h.said;
  };
  const heard = useRef(hear);
  heard.current = hear;
  const name = beat?.name ?? opened.name;
  useEffect(() => offer({ what: `${name}, a beat`, says: SAYS, hear: (t) => heard.current(t), owner: { taskId: opened.taskId, path: opened.path } }), [name, opened.taskId, opened.path]);

  // Space plays and stops, as in any music program.
  const keys = useRef<() => void>(() => {});
  keys.current = () => (playing ? stop() : play(mode));
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if ((e.target as HTMLElement)?.closest?.('textarea, input:not([type="range"]), select, button, [contenteditable], [role="dialog"]')) return;
      e.preventDefault();
      keys.current();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  const now = useRef({ beat, partName, playing });
  now.current = { beat, partName, playing };
  /** A sound by itself, when nothing else plays. */
  const hit = useCallback((b: Beat, name: string, pitch: number | null) => void (now.current.playing || player.current?.hit(b, name, pitch).catch(() => {})), []);
  const onPick = useCallback(
    (name: string) => {
      setPicked(name);
      const b = now.current.beat;
      const t = b?.tracks.find((o) => o.name === name);
      if (b && t && isDrum(t)) hit(b, name, null);
    },
    [hit],
  );
  const onStep = useCallback(
    (name: string, at: number, on: boolean) =>
      change((b) => {
        const there = partOf(b, now.current.partName)?.lines[name]?.some((n) => n.at === at) ?? false;
        return there === on ? b : toggle(b, now.current.partName, name, at, null);
      }, `steps ${name}`),
    [change],
  );
  const onHard = useCallback(
    (name: string, at: number) =>
      change((b) => {
        const n = partOf(b, now.current.partName)?.lines[name]?.find((o) => o.at === at);
        return n ? withHard(b, now.current.partName, name, at, harder(n.hard)) : b;
      }),
    [change],
  );
  const onMute = useCallback((name: string) => change((b) => withTrack(b, name, { mute: !b.tracks.find((t) => t.name === name)?.mute })), [change]);
  const onSolo = useCallback((name: string) => setOnly((o) => (o.includes(name) ? o.filter((n) => n !== name) : [...o, name])), []);

  const set = (t: Partial<Track>, key: string) => change((b) => withTrack(b, track!.name, t), `${key} ${track!.name}`);
  const others = beat?.parts.filter((p) => !beat.song.includes(p.name)) ?? [];
  const song = (next: string[], at: number) => (change((b) => ({ ...b, song: next })), setSlot(Math.max(0, Math.min(at, next.length - 1))), setLoose(null));

  return (
    <>
      <Bar>
        <Button small tone={playing ? "plain" : "primary"} onClick={() => (playing ? stop() : play(mode))} disabled={!beat} title={playing ? "Stop (Space)" : "Play (Space)"}>
          {playing ? <Square className="fill-current !size-3" /> : <Play className="fill-current !size-3" />}
          {playing ? "Stop" : "Play"}
        </Button>
        <Segments label="What plays" value={mode} onChange={(m) => (playing ? play(m) : setMode(m))} options={PLAYS} />
        <span className="text-[12px] text-muted tabular-nums ml-1 whitespace-nowrap">
          <span ref={time}>0:00.0</span>
          {mode === "song" && beat && ` / ${clock(songTime(beat))}`}
        </span>
        <span className="w-px h-5 bg-line mx-1" />
        <Tool label="Undo (Ctrl+Z)" onClick={undo} disabled={!canUndo}>
          <Undo2 />
        </Tool>
        <Tool label="Redo (Ctrl+Y)" onClick={redo} disabled={!canRedo}>
          <Redo2 />
        </Tool>
        <Gap />
        {making && <span className="text-[12px] text-muted tabular-nums">{making}</span>}
        <Menu
          label={making ? "Exporting…" : "Export"}
          icon={<Download className={making ? "animate-pulse" : ""} />}
          items={[
            { label: "The song as sound (WAV)", icon: <AudioLines />, run: () => void make("wav") },
            { label: "Notes for FL Studio (MIDI)", icon: <FileMusic />, run: () => void make("mid") },
          ]}
        />
      </Bar>
      <Problems list={problems} tell={() => tell(`\`${where}\` has mistakes. Fix them:\n${problems.map((p) => `- ${p}`).join("\n")}`)} />
      <div className="flex-1 min-h-0 overflow-auto bg-base">
        {beat && part && (
          <SongStrip
            beat={beat}
            slot={loose ? -1 : Math.min(slot, beat.song.length - 1)}
            loose={loose}
            others={others}
            headRef={songHead}
            onSlot={(i) => {
              setLoose(null);
              setSlot(i);
              setPage(0);
              if (playing) play(mode, mode === "song" ? { slot: i } : { part: beat.song[i] });
            }}
            onLoose={(n) => (setLoose(n), setPage(0), playing && play("part", { part: n }))}
            onSong={song}
            change={change}
          />
        )}
        <div ref={grid} className="relative px-3 pb-3 min-w-[340px]">
          {beat && part && (
            <>
              <PartHead
                part={part}
                page={from / BAR}
                bars={bars}
                pages={pages}
                onPage={(p) => setPage(Math.max(0, Math.min(pages - 1, p)))}
                at={Math.min(page, pages - 1)}
                onBars={(n) => change((b) => withBars(b, part.name, n))}
                onCopy={() => {
                  const [next, made] = copyPart(beat, part.name);
                  if (next === beat) return;
                  change(next);
                  const i = next.song.indexOf(made);
                  setLoose(null);
                  setSlot(i);
                }}
                onDrop={beat.parts.length > 1 ? () => (change((b) => dropPart(b, part.name)), setLoose(null), setSlot(0)) : undefined}
              />
              <div className="relative">
                <div aria-hidden className="grid h-4 text-[10.5px] text-muted tabular-nums" style={{ gridTemplateColumns: `${HEAD}px repeat(${steps / 4}, 1fr)` }}>
                  <span />
                  {Array.from({ length: steps / 4 }, (_, i) => (
                    <span key={i} className={i % 4 ? "opacity-50" : ""}>
                      {i % 4 ? `.${(i % 4) + 1}` : (from + i * 4) / BAR + 1}
                    </span>
                  ))}
                </div>
                {beat.tracks.map((t) => (
                  <Row key={t.name} track={t} notes={part.lines[t.name] ?? NONE} from={from} steps={steps} picked={t.name === picked} off={t.mute || (solo.length > 0 && !solo.includes(t.name))} solo={solo.includes(t.name)} onPick={onPick} onStep={onStep} onHard={onHard} onMute={onMute} onSolo={onSolo} />
                ))}
                <div ref={head} aria-hidden className="absolute top-4 bottom-0 w-px bg-text pointer-events-none" style={{ opacity: 0 }} />
              </div>
              <AddSound onAdd={(s) => {
                const next = addTrack(beat, s);
                if (next === beat) return fail("A beat holds up to 24 tracks.");
                change(next);
                onPickNew(next, setPicked, hit);
              }} />
              {track && (
                <section aria-label={track.name} className="mt-3 pt-3 border-t border-line">
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    <h3 className="font-medium text-[13.5px] mr-1.5">{track.name}</h3>
                    <select aria-label="Its sound" className="h-7 rounded-md border border-line bg-base px-1.5 text-[12.5px]" value={track.sound} onChange={(e) => {
                      const sound = e.target.value as Sound;
                      const next = withTrack(beat, track.name, { sound, file: undefined });
                      change(next);
                      hit(next, track.name, isDrum({ sound }) ? null : 57);
                    }}>
                      {(isDrum(track) ? DRUMS : TONES).map((s) => (
                        <option key={s} value={s}>
                          {SOUND_NAMES[s]}
                        </option>
                      ))}
                    </select>
                    {track.file && <span className="text-[12px] text-muted truncate max-w-[200px]">plays {track.file}</span>}
                    <Gap />
                    <Button small onClick={() => tell(`About the ${track.name} track in \`${where}\` (part "${part.name}"): `)}>
                      <PenLine />
                      Ask for a change to it
                    </Button>
                    <IconButton label={`Remove ${track.name}`} disabled={beat.tracks.length < 2} onClick={() => (change((b) => dropTrack(b, track.name)), setPicked(null))}>
                      <Trash2 />
                    </IconButton>
                  </div>
                  <div className="grid gap-x-6 mb-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))" }}>
                    <Dial label="Level" value={track.level} min={0} max={1} step={0.01} show={percent} onChange={(v) => set({ level: v }, "level")} />
                    <Dial label="Side" value={track.pan} min={-1} max={1} step={0.05} show={(v) => (Math.abs(v) < 0.03 ? "Middle" : `${v < 0 ? "L" : "R"} ${Math.round(Math.abs(v) * 100)}`)} onChange={(v) => set({ pan: v }, "pan")} />
                    <Dial label="Bright" value={track.tone} min={0} max={1} step={0.01} show={percent} onChange={(v) => set({ tone: v }, "tone")} />
                    <Dial label="Room" value={track.space} min={0} max={1} step={0.01} show={percent} onChange={(v) => set({ space: v }, "space")} />
                    <Dial label="Echo" value={track.echo} min={0} max={1} step={0.01} show={percent} onChange={(v) => set({ echo: v }, "echo")} />
                    <Dial label="Tune" value={track.tune} min={-12} max={12} step={1} show={(v) => (v > 0 ? `+${v}` : `${v}`)} onChange={(v) => set({ tune: v }, "tune")} />
                  </div>
                  {!isDrum(track) && <Roll beat={beat} part={part} track={track} from={from} steps={steps} change={change} hit={hit} />}
                </section>
              )}
            </>
          )}
        </div>
      </div>
      <Bar bottom>
        <Facts items={beat ? [`${beat.tracks.length} tracks`, `${beat.parts.length} parts`, solo.length > 0 && `Only ${solo.join(", ")}`] : [!problems.length && "Opening…"]} />
        {solo.length > 0 && (
          <Button small tone="quiet" onClick={() => setOnly([])}>
            Hear everything
          </Button>
        )}
        <Gap />
        {beat && <span className="text-[12px] text-muted">{track && !isDrum(track) ? "Click for a note, drag it longer or move it" : "Click or drag for steps, right-click for loud or soft"}</span>}
      </Bar>
    </>
  );
}

function onPickNew(b: Beat, pick: (n: string) => void, hit: (b: Beat, n: string, p: number | null) => void) {
  const t = b.tracks[b.tracks.length - 1];
  pick(t.name);
  hit(b, t.name, isDrum(t) ? null : 57);
}

/** The parts in the order they play, each as wide as it's long. */
function SongStrip({ beat, slot, loose, others, headRef, onSlot, onLoose, onSong, change }: { beat: Beat; slot: number; loose: string | null; others: Part[]; headRef: React.RefObject<HTMLSpanElement | null>; onSlot: (i: number) => void; onLoose: (name: string) => void; onSong: (next: string[], at: number) => void; change: (f: (b: Beat) => Beat, key?: string) => void }) {
  const s = beat.song;
  const swap = (a: number, b: number) => {
    const next = [...s];
    [next[a], next[b]] = [next[b], next[a]];
    onSong(next, b);
  };
  const name = loose ?? s[slot];
  return (
    <div className="px-3 pt-3">
      <div className="flex items-center gap-1 mb-1">
        <h3 className="font-medium text-[13.5px] mr-3">Song</h3>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
          Tempo
          <TextInput type="number" min={40} max={240} aria-label="Tempo in beats a minute" className="!w-[62px] !h-7 tabular-nums" value={String(beat.bpm)} onCommit={(v) => Number(v) >= 40 && Number(v) <= 240 && change((b) => ({ ...b, bpm: Number(v) }))} />
        </label>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted ml-2">
          Swing
          <input type="range" aria-label="Swing" className="w-20" min={0} max={1} step={0.05} value={beat.swing} onChange={(e) => change((b) => ({ ...b, swing: Number(e.target.value) }), "swing")} />
        </label>
        <Gap />
        <IconButton label="Play it earlier in the song" disabled={slot < 1} onClick={() => swap(slot, slot - 1)}>
          <ChevronLeft />
        </IconButton>
        <IconButton label="Play it later in the song" disabled={slot < 0 || slot >= s.length - 1} onClick={() => swap(slot, slot + 1)}>
          <ChevronRight />
        </IconButton>
        <IconButton label={loose ? `Add ${name} to the end` : `Play ${name} once more after this`} disabled={s.length >= 200} onClick={() => (loose ? onSong([...s, loose], s.length) : onSong([...s.slice(0, slot + 1), name, ...s.slice(slot + 1)], slot + 1))}>
          <Plus />
        </IconButton>
        <IconButton label="Take it out of the song here" disabled={slot < 0 || s.length < 2} onClick={() => onSong(s.filter((_, i) => i !== slot), slot)}>
          <Trash2 />
        </IconButton>
      </div>
      <div className="relative flex gap-[3px]" role="group" aria-label="The parts in order">
        {s.map((n, i) => (
          <button key={i} type="button" aria-pressed={i === slot} title={n} onClick={() => onSlot(i)} style={{ flex: `${partOf(beat, n)!.bars} 1 0` }} className={`h-8 min-w-0 rounded-[5px] border px-2 text-left text-[12.5px] truncate ${i === slot ? "border-accent bg-accent/16 text-text" : n === name ? "border-line bg-raised text-text" : "border-line bg-panel text-muted hover:text-text hover:border-muted"}`}>
            {n}
          </button>
        ))}
        <span ref={headRef} aria-hidden className="absolute -top-0.5 -bottom-0.5 w-px bg-text pointer-events-none" style={{ opacity: 0 }} />
      </div>
      {others.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 mt-2 text-[12px] text-muted">
          Not in the song
          {others.map((p) => (
            <button key={p.name} type="button" aria-pressed={p.name === loose} onClick={() => onLoose(p.name)} className={`h-6 px-2 rounded-[5px] border ${p.name === loose ? "border-accent bg-accent/16 text-text" : "border-line hover:text-text"}`}>
              {p.name}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

function PartHead({ part, page, bars, pages, at, onPage, onBars, onCopy, onDrop }: { part: Part; page: number; bars: number; pages: number; at: number; onPage: (p: number) => void; onBars: (n: number) => void; onCopy: () => void; onDrop?: () => void }) {
  return (
    <div className="flex items-center gap-1 pt-3 pb-1.5">
      <h3 className="font-medium text-[13.5px] truncate">{part.name}</h3>
      <select aria-label="How long this part is" className="ml-1.5 h-7 rounded-md border border-line bg-base px-1.5 text-[12.5px]" value={part.bars} onChange={(e) => onBars(Number(e.target.value))}>
        {[...new Set([1, 2, 4, 8, 16, part.bars])]
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {n} {n === 1 ? "bar" : "bars"}
            </option>
          ))}
      </select>
      <IconButton label="Copy this part, to change the copy" onClick={onCopy}>
        <Copy />
      </IconButton>
      {onDrop && (
        <IconButton label="Remove this part from the beat" onClick={onDrop}>
          <Trash2 />
        </IconButton>
      )}
      <Gap />
      {pages > 1 && (
        <>
          <IconButton label="Bars before" disabled={at === 0} onClick={() => onPage(at - 1)}>
            <ChevronLeft />
          </IconButton>
          <span className="text-[12px] text-muted tabular-nums">
            {bars === 1 ? `Bar ${page + 1}` : `Bars ${page + 1} to ${Math.min(part.bars, page + bars)}`} of {part.bars}
          </span>
          <IconButton label="Bars after" disabled={at >= pages - 1} onClick={() => onPage(at + 1)}>
            <ChevronRight />
          </IconButton>
        </>
      )}
    </div>
  );
}

interface RowProps {
  track: Track;
  notes: Note[];
  from: number;
  steps: number;
  picked: boolean;
  off: boolean;
  solo: boolean;
  onPick: (name: string) => void;
  onStep: (name: string, at: number, on: boolean) => void;
  onHard: (name: string, at: number) => void;
  onMute: (name: string) => void;
  onSolo: (name: string) => void;
}
/** One track: its name, mute and solo, and its steps, or a small picture of its notes. */
const Row = memo(function Row({ track: t, notes, from, steps, picked, off, solo, onPick, onStep, onHard, onMute, onSolo }: RowProps) {
  const drum = isDrum(t);
  // What a drag puts on every step it passes: on or off, as the first one went.
  const paint = useRef<{ on: boolean; at: number } | null>(null);
  const seen = notes.filter((n) => n.at + n.long > from && n.at < from + steps);
  return (
    <div className="grid items-center h-8" style={{ gridTemplateColumns: `${HEAD}px 1fr` }}>
      <div className="flex items-center gap-0.5 pr-2 min-w-0">
        <button type="button" aria-pressed={picked} title={`${t.name}: ${SOUND_NAMES[t.sound]}`} onClick={() => onPick(t.name)} className={`flex-1 min-w-0 h-7 px-2 rounded-md text-left text-[13px] truncate ${picked ? "bg-accent/16 text-text" : "hover:bg-raised"} ${off ? "text-muted line-through decoration-1" : ""}`}>
          {t.name}
        </button>
        <IconButton label={t.mute ? `Hear ${t.name}` : `Mute ${t.name}`} aria-pressed={t.mute} onClick={() => onMute(t.name)} className={`!size-6 [&_svg]:!size-3.5 ${t.mute ? "!text-err-ink" : ""}`}>
          {t.mute ? <VolumeX /> : <Volume2 />}
        </IconButton>
        <IconButton label={solo ? `Hear the others too` : `Hear only ${t.name}`} aria-pressed={solo} onClick={() => onSolo(t.name)} className={`!size-6 [&_svg]:!size-3.5 ${solo ? "!text-accent !bg-raised" : ""}`}>
          <Headphones />
        </IconButton>
      </div>
      {drum ? (
        <div
          role="group"
          aria-label={`${t.name} steps`}
          className={`grid h-6 touch-none ${off ? "opacity-40" : ""}`}
          style={{ gridTemplateColumns: `repeat(${steps}, 1fr)` }}
          onPointerDown={(e) => {
            const at = stepUnder(e);
            if (at == null || e.button !== 0) return;
            // Without this the browser keeps sending everything to the first step.
            (e.target as Element).releasePointerCapture?.(e.pointerId);
            paint.current = { on: !notes.some((n) => n.at === at), at };
            onStep(t.name, at, paint.current.on);
            const up = () => ((paint.current = null), window.removeEventListener("pointerup", up));
            window.addEventListener("pointerup", up);
          }}
          onPointerOver={(e) => {
            const p = paint.current;
            const to = p && stepUnder(e);
            // A quick drag skips steps on its way, so fill in the ones between.
            while (p && to != null && p.at !== to) onStep(t.name, (p.at += Math.sign(to - p.at)), p.on);
          }}
          onContextMenu={(e) => {
            const at = stepUnder(e);
            e.preventDefault();
            if (at != null) onHard(t.name, at);
          }}
        >
          {Array.from({ length: steps }, (_, i) => {
            const n = seen.find((o) => o.at === from + i);
            return (
              <button
                key={i}
                type="button"
                data-step={from + i}
                aria-pressed={!!n}
                aria-label={`Step ${i + 1}${n ? (n.hard > 1.1 ? ", loud" : n.hard < 0.8 ? ", soft" : ", on") : ""}`}
                onClick={(e) => e.detail === 0 && onStep(t.name, from + i, !n)}
                className="group p-px focus-visible:!outline-offset-0"
              >
                <span className={`block h-full rounded-[3px] ${n ? (n.hard > 1.1 ? "bg-accent" : n.hard < 0.8 ? "bg-accent/45" : "bg-accent/80") : `${(i >> 2) % 2 ? "bg-line/55" : "bg-line"} group-hover:bg-accent/25`} ${n && n.hard > 1.1 ? "ring-1 ring-text/60 ring-inset" : ""}`} />
              </button>
            );
          })}
        </div>
      ) : (
        <button type="button" aria-label={`Open the notes of ${t.name}`} onClick={() => onPick(t.name)} className={`relative h-6 rounded-[4px] bg-line/55 overflow-hidden hover:bg-line ${off ? "opacity-40" : ""} ${picked ? "ring-1 ring-accent/60" : ""}`}>
          <Tiny notes={seen} all={notes} from={from} steps={steps} />
        </button>
      )}
    </div>
  );
});
const stepUnder = (e: { target: EventTarget }) => {
  const s = (e.target as HTMLElement).closest<HTMLElement>("[data-step]")?.dataset.step;
  return s == null ? null : Number(s);
};
function Tiny({ notes, all, from, steps }: { notes: Note[]; all: Note[]; from: number; steps: number }) {
  if (!all.length) return null;
  const low = Math.min(...all.map((n) => n.pitch!));
  const high = Math.max(...all.map((n) => n.pitch!));
  return notes.map((n) => (
    <span key={`${n.at} ${n.pitch}`} className="absolute h-[3px] rounded-full bg-accent" style={{ left: `${((n.at - from) / steps) * 100}%`, width: `calc(${(n.long / steps) * 100}% - 1px)`, top: 3 + (high === low ? 0.5 : (high - n.pitch!) / (high - low)) * 15 }} />
  ));
}

const KEY = 15;
/** The notes of one track. Click for one, drag its end to hold it, drag it to move it, click it to take it out. */
function Roll({ beat, part, track, from, steps, change, hit }: { beat: Beat; part: Part; track: Track; from: number; steps: number; change: (f: (b: Beat) => Beat, key?: string) => void; hit: (b: Beat, name: string, pitch: number | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ at: number; pitch: number; how: "hold" | "move"; fresh: boolean; moved: boolean; grab: number } | null>(null);
  const [long, setLong] = useState(track.sound === "pad" || track.sound === "strings" ? 8 : 2);
  const notes = part.lines[track.name] ?? NONE;
  const low = track.sound === "bass" || track.sound === "sub";
  // The rows stay put under the mouse, until a note needs one that isn't there.
  const fixed = useRef<{ of: string; rows: number[] }>({ of: "", rows: [] });
  const of = `${track.name}/${part.name}`;
  if (!drag && (fixed.current.of !== of || notes.some((n) => !fixed.current.rows.includes(n.pitch!)))) fixed.current = { of, rows: rowsFor(notes, low) };
  const { rows } = fixed.current;
  const placeOf = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { at: from + Math.max(0, Math.min(steps - 1, Math.floor(((e.clientX - r.left) / r.width) * steps))), pitch: rows[Math.max(0, Math.min(rows.length - 1, Math.floor((e.clientY - r.top) / KEY)))] };
  };
  const seen = notes.filter((n) => n.at + n.long > from && n.at < from + steps);
  return (
    <div className="flex rounded-md border border-line overflow-hidden select-none">
      <div aria-hidden className="shrink-0 border-r border-line" style={{ width: HEAD - 1 }}>
        {rows.map((p) => (
          <button key={p} type="button" tabIndex={-1} onPointerDown={() => hit(beat, track.name, p)} style={{ height: KEY }} className={`block w-full pr-1.5 text-right text-[10px] leading-none ${/#/.test(noteName(p)) ? "bg-raised text-muted" : "bg-panel text-muted"} hover:text-text ${p % 12 === 0 ? "!text-text font-medium" : ""}`}>
            {noteName(p)}
          </button>
        ))}
      </div>
      <div
        ref={box}
        role="application"
        aria-label={`Notes of ${track.name}`}
        className="relative flex-1 touch-none cursor-crosshair"
        style={{ height: rows.length * KEY }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const { at, pitch } = placeOf(e);
          const there = notes.find((n) => n.pitch === pitch && at >= n.at && at < n.at + n.long);
          e.currentTarget.setPointerCapture(e.pointerId);
          if (there) {
            const r = box.current!.getBoundingClientRect();
            const end = r.left + ((there.at + there.long - from) / steps) * r.width;
            setDrag({ at: there.at, pitch, how: end - e.clientX < Math.min(9, r.width / steps / 2.5) ? "hold" : "move", fresh: false, moved: false, grab: at - there.at });
          } else {
            const next = toggle(beat, part.name, track.name, at, pitch, long);
            change(() => next, `note ${track.name}`);
            hit(next, track.name, pitch);
            setDrag({ at, pitch, how: "hold", fresh: true, moved: false, grab: 0 });
          }
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const { at, pitch } = placeOf(e);
          if (drag.how === "hold") {
            if (at === drag.at && drag.fresh && !drag.moved) return;
            const to = Math.max(1, at - drag.at + 1);
            setLong(to);
            if (!drag.moved) setDrag({ ...drag, moved: true });
            change((b) => hold(b, part.name, track.name, drag.at, to), `note ${track.name}`);
          } else {
            const to = { at: Math.max(0, at - drag.grab), pitch };
            if (to.at === drag.at && to.pitch === drag.pitch) return;
            const next = shift(beat, part.name, track.name, drag, to);
            if (next === beat) return;
            change(() => next, `note ${track.name}`);
            if (pitch !== drag.pitch) hit(next, track.name, pitch);
            setDrag({ ...drag, ...to, moved: true });
          }
        }}
        onPointerUp={() => {
          if (drag && !drag.fresh && !drag.moved && drag.how === "move") change((b) => toggle(b, part.name, track.name, drag.at, drag.pitch));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
        onContextMenu={(e) => {
          e.preventDefault();
          const { at, pitch } = placeOf(e);
          const n = notes.find((o) => o.pitch === pitch && at >= o.at && at < o.at + o.long);
          if (n) change((b) => withHard(b, part.name, track.name, n.at, harder(n.hard)));
        }}
      >
        {rows.map((p, i) => (
          <span key={p} aria-hidden className={`absolute inset-x-0 ${/#/.test(noteName(p)) ? "bg-raised/50" : ""} ${p % 12 === 0 ? "border-b border-line" : ""}`} style={{ top: i * KEY, height: KEY }} />
        ))}
        {Array.from({ length: steps / 4 - 1 }, (_, i) => (
          <span key={i} aria-hidden className={`absolute inset-y-0 w-px ${(i + 1) % 4 ? "bg-line/50" : "bg-muted/60"}`} style={{ left: `${(((i + 1) * 4) / steps) * 100}%` }} />
        ))}
        {seen.map((n) => {
          const row = rows.indexOf(n.pitch!);
          if (row < 0) return null;
          return (
            <span key={`${n.at} ${n.pitch}`} title={noteName(n.pitch!)} className={`absolute rounded-[3px] cursor-grab border-r-2 border-base/60 ${n.hard > 1.1 ? "bg-accent ring-1 ring-inset ring-text/60" : n.hard < 0.8 ? "bg-accent/45" : "bg-accent/85"}`} style={{ left: `${((n.at - from) / steps) * 100}%`, width: `calc(${(n.long / steps) * 100}% - 1px)`, top: row * KEY + 1, height: KEY - 2 }} />
          );
        })}
      </div>
    </div>
  );
}

function AddSound({ onAdd }: { onAdd: (s: Sound) => void }) {
  const [open, setOpen] = useState(false);
  const group = (title: string, all: readonly Sound[]): ReactNode => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-[62px] text-[12px] text-muted">{title}</span>
      {all.map((s) => (
        <button key={s} type="button" onClick={() => (onAdd(s), setOpen(false))} className="h-7 px-2.5 rounded-md border border-line text-[12.5px] text-muted hover:text-text hover:border-muted">
          {SOUND_NAMES[s]}
        </button>
      ))}
    </div>
  );
  return (
    <div className="pt-1.5">
      <Button small tone="quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Plus />
        Add a sound
      </Button>
      {open && (
        <div className="mt-1.5 space-y-2 rounded-lg border border-line bg-panel p-3">
          {group("Drums", DRUMS)}
          {group("Notes", TONES)}
        </div>
      )}
    </div>
  );
}
