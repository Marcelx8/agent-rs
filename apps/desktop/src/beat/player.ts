// Plays a beat and keeps playing while you change it. A part is worked out
// once and played as one sound; a change swaps the new one in at the same
// place in the music, so nothing skips.

import { partOf, partTime, stepsOf, stepTime, type Beat } from "./beat.ts";
import type { Answer, Ask } from "./worker.ts";
import type { Stereo } from "./synth.ts";

/** What's playing: one part round and round, or the song from one of its places. */
export type Plays = { part: string } | { song: number };
export interface Where {
  part: string;
  /** Its place in the song, or -1 when a part goes round by itself. */
  slot: number;
  /** Steps into the part, with a fraction. */
  step: number;
}

interface Item {
  part: string;
  slot: number;
  /** In the sound card's time. */
  start: number;
  /** Seconds a step takes, as it was when this one began. */
  step: number;
  steps: number;
  sound: { src: AudioBufferSourceNode; gain: GainNode; of: AudioBuffer } | null;
}

const AHEAD = 0.5;
const FADE = 0.012;

export class Player {
  onstop: (() => void) | null = null;
  onerror: ((e: string) => void) | null = null;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private waiting = new Map<number, (a: Answer) => void>();
  private id = 0;
  private beat: Beat | null = null;
  private only: string[] = [];
  /** The sound of each part, and what it was made from. */
  private made = new Map<string, { of: string; buffer: AudioBuffer }>();
  private making = new Set<string>();
  private items: Item[] = [];
  private plays: Plays | null = null;
  private timer = 0;
  private quiet = 1;
  private files = new Set<string>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Answer>) => this.waiting.get(e.data.id)?.(e.data);
  }

  private context() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.out = this.ctx.createGain();
      this.out.gain.value = this.quiet;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }
  private get rate() {
    return this.ctx?.sampleRate ?? 48000;
  }
  private ask(m: Extract<Ask, { id: number }> extends infer A ? (A extends unknown ? Omit<A, "id"> : never) : never, share?: (n: number) => void): Promise<Answer> {
    const id = ++this.id;
    return new Promise((ok, no) => {
      this.waiting.set(id, (a) => {
        if (a.share != null) return share?.(a.share);
        this.waiting.delete(id);
        if (a.error) no(a.error);
        else ok(a);
      });
      this.worker.postMessage({ ...m, id, rate: this.rate });
    });
  }

  /** What a part's sound depends on. A track it doesn't use, or one that's off, isn't in it. */
  private madeFrom(b: Beat, part: string): string {
    const p = partOf(b, part);
    if (!p) return "";
    const on = b.tracks.filter((t) => p.lines[t.name]?.length && !t.mute && (!this.only.length || this.only.includes(t.name)));
    return JSON.stringify([b.bpm, b.swing, p.bars, on.map((t) => [t, p.lines[t.name], !!t.file && this.files.has(t.file)])]);
  }

  /** The beat as it is now. What's playing changes with it. */
  set(beat: Beat, only: string[]) {
    this.beat = beat;
    this.only = only;
    for (const name of this.made.keys()) if (!partOf(beat, name)) this.made.delete(name);
    if (!this.plays) return;
    this.dropAhead();
    const it = this.items.at(-1);
    // Parts moved in the song: carry on from where this one is now.
    if (it && it.slot >= 0 && beat.song[it.slot] !== it.part) it.slot = beat.song.includes(it.part) ? beat.song.indexOf(it.part) : it.slot - 1;
    this.retime();
    this.tick();
  }

  /** A sound file of your own, decoded once. */
  async file(path: string, url: string) {
    if (this.files.has(path)) return;
    const buffer = await this.context().decodeAudioData(await (await fetch(url)).arrayBuffer());
    const l = buffer.getChannelData(0).slice();
    const sound: Stereo = { l, r: buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice() : l.slice() };
    this.worker.postMessage({ do: "file", path, sound, rate: this.rate });
    this.files.add(path);
    if (this.beat) this.set(this.beat, this.only);
  }

  private wanted(): string[] {
    const b = this.beat;
    if (!b || !this.plays) return [];
    if ("part" in this.plays) return [this.plays.part];
    const at = this.items.at(-1)?.slot ?? this.plays.song;
    return [...new Set([b.song[at], b.song[at + 1]].filter(Boolean))];
  }

  /** Makes what's missing or out of date, one at a time, what you hear first. */
  private async make() {
    const b = this.beat;
    if (!b || this.making.size) return;
    const now = this.now()?.part;
    const next = this.wanted().sort((x, y) => Number(y === now) - Number(x === now)).find((n) => partOf(b, n) && this.made.get(n)?.of !== this.madeFrom(b, n));
    if (!next) return;
    const of = this.madeFrom(b, next);
    this.making.add(next);
    try {
      const { sound } = await this.ask({ do: "part", beat: b, part: next, only: this.only });
      if (!this.ctx) return;
      const buffer = this.ctx.createBuffer(2, sound!.l.length, this.rate);
      buffer.copyToChannel(sound!.l as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(sound!.r as Float32Array<ArrayBuffer>, 1);
      this.made.set(next, { of, buffer });
    } catch (e) {
      this.stop();
      return this.onerror?.(String(e));
    } finally {
      this.making.delete(next);
    }
    if (this.plays) this.tick();
  }

  async play(what: Plays, step = 0) {
    this.halt();
    const ctx = this.context();
    if (ctx.state === "suspended") await ctx.resume();
    this.plays = what;
    this.from = step;
    this.tick();
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 60);
  }
  /** The step the first round begins on. */
  private from = 0;

  stop() {
    const was = !!this.plays;
    this.halt();
    if (was) this.onstop?.();
  }
  private halt() {
    window.clearInterval(this.timer);
    for (const i of this.items) this.end(i);
    this.items = [];
    this.plays = null;
  }
  private end(i: Item) {
    if (!i.sound || !this.ctx) return;
    const { src, gain } = i.sound;
    const now = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, FADE / 2);
    try {
      src.stop(now + FADE * 4);
    } catch {
      // It had ended already.
    }
    i.sound = null;
  }

  /** What's lined up but not begun is lined up again, since the order may have changed. */
  private dropAhead() {
    const now = this.ctx?.currentTime ?? 0;
    for (const i of this.items.filter((i) => i.start > now + 0.02)) this.end(i);
    this.items = this.items.filter((i) => i.start <= now + 0.02);
  }

  /** A new speed or length keeps the step you're on. */
  private retime() {
    const b = this.beat!;
    const it = this.current();
    const p = it && partOf(b, it.part);
    if (!it || !p) return;
    const now = this.ctx!.currentTime;
    const step = stepTime(b);
    const steps = stepsOf(p);
    if (step === it.step && steps === it.steps) return;
    const at = ((now - it.start) / it.step) % steps;
    it.start = now - at * step;
    it.step = step;
    it.steps = steps;
  }

  private start(i: Item, buffer: AudioBuffer) {
    const ctx = this.ctx!;
    const when = Math.max(ctx.currentTime + 0.01, i.start);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    src.connect(gain).connect(this.out!);
    const into = when - i.start;
    if (into > 0.001) {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + FADE);
    }
    if (into < buffer.duration) src.start(when, into);
    if (i.sound) this.end(i);
    i.sound = { src, gain, of: buffer };
  }

  private tick() {
    const b = this.beat;
    const plays = this.plays;
    const ctx = this.ctx;
    if (!b || !plays || !ctx) return;
    const now = ctx.currentTime;
    const good = (n: string) => this.made.get(n)?.of === this.madeFrom(b, n);
    for (;;) {
      const last = this.items.at(-1);
      let slot = -1;
      let part: string | undefined;
      if ("part" in plays) part = plays.part;
      else part = b.song[(slot = last ? last.slot + 1 : plays.song)];
      const start = last ? last.start + last.steps * last.step : now + 0.03 - this.from * stepTime(b);
      if (last && start > now + AHEAD) break;
      if (part == null) {
        // The end of the song: let it ring, then stop.
        if (start < now) this.stop();
        break;
      }
      const p = partOf(b, part);
      if (!p) return this.stop();
      // Nothing begins before there's a sound for it. Once going, the old one will do.
      const buffer = this.made.get(part)?.buffer;
      if (!buffer || (!last && !good(part))) break;
      const late = last && start < now - 0.05;
      const item: Item = { part, slot, start: late ? now + 0.03 : start, step: stepTime(b), steps: stepsOf(p), sound: null };
      this.items.push(item);
      this.start(item, buffer);
    }
    // A newer sound for what's being heard goes in where the old one is.
    for (const i of this.items) {
      const m = this.made.get(i.part);
      if (m && i.sound && i.sound.of !== m.buffer && now < i.start + i.steps * i.step) this.start(i, m.buffer);
    }
    // What has rung out.
    this.items = this.items.filter((i) => i === this.items.at(-1) || now < i.start + i.steps * i.step + 3);
    void this.make();
  }

  private current(): Item | null {
    const now = this.ctx?.currentTime ?? 0;
    return this.items.filter((i) => i.start <= now).at(-1) ?? null;
  }
  now(): Where | null {
    const i = this.current();
    if (!i || !this.ctx) return null;
    return { part: i.part, slot: i.slot, step: Math.min(i.steps - 0.001, (this.ctx.currentTime - i.start) / i.step) };
  }
  get playing() {
    return !!this.plays;
  }

  /** One sound by itself, to hear what you picked. */
  async hit(beat: Beat, track: string, pitch: number | null) {
    const ctx = this.context();
    const { sound } = await this.ask({ do: "hit", beat, track, pitch });
    if (!sound || !this.ctx) return;
    const buffer = ctx.createBuffer(2, sound.l.length, this.rate);
    buffer.copyToChannel(sound.l as Float32Array<ArrayBuffer>, 0);
    buffer.copyToChannel(sound.r as Float32Array<ArrayBuffer>, 1);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.out!);
    src.start();
  }

  /** The whole song as a file, or one part of it to loop. */
  async wav(beat: Beat, only: string[], share: (n: number) => void) {
    return (await this.ask({ do: "wav", beat, only }, share)).bytes!;
  }

  /** Down while you talk, so the microphone hears you and not the drums. */
  duck(on: boolean) {
    this.quiet = on ? 0.12 : 1;
    if (this.ctx) this.out!.gain.setTargetAtTime(this.quiet, this.ctx.currentTime, 0.08);
  }

  close() {
    this.halt();
    this.worker.terminate();
    void this.ctx?.close();
    this.ctx = null;
  }
}

/** Seconds from the start of the song to a place in it. */
export const songAt = (b: Beat, slot: number) => b.song.slice(0, slot).reduce((t, n) => t + (partOf(b, n) ? partTime(b, partOf(b, n)!) : 0), 0);
