// Recording from the mic for Whisper: 16 kHz mono 16-bit WAV, made here so
// nothing but the finished recording leaves the page, and only to the backend.

import { APP } from "./name";

export interface Recording {
  /** Stop and get the WAV. */
  finish(): Promise<Uint8Array>;
  /** Stop and throw it away. */
  cancel(): void;
}

const RATE = 16000;
/** Whisper works on up to a few minutes; past this the recording stops itself. */
export const MAX_SECONDS = 180;

/** Start recording. `onLevel` gets a 0–1 loudness about 15 times a second. */
export async function record(onLevel: (level: number) => void, onLimit: () => void): Promise<Recording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError") throw new Error(`The mic is blocked for ${APP}. Allow it in your system's privacy settings, then try again.`);
    if (name === "NotFoundError") throw new Error("No mic was found.");
    throw new Error(`The mic couldn't start: ${String(e)}`);
  }
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  // ScriptProcessor is old but needs no extra script file, which the page's
  // security policy would otherwise have to allow.
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let samples = 0;
  let lastLevel = 0;
  let limited = false;
  proc.onaudioprocess = (ev) => {
    const data = ev.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    samples += data.length;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] * data[i];
    const now = performance.now();
    if (now - lastLevel > 66) {
      lastLevel = now;
      onLevel(Math.min(1, Math.sqrt(sum / (data.length / 4)) * 4));
    }
    if (!limited && samples / ctx.sampleRate > MAX_SECONDS) {
      limited = true;
      onLimit();
    }
  };
  src.connect(proc);
  // A processor only runs while connected to an output; it writes silence.
  proc.connect(ctx.destination);

  const close = () => {
    proc.onaudioprocess = null;
    src.disconnect();
    proc.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
  return {
    async finish() {
      const rate = ctx.sampleRate;
      close();
      const all = new Float32Array(samples);
      let o = 0;
      for (const c of chunks) {
        all.set(c, o);
        o += c.length;
      }
      return wav(downsample(all, rate, RATE), RATE);
    },
    cancel: close,
  };
}

/** Average down to the target rate (a simple low-pass as it goes). */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

/** 16-bit PCM WAV. */
export function wav(samples: Float32Array, rate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}
