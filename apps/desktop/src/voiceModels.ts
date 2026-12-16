// The built-in voice models: Kokoro and Whisper, run inside the app once
// they're downloaded. This keeps track of downloads in progress, so every
// place that offers one (settings, a reply's speaker, the mic) shows the same
// progress.

import { useSyncExternalStore } from "react";
import { api, on, type VoiceDownload } from "./api";

export interface Progress {
  phase: VoiceDownload["phase"];
  done: number;
  total: number;
  error: string | null;
}

let state: Record<string, Progress> = {};
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

let listening = false;
function listenOnce() {
  if (listening) return;
  listening = true;
  void on<VoiceDownload>("voice-download", (d) => {
    const before = state[d.id];
    state = {
      ...state,
      [d.id]: {
        phase: d.phase,
        done: d.done ?? before?.done ?? 0,
        total: d.total ?? before?.total ?? 0,
        error: d.error ?? null,
      },
    };
    emit();
  });
}

export function useDownloads(): Record<string, Progress> {
  listenOnce();
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
  );
}

export function download(id: string) {
  listenOnce();
  state = { ...state, [id]: { phase: "downloading", done: 0, total: state[id]?.total ?? 0, error: null } };
  emit();
  api.voiceDownload(id).catch((e) => {
    state = { ...state, [id]: { phase: "error", done: 0, total: 0, error: String(e) } };
    emit();
  });
}

/** Delete a downloaded model, and forget that it was downloaded. */
export async function remove(id: string) {
  await api.voiceRemove(id);
  const { [id]: _gone, ...rest } = state;
  state = rest;
  emit();
}

export function cancel(id: string) {
  void api.voiceCancelDownload(id);
}

/** True while a download for `id` is under way. */
export function busy(p: Progress | undefined): boolean {
  return p?.phase === "downloading" || p?.phase === "unpacking";
}

/** The backend says "need-model:<id>:<message>" when a model isn't downloaded yet. */
export function needModel(error: string | null | undefined): { id: string; message: string } | null {
  const m = /need-model:([\w.-]+):(.*)$/s.exec(error ?? "");
  return m ? { id: m[1], message: m[2].trim() } : null;
}

export function mb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}
