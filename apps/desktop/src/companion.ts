// Companion mode, the main window's half: the mic stays open while the app is
// minimised to a floating orb, and what you say is answered out loud.
//
// The main window keeps doing the work (listening, the command router, the
// voice), because echo cancellation works best when the mic and the voice are
// in one page. The orb window only shows the state this sends it, and tells
// this window when it's clicked.
//
// Interrupt rules, as for push-to-talk: speech while a reply is being read
// only stops or pauses the reading when it's the wake words or a stop word,
// so the voice's own echo can't become a command. Nothing heard cancels work
// unless it's an explicit "cancel", which the router decides.

import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { getPill, onPill, openMic, run, setPttHandler, showPill, type Mic } from "./commands";
import { getState } from "./state";
import * as voice from "./voice";
import { needModel } from "./voiceModels";
import { meant, stopWords, wakeSplit } from "./wake";

/** What the orb shows. */
export interface OrbState {
  phase: "starting" | "listening" | "awake" | "hearing" | "thinking" | "speaking" | "paused" | "error";
  /** 0-1, the mic's loudness. */
  level: number;
  /** A line by the orb: what was heard, or what's being said. */
  caption: string;
  /** "wake" or "open". */
  mode: string;
  wakeWord: string;
  /** The app's light or dark theme. */
  theme: string;
}

/** How long it stays awake after the wake words, or after answering. */
const AWAKE_MS = 8000;

let on = false;
let paused = false;
let mic: Mic | null = null;
let listenId = 0;
let awakeUntil = 0;
let working = 0;
let speech = false;
let level = 0;
let caption = "";
let captionUntil = 0;
let failed = "";
/** Stretches of speech that began while it was awake, still being typed out.
 *  They count as said while awake, however long Whisper takes. */
let owed = 0;
const unlisten: UnlistenFn[] = [];
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

export function useCompanionOn(): boolean {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => on,
  );
}

function settings() {
  const v = getState().settings?.voice;
  return { mode: v?.companionListen ?? "wake", wakeWord: v?.wakeWord?.trim() || "Hey Claude" };
}

/** One line in companion.log, so a run on Windows shows where things stop. */
export function clog(text: string) {
  void api.companionReport("main", text).catch(() => {});
}

function say(text: string, ms = 6000) {
  caption = text;
  captionUntil = Date.now() + ms;
  push();
}

function phase(): OrbState["phase"] {
  if (failed) return "error";
  if (!mic) return paused ? "paused" : "starting";
  const p = voice.getPlayer();
  if (p.phase === "playing") return "speaking";
  if (working > 0 || p.phase === "loading" || getPill().phase === "thinking") return "thinking";
  if (speech) return "hearing";
  if (Date.now() < awakeUntil || settings().mode === "open") return "awake";
  return "listening";
}

let lastPush = 0;
let pushTimer = 0;
/** Send the orb its state, ten times a second at most. */
function push() {
  if (!on) return;
  const now = performance.now();
  if (now - lastPush < 100) {
    if (!pushTimer) pushTimer = window.setTimeout(() => ((pushTimer = 0), push()), 100);
    return;
  }
  lastPush = now;
  const p = voice.getPlayer();
  const words = p.phase === "playing" && p.line ? p.line : Date.now() < captionUntil ? caption : "";
  const s = settings();
  const state: OrbState = { phase: phase(), level: mic ? level : 0, caption: failed || words, mode: s.mode, wakeWord: s.wakeWord, theme: document.documentElement.dataset.theme ?? "dark" };
  void emitTo("companion", "companion-state", state).catch(() => {});
}

/** Turn companion mode on: open the orb, minimise, start listening. */
export async function startCompanion() {
  if (on) return;
  on = true;
  paused = false;
  failed = "";
  changed();
  unlisten.push(
    await listen<{ id: number; text: string }>("heard", ({ payload }) => {
      if (payload.id !== listenId) return clog(`heard "${payload.text}" from an old mic (${payload.id}, now ${listenId}), dropped`);
      void hear(payload.text).catch((e) => clog(`hearing failed: ${e}`));
    }),
    await listen<{ id: number; error: string }>("heard-error", ({ payload }) => {
      clog(`typing out failed: ${payload.error}`);
      if (payload.id === listenId) say(payload.error);
    }),
    await listen("companion-ended", () => void stopCompanion()),
    await listen("companion-pause", () => void (paused ? resumeMic() : pauseMic())),
    await listen("companion-ready", () => ((lastPush = 0), push())),
    await listen<string>("companion-failed", ({ payload }) => {
      showPill({ phase: "error", text: `The companion didn't start: ${payload} Details are in companion.log in the app's log folder.` }, 12000);
    }),
  );
  let reading = false;
  let lastPhase = voice.getPlayer().phase;
  unlisten.push(
    onPill(push),
    voice.onPlayer(() => {
      const p = voice.getPlayer();
      if (p.phase !== lastPhase) {
        clog(`voice: ${lastPhase} -> ${p.phase}${p.error ? ` (${p.error.text})` : ""}`);
        lastPhase = p.phase;
      }
      // Once an answer has been read out, a follow-up needs no wake words for a moment.
      const now = voice.getPlayer().phase !== "idle";
      if (reading && !now) awakeUntil = Date.now() + AWAKE_MS;
      reading = now;
      push();
    }),
  );
  // The push-to-talk key wakes the companion instead of listening on its own.
  setPttHandler(() => {
    voice.stop();
    awakeUntil = Date.now() + AWAKE_MS;
    say("I'm listening.", 3000);
  });
  try {
    await api.companionShow();
  } catch (e) {
    showPill({ phase: "error", text: String(e) }, 8000);
    await stopCompanion();
    return;
  }
  await openTheMic();
}

/** Turn it off: the mic closes. The orb window closes itself first, or here. */
export async function stopCompanion() {
  if (!on) return;
  on = false;
  closeMic();
  setPttHandler(null);
  unlisten.splice(0).forEach((f) => f());
  window.clearInterval(awakeTick);
  changed();
  await api.companionHide().catch(() => {});
}

let awakeTick = 0;

async function openTheMic() {
  failed = "";
  push();
  let id: number;
  try {
    id = await api.listenStart(true);
  } catch (e) {
    const need = needModel(String(e));
    failed = need ? `${need.message} Open agent-rs to get it.` : String(e);
    clog(`listening didn't start: ${String(e)}`);
    push();
    return;
  }
  listenId = id;
  owed = 0;
  clog(`mic opened (listening ${id}, ${settings().mode === "open" ? "open mic" : `wake words "${settings().wakeWord}"`})`);
  try {
    mic = await openMic(id, {
      onLevel: (l) => {
        level = l;
        push();
      },
      onSpeech: (s) => {
        if (s !== speech) {
          speech = s;
          // Speech that starts while awake is owed an answer, even if Whisper
          // finishes after the awake time is up.
          if (s && Date.now() < awakeUntil) owed++;
          push();
        }
      },
    });
  } catch (e) {
    void api.listenCancel();
    failed = e instanceof Error ? e.message : String(e);
    clog(`mic didn't open: ${failed}`);
    push();
    return;
  }
  // The awake ring fades on its own.
  window.clearInterval(awakeTick);
  awakeTick = window.setInterval(push, 1000);
  const s = settings();
  say(s.mode === "open" ? "I'm listening." : `Say "${s.wakeWord}" when you need me.`, 5000);
}

function closeMic() {
  mic?.stop();
  mic = null;
  speech = false;
  level = 0;
  listenId = 0;
  window.clearInterval(awakeTick);
  void api.listenCancel().catch(() => {});
}

function pauseMic() {
  paused = true;
  closeMic();
  say("Paused. I'm not listening.", 4000);
}

async function resumeMic() {
  paused = false;
  await openTheMic();
}

const CONTINUE = /^(continue|resume|carry on|go on)\b/i;

/** One stretch of speech, typed out. */
async function hear(text: string) {
  const fromAwake = owed > 0;
  if (owed > 0) owed--;
  if (!on || paused) return clog(`heard "${text}" while ${paused ? "paused" : "off"}, ignored`);
  const s = settings();
  const { woke, rest } = s.mode === "wake" ? wakeSplit(text, s.wakeWord) : { woke: false, rest: text };
  const reading = voice.getPlayer().phase !== "idle";
  clog(`heard "${text}"${woke ? `, wake words found, rest "${rest}"` : ""}${reading ? ", while reading" : ""}${fromAwake ? ", begun while awake" : ""}`);

  // While a reply is being read, only the wake words or a stop word count.
  if (reading) {
    // "Continue" after a pause carries on reading, with or without the wake words.
    const said = (woke ? rest : text).trim();
    if (voice.getPlayer().phase === "paused" && CONTINUE.test(said)) {
      clog("carrying on reading");
      await voice.resume();
      say("Carrying on.", 2000);
      return;
    }
    const stop = stopWords(woke ? rest || "stop" : text);
    if (woke && !rest) {
      clog("wake words alone: stopped reading, listening");
      voice.stop();
      awakeUntil = Date.now() + AWAKE_MS;
      say("I'm listening.", 3000);
      return;
    }
    if (stop === "pause") {
      clog("paused reading");
      await voice.pause();
      say("Paused. Say continue to carry on.", 4000);
      return;
    }
    if (stop === "stop") {
      clog("stopped reading");
      voice.stop();
      say("Stopped.", 2000);
      return;
    }
    if (!woke) return clog("ignored: no wake words while reading (could be its own voice)");
    // The wake words with a request: stop reading and do it.
    voice.stop();
  }

  let request: string;
  if (s.mode === "open") {
    if (!meant(text)) return clog("ignored: doesn't sound like a request");
    request = text;
  } else if (woke) {
    if (!rest) {
      clog("wake words alone: awake");
      awakeUntil = Date.now() + AWAKE_MS;
      say("I'm listening.", 3000);
      return;
    }
    request = rest;
  } else if (fromAwake || Date.now() < awakeUntil) {
    if (!meant(text)) return clog("ignored: awake, but doesn't sound like a request");
    request = text;
  } else {
    return clog(`ignored: no wake words ("${s.wakeWord}") and not awake`);
  }

  awakeUntil = 0;
  working++;
  say(`"${request}"`, 8000);
  push();
  try {
    clog(`asking: "${request}"`);
    await run(request, { speak: true, companion: true, log: clog });
    const p = getPill();
    clog(`done: ${p.phase} "${p.text}"`);
    if (p.text && p.phase !== "thinking") say(p.text, 6000);
  } catch (e) {
    clog(`failed: ${e}`);
    say(String(e), 6000);
  } finally {
    working--;
    // A short while to follow up without the wake words.
    awakeUntil = Date.now() + AWAKE_MS;
    push();
  }
}
