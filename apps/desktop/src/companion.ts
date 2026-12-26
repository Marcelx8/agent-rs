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
import { api, on as onEvent, type ScreenAsk } from "./api";
import { captions } from "./caption";
import { ASK_MS, getPill, onPill, openMic, prepareQuick, run, setPttHandler, showPill, taskRunning, waitingAnswer, type Mic } from "./commands";
import { afterPart, type Part } from "./checklist";
import { whyStopped, type Why } from "./correction";
import type { Phase } from "./orb/field";
import { changeSettings, getState } from "./state";
import * as voice from "./voice";
import { needModel } from "./voiceModels";
import { meant, stopWords, wakeLoose, wakeSplit, words } from "./wake";
import { APP } from "./name";

/** What the orb shows. */
export interface OrbState {
  phase: Phase;
  /** 0-1, how loud you are, or the voice while it answers. */
  level: number;
  /** A line by the orb: what was heard, or what's being said. */
  caption: string;
  /** "wake" or "open". */
  mode: string;
  wakeWord: string;
  /** The app's light or dark theme. */
  theme: string;
  /** The app's colour theme. */
  palette: string;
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
const caption = captions(push);
let failed = "";
/** Stretches of speech that began while it was awake, still being typed out.
 *  They count as said while awake, however long Whisper takes. */
let owed = 0;
/** The stretch of speech before this one, for joining a short one with the next. */
let lastClip: { seq: number; secs: number; acted: boolean } | null = null;
/** Stretches are handled one at a time, in the order they were said. */
let chain: Promise<void> = Promise.resolve();
/** Whether the orb has said the mic is too loud (once per run). */
let toldClipping = false;
/** The yes card for a screen action that's up in the main window, if any. */
let screenAsk = 0;
/** Until when the orb shows that screen actions were stopped. */
let stoppedUntil = 0;
const STOPPED_MS = 6000;
const STOPPED: Partial<Record<Why, string>> = {
  voice: `Stopped. Go on in ${APP} picks the task up again.`,
  limit: 'Stopped at its limit with parts left. Say "carry on with the list" to go on.',
};
/** The running screen task's checklist, as last shown. */
let parts: Part[] = [];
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
  const wakeWord = v?.wakeWord?.trim() || "Hey Claude";
  // What it heard when you taught it the wake words, if they're still these.
  const taught = v && v.wakeHeardFor.trim().toLowerCase() === wakeWord.toLowerCase() ? v.wakeHeard : [];
  return { mode: v?.companionListen ?? "wake", wakeWord, taught };
}

/** Recent stretches of speech that didn't wake it, for the hint below. */
let misses: number[] = [];
let hinted = false;
/** Misses within this long, with no wake between them, suggest the wake
 *  words aren't being heard in this voice. */
const MISS_WINDOW_MS = 2 * 60_000;
const MISSES_FOR_HINT = 3;

/** Count a stretch that had words but didn't wake it; after a few, say how to fix it. */
function missedWake(text: string) {
  if (hinted || words(text).length > 6) return;
  const now = Date.now();
  misses = misses.filter((t) => now - t < MISS_WINDOW_MS);
  misses.push(now);
  if (misses.length < MISSES_FOR_HINT) return;
  hinted = true;
  const s = settings();
  clog(`hinted: ${misses.length} misses in two minutes`);
  say(
    s.taught.length
      ? `I keep missing "${s.wakeWord}". Teach it again in Settings, or pick another wake phrase there.`
      : `I keep missing "${s.wakeWord}". Teach it your voice in Settings, or pick another wake phrase there.`,
    12000,
  );
}

/** What it says once a place is kept. */
export const KEPT = "I'll start here from now on.";

/** Start the orb where it is now, from the next time on. */
export async function keepSpot() {
  const companionSpot = await api.companionKeep();
  const s = getState().settings;
  if (!s) return;
  void changeSettings({ voice: { ...s.voice, companionSpot } });
  say(KEPT, 4000);
}

/** One line in companion.log, so a run on Windows shows where things stop. */
export function clog(text: string) {
  void api.companionReport("main", text).catch(() => {});
}

function say(text: string, ms = 6000) {
  caption.say(text, ms);
}

function phase(): OrbState["phase"] {
  if (failed) return "error";
  if (!mic) return paused ? "paused" : "starting";
  const p = voice.getPlayer();
  if (p.phase === "playing") return "speaking";
  if (screenAsk) return "asking";
  if (Date.now() < stoppedUntil) return "stopped";
  if (working > 0 || p.phase === "loading" || getPill().phase === "thinking") return "thinking";
  if (speech) return "hearing";
  // Its own question, or a session that waits for your OK while nothing else goes on.
  if (waitingAnswer()) return "asking";
  if (Date.now() < awakeUntil || settings().mode === "open") return "awake";
  return needsYou() ? "asking" : "listening";
}

/** A running screen task waits while you speak to it: from the wake words,
 *  until you've been heard or the awake time runs out. */
let holding = false;
function holdTask() {
  if (!taskRunning()) return;
  holding = true;
  void api.screenHold(true).catch(() => {});
}
function letTaskGoOn() {
  if (!holding) return;
  holding = false;
  void api.screenHold(false).catch(() => {});
}

/** Whether a session is waiting for you to allow something. */
function needsYou(): boolean {
  const st = getState();
  return Object.values(st.live).some((l) => l.pending.length > 0 && st.tasks[l.taskId] && !st.tasks[l.taskId].archived);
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
  const words = p.phase === "playing" && p.line ? p.line : caption.now();
  const s = settings();
  const state: OrbState = { phase: phase(), level: p.phase === "playing" ? voice.loudness() : mic ? level : 0, caption: failed || words, mode: s.mode, wakeWord: s.wakeWord, theme: document.documentElement.dataset.theme ?? "dark", palette: document.documentElement.dataset.palette ?? "" };
  void emitTo("companion", "companion-state", state).catch(() => {});
}

/** Turn companion mode on: open the orb, minimise, start listening. */
export async function startCompanion() {
  if (on) return;
  on = true;
  paused = false;
  failed = "";
  screenAsk = stoppedUntil = 0;
  changed();
  unlisten.push(
    await listen<Heard>("heard", ({ payload }) => {
      if (payload.id !== listenId) return clog(`heard "${payload.text}" from an old mic (${payload.id}, now ${listenId}), dropped`);
      chain = chain.then(() => onHeard(payload)).catch((e) => clog(`hearing failed: ${e}`));
    }),
    await listen<{ id: number }>("wake-spotted", ({ payload }) => {
      if (payload.id !== listenId || !on || paused || settings().mode !== "wake") return;
      clog("the wake-word spotter heard the wake words: awake");
      if (voice.getPlayer().phase !== "idle") voice.stop();
      awakeUntil = Date.now() + AWAKE_MS;
      spottedAt = Date.now();
      misses = [];
      holdTask();
      say("I'm listening.", 3000);
    }),
    await listen<{ id: number }>("mic-clipping", ({ payload }) => {
      if (payload.id !== listenId || toldClipping) return;
      toldClipping = true;
      clog("told you the mic is too loud");
      say("Your mic is too loud and clipping, so I may mishear you. Turn its level down in Windows' sound settings.", 12000);
    }),
    await listen<{ id: number; error: string }>("heard-error", ({ payload }) => {
      clog(`typing out failed: ${payload.error}`);
      if (payload.id === listenId) say(payload.error);
    }),
    // The card itself is in the main window; the orb says that it's there.
    await onEvent<ScreenAsk>("screen-ask", (a) => {
      screenAsk = a.id;
      stoppedUntil = 0;
      say(`I need your yes in ${APP} before I go on.`, a.seconds * 1000);
    }),
    await onEvent<number>("screen-ask-done", (id) => {
      if (screenAsk !== id) return;
      screenAsk = 0;
      caption.clear();
      push();
    }),
    await onEvent<string | null>("screen-stopped", (why) => {
      screenAsk = 0;
      stoppedUntil = Date.now() + STOPPED_MS;
      say(STOPPED[whyStopped(why)] ?? "Stopped. I won't act on your screen until you message the main session.", STOPPED_MS);
    }),
    // Shown by the orb, not said aloud: while it speaks, "stop" is for its
    // voice, and here it has to stop the task.
    await onEvent<Part[]>("screen-plan-parts", (now) => {
      const line = afterPart(parts, now);
      parts = now;
      if (line) say(line, 8000);
    }),
    await onEvent("screen-going-on", () => {
      parts = [];
      stoppedUntil = 0;
    }),
    await listen("companion-ended", () => void stopCompanion()),
    await listen("companion-pause", () => void (paused ? resumeMic() : pauseMic())),
    await listen("companion-keep", () => void keepSpot().catch((e) => say(String(e)))),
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
  // A theme change reaches the orb at once, even while the mic is off and nothing else sends.
  const looks = new MutationObserver(push);
  looks.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
  unlisten.push(() => looks.disconnect());
  // The push-to-talk key wakes the companion instead of listening on its own.
  setPttHandler(() => {
    voice.stop();
    awakeUntil = Date.now() + AWAKE_MS;
    misses = [];
    holdTask();
    say("I'm listening.", 3000);
  });
  try {
    await api.companionShow(getState().settings?.voice.companionSpot ?? null);
  } catch (e) {
    showPill({ phase: "error", text: String(e) }, 8000);
    await stopCompanion();
    return;
  }
  warmUp();
  await openTheMic();
}

/** Load the voice and get the quick session going while you're still
 *  getting ready to speak, so the first answer isn't slow. */
let keepWarm = 0;
function warmUp() {
  window.clearInterval(keepWarm);
  // The voice unloads after a quiet while; keep it loaded while the orb is up.
  keepWarm = window.setInterval(() => void api.voiceWarm("kokoro").catch(() => {}), 5 * 60_000);
  const t0 = Date.now();
  void api
    .voiceWarm("kokoro")
    .then(() => clog(`voice loaded (${Date.now() - t0} ms)`))
    .catch((e) => clog(`voice didn't load: ${e}`));
  void prepareQuick()
    .then((name) => name && clog(`${name} ready`))
    .catch((e) => clog(`quick questions didn't start: ${e}`));
}

/** Turn it off: the mic closes. The orb window closes itself first, or here. */
export async function stopCompanion() {
  if (!on) return;
  on = false;
  closeMic();
  setPttHandler(null);
  unlisten.splice(0).forEach((f) => f());
  window.clearInterval(awakeTick);
  window.clearInterval(keepWarm);
  changed();
  await api.companionHide().catch(() => {});
}

let awakeTick = 0;

async function openTheMic() {
  // Closed or paused while the orb was still opening: the mic stays shut.
  if (!on || paused) return;
  failed = "";
  push();
  let id: number;
  try {
    id = await api.listenStart(true);
  } catch (e) {
    const need = needModel(String(e));
    failed = need ? `${need.message} Open ${APP} to get it.` : String(e);
    clog(`listening didn't start: ${String(e)}`);
    push();
    return;
  }
  if (!on || paused) return void api.listenCancel().catch(() => {});
  listenId = id;
  owed = 0;
  misses = [];
  hinted = false;
  lastClip = null;
  toldClipping = false;
  clog(`mic opened (listening ${id}, ${settings().mode === "open" ? "open mic" : `wake words "${settings().wakeWord}"`})`);
  let opened: Mic;
  try {
    opened = await openMic(id, {
      handsFree: true,
      onLevel: (l) => {
        level = l;
        push();
      },
      onSpeech: (s) => {
        if (s !== speech) {
          speech = s;
          // Speech that starts while awake is owed an answer, even if Whisper
          // finishes after the awake time is up.
          if (s && Date.now() < awakeUntil) {
            owed++;
            holdTask();
          }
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
  // Closing or pausing while Windows was still opening the mic found nothing to stop.
  if (!on || paused || listenId !== id) {
    opened.stop();
    clog("the mic opened after it was closed: shut again");
    return;
  }
  mic = opened;
  // The awake ring fades on its own.
  window.clearInterval(awakeTick);
  awakeTick = window.setInterval(() => {
    if (holding && !speech && owed <= 0 && Date.now() >= awakeUntil) letTaskGoOn();
    push();
  }, 1000);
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
  letTaskGoOn();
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

/** One stretch of speech, typed out, as the listener sends it. */
interface Heard {
  id: number;
  text: string;
  /** Which stretch since listening began. */
  seq: number;
  /** How long it was, in seconds. */
  secs: number;
  /** Seconds of quiet since the stretch before it ended. */
  gap: number;
  /** The wake-word spotter heard the wake words in it. */
  spotted?: boolean;
}

/** A stretch this short, said on its own, is usually just the wake words. */
const SHORT_SECS = 1.2;
/** The longest breath between the wake words and the request. */
const JOIN_GAP = 1.5;

async function onHeard(p: Heard) {
  const s = settings();
  const prev = lastClip;
  const clip = { seq: p.seq, secs: p.secs, acted: false };
  lastClip = clip;
  let text = p.text;
  // "Hey Claude" ... "open WhatsApp": a short stretch that did nothing, and
  // this one right after it. Typed out again together, Whisper has the
  // context to hear the wake words.
  if (s.mode === "wake" && !p.spotted && prev && !prev.acted && prev.secs < SHORT_SECS && p.gap <= JOIN_GAP && !wakeSplit(text, s.wakeWord, s.taught).woke) {
    try {
      const joined = await api.listenJoin(p.id, prev.seq, p.seq);
      const found = wakeSplit(joined, s.wakeWord, s.taught).woke;
      clog(`joined with the short stretch before: "${joined}"${found ? ", wake words found" : ", still no wake words"}`);
      if (found) text = joined;
    } catch (e) {
      clog(`couldn't join it with the stretch before: ${e}`);
    }
  }
  clip.acted = hear(text, p.secs, !!p.spotted);
  // Nothing for the task in that, and no more owed: it goes on.
  if (!clip.acted && owed <= 0 && Date.now() >= awakeUntil) letTaskGoOn();
}

/** When the spotter last heard the wake words, so "I'm listening." isn't said twice. */
let spottedAt = 0;

/** Words a request starts with, so what comes before them in a clip the
 *  spotter woke on is taken as the wake words, however Whisper typed them. */
const LEADS = new Set(["open", "start", "launch", "close", "what", "whats", "how", "read", "stop", "pause", "switch", "go", "show", "play", "continue", "find", "search", "tell", "send", "run", "check"]);

/** The request in a clip the spotter heard the wake words in: what follows
 *  the misheard wake words ("Take load, open water" gives "open water"). */
export function afterWake(text: string, wakeWord: string): string {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const bare = (w: string) => w.toLowerCase().replace(/[^a-z]/g, "");
  for (let i = 0; i < Math.min(parts.length, 5); i++) {
    if (LEADS.has(bare(parts[i]))) return parts.slice(i).join(" ");
  }
  const n = Math.max(1, wakeWord.trim().split(/\s+/).length);
  return parts.length <= n + 1 ? "" : parts.slice(n).join(" ");
}

/** One stretch of speech, typed out. Answers whether it did anything (woke,
 *  stopped reading, or started a request), so a short one that didn't can
 *  be joined with the next. */
function hear(text: string, secs: number, spotted = false): boolean {
  const fromAwake = owed > 0;
  if (owed > 0) owed--;
  if (!on || paused) {
    clog(`heard "${text}" while ${paused ? "paused" : "off"}, ignored`);
    return false;
  }
  if (!text.trim()) return false;
  const s = settings();
  let { woke, rest } = s.mode === "wake" ? wakeSplit(text, s.wakeWord, s.taught) : { woke: false, rest: text };
  if (spotted && !woke && s.mode === "wake") {
    woke = true;
    rest = afterWake(text, s.wakeWord);
    clog(`the spotter heard the wake words in "${text}", so the request is "${rest}"`);
  }
  const reading = voice.getPlayer().phase !== "idle";
  // A short stretch on its own that only sounds like the wake words.
  if (!woke && !reading && s.mode === "wake" && secs < SHORT_SECS && wakeLoose(text, s.wakeWord, s.taught)) {
    clog(`heard "${text}" (${secs.toFixed(1)} s), sounds like the wake words: awake`);
    awakeUntil = Date.now() + AWAKE_MS;
    misses = [];
    holdTask();
    say("I'm listening.", 3000);
    return true;
  }
  clog(`heard "${text}"${woke ? `, wake words found, rest "${rest}"` : ""}${reading ? ", while reading" : ""}${fromAwake ? ", begun while awake" : ""}`);

  // While a reply is being read, only the wake words or a stop word count.
  if (reading) {
    // "Continue" after a pause carries on reading, with or without the wake words.
    const said = (woke ? rest : text).trim();
    if (voice.getPlayer().phase === "paused" && CONTINUE.test(said)) {
      clog("carrying on reading");
      void voice.resume();
      say("Carrying on.", 2000);
      return true;
    }
    const stop = stopWords(woke ? rest || "stop" : text);
    if (woke && !rest) {
      clog("wake words alone: stopped reading, listening");
      voice.stop();
      awakeUntil = Date.now() + AWAKE_MS;
      misses = [];
      say("I'm listening.", 3000);
      return true;
    }
    if (stop === "pause") {
      clog("paused reading");
      void voice.pause();
      say("Paused. Say continue to carry on.", 4000);
      return true;
    }
    if (stop === "stop") {
      clog("stopped reading");
      voice.stop();
      say("Stopped.", 2000);
      return true;
    }
    if (!woke) {
      clog("ignored: no wake words while reading (could be its own voice)");
      return false;
    }
    // The wake words with a request: stop reading and do it.
    voice.stop();
  }

  let request: string;
  if (s.mode === "open") {
    if (!meant(text)) {
      clog("ignored: doesn't sound like a request");
      return false;
    }
    request = text;
  } else if (woke) {
    if (!rest) {
      clog("wake words alone: awake");
      awakeUntil = Date.now() + AWAKE_MS;
      misses = [];
      holdTask();
      if (Date.now() - spottedAt > 4000) say("I'm listening.", 3000);
      return true;
    }
    request = rest;
  } else if (waitingAnswer()) {
    // An answer to "Open WhatsApp?" or "Open what?": "yes" counts here.
    request = text;
  } else if (fromAwake || Date.now() < awakeUntil) {
    if (!meant(text)) {
      clog("ignored: awake, but doesn't sound like a request");
      return false;
    }
    request = text;
  } else {
    clog(`ignored: no wake words ("${s.wakeWord}") and not awake`);
    missedWake(text);
    return false;
  }

  awakeUntil = 0;
  misses = [];
  // The backend lets the task go on once it has the words.
  holding = false;
  working++;
  say(`"${request}"`, 8000);
  push();
  // The request runs on its own, so the next thing said is heard meanwhile.
  void (async () => {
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
      // A short while to follow up without the wake words, or to answer
      // the question just asked.
      awakeUntil = Date.now() + (waitingAnswer() ? ASK_MS : AWAKE_MS);
      push();
    }
  })();
  return true;
}
