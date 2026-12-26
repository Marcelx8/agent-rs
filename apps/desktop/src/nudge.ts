import type { Spoken } from "./spoken";

/** What the line above the message box offers now, so your voice can press it too. */
let now: Spoken | null = null;
export const setNudge = (s: Spoken | null) => void (now = s);
export const nudge = (): Spoken[] => (now ? [now] : []);
