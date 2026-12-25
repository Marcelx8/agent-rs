// Reading replies aloud with Kokoro, one sentence at a time.
//
// A reply is cut into sentences (in the backend, which drops code, tables and
// commit ids), each sentence is made into audio while the one before it plays,
// and the set pause follows each full stop. One reply plays at a time.

import { useSyncExternalStore } from "react";
import { api, type LogEntry, type Sentence, type VoiceSettings } from "./api";
import { speakable } from "./session";
import { getState } from "./state";

export interface Player {
  /** The reply being read, by key. */
  key: string | null;
  phase: "idle" | "loading" | "playing" | "paused";
  /** Which sentence, from 0, and how many. */
  at: number;
  count: number;
  error: { key: string; text: string } | null;
  /** The sentence being said, for the companion's caption. */
  line: string;
}

let player: Player = { key: null, phase: "idle", at: 0, count: 0, error: null, line: "" };
const subs = new Set<() => void>();
const set = (p: Partial<Player>) => {
  player = { ...player, ...p };
  subs.forEach((f) => f());
};

/** The player outside React (the companion follows it). */
export const getPlayer = () => player;
export function onPlayer(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function usePlayer(): Player {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => player,
  );
}

/** Just one reply's part of the player, so other replies don't redraw as it plays. */
export function usePlayerFor(key: string): { phase: Player["phase"]; at: number; count: number; error: string | null } {
  const snap = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () =>
      player.key === key
        ? `${player.phase}|${player.at}|${player.count}|`
        : player.error?.key === key
          ? `idle|0|0|${player.error.text}`
          : "idle|0|0|",
  );
  const [phase, at, count, ...err] = snap.split("|");
  return { phase: phase as Player["phase"], at: +at, count: +count, error: err.join("|") || null };
}

let ctx: AudioContext | null = null;
/** Hears what's being played, for the companion orb. It changes nothing in the sound. */
let ear: AnalyserNode | null = null;
const samples = new Float32Array(512);

/** How loud the voice is right now, 0-1. */
export function loudness(): number {
  if (!ear || player.phase !== "playing") return 0;
  ear.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const v of samples) sum += v * v;
  return Math.min(1, Math.sqrt(sum / samples.length) * 5);
}

let source: AudioBufferSourceNode | null = null;
/** Ends the wait on the sentence being played. */
let finish: (() => void) | null = null;
/** Bumped on every start or stop, so a run that was replaced stops itself. */
let run = 0;
/** Audio already made for the current reply, by sentence, at the current voice and speed. */
let cache: { key: string; recipe: string; sentences: Sentence[]; audio: Map<number, Promise<AudioBuffer>> } | null = null;

const AHEAD = 2;

function recipe(): string {
  const v = getState().settings?.voice;
  return v ? JSON.stringify([v.engine, v.kokoroUrl, v.voices, v.speed]) : "";
}

function audio(i: number): Promise<AudioBuffer> {
  const c = cache!;
  let p = c.audio.get(i);
  if (!p) {
    p = api.ttsSpeak(c.sentences[i].text).then((bytes) => ctx!.decodeAudioData(bytes));
    // A failed sentence is made again next time instead of failing forever.
    p.catch(() => c.audio.delete(i));
    c.audio.set(i, p);
  }
  return p;
}

/** Read `text` aloud from the start. Replay is the same call. */
export async function play(key: string, text: string) {
  const mine = ++run;
  stopSource();
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  set({ key, phase: "loading", at: 0, count: 0, error: null });
  try {
    const r = recipe();
    if (!cache || cache.key !== key || cache.recipe !== r) {
      const sentences = await api.ttsPrepare(text);
      if (mine !== run) return;
      cache = { key, recipe: r, sentences, audio: new Map() };
    }
    const { sentences } = cache;
    if (!sentences.length) {
      set({ key: null, phase: "idle", error: { key, text: "There's nothing to read in this reply, only code or tables." } });
      return;
    }
    set({ count: sentences.length });
    for (let i = 0; i < sentences.length; i++) {
      for (let k = i; k < Math.min(sentences.length, i + 1 + AHEAD); k++) void audio(k).catch(() => {});
      if (player.phase !== "playing") set({ phase: player.phase === "paused" ? "paused" : "loading" });
      const buf = await audio(i);
      if (mine !== run) return;
      await waitWhilePaused(mine);
      if (mine !== run) return;
      set({ at: i, phase: "playing", line: sentences[i].text });
      await playBuffer(buf);
      if (mine !== run) return;
      const v = getState().settings?.voice;
      const gap = sentences[i].stop ? (v?.pauseMs ?? 350) : 150;
      if (i < sentences.length - 1) await sleepUnpaused(gap, mine);
    }
    if (mine === run) set({ key: null, phase: "idle", at: 0 });
  } catch (e) {
    if (mine !== run) return;
    set({ key: null, phase: "idle", error: { key, text: String(e) } });
  }
}

/** Fade at each end of a sentence, so its edges and the pauses don't click. */
const FADE_S = 0.005;

function playBuffer(buf: AudioBuffer): Promise<void> {
  return new Promise((done) => {
    const c = ctx!;
    const s = c.createBufferSource();
    s.buffer = buf;
    const g = c.createGain();
    const t = c.currentTime;
    const end = t + buf.duration;
    const f = Math.min(FADE_S, buf.duration / 2);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + f);
    g.gain.setValueAtTime(1, end - f);
    g.gain.linearRampToValueAtTime(0, end);
    s.connect(g).connect(c.destination);
    if (!ear) {
      ear = c.createAnalyser();
      ear.fftSize = samples.length;
    }
    g.connect(ear);
    s.onended = () => {
      g.disconnect();
      if (source === s) source = finish = null;
      done();
    };
    source = s;
    finish = done;
    s.start(t);
  });
}

/** Pausing suspends the audio clock, so a sentence stops mid-word and carries on from there. */
export async function pause() {
  if (player.phase !== "playing" && player.phase !== "loading") return;
  set({ phase: "paused" });
  await ctx?.suspend();
}

export async function resume() {
  if (player.phase !== "paused") return;
  await ctx?.resume();
  set({ phase: source ? "playing" : "loading" });
}

export function stop() {
  run++;
  stopSource();
  void ctx?.resume();
  set({ key: null, phase: "idle", at: 0 });
}

function stopSource() {
  const s = source;
  const over = finish;
  source = finish = null;
  if (s) {
    s.onended = null;
    try {
      s.stop();
    } catch {
      // Already ended.
    }
  }
  // Whoever waits on it goes on and sees it was replaced. Left waiting, a
  // followed session would count as followed for good and never be read again.
  over?.();
}

async function waitWhilePaused(mine: number) {
  while (player.phase === "paused" && mine === run) await new Promise((r) => setTimeout(r, 60));
}

/** The pause after a sentence, which doesn't run down while you've paused. */
async function sleepUnpaused(ms: number, mine: number) {
  let left = ms;
  while (left > 0 && mine === run) {
    const step = Math.min(left, 50);
    await new Promise((r) => setTimeout(r, step));
    if (player.phase !== "paused") left -= step;
  }
}

/** Say one line with settings that aren't saved yet. */
export async function preview(text: string, voice: VoiceSettings) {
  stop();
  const mine = run;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  const bytes = await api.ttsSpeak(text, voice);
  const buf = await ctx.decodeAudioData(bytes);
  if (mine === run) await playBuffer(buf);
}

export function clearVoiceError() {
  set({ error: null });
}

/** The voices Kokoro offers, by group. */
export const VOICE_GROUPS: { label: string; prefix: string }[] = [
  { label: "US female", prefix: "af_" },
  { label: "US male", prefix: "am_" },
  { label: "UK female", prefix: "bf_" },
  { label: "UK male", prefix: "bm_" },
];

/** Kokoro's English voices, for when it isn't running to list its own. */
export const KNOWN_VOICES = [
  "af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "af_nova", "af_river",
  "am_adam", "am_michael", "am_eric", "am_liam", "am_onyx", "am_puck",
  "bf_emma", "bf_isabella", "bf_alice", "bf_lily",
  "bm_george", "bm_lewis", "bm_daniel",
];

/** "bm_george" as "George". */
export function voiceName(id: string): string {
  const n = id.replace(/^[a-z]{2}_/, "");
  return n.charAt(0).toUpperCase() + n.slice(1);
}

// ---- Reading a reply while it's still being written ----

/** Tasks whose reply is being read as it arrives, so it isn't read again at the end. */
const followed = new Set<string>();
export const isFollowing = (taskId: string) => followed.has(taskId);

const ENDS = /[.!?…](?=\s)|\n\n/g;

/** The last place after `from` where `seg` can be cut: after a sentence, outside code. */
function lastCut(seg: string, from: number): number {
  let cut = -1;
  ENDS.lastIndex = from;
  for (let m = ENDS.exec(seg); m; m = ENDS.exec(seg)) {
    const at = m.index + m[0].length;
    const fences = (seg.slice(0, at).match(/^\s*```/gm) ?? []).length;
    if (fences % 2 === 0) cut = at;
  }
  return cut;
}

function replyText(e: LogEntry): string {
  return ((e.message?.content ?? []) as { type: string; text?: string }[])
    .filter((b) => b.type === "text" && b.text)
    .map((b) => b.text)
    .join("\n\n");
}

/**
 * Read `taskId`'s reply aloud as it's written: each finished sentence is made
 * into audio while the next is still arriving. Code is skipped as in `play`.
 * Ends with the turn, or when anything else plays or `stop()` is called.
 */
/** How following a session's reply ended: it read something, the session
 *  stopped to ask for your OK, nothing came, or another reading took over. */
export type Followed = "spoke" | "waiting" | "nothing" | "replaced";

export async function follow(taskId: string): Promise<Followed> {
  const mine = ++run;
  let spoke = false;
  stopSource();
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  const key = `follow:${taskId}`;
  followed.add(taskId);
  set({ key, phase: "loading", at: 0, count: 0, error: null });
  const queue: { audio: Promise<AudioBuffer | null>; stop: boolean; text: string }[] = [];
  let producing = true;
  let handed = "";
  let seen = getState().logs[taskId]?.length ?? 0;
  const startedAt = Date.now();
  // Sentences are prepared in order, one batch at a time.
  let prep: Promise<void> = Promise.resolve();
  const take = (chunk: string) => {
    const text = speakable(chunk).trim();
    if (!text) return;
    prep = prep.then(async () => {
      try {
        const sentences = await api.ttsPrepare(text);
        for (const s of sentences) {
          const audio = api
            .ttsSpeak(s.text)
            .then((b) => ctx!.decodeAudioData(b))
            .catch(() => null);
          queue.push({ audio, stop: s.stop, text: s.text });
        }
      } catch {
        // A batch that can't be prepared is skipped.
      }
    });
  };

  const produce = async () => {
    while (mine === run) {
      const s = getState();
      // Finished messages: say what's left of each.
      const log = s.logs[taskId] ?? [];
      for (; seen < log.length; seen++) {
        const e = log[seen];
        if (e.kind !== "assistant" || e.parent) continue;
        const full = replyText(e);
        take(full.startsWith(handed) ? full.slice(handed.length) : handed ? "" : full);
        handed = "";
      }
      // The message being written: hand over whole sentences.
      const seg = s.streaming[taskId] ?? "";
      if (seg.length > handed.length && seg.startsWith(handed)) {
        const cut = lastCut(seg, handed.length);
        if (cut > handed.length) {
          take(seg.slice(handed.length, cut));
          handed = seg.slice(0, cut);
        }
      }
      const state = s.live[taskId]?.state;
      const busy = state === "running" || state === "starting";
      if (!busy && !seg && Date.now() - startedAt > 1500) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    await prep;
    producing = false;
  };
  void produce();

  try {
    let i = 0;
    while (mine === run) {
      if (i >= queue.length) {
        if (!producing) break;
        await new Promise((r) => setTimeout(r, 80));
        continue;
      }
      if (player.phase !== "playing") set({ phase: player.phase === "paused" ? "paused" : "loading" });
      const buf = await queue[i].audio;
      if (mine !== run) return "replaced";
      await waitWhilePaused(mine);
      if (mine !== run) return "replaced";
      set({ at: i, count: queue.length, phase: "playing", line: queue[i].text });
      if (buf) {
        spoke = true;
        await playBuffer(buf);
      }
      if (mine !== run) return "replaced";
      const gap = queue[i].stop ? (getState().settings?.voice?.pauseMs ?? 350) : 150;
      i++;
      await sleepUnpaused(gap, mine);
    }
    if (mine !== run) return "replaced";
    set({ key: null, phase: "idle", at: 0 });
    if (getState().live[taskId]?.state === "waiting") return "waiting";
    return spoke ? "spoke" : "nothing";
  } finally {
    followed.delete(taskId);
  }
}
