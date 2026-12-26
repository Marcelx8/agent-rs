// Voice commands: hold the push-to-talk key, say something, let go.
//
// While the key is down the mic streams to the backend, which filters noise,
// keeps only real speech (the speech detector) and types it out as you go.
// When you let go, what you said is sorted on this computer first (stop,
// switch to a session, capture a window...) and only what isn't a command
// goes to Claude. Pressing the key always stops a reply being read aloud;
// work is only cancelled when you say "cancel".

import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { api, type AppOption, type Intent, type PlanStep, type Task } from "./api";
import { progress, type Part } from "./checklist";
import { afterWords } from "./correction";
import { aboutOpen, hearHere } from "./hear";
import { choices, homeOf, letter, spokenApproval, stageOf, waitingRuns } from "./methods";
import { openPage, PAGE_NAMES } from "./pages";
import { getState, openScreen, selectTask } from "./state";
import { parseReply } from "./session";
import * as voice from "./voice";
import { needModel } from "./voiceModels";
import { soundKey } from "./wake";
import { APP } from "./name";

// ---- Attaching a window to the message box (used by the "capture" command) ----

type AttachWindow = (taskId: string, windowId: number) => void;
const attachSubs = new Set<AttachWindow>();

/** The message box listens here for "capture <app>" pictures. */
export function onAttachWindow(cb: AttachWindow): () => void {
  attachSubs.add(cb);
  return () => attachSubs.delete(cb);
}

export function attachWindow(taskId: string, windowId: number) {
  attachSubs.forEach((cb) => cb(taskId, windowId));
}

// ---- The listening pill ----

export interface Pill {
  phase: "idle" | "listening" | "thinking" | "done" | "error";
  /** What was heard, or what happened. */
  text: string;
  /** 0-1, while listening. */
  level: number;
  /** Speech is being heard right now (the detector's view). */
  speech: boolean;
  /** The mic is open: what's said now is heard. */
  ready?: boolean;
  /** A model to download before this works. */
  need: string | null;
  /** Open this task when the pill is clicked. */
  open: string | null;
  /** Offer a way into Settings (the key couldn't be set). */
  settings?: boolean;
  /** The checklist of the screen task that's running. */
  parts?: Part[];
}

let pill: Pill = { phase: "idle", text: "", level: 0, speech: false, need: null, open: null };
const subs = new Set<() => void>();
const setPill = (p: Partial<Pill>) => {
  pill = { ...pill, ...p };
  subs.forEach((f) => f());
};
let hideTimer = 0;
function settle(p: Partial<Pill>, ms = 3500) {
  setPill({ parts: undefined, ...p });
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => setPill({ phase: "idle", text: "", need: null, open: null, settings: false }), ms);
}
export function dismissPill() {
  window.clearTimeout(hideTimer);
  setPill({ phase: "idle", text: "", need: null, open: null, settings: false });
}

/** Say what a running screen task is doing. Stays up until the task ends, and
 *  leaves the pill alone while it's listening. */
function taskPill(text: string, parts?: Part[]) {
  if (session || pill.phase === "listening") return;
  window.clearTimeout(hideTimer);
  setPill({ phase: "thinking", level: 0, speech: false, text, need: null, open: null, ...(parts && { parts }) });
}

/** The pill outside React (the companion shows its words by the orb). */
export const getPill = () => pill;
export function onPill(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

/** Show something in the pill for a while (the companion's errors use it too). */
export const showPill = settle;

export function usePill(): Pill {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => pill,
  );
}

// ---- Listening ----

interface Session {
  id: number;
  stop: () => void;
  /** Resolves once every piece sent so far has been taken. */
  feeding: () => Promise<unknown>;
  /** When the key went down, and how long the mic took to start, ms. */
  since: number;
  micMs: number;
}
/** The mic stays open this long after the key goes up: people let go on the
 *  last word. */
const TAIL_MS = 250;
let session: Session | null = null;
/** Bumped on each key press, so a slow start that was let go of cleans up. */
let press = 0;

/** The mic, streaming to the backend's listener `id`. */
export interface Mic {
  stop: () => void;
  /** Resolves once every piece sent so far has been taken. */
  feeding: () => Promise<unknown>;
}

/**
 * Open the mic and send it to listener `id` in small pieces, in order.
 * Throws a plain-words error when the mic can't start.
 */
export async function openMic(id: number, on: { onLevel: (level: number) => void; onSpeech: (speech: boolean) => void; handsFree?: boolean }): Promise<Mic> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // The browser engine's echo cancellation keeps a reply being read
      // aloud from being heard as you; its noise filter runs before ours.
      // Hands-free, its gain control is off: over a long open mic it turns
      // the level up in the quiet and the next word clips. The backend
      // evens out each stretch of speech instead.
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: !on.handsFree },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    throw new Error(name === "NotAllowedError" ? `The mic is blocked for ${APP}. Allow it in Windows' privacy settings.` : `The mic couldn't start: ${String(e)}`);
  }
  const ctx = new AudioContext();
  // Started from a key press in another app, not a click here: make sure it runs.
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  let feeding: Promise<unknown> = Promise.resolve();
  let last = 0;
  proc.onaudioprocess = (ev) => {
    const data = new Float32Array(ev.inputBuffer.getChannelData(0));
    // Pieces go in order, one after another.
    feeding = feeding.then(() =>
      api
        .listenFeed(id, data, ctx.sampleRate)
        .then(on.onSpeech)
        .catch(() => {}),
    );
    const now = performance.now();
    if (now - last > 66) {
      last = now;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] * data[i];
      on.onLevel(Math.min(1, Math.sqrt(sum / (data.length / 4)) * 4));
    }
  };
  src.connect(proc);
  proc.connect(ctx.destination);
  const stop = () => {
    proc.onaudioprocess = null;
    src.disconnect();
    proc.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
  return { stop, feeding: () => feeding };
}

/**
 * Listen for one thing said and type it out: from when you start speaking
 * to the pause after it, or `maxMs` at most. For teaching it your voice in
 * Settings. It takes the mic, so the companion has to be off meanwhile.
 */
export async function hearOnce(onLevel: (level: number) => void, maxMs = 6000): Promise<string> {
  const id = await api.listenStart();
  let mic: Mic;
  let spoke = false;
  let done: () => void = () => {};
  const ended = new Promise<void>((r) => (done = r));
  try {
    mic = await openMic(id, {
      onLevel,
      onSpeech: (speech) => {
        if (speech) spoke = true;
        // A pause after speaking: that's the take.
        else if (spoke) window.setTimeout(done, 400);
      },
    });
  } catch (e) {
    void api.listenCancel();
    throw e;
  }
  const timer = window.setTimeout(done, maxMs);
  await ended;
  window.clearTimeout(timer);
  mic.stop();
  await mic.feeding();
  onLevel(0);
  return (await api.listenFinish(id)).text.trim();
}

/** Pressing the key holds a running screen task back (the backend does that
 *  itself); when nothing was said after all, it carries on. */
const letTaskGoOn = () => void api.screenHold(false).catch(() => {});

async function startListening() {
  const mine = ++press;
  const since = performance.now();
  window.clearTimeout(hideTimer);
  // Barge-in: the key always stops a reply being read.
  voice.stop();
  setPill({ phase: "listening", text: "", level: 0, speech: false, ready: false, need: null, open: null, parts: undefined });
  let id: number;
  try {
    id = await api.listenStart();
  } catch (e) {
    letTaskGoOn();
    const need = needModel(String(e));
    settle({ phase: "error", text: need ? need.message : String(e), need: need?.id ?? null }, need ? 20000 : 5000);
    return;
  }
  let mic: Mic;
  try {
    mic = await openMic(id, {
      onLevel: (level) => setPill({ level }),
      onSpeech: (speech) => speech !== pill.speech && setPill({ speech }),
    });
  } catch (e) {
    void api.listenCancel();
    letTaskGoOn();
    settle({ phase: "error", text: e instanceof Error ? e.message : String(e) }, 6000);
    return;
  }
  const { stop, feeding } = mic;
  session = { id, stop, feeding, since, micMs: Math.round(performance.now() - since) };
  setPill({ ready: true });
  // Let go before the mic was ready: finish now.
  if (mine !== press) await stopListening();
}

async function stopListening() {
  const s = session;
  session = null;
  if (!s) {
    // The key went up before listening started; startListening finishes it.
    press++;
    return;
  }
  const heldMs = Math.round(performance.now() - s.since);
  setPill({ phase: "thinking", level: 0, speech: false, text: "" });
  await new Promise((r) => window.setTimeout(r, TAIL_MS));
  s.stop();
  try {
    await s.feeding();
    const { text, heard } = await api.listenFinish(s.id, heldMs, s.micMs);
    if (!heard || !text.trim()) {
      letTaskGoOn();
      settle({ phase: "done", text: "I didn't hear any speech." }, 2000);
      return;
    }
    setPill({ text });
    await run(text);
  } catch (e) {
    letTaskGoOn();
    settle({ phase: "error", text: String(e) }, 6000);
  }
}

// ---- Doing what was said ----

/**
 * Sort what was said and do it. `speak` reads the answer aloud whatever the
 * setting says (the companion always answers out loud).
 */
export async function run(text: string, opts: { speak?: boolean; companion?: boolean; log?: (line: string) => void } = {}) {
  // While a screen task runs, what's said is about that task first.
  const words = afterWords(await api.screenCorrect(text), text);
  if (words) {
    opts.log?.(`for the screen task: ${words.text}`);
    if (opts.companion && words.aloud) void voice.play(`task:${Date.now()}`, words.text);
    return taskPill(words.text);
  }
  const st = getState();
  const current = st.selected;
  // An answer to "Open WhatsApp?" or "Open what?".
  const ask = asked && Date.now() < asked.until ? asked : null;
  asked = null;
  if (ask) {
    const said = plain(text);
    if (ask.kind === "confirm" && YES.test(said)) {
      opts.log?.(`yes to opening ${ask.intent.name}`);
      if (ask.intent.heardAs) void api.rememberHeardApp(ask.intent.heardAs, ask.intent.name).catch(() => {});
      return act({ ...ask.intent, confirm: false }, text, current, "grammar", 1, "", opts.speak ?? false, opts);
    }
    if (ask.kind === "choose") {
      const pick = picked(said, ask.intent.options);
      if (pick) {
        opts.log?.(`picked ${pick.name} for "${ask.intent.heardAs}"`);
        void api.rememberHeardApp(ask.intent.heardAs, pick.name).catch(() => {});
        const open: Intent = { kind: "openApp", ...pick, heardAs: null, confirm: false };
        return act(open, text, current, "grammar", 1, "", opts.speak ?? false, opts);
      }
      if (!NO.test(said) && said.split(/\s+/).length <= 3) {
        // "Yes", or a word that names neither: ask again rather than send it on.
        opts.log?.(`"${said}" didn't pick one; asking again`);
        return act(ask.intent, text, current, "grammar", 1, "", opts.speak ?? false, opts);
      }
    }
    if (NO.test(said)) {
      opts.log?.("no to the question");
      if (opts.companion) void voice.play(`ask:${Date.now()}`, "OK.");
      return settle({ phase: "done", text: "OK, I won't open anything." }, 2500);
    }
    if (ask.kind === "what" && !/^(open|launch|start)\b/.test(said)) text = `open ${text}`;
  }
  // What's open in front of you hears it first: "louder drums", "as thumbnails".
  let did: string | null;
  try {
    did = await hearHere(text, !opts.companion || document.hasFocus());
  } catch (e) {
    return settle({ phase: "error", text: String(e) }, 5000);
  }
  if (did) {
    opts.log?.(`for what's open: ${did}`);
    if (opts.companion) void voice.play(`here:${Date.now()}`, did);
    return settle({ phase: "done", text: did }, 2500);
  }
  const r = await api.routeCommand(text, current, opts.companion ?? false);
  opts.log?.(`router: ${r.intent.kind} (${r.tier}, ${r.confidence.toFixed(2)})`);
  const open = r.intent.kind === "prompt" ? aboutOpen(text) : null;
  if (open) return act({ kind: "prompt", text: open.text }, text, open.taskId, r.tier, r.confidence, "", opts.speak ?? false, opts);
  // In companion mode a plain question goes to the quick session (Haiku, kept
  // warm), not into whatever work session happens to be open.
  if (opts.companion && r.intent.kind === "prompt") r.intent = { kind: "quick", text: r.intent.text };
  const how = r.tier === "claude" ? "" : r.tier === "local" ? " (local model)" : "";
  await act(r.intent, text, current, r.tier, r.confidence, how, opts.speak ?? false, opts);
}

let tasks = 0;
/** Whether a screen task is running, so what's said may be a correction. */
export const taskRunning = () => tasks > 0;

/** A screen task in a few steps: the hands planner (Haiku) writes one step
 *  per line and each runs as it's written. The card asks once; `goOn` picks
 *  up a task the user paused, with no second card. */
export async function runPlan(goal: string, opts: { companion?: boolean; log?: (line: string) => void } = {}, goOn = false) {
  tasks++;
  taskPill(`Working on "${goal}"…`);
  // A longer job is a list of parts, ticked off as they're done.
  let parts: Part[] = [];
  const offs = [
    listen<PlanStep>("screen-plan-step", ({ payload: p }) => {
      opts.log?.(`planner ${p.n}: ${p.line} -> ${p.said}`);
      taskPill(parts.length ? progress(parts, p.line) : `Step ${p.n}: ${p.line}`, parts);
    }),
    listen<Part[]>("screen-plan-parts", ({ payload }) => {
      parts = payload;
      opts.log?.(`planner list: ${parts.map((p) => `${p.text} (${p.state})`).join(", ")}`);
      taskPill(progress(parts), parts);
    }),
  ];
  let r;
  try {
    r = await api.screenPlan(goal, goOn);
  } catch (e) {
    if (opts.companion) void voice.play(`plan:${Date.now()}`, String(e));
    return settle({ phase: "error", text: String(e) }, 6000);
  } finally {
    tasks--;
    offs.forEach((off) => void off.then((f) => f()));
  }
  if (opts.companion) void voice.play(`plan:${Date.now()}`, r.said);
  return settle({ phase: r.done ? "done" : "error", text: r.said }, 6000);
}

// ---- A question the orb asked and waits on ----

/** How long a question waits for its answer. */
export const ASK_MS = 10000;
type Ask =
  | { kind: "confirm"; intent: Extract<Intent, { kind: "openApp" }>; until: number }
  | { kind: "choose"; intent: Extract<Intent, { kind: "chooseApp" }>; until: number }
  | { kind: "what"; until: number };
let asked: Ask | null = null;
/** Whether "Open WhatsApp?" or "Open what?" is waiting for an answer. */
export const waitingAnswer = () => asked !== null && Date.now() < asked.until;
const YES = /^(yes|yeah|yep|yup|ya|ja|sure|please|ok|okay|go ahead|do it|open it|correct|right|that's right|thats right|that one)\b/;
const NO = /^(no|nope|nah|nee|don't|dont|do not|cancel|never mind|nevermind|forget it|stop)\b/;
/** Lower case, no punctuation, no wake words. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/^\s*(hey|ok|okay)?\s*(claude|code|cod)?\s+/, "")
    .trim();

const ORDINALS = [/\b(first|1st)\b/, /\b(second|2nd)\b/, /\b(third|3rd)\b/];

/** Which app an answer to "Weather or WhatsApp?" names: by its name, the
 *  start of it or how it sounds, or "the first one". Null if it's not clear. */
export function picked(said: string, options: AppOption[]): AppOption | null {
  const words = said.split(/\s+/).filter(Boolean);
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hits = options.filter((o) => {
    const name = squash(o.name);
    const first = o.name.toLowerCase().split(/\s+/)[0];
    if (squash(said).includes(name)) return true;
    return words.some((w) => {
      const sq = squash(w);
      if (sq.length >= 3 && name.startsWith(sq)) return true;
      const a = soundKey(w);
      return a.length >= 2 && a === soundKey(first);
    });
  });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return null;
  const n = ORDINALS.findIndex((re) => re.test(said));
  return n >= 0 && n < options.length ? options[n] : null;
}

/** Read a session's reply aloud, and say so out loud when it stops for your
 *  OK instead (the companion has no screen to show it on). */
function followAloud(task: { id: string; name: string }, opts: { companion?: boolean; log?: (line: string) => void }) {
  void voice.follow(task.id).then((how) => {
    opts.log?.(`reading ${task.name}: ${how}`);
    if (how === "waiting") {
      const text = `It needs your OK in ${task.name}.`;
      settle({ phase: "done", text, open: task.id }, 12000);
      if (opts.companion) void voice.play(`needs-ok:${task.id}:${Date.now()}`, text);
    } else if (how === "nothing" && opts.companion) {
      const l = getState().live[task.id];
      const text = l?.state === "error" ? `${task.name} stopped: ${l.error ?? "an error"}.` : `No answer came from ${task.name}.`;
      settle({ phase: "done", text, open: task.id }, 8000);
    }
  });
}

async function act(intent: Intent, heard: string, current: string | null, tier: string, confidence: number, how: string, speak: boolean, opts: { companion?: boolean; log?: (line: string) => void } = {}) {
  switch (intent.kind) {
    case "stopVoice":
      voice.stop();
      return settle({ phase: "done", text: `Stopped reading${how}.` }, 1500);
    case "pauseVoice":
      await voice.pause();
      return settle({ phase: "done", text: `Paused${how}.` }, 1500);
    case "resumeVoice":
      await voice.resume();
      return settle({ phase: "done", text: `Carrying on${how}.` }, 1500);
    case "repeat": {
      const last = current ? lastReply(current) : null;
      if (!last) return settle({ phase: "done", text: "There's no reply here to read again." });
      void voice.play(last.key, last.body);
      return settle({ phase: "done", text: "Reading it again." }, 1500);
    }
    case "cancelTask":
      // Only an explicit "cancel", from the fixed phrasings, stops work.
      if (tier !== "grammar" || confidence < 0.85) return settle({ phase: "done", text: `Heard "${heard}", but I'm not sure enough to cancel anything.` });
      await api.interrupt(intent.taskId);
      return settle({ phase: "done", text: `Stopped ${intent.name}.` });
    case "switchTo":
      await selectTask(intent.taskId);
      return settle({ phase: "done", text: `Opened ${intent.name}${how}.` }, 1800);
    case "newSession": {
      const t = await newSession(intent.name);
      if (!t) return settle({ phase: "error", text: "Start one session from the + button first, so I know which folder to use." }, 6000);
      await selectTask(t.id);
      return settle({ phase: "done", text: `Started ${t.name}.` }, 1800);
    }
    case "capture": {
      const target = current ?? (await api.openMainSession()).id;
      if (target !== current) await selectTask(target);
      attachWindow(target, intent.windowId);
      return settle({ phase: "done", text: `Capturing ${intent.app || intent.title}${how}. It's in the message box to check before you send.` }, 4000);
    }
    case "look": {
      let look;
      try {
        look = await api.screenLook();
      } catch (e) {
        return settle({ phase: "error", text: String(e) }, 6000);
      }
      // The panel lives in the main window; the companion answers out loud.
      if (!opts.companion) openScreen(look);
      const name = look.app || look.title || "That window";
      const focus = look.controls.find((c) => c.focused);
      const count = `${look.controls.length} ${look.controls.length === 1 ? "control" : "controls"}`;
      const text = focus ? `${name}: ${count}. ${focus.name || focus.role} has the focus.` : `${name}: ${count}.`;
      if (opts.companion) void voice.play(`look:${Date.now()}`, text);
      return settle({ phase: "done", text }, 5000);
    }
    case "instant": {
      // One key or one switch, done straight away. The result is there to
      // see or hear, so only a problem is said out loud.
      try {
        return settle({ phase: "done", text: await api.screenInstant(intent.what) }, 1200);
      } catch (e) {
        if (opts.companion) void voice.play(`instant:${Date.now()}`, String(e));
        return settle({ phase: "error", text: String(e) }, 5000);
      }
    }
    case "replay": {
      // Remembered screen steps: run here, no model call. The card in the
      // main window still asks once.
      setPill({ phase: "thinking", level: 0, speech: false, text: `Running "${intent.said}"…` });
      let r;
      try {
        r = await api.screenReplay(intent.said);
      } catch (e) {
        if (opts.companion) void voice.play(`replay:${Date.now()}`, String(e));
        return settle({ phase: "error", text: String(e) }, 6000);
      }
      if (opts.companion) void voice.play(`replay:${Date.now()}`, r.said);
      return settle({ phase: r.done ? "done" : "error", text: r.said }, 6000);
    }
    case "plan":
      return runPlan(intent.text, opts);
    case "openPage":
      if (!openPage(intent.page)) return settle({ phase: "error", text: "Open a session first." }, 3000);
      return settle({ phase: "done", text: `Opened ${PAGE_NAMES[intent.page]}.` }, 1800);
    case "approveStage": {
      const st = getState();
      const what = spokenApproval(waitingRuns(st.runs), intent.pick, (current && st.tasks[current]?.run) || null);
      if ("say" in what) return settle({ phase: "done", text: what.say }, 5000);
      const { path } = choices(what.run, what.step);
      await api.runApprove(what.run.id, what.step, { pick: what.pick });
      const on = path ? ` It takes the path "${path}".` : "";
      return settle({ phase: "done", text: (what.pick === null ? `Approved ${stageOf(what.run, what.step).name}.` : `Going on with ${letter(what.pick)}.`) + on });
    }
    case "goOn":
      // The list that stopped part way: their yes to it still stands.
      return runPlan(intent.goal, opts, true);
    case "openApp": {
      if (intent.confirm) {
        // Only a guess: ask first, and open on a yes.
        asked = { kind: "confirm", intent, until: Date.now() + ASK_MS };
        const q = `Open ${intent.name}?`;
        if (opts.companion) void voice.play(`ask:${Date.now()}`, q);
        const heardAs = intent.heardAs ? ` I heard "${intent.heardAs}".` : "";
        return settle({ phase: "done", text: `${q}${heardAs} Say yes or no.` }, ASK_MS);
      }
      try {
        await api.openApp(intent.appId, intent.windowId, intent.name);
      } catch (e) {
        return settle({ phase: "error", text: `${intent.name} didn't open: ${String(e)}` }, 6000);
      }
      const text = intent.heardAs ? `Opening ${intent.name}. I heard "${intent.heardAs}".` : `Opening ${intent.name}.`;
      if (opts.companion) void voice.play(`open:${Date.now()}`, `Opening ${intent.name}.`);
      return settle({ phase: "done", text }, 4000);
    }
    case "quick": {
      let t: Task;
      try {
        t = await quickSession();
      } catch (e) {
        return settle({ phase: "error", text: String(e) }, 6000);
      }
      await api.send(t.id, intent.text);
      if (speak || getState().settings?.voice.speakReplies) followAloud(t, opts);
      return settle({ phase: "done", text: `Asked in ${t.name}.`, open: t.id }, 6000);
    }
    case "prompt": {
      const target = current ?? (await api.openMainSession()).id;
      if (target !== current) await selectTask(target);
      const task = getState().tasks[target];
      if (task?.mode !== "chat") return settle({ phase: "done", text: `"${heard}" wasn't a command, and this session is a terminal, so nothing was sent.` }, 6000);
      await api.send(target, intent.text);
      if (speak || getState().settings?.voice.speakReplies) followAloud(task, opts);
      const to = target !== getState().selected ? ` to ${task.name}` : "";
      return settle({ phase: "done", text: `Sent${to}: "${heard}"` }, 3000);
    }
    case "chooseApp": {
      // Could be either: ask which, and open none until told.
      asked = { kind: "choose", intent, until: Date.now() + ASK_MS };
      const names = intent.options.map((o) => o.name);
      const q = `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}?`;
      if (opts.companion) void voice.play(`ask:${Date.now()}`, q);
      return settle({ phase: "done", text: `${q} I heard "${intent.heardAs}". Say the one you meant, or no.` }, ASK_MS);
    }
    case "openWhat":
      asked = { kind: "what", until: Date.now() + ASK_MS };
      if (opts.companion) void voice.play(`ask:${Date.now()}`, "Open what?");
      return settle({ phase: "done", text: "Open what? Say the app's name." }, ASK_MS);
    case "unclear":
      if (opts.companion) void voice.play(`unclear:${Date.now()}`, intent.reason);
      return settle({ phase: "done", text: intent.reason }, 4000);
  }
}

function lastReply(taskId: string): { key: string; body: string } | null {
  const log = getState().logs[taskId] ?? [];
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (e.kind !== "assistant" || e.parent) continue;
    const text = ((e.message?.content ?? []) as { type: string; text?: string }[])
      .filter((b) => b.type === "text" && b.text)
      .map((b) => b.text)
      .join("\n\n");
    const { body } = parseReply(text);
    if (body) return { key: `${taskId}:${e.ts}`, body };
  }
  return null;
}

/** Where a new session goes: the folder and setup of the newest one. */
function template(): Task | null {
  const st = getState();
  return (
    Object.values(st.tasks)
      .filter((t) => !t.archived && t.role !== "main" && t.mode === "chat")
      .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
  );
}

async function newSession(name: string | null): Promise<Task | null> {
  const st = getState();
  const like = template();
  if (!like || !st.settings) return null;
  const agent = st.settings.localOnly ? "local" : "claude";
  return api.createTask({
    name: name ?? "",
    cwd: homeOf(like, st.runs),
    agent,
    mode: "chat",
    backend: like.backend,
    model: st.settings.agents[agent]?.defaultModel ?? null,
    level: st.settings.defaultLevel,
  });
}

const QUICK_NAME = "Quick questions";

/** The one session for quick questions, on the quick model (Haiku), in its
 *  own empty folder with no tools. Kept warm. */
async function quickSession(): Promise<Task> {
  const model = getState().settings?.voice.quickModel || "haiku";
  const t = await api.openQuickSession(model);
  if (t.model !== model) await api.setModel(t.id, model).catch(() => {});
  return t;
}

/** Set up the quick session (moving an old one out of a project folder) and
 *  warm it, so the companion's first question is answered fast. */
export async function prepareQuick(): Promise<string | null> {
  if (getState().settings?.localOnly) return null;
  const t = await quickSession();
  void api.warmSession(t.id).catch(() => {});
  return t.name;
}

/** Warm the quick session so its first answer doesn't wait for Claude Code to start. */
export function warmQuick() {
  const t = Object.values(getState().tasks).find((t) => !t.archived && (t.role === "quick" || t.name === QUICK_NAME));
  if (t?.role === "quick") void api.warmSession(t.id).catch(() => {});
  // The hands planner too, when it's on (it checks the settings itself).
  void api.screenPlanWarm().catch(() => {});
}

// ---- The hotkey ----

let started = false;
/** While companion mode is on, the key wakes it instead of starting its own listening. */
let pttHandler: (() => void) | null = null;
export function setPttHandler(f: (() => void) | null) {
  pttHandler = f;
}
/** The key is down: Windows repeats the press while it's held. */
let held = false;

/** Listen for the push-to-talk key. Called once at start. */
export function startVoiceCommands() {
  if (started) return;
  started = true;
  void listen<{ down: boolean }>("ptt", ({ payload }) => {
    if (!getState().settings?.voice.commands) return;
    if (pttHandler) {
      if (payload.down) pttHandler();
      return;
    }
    if (payload.down) {
      if (held) return;
      held = true;
      void startListening();
    } else if (held) {
      held = false;
      void stopListening();
    }
  });
  // Set the key now the page is listening, so a key another app holds shows up here.
  if (getState().settings?.voice.commands) {
    api.setVoiceHotkey().catch((e) => settle({ phase: "error", text: String(e), settings: true }, 20000));
  }
  // The quick session starts warm, ready for the first quick question.
  setTimeout(warmQuick, 4000);
}
