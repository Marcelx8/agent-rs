// Works the sound out away from the screen, so nothing stutters while it does.
import type { Beat } from "./beat";
import { renderPart, renderSong, voice, Voices, wav, type Files, type Stereo } from "./synth";

export type Ask =
  | { do: "file"; path: string; sound: Stereo }
  | { do: "part"; id: number; beat: Beat; part: string; only: string[] }
  | { do: "wav"; id: number; beat: Beat; only: string[] }
  | { do: "hit"; id: number; beat: Beat; track: string; pitch: number | null };
export type Answer = { id: number; sound?: Stereo; bytes?: Uint8Array<ArrayBuffer>; share?: number; error?: string };

let voices: Voices | null = null;
const files: Files = {};
const say = (a: Answer, give: Transferable[] = []) => (self as unknown as Worker).postMessage(a, give);

self.onmessage = (e: MessageEvent<Ask & { rate: number }>) => {
  const m = e.data;
  if (m.do === "file") return void (files[m.path] = m.sound);
  try {
    if (voices?.rate !== m.rate) voices = new Voices(m.rate);
    const mix = { only: new Set("only" in m ? m.only : []), files };
    if (m.do === "wav") {
      const bytes = wav(renderSong(m.beat, voices, mix, (share) => say({ id: m.id, share })), m.rate);
      return say({ id: m.id, bytes }, [bytes.buffer]);
    }
    let sound: Stereo;
    if (m.do === "part") sound = renderPart(m.beat, m.beat.parts.find((p) => p.name === m.part)!, voices, mix);
    else {
      const t = m.beat.tracks.find((o) => o.name === m.track)!;
      const one = (t.file && files[t.file]) || voice(t.sound, m.pitch, 0.3, t.tone, t.tune, m.rate);
      const by = t.level ** 1.6 * 0.62;
      sound = { l: one.l.map((v) => v * by), r: one.r.map((v) => v * by) };
    }
    // Some sounds are the same on both sides, and a buffer is handed over once.
    if (sound.l === sound.r) sound = { l: sound.l, r: sound.l.slice() };
    say({ id: m.id, sound }, [sound.l.buffer, sound.r.buffer]);
  } catch (err) {
    say({ id: m.id, error: String(err) });
  }
};
