// What you can say to an open beat. The words become the same changes the
// buttons make, so undo works on both. Anything about feeling ("sadder",
// "more like a sunrise") isn't for here and goes to the session.
import { nameIn, numberIn, plain } from "../controls.ts";
import { addTrack, BAR, copyPart, dropPart, dropTrack, isDrum, partOf, stepsOf, transpose, withBars, withLine, withTrack, type Beat, type Sound, type Track } from "./beat.ts";

export const SAYS = ["play", "loop the chorus", "faster", "set the tempo to 100", "more swing", "louder drums", "mute the bass", "only the drums", "bring everything back", "more echo on the melody", "add a cowbell", "put a clap on every fourth step", "copy the verse", "up two semitones", "undo", "undo everything", "export it"];

export type Heard =
  | { beat: Beat; said: string; part?: string; track?: string }
  | { play: "part" | "song" | "stop" | "again"; part?: string; said: string }
  | { only: string[]; said: string }
  | { act: "undo" | "redo" | "restore" | "wav" | "mid" | "show"; part?: string; track?: string; said: string };

const SOUNDS: [RegExp, Sound][] = [
  [/\bopen ?hats?\b/, "openhat"], [/\b(hi ?)?hats?\b/, "hat"], [/\bkicks?\b|\bbass drum\b/, "kick"], [/\bsnares?\b/, "snare"], [/\bclaps?\b/, "clap"], [/\brim(shots?)?\b/, "rim"], [/\btoms?\b/, "tom"], [/\bshakers?\b/, "shaker"], [/\bcrash|cymbals?\b/, "crash"], [/\bcow ?bells?\b/, "cowbell"], [/\bsub\b/, "sub"], [/\bbass(line)?\b/, "bass"], [/\bpianos?\b/, "piano"], [/\bkeys|rhodes\b/, "keys"], [/\bplucks?\b/, "pluck"], [/\bpads?\b/, "pad"], [/\bleads?|synth\b/, "lead"], [/\bbells?\b/, "bell"], [/\borgans?\b/, "organ"], [/\bstrings?|violins?\b/, "strings"],
];
const soundIn = (t: string) => SOUNDS.find(([re]) => re.test(t))?.[1] ?? null;
const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const round = (n: number) => Math.round(n * 100) / 100;
const between = (n: number, a: number, b: number) => round(Math.min(b, Math.max(a, n)));

/** The tracks meant: by name, by kind, all of them, or the one you clicked. */
function tracksIn(b: Beat, t: string, picked: string | null): Track[] {
  if (/\b(drums|percussion)\b/.test(t)) return b.tracks.filter(isDrum);
  if (/\b(melod(ies|ic)|instruments|chords and bass)\b/.test(t)) return b.tracks.filter((x) => !isDrum(x));
  const name = nameIn(t, b.tracks.map((x) => x.name));
  if (name) return b.tracks.filter((x) => x.name === name);
  const sound = soundIn(t);
  const same = sound ? b.tracks.filter((x) => x.sound === sound) : [];
  if (same.length || sound) return same;
  if (/\b(everything|all( of)?( it| them)?|the (whole|beat|mix|song))\b/.test(t)) return b.tracks;
  return /\b(it|this|that)\b/.test(t) ? b.tracks.filter((x) => x.name === picked) : [];
}

export function hearBeat(b: Beat, text: string, now: { part: string; track: string | null }): Heard | null {
  const t = plain(text);
  if (!t || t.split(" ").length > 14) return null;
  if (/^(undo (everything|it all|all( of)?( it| that)?)|take back all my changes|put (it|everything) (all )?back (to )?(how|the way) it was)$/.test(t)) return { act: "restore", said: "Back to how it was" };
  if (/^(undo|go back|put (it|that) back)( that| it)?$/.test(t)) return { act: "undo", said: "Undone" };
  if (/^redo( that| it)?$/.test(t)) return { act: "redo", said: "Done again" };
  if (/\bmidi\b/.test(t)) return { act: "mid", said: "Exporting it as MIDI" };
  if (/^(export|save|render)( (it|this|the (song|beat|track)))?( as)?( an?)?( (wav|audio|sound|file|audio file|sound file))?$/.test(t)) return { act: "wav", said: "Exporting it as a WAV file" };

  const part = nameIn(t, b.parts.map((p) => p.name));
  if (/^(stop|pause|quiet|silence)( (it|the (music|beat|song)|playing))?$/.test(t)) return { play: "stop", said: "Stopped" };
  if (/^(play|start|carry on|resume)( (it|the beat|again|music|the music))?$/.test(t)) return { play: "again", said: "Playing" };
  if (/^(play|loop|repeat)\b/.test(t)) {
    if (part) return { play: "part", part, said: `Playing the ${part}` };
    if (/\b(song|whole thing|everything|from the (start|top|beginning))\b/.test(t)) return { play: "song", said: "Playing the song" };
    if (/\b(this|part|bit)\b/.test(t)) return { play: "part", part: now.part, said: `Playing the ${now.part}` };
  }

  // Speed and feel.
  const n = numberIn(t);
  const much = /\b(much|a lot|way|far)\b/.test(t) ? 2 : /\b(a (bit|little)|slightly|touch)\b/.test(t) ? 0.5 : 1;
  const bpm = (v: number): Heard => ({ beat: { ...b, bpm: between(Math.round(v), 40, 240) }, said: `${between(Math.round(v), 40, 240)} beats a minute` });
  if (/\b(tempo|bpm|beats (a|per) minute|speed)\b/.test(t) && n != null && n >= 40 && n <= 240) return bpm(n);
  if (/\b(faster|speed (it |this )?up|quicker)\b/.test(t)) return bpm(b.bpm + 6 * much);
  if (/\b(slower|slow (it |this )?down)\b/.test(t)) return bpm(b.bpm - 6 * much);
  if (/\b(straight(er)?|no swing|less swing)\b/.test(t)) return { beat: { ...b, swing: /less|straighter/.test(t) ? between(b.swing - 0.2 * much, 0, 1) : 0 }, said: /less|straighter/.test(t) ? "Less swing" : "Straight" };
  if (/\b(more swing|swing( it)?( more)?|groovier)\b/.test(t)) return { beat: { ...b, swing: between(b.swing + 0.2 * much, 0, 1) }, said: "More swing" };

  // Parts.
  if (part || /\b(this|the) part\b/.test(t)) {
    const p = part ?? now.part;
    if (/\b(copy|duplicate|another|variation)\b/.test(t)) {
      const [next, made] = copyPart(b, p);
      return next === b ? null : { beat: next, part: made, said: `Copied it as ${made}` };
    }
    if (/\b(remove|delete|take out|drop|lose)\b/.test(t) && !tracksIn(b, t.replace(p.toLowerCase(), ""), null).length) return b.parts.length < 2 ? null : { beat: dropPart(b, p), said: `${p} is gone` };
    if (/\btwice as long|double\b/.test(t)) return { beat: withBars(b, p, partOf(b, p)!.bars * 2), said: `${p} is ${Math.min(32, partOf(b, p)!.bars * 2)} bars` };
    if (/\bbars?\b/.test(t) && n) return { beat: withBars(b, p, n), said: `${p} is ${n} bars` };
    if (/^(show|go to|open)\b/.test(t)) return { act: "show", part: p, said: p };
  }

  const them = tracksIn(b, t, now.track);
  const names = list(them.map((x) => x.name));
  const who = them.length > 2 ? (them.every(isDrum) ? "The drums" : them.length === b.tracks.length ? "Everything" : names) : names;
  const each = (change: (x: Track) => Partial<Track>, said: string): Heard | null => (them.length ? { beat: them.reduce((a, x) => withTrack(a, x.name, change(x)), b), said, track: them.length === 1 ? them[0].name : undefined } : null);

  // Up and down in pitch, before "up" can mean anything else.
  if (/\b(octaves?|semitones?|half steps?|key|transpose|pitch)\b/.test(t) && /\b(up|higher|down|lower)\b/.test(t)) {
    const by = (n ?? 1) * (/\boctave/.test(t) ? 12 : 1) * (/\b(down|lower)\b/.test(t) ? -1 : 1);
    const one = them.length === 1 ? them[0] : null;
    if (one && isDrum(one)) return { beat: withTrack(b, one.name, { tune: between(one.tune + by, -24, 24) }), said: `${one.name} ${by > 0 ? "up" : "down"}`, track: one.name };
    const next = transpose(b, by, one?.name);
    return next === b ? null : { beat: next, said: `${one?.name ?? "Everything"} ${by > 0 ? "up" : "down"} ${Math.abs(by)} semitone${Math.abs(by) === 1 ? "" : "s"}` };
  }

  // What's heard at all.
  if (/\b(bring|put|have) (everything|it all|them all|all of it) back\b|^(everything|unmute (everything|all)|all (the )?tracks)$/.test(t)) return { beat: b.tracks.reduce((a, x) => (x.mute ? withTrack(a, x.name, { mute: false }) : a), b), said: "Everything's back" };
  if (/\b(only|solo|just)\b/.test(text.toLowerCase()) && them.length && them.length < b.tracks.length && !/\b(add|put|louder|quieter|more|less)\b/.test(t)) return { only: them.map((x) => x.name), said: `Only ${who === "The drums" ? "the drums" : who}` };
  if (/\b(unmute|bring back|turn on)\b/.test(t)) return each(() => ({ mute: false }), `${who} back`);
  if (/\b(mute|silence|turn off|without)\b/.test(t)) return them.length === b.tracks.length ? null : each(() => ({ mute: true }), `${who} muted`);

  // Steps for a drum: "a kick on every beat", "hats on the off beats".
  if (/\b(put|play|have|add|want|set)\b/.test(t) && /\b(on|every)\b/.test(t)) {
    const kind = soundIn(t);
    let next = b;
    let one = them.length === 1 ? them[0] : kind ? (b.tracks.find((x) => x.sound === kind) ?? null) : null;
    if (!one && kind) {
      next = addTrack(b, kind);
      one = next === b ? null : next.tracks.at(-1)!;
    }
    const p = partOf(b, part ?? now.part)!;
    // 1 is the first step of the bar.
    const every = /\b(two and four|2 and 4|back ?beats?)\b/.test(t) ? [4, 8] : /\boff ?beats?\b/.test(t) ? [2, 4] : /\bevery (beat|quarter)\b/.test(t) ? [0, 4] : /\b(every (step|sixteenth)|sixteenths)\b/.test(t) ? [0, 1] : /\b(every (eighth|other step|second step)|eighths)\b/.test(t) ? [0, 2] : /\bevery bar|the (one|first beat)\b/.test(t) ? [0, BAR] : /\bevery (\w+) steps?\b|\bevery (third|fourth|sixth|eighth) step\b/.test(t) ? [0, { third: 3, fourth: 4, sixth: 6, eighth: 8 }[/every (third|fourth|sixth|eighth)/.exec(t)?.[1] ?? ""] ?? n ?? 4] : null;
    if (one && isDrum(one) && every && every[1] > 0) {
      const notes = [];
      for (let at = every[0]; at < stepsOf(p); at += every[1]) notes.push({ at, long: 1, pitch: null, hard: 1 });
      return { beat: withLine(next, p.name, one.name, notes), track: one.name, said: `${one.name} in the ${p.name}` };
    }
  }

  // A track more or less.
  if (/^(add|give me|put in|i want)\b/.test(t) && !/\b(echo|delay|reverb|space|swing|bass boost)\b/.test(t)) {
    const kind = soundIn(t);
    if (!kind) return null;
    const next = addTrack(b, kind);
    return next === b ? null : { beat: next, track: next.tracks.at(-1)!.name, said: `Added ${next.tracks.at(-1)!.name}. Put its notes in, or ask for them.` };
  }
  if (/\b(clear|empty|wipe)\b/.test(t) && them.length === 1) return { beat: withLine(b, part ?? now.part, them[0].name, []), track: them[0].name, said: `${them[0].name} is empty in the ${part ?? now.part}` };
  if (/\b(remove|delete|take out|drop|lose|get rid of)\b/.test(t) && them.length === 1 && b.tracks.length > 1) return { beat: dropTrack(b, them[0].name), said: `${them[0].name} is gone` };

  // The mixer.
  const dial = (key: "level" | "tone" | "space" | "echo", by: number, words: string) => each((x) => ({ [key]: between(x[key] + by * much, 0, 1) }), `${who} ${words}`);
  if (/\b(louder|turn (it |that |the \w+ )?up|more volume|volume up)\b/.test(t)) return dial("level", 0.12, "louder");
  if (/\b(quieter|softer|turn (it |that |the \w+ )?down|less volume|volume down|not so loud)\b/.test(t)) return dial("level", -0.12, "quieter");
  if (/\b(no|less|drier)\b.*\b(echo|delay)\b/.test(t)) return /\bno\b/.test(t) ? each(() => ({ echo: 0 }), `${who} without echo`) : dial("echo", -0.15, "with less echo");
  if (/\b(echo|delay)\b/.test(t)) return dial("echo", 0.15, "with more echo");
  if (/\b(no|less)\b.*\b(reverb|space|room)\b|\bdrier\b/.test(t)) return /\bno\b/.test(t) ? each(() => ({ space: 0 }), `${who} dry`) : dial("space", -0.15, "drier");
  if (/\b(reverb|space|room|spacier|wetter)\b/.test(t)) return dial("space", 0.15, "with more space");
  if (/\b(brighter|sharper|crisper)\b/.test(t)) return dial("tone", 0.15, "brighter");
  if (/\b(darker|warmer|duller|muffled|mellower)\b/.test(t)) return dial("tone", -0.15, "darker");
  if (/\b(left|right|middle|cent(er|re))\b/.test(t)) {
    const way = /\bleft\b/.test(t) ? -1 : /\bright\b/.test(t) ? 1 : 0;
    return each((x) => ({ pan: way ? between(x.pan + way * 0.35 * much, -1, 1) : 0 }), `${who} ${way ? `more to the ${way < 0 ? "left" : "right"}` : "in the middle"}`);
  }
  if (them.length === 1 && /^(show|open|pick|select|edit)\b/.test(t)) return { act: "show", track: them[0].name, said: them[0].name };
  return null;
}
