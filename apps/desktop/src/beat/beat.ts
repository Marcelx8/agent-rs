// A beat as a small text file: sounds, the patterns they play, and the order
// the parts come in. Claude writes one in a few hundred tokens, the Studio
// plays it, and the person changes it by hand or by voice. Nothing here makes
// a sound or draws anything, so it can be tested on its own.

/** Sounds that are hit, and sounds that play notes. */
export const DRUMS = ["kick", "snare", "clap", "hat", "openhat", "rim", "tom", "shaker", "crash", "cowbell"] as const;
export const TONES = ["bass", "sub", "keys", "piano", "pluck", "pad", "lead", "bell", "organ", "strings"] as const;
export type Drum = (typeof DRUMS)[number];
export type Tone = (typeof TONES)[number];
export type Sound = Drum | Tone;

/** Steps in a bar: sixteenth notes in 4/4. */
export const BAR = 16;
const MAX_TRACKS = 24;
const MAX_PARTS = 24;
const MAX_SONG = 200;

export interface Note {
  /** The step it starts on, and how many steps it's held. */
  at: number;
  long: number;
  /** MIDI number, or null for a drum. */
  pitch: number | null;
  /** 1 is a normal hit, less is softer, more is an accent. */
  hard: number;
}

export interface Track {
  name: string;
  sound: Sound;
  /** A sound file beside the beat, played instead of the built-in sound. */
  file?: string;
  /** All 0 to 1 but pan (-1 to 1) and tune (semitones). */
  level: number;
  pan: number;
  tone: number;
  space: number;
  echo: number;
  tune: number;
  mute: boolean;
}

export interface Part {
  name: string;
  bars: number;
  /** By track name. */
  lines: Record<string, Note[]>;
}

export interface Beat {
  name: string;
  bpm: number;
  /** 0 is straight, 1 is a full triplet swing. */
  swing: number;
  tracks: Track[];
  parts: Part[];
  /** Part names in the order they play. */
  song: string[];
}

export const isDrum = (t: Pick<Track, "sound">) => (DRUMS as readonly string[]).includes(t.sound);
export const stepsOf = (p: Part) => p.bars * BAR;
export const partOf = (b: Beat, name: string) => b.parts.find((p) => p.name === name);
/** Seconds one step takes. */
export const stepTime = (b: Pick<Beat, "bpm">) => 60 / b.bpm / 4;
export const partTime = (b: Beat, p: Part) => stepsOf(p) * stepTime(b);
export const songTime = (b: Beat) => b.song.reduce((t, n) => t + (partOf(b, n) ? partTime(b, partOf(b, n)!) : 0), 0);

// ---- Notes as people write them ----

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** "C4" is 60. */
export function pitchOf(name: string): number | null {
  const m = /^([a-g])([#b♯♭]?)(-?\d)$/i.exec(name.trim());
  if (!m) return null;
  const bend = /[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0;
  const n = (Number(m[3]) + 1) * 12 + LETTERS[m[1].toLowerCase()] + bend;
  return n >= 12 && n <= 119 ? n : null;
}
export const noteName = (n: number) => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;

/** "x...x..." for a drum: x a hit, X an accent, o a soft one, . nothing. */
function readHits(text: string): Note[] | string {
  const out: Note[] = [];
  let at = 0;
  for (const c of text) {
    if (/[\s|]/.test(c)) continue;
    if (c === "x" || c === "X" || c === "o") out.push({ at, long: 1, pitch: null, hard: c === "X" ? 1.25 : c === "o" ? 0.5 : 1 });
    else if (c !== "." && c !== "-" && c !== "_") return `"${c}" isn't a step. Use x, X, o or a dot.`;
    at++;
  }
  return Object.assign(out, { steps: at });
}

/** "A2:4 . . C3+E3:8!" for notes: a name, how many steps after a colon, + for a
 *  chord, then ! for loud or ~ for soft. That mark is also read before the colon. */
function readNotes(text: string): Note[] | string {
  const out: Note[] = [];
  let at = 0;
  for (const word of text.split(/[\s|,]+/).filter(Boolean)) {
    const m = /^(.+?)([!~]?)(?::(\d+))?([!~]?)$/.exec(word)!;
    const long = Math.min(256, Math.max(1, Number(m[3] ?? 1)));
    const how = m[4] || m[2];
    if (/^[.\-_]+$/.test(m[1])) {
      at += m[1].length > 1 ? m[1].length : long;
      continue;
    }
    for (const n of m[1].split("+")) {
      const pitch = pitchOf(n);
      if (pitch == null) return `"${n}" isn't a note. Write notes like A2, C#3 or Eb4.`;
      out.push({ at, long, pitch, hard: how === "!" ? 1.25 : how === "~" ? 0.5 : 1 });
    }
    at += long;
  }
  return Object.assign(out, { steps: at });
}

const RESTS = (n: number) => (n <= 0 ? [] : n === 1 ? ["."] : [`.:${n}`]);

/** Back to text, one bar at a time, so the file stays easy to read. */
export function writeLine(notes: Note[], drum: boolean, steps: number): string {
  if (drum) {
    const row = Array.from({ length: steps }, () => ".");
    for (const n of notes) if (n.at < steps) row[n.at] = n.hard > 1.1 ? "X" : n.hard < 0.8 ? "o" : "x";
    return (row.join("").match(/.{1,16}/g) ?? []).join(" ");
  }
  const at = new Map<number, Note[]>();
  for (const n of notes) if (n.at < steps) at.set(n.at, [...(at.get(n.at) ?? []), n]);
  const words: string[] = [];
  let now = 0;
  const starts = [...at.keys()].sort((a, b) => a - b);
  starts.forEach((start, i) => {
    words.push(...RESTS(start - now));
    const chord = at.get(start)!.sort((a, b) => a.pitch! - b.pitch!);
    // Text has one length for a chord and no overlaps: a note ends where the next begins.
    const long = Math.min(Math.max(...chord.map((n) => n.long)), (starts[i + 1] ?? steps) - start);
    const hard = chord[0].hard > 1.1 ? "!" : chord[0].hard < 0.8 ? "~" : "";
    words.push(`${chord.map((n) => noteName(n.pitch!)).join("+")}${long > 1 ? `:${long}` : ""}${hard}`);
    now = start + long;
  });
  words.push(...RESTS(steps - now));
  return words.join(" ");
}

// ---- The file ----

export interface Read {
  beat: Beat | null;
  /** In plain words: what couldn't be read, and was left out. */
  problems: string[];
}

const num = (v: unknown, or: number, least: number, most: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(most, Math.max(least, v)) : or);
const text = (v: unknown, or: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : or);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function readBeat(source: string): Read {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (e) {
    return { beat: null, problems: [`The file isn't complete JSON yet: ${(e as Error).message}`] };
  }
  if (!isObject(raw) || !Array.isArray(raw.tracks) || !isObject(raw.parts)) return { beat: null, problems: ["A beat needs `tracks` (a list) and `parts` (patterns by name)."] };
  const problems: string[] = [];
  const tracks: Track[] = [];
  for (const [i, t] of raw.tracks.slice(0, MAX_TRACKS).entries()) {
    if (!isObject(t)) {
      problems.push(`Track ${i + 1} isn't readable.`);
      continue;
    }
    const known = [...DRUMS, ...TONES].find((s) => s === t.sound);
    if (!known) problems.push(`Track ${i + 1}: there's no sound called "${String(t.sound)}", so it plays keys.`);
    const sound = known ?? "keys";
    let name = text(t.name, sound[0].toUpperCase() + sound.slice(1));
    while (tracks.some((o) => o.name === name)) name += " 2";
    const file = typeof t.file === "string" && /\.(wav|mp3|ogg|flac|m4a)$/i.test(t.file) && !/(^|[\\/])\.\.|^[\\/]|^[a-z]+:/i.test(t.file) ? t.file : undefined;
    if (t.file && !file) problems.push(`${name}: a sound file has to sit beside the beat.`);
    tracks.push({ name, sound, ...(file && { file }), level: num(t.level, 0.8, 0, 1), pan: num(t.pan, 0, -1, 1), tone: num(t.tone, 0.5, 0, 1), space: num(t.space, 0, 0, 1), echo: num(t.echo, 0, 0, 1), tune: num(t.tune, 0, -24, 24), mute: t.mute === true });
  }
  if (!tracks.length) return { beat: null, problems: [...problems, "The beat has no tracks yet."] };
  const parts: Part[] = [];
  for (const [name, p] of Object.entries(raw.parts).slice(0, MAX_PARTS)) {
    if (!isObject(p)) continue;
    const read: Record<string, Note[]> = {};
    let longest = 0;
    for (const [track, line] of Object.entries(p)) {
      if (track === "bars") continue;
      const t = tracks.find((o) => o.name.toLowerCase() === track.toLowerCase());
      if (!t) {
        problems.push(`${name}: there's no track called "${track}".`);
        continue;
      }
      const got = isDrum(t) ? readHits(String(line)) : readNotes(String(line));
      if (typeof got === "string") {
        problems.push(`${name}, ${t.name}: ${got}`);
        continue;
      }
      read[t.name] = got;
      longest = Math.max(longest, (got as Note[] & { steps: number }).steps);
    }
    const bars = Math.round(num(p.bars, Math.max(1, Math.ceil(longest / BAR)), 1, 32));
    // A short pattern repeats until the part is full.
    const lines: Part["lines"] = {};
    for (const [track, notes] of Object.entries(read)) {
      const every = (notes as Note[] & { steps: number }).steps;
      const all: Note[] = [];
      for (let from = 0; every > 0 && from < bars * BAR; from += every) for (const n of notes) if (from + n.at < bars * BAR) all.push({ ...n, at: from + n.at });
      lines[track] = all;
    }
    parts.push({ name, bars, lines });
  }
  if (!parts.length) return { beat: null, problems: [...problems, "The beat has no parts yet."] };
  const wanted = Array.isArray(raw.song) ? raw.song.slice(0, MAX_SONG).map(String) : [];
  for (const n of new Set(wanted)) if (!parts.some((p) => p.name === n)) problems.push(`The song asks for "${n}", which isn't a part.`);
  const song = wanted.filter((n) => parts.some((p) => p.name === n));
  return {
    beat: { name: text(raw.name, "Beat"), bpm: Math.round(num(raw.bpm, 100, 40, 240) * 10) / 10, swing: num(raw.swing, 0, 0, 1), tracks, parts, song: song.length ? song : parts.map((p) => p.name) },
    problems,
  };
}

/** The text file for a beat. Only what differs from the usual is written. */
export function writeBeat(b: Beat): string {
  const round = (n: number) => Math.round(n * 100) / 100;
  const tracks = b.tracks.map((t) => {
    const o: Record<string, unknown> = { name: t.name, sound: t.sound };
    if (t.file) o.file = t.file;
    o.level = round(t.level);
    for (const k of ["pan", "space", "echo", "tune"] as const) if (round(t[k])) o[k] = round(t[k]);
    if (round(t.tone) !== 0.5) o.tone = round(t.tone);
    if (t.mute) o.mute = true;
    return `    ${plainJson(o)}`;
  });
  const parts = b.parts.map((p) => {
    const rows = [`      "bars": ${p.bars}`];
    for (const t of b.tracks) if (p.lines[t.name]?.length) rows.push(`      ${JSON.stringify(t.name)}: ${JSON.stringify(writeLine(p.lines[t.name], isDrum(t), stepsOf(p)))}`);
    return `    ${JSON.stringify(p.name)}: {\n${rows.join(",\n")}\n    }`;
  });
  return `{\n  "beat": 1,\n  "name": ${JSON.stringify(b.name)},\n  "bpm": ${b.bpm},\n  "swing": ${round(b.swing)},\n  "tracks": [\n${tracks.join(",\n")}\n  ],\n  "parts": {\n${parts.join(",\n")}\n  },\n  "song": [${b.song.map((s) => JSON.stringify(s)).join(", ")}]\n}\n`;
}
const plainJson = (o: Record<string, unknown>) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} }`;

// ---- Changes, each giving a new beat, so undo is only keeping the old one ----

export const withTrack = (b: Beat, name: string, change: Partial<Track>): Beat => ({ ...b, tracks: b.tracks.map((t) => (t.name === name ? { ...t, ...change } : t)) });

export function withLine(b: Beat, part: string, track: string, notes: Note[]): Beat {
  return { ...b, parts: b.parts.map((p) => (p.name === part ? { ...p, lines: { ...p.lines, [track]: notes } } : p)) };
}

/** Put a hit or a note in, or take it out if it's there. */
export function toggle(b: Beat, part: string, track: string, at: number, pitch: number | null, long = 1): Beat {
  const p = partOf(b, part);
  if (!p || at < 0 || at >= stepsOf(p)) return b;
  const now = p.lines[track] ?? [];
  const there = now.find((n) => n.pitch === pitch && (pitch == null ? n.at === at : at >= n.at && at < n.at + n.long));
  if (there) return withLine(b, part, track, now.filter((n) => n !== there));
  // A held note underneath ends where the new one starts, as the file writes it.
  const cut = pitch == null ? now : now.map((n) => (n.at < at && n.at + n.long > at ? { ...n, long: at - n.at } : n));
  const next = cut.filter((n) => n.at > at).reduce((least, n) => Math.min(least, n.at), stepsOf(p));
  const together = cut.find((n) => n.at === at)?.long;
  return withLine(b, part, track, [...cut, { at, long: pitch == null ? 1 : (together ?? Math.min(long, next - at)), pitch, hard: 1 }].sort((x, y) => x.at - y.at));
}

/** How long a note is held, with the ones that start with it: the file has one length for a chord. */
export function hold(b: Beat, part: string, track: string, at: number, long: number): Beat {
  const p = partOf(b, part);
  const now = p?.lines[track];
  if (!p || !now) return b;
  const next = now.reduce((least, n) => (n.at > at ? Math.min(least, n.at) : least), stepsOf(p));
  const to = Math.max(1, Math.min(Math.round(long), next - at));
  return now.some((n) => n.at === at && n.long !== to) ? withLine(b, part, track, now.map((n) => (n.at === at ? { ...n, long: to } : n))) : b;
}

/** Picks one note up and puts it down somewhere else. */
export function shift(b: Beat, part: string, track: string, from: { at: number; pitch: number }, to: { at: number; pitch: number }): Beat {
  const p = partOf(b, part);
  const note = p?.lines[track]?.find((n) => n.at === from.at && n.pitch === from.pitch);
  if (!p || !note || (from.at === to.at && from.pitch === to.pitch) || to.at < 0 || to.at >= stepsOf(p) || to.pitch < 12 || to.pitch > 119) return b;
  const rest = withLine(b, part, track, p.lines[track].filter((n) => n !== note));
  // On top of another one there's nowhere to put it.
  if (partOf(rest, part)!.lines[track].some((n) => n.pitch === to.pitch && to.at >= n.at && to.at < n.at + n.long)) return b;
  const put = toggle(rest, part, track, to.at, to.pitch, note.long);
  return withLine(put, part, track, partOf(put, part)!.lines[track].map((n) => (n.at === to.at && n.pitch === to.pitch ? { ...n, hard: note.hard } : n)));
}

/** Normal, then an accent, then soft, for one hit or everything that starts there. */
export const harder = (n: number) => (n > 1.1 ? 0.5 : n < 0.8 ? 1 : 1.25);
export function withHard(b: Beat, part: string, track: string, at: number, hard: number): Beat {
  return withLine(b, part, track, (partOf(b, part)?.lines[track] ?? []).map((n) => (n.at === at ? { ...n, hard } : n)));
}

/** Longer or shorter. Longer repeats what's there. */
export function withBars(b: Beat, part: string, bars: number): Beat {
  const p = partOf(b, part);
  const to = Math.min(32, Math.max(1, Math.round(bars)));
  if (!p || to === p.bars) return b;
  const every = stepsOf(p);
  const end = to * BAR;
  const lines = Object.fromEntries(
    Object.entries(p.lines).map(([t, notes]) => {
      const all: Note[] = [];
      for (let from = 0; from < end; from += every) for (const n of notes) if (from + n.at < end) all.push({ ...n, at: from + n.at, long: Math.min(n.long, end - from - n.at) });
      return [t, all];
    }),
  );
  return { ...b, parts: b.parts.map((o) => (o === p ? { ...p, bars: to, lines } : o)) };
}

/** Every melodic note up or down, together. Drums stay. */
export function transpose(b: Beat, by: number, only?: string): Beat {
  const moved = new Set(b.tracks.filter((t) => !isDrum(t) && (!only || t.name === only)).map((t) => t.name));
  const all = b.parts.flatMap((p) => Object.entries(p.lines).flatMap(([t, notes]) => (moved.has(t) ? notes.map((n) => n.pitch!) : [])));
  if (!all.length || Math.min(...all) + by < 12 || Math.max(...all) + by > 119) return b;
  return { ...b, parts: b.parts.map((p) => ({ ...p, lines: Object.fromEntries(Object.entries(p.lines).map(([t, notes]) => [t, moved.has(t) ? notes.map((n) => ({ ...n, pitch: n.pitch! + by })) : notes])) })) };
}

export function addTrack(b: Beat, sound: Sound): Beat {
  if (b.tracks.length >= MAX_TRACKS) return b;
  let name = sound[0].toUpperCase() + sound.slice(1);
  for (let i = 2; b.tracks.some((t) => t.name === name); i++) name = `${sound[0].toUpperCase()}${sound.slice(1)} ${i}`;
  return { ...b, tracks: [...b.tracks, { name, sound, level: 0.7, pan: 0, tone: 0.5, space: 0, echo: 0, tune: 0, mute: false }] };
}

export const dropTrack = (b: Beat, name: string): Beat =>
  b.tracks.length < 2 ? b : { ...b, tracks: b.tracks.filter((t) => t.name !== name), parts: b.parts.map((p) => ({ ...p, lines: Object.fromEntries(Object.entries(p.lines).filter(([k]) => k !== name)) })) };

/** Out of the beat, and out of the song. The last one stays. */
export function dropPart(b: Beat, name: string): Beat {
  if (b.parts.length < 2) return b;
  const parts = b.parts.filter((p) => p.name !== name);
  const song = b.song.filter((n) => n !== name);
  return { ...b, parts, song: song.length ? song : [parts[0].name] };
}

/** A copy of a part to change, played right after the one it came from. */
export function copyPart(b: Beat, name: string): [Beat, string] {
  const p = partOf(b, name);
  if (!p || b.parts.length >= MAX_PARTS) return [b, name];
  const stem = name.replace(/ \d+$/, "");
  let n = 2;
  while (b.parts.some((o) => o.name === `${stem} ${n}`)) n++;
  const made = `${stem} ${n}`;
  const last = b.song.lastIndexOf(name);
  const song = [...b.song];
  song.splice(last < 0 ? song.length : last + 1, 0, made);
  return [{ ...b, parts: [...b.parts, { ...p, name: made }], song }, made];
}

/** The rows to click on: every key round the notes that are there, high ones first. */
export function rowsFor(notes: Note[], bass: boolean): number[] {
  const used = notes.map((n) => n.pitch!).filter((n) => n != null);
  // An octave to play in when it's empty, and a little room above and below when it isn't.
  const [least, most] = used.length ? [Math.min(...used) - 2, Math.max(...used) + 2] : bass ? [33, 45] : [57, 69];
  const room = Math.max(0, 13 - (most - least + 1));
  const low = Math.max(12, least - Math.floor(room / 2));
  const high = Math.min(119, most + Math.ceil(room / 2));
  const rows: number[] = [];
  for (let n = high; n >= low; n--) rows.push(n);
  return rows;
}
