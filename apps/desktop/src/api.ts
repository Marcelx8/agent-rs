import type { Kind } from "./studio";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Heard } from "./correction";
import type { OrbSpot } from "./orbSpot";

export type Mode = "chat" | "terminal";
export type Agent = "claude" | "codex" | "gemini" | "local";
export const AGENTS: Agent[] = ["claude", "codex", "gemini", "local"];
/** Agents that are a CLI you install and sign in to. */
export const CLI_AGENTS: Agent[] = ["claude", "codex", "gemini"];
export type Level = "draft" | "ask" | "act_then_report" | "autonomous";
export type Gate = "none" | "review_after" | "approve_before" | "always_human";
export type Risk = "read" | "reversible" | "external" | "irreversible";
export type Backend = { kind: "native" } | { kind: "wsl"; distro?: string | null };

export interface Task {
  id: string;
  name: string;
  cwd: string;
  agent: Agent;
  mode: Mode;
  backend: Backend;
  model: string | null;
  level: Level;
  floor: Gate;
  sessionId: string | null;
  alwaysAllow: string[];
  started: boolean;
  archived: boolean;
  totalCostUsd: number;
  lastResult: string | null;
  createdAt: number;
  updatedAt: number;
  /** "main" for the main session. */
  role?: string | null;
  /** The main session that started it, if any. */
  parent?: string | null;
  /** Index into the session palette, 0 to 7. */
  color?: number | null;
  /** Unsent text in the message box. */
  draft?: string;
  /** The method run it does a stage of. */
  run?: string | null;
  /** It has no tools for changing files. */
  readsOnly?: boolean;
  /** The sessions this conversation was in before, oldest first. */
  earlier?: { session: string; at: number; tokens: number }[];
  /** Tokens it may reach before it carries on by itself again. */
  carryAfter?: number;
}

/** What a conversation takes along into a fresh session. */
export interface KeptNotes {
  /** Yours, kept until you change them. */
  yours: string;
  /** What it noted down last. */
  kept: string;
  at: number;
  /** Who wrote `kept`: "claude", "log" (made from the log) or "you". */
  by: string;
}

export type StageGate = "none" | "you" | "check";

/** One way on from a stage. */
export interface Way {
  name?: string;
  /** When to take it. With this on any way, one is taken; with it on none, all are, at the same time. */
  when?: string;
  /** The stage it leads to; null ends here. */
  to: string | null;
  /** Only in the editor: a path that still has to say when it's taken. */
  asks?: boolean;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type StageOff = "commands" | "web" | "helpers";

/** One step of a method: what a session is told, and what has to happen before the next. */
export interface Stage {
  id: string;
  name: string;
  why: string;
  brief: string;
  session: "fresh" | "previous";
  /** One session for each. Empty means one session. */
  angles: string[];
  gate: StageGate;
  backTo: string | null;
  rounds: number;
  readsOnly: boolean;
  newEachRound: boolean;
  /** Its sessions each work in their own copy of the project. */
  ownCopy?: boolean;
  model: string | null;
  effort?: Effort | null;
  /** How much it does without asking; the app's own setting when left out. */
  level?: Level | null;
  /** Tools it goes without. */
  off?: StageOff[];
  /** Commands it may run without asking, by how they start. */
  allow?: string[];
  /** Claude Code skills it should use. */
  skills?: string[];
  /** Where it leads; the next stage in the list when left out. */
  next?: Way[];
}

export type MethodSource = "builtin" | "mine" | "project";

/** A way of working, written down so sessions can be run through it. */
export interface Method {
  id: string;
  name: string;
  line: string;
  about: string;
  when: string;
  avoid: string;
  from: string;
  goodFor: string[];
  stages: Stage[];
  /** What a run may use before it stops and asks, in US cents. */
  limitCents?: number | null;
  source: MethodSource;
}

export interface RunCopy {
  task: string;
  state: "running" | "done" | "needs" | "failed";
  angle: string | null;
  output: string;
  /** What it used, in millionths of a dollar: Claude Code's own estimate. */
  spent?: number;
  tree?: RunTree;
}

/** A session's own copy of the project. */
export interface RunTree {
  dir: string;
  /** Its changes are in the project. */
  brought?: boolean;
  /** Why they aren't. */
  trouble?: string;
  /** Files the project changed in the same places. */
  clash?: string[];
  /** Its session is joining the two. */
  sorting?: boolean;
  /** Taken off the disk. */
  gone?: boolean;
}

export type RunWhy = "gate" | "needs" | "failed" | "rounds" | "unclear" | "closed" | "path" | "cost";

export interface RunStep {
  /** Index into the method's stages. */
  stage: number;
  round: number;
  copies: RunCopy[];
  passed: boolean | null;
  picked: number | null;
  note: string | null;
  at: number;
  /** Working, or waiting for you. Several steps can be open at once. */
  open?: boolean;
  /** Why this one waits for you. */
  why?: RunWhy | null;
  /** The steps it came from. */
  from?: number[];
  /** The stages it led to, or would lead to while it's open. */
  took?: number[];
  /** The path taken, where there was a choice, and why. */
  way?: string | null;
  because?: string | null;
  skipped?: boolean;
}

/** A method at work on one idea. */
export interface Run {
  id: string;
  name: string;
  idea: string;
  folder: string;
  method: Method;
  state: "running" | "waiting" | "done" | "stopped";
  why: RunWhy | null;
  steps: RunStep[];
  /** What it used so far, in millionths of a dollar. */
  spent?: number;
  limitCents?: number | null;
  main: string | null;
  created: number;
  updated: number;
}

export interface Ask {
  taskId: string;
  requestId: string;
  toolName: string;
  input: Record<string, unknown>;
  toolUseId: string | null;
  title: string | null;
  description: string | null;
  risk: Risk;
  verdict: "ask" | "ask_every_time" | "allow" | "allow_and_flag";
}

export type LiveState = "idle" | "starting" | "running" | "waiting" | "stopped" | "error";

export interface Live {
  taskId: string;
  state: LiveState;
  pending: Ask[];
  error: string | null;
  authError?: boolean;
  /** What it is doing right now, in a few words ("Running npm test"). */
  activity?: string | null;
  /** When it entered its current state (ms since the epoch). */
  since?: number;
  /** When it started what `activity` describes (ms since the epoch). */
  stepSince?: number;
  /** It's writing its notes, to carry on in a fresh session. */
  noting?: boolean;
}

export interface ProgramPaths {
  nativeProgram?: string | null;
  wslCommand?: string | null;
}

export interface AgentConfig extends ProgramPaths {
  defaultModel?: string | null;
}

export type AuthState = "missing" | "signed_out" | "signed_in" | "rejected" | "unknown";

export interface LoginCheck {
  ok: boolean;
  at: number;
  message: string | null;
}

export interface AgentStatus {
  agent: Agent;
  state: AuthState;
  version: string | null;
  account: string | null;
  source?: string | null;
  checked?: LoginCheck | null;
  detail: string | null;
}

export interface SlashCommand {
  name: string;
  description: string;
  argumentHint?: string | null;
}

export interface ClaudeLoginInfo {
  check: LoginCheck | null;
  checking: boolean;
  tokenVars: string[];
  loginOnly: boolean;
}

export interface ModelOption {
  id: string;
  label: string;
  hint?: string | null;
}

export interface Learned {
  text: string;
  /** When it was kept or last confirmed, ms. */
  at: number;
}

export interface Settings {
  agents: Record<Agent, AgentConfig>;
  defaultAgent: Agent;
  defaultBackend: Backend;
  defaultLevel: Level;
  theme: "system" | "dark" | "light";
  /** Which colours, in dark and in light: a value from themes.ts. */
  palette: string;
  useLoginOnly: boolean;
  checkLoginOnStart: boolean;
  localUrl: string;
  localOnly: boolean;
  sendWithEnter: boolean;
  replyStyle: "brief" | "balanced" | "detailed";
  reactInsteadOfRepeating: boolean;
  pushback: boolean;
  studioAuto: boolean;
  studioSkills: boolean;
  /** Point out loops, work that could be a skill and better tools. */
  notices: boolean;
  /** Carry on in a fresh session when a conversation gets long. */
  carry: "auto" | "ask" | "off";
  /** How long, in thousands of tokens a step. */
  carryAt: number;
  /** Where ComfyUI answers, on this computer. */
  comfyUrl: string;
  /** The folder ComfyUI is in. Empty: only talk to it. */
  comfyFolder: string;
  learned: Learned[];
  voice: VoiceSettings;
  images: ImageSettings;
  /** Let the main session read the screen (read only). */
  screenReading: boolean;
  /** Let the main session press, scroll and type too. */
  screenActions: boolean;
  /** Keep finished screen steps the user named, to run again by voice. */
  screenRoutines: boolean;
  /** Spoken screen tasks go to the hands planner (Haiku, one step per line). */
  screenPlanner: boolean;
  /** Which screen actions show a card first. */
  screenAsk: "every" | "risky";
}

export interface ImageSettings {
  /** Longest side a picture is sent at, px. */
  maxSide: number;
  /** Read a picture's text on this computer and send it along. */
  readText: boolean;
  /** Send only the text when the picture is mostly text. */
  textWhenEnough: boolean;
  /** Numbered marks on a captured window's controls. */
  marks: boolean;
}

export interface VoicePart {
  id: string;
  weight: number;
}

export interface VoiceSettings {
  /** "builtin" runs Kokoro and Whisper inside the app; "servers" uses your own. */
  engine: "builtin" | "servers";
  kokoroUrl: string;
  voices: VoicePart[];
  speed: number;
  pauseMs: number;
  autoRead: boolean;
  whisperUrl: string;
  whisperLanguage: string;
  /** The speech model: "base" (default), "best", "small", "distil-small"
   *  or "turbo" (the graphics-card model, in builds that have it). */
  whisperSize: string;
  /** Voice commands with a push-to-talk key held anywhere. */
  commands: boolean;
  hotkey: string;
  denoise: boolean;
  vadThreshold: number;
  minSpeechMs: number;
  speakReplies: boolean;
  quickModel: string;
  /** Companion mode: "wake" (only after the wake words) or "open" (everything said). */
  companionListen: "wake" | "open";
  wakeWord: string;
  /** What Whisper typed for the wake words in the user's voice, lower case. */
  wakeHeard: string[];
  /** The wake words `wakeHeard` was taught for. */
  wakeHeardFor: string;
  /** Where the companion's orb starts. */
  companionSpot: OrbSpot;
}

export interface ServerState {
  running: boolean;
  url: string;
  error: string | null;
}

export interface ModelState {
  id: string;
  title: string;
  bytes: number;
  installed: boolean;
  downloading: boolean;
  loaded: boolean;
  inUse: boolean;
  /** Installed, but a newer download is available. */
  outdated: boolean;
  /** Why it needs a download, or that a better one is waiting. */
  note: string | null;
  /** This build can download it. */
  available: boolean;
}

export interface VoiceStatus {
  engine: "builtin" | "servers";
  kokoro: ServerState;
  voices: string[];
  whisper: ServerState;
  models: ModelState[];
  /** Where the models are kept, the same for every build. */
  folder: string;
  /** Whether this build has Whisper turbo (the graphics-card model). */
  turboBuilt: boolean;
  /** Why turbo won't run here, if it won't. */
  turboNote: string | null;
}

export interface VoiceDownload {
  id: string;
  phase: "downloading" | "unpacking" | "ready" | "cancelled" | "error";
  done?: number;
  total?: number;
  error?: string;
}

export interface Sentence {
  text: string;
  stop: boolean;
}

export interface LocalInfo {
  running: boolean;
  loading: boolean;
  models: string[];
  url: string;
  error: string | null;
}

export interface Reach {
  name: string;
  host: string;
  ok: boolean;
  ms: number | null;
  error: string | null;
}

export interface Connections {
  online: boolean;
  hosts: Reach[];
  proxy: string | null;
  local: LocalInfo;
  toolsServer: string | null;
  checkedAt: number;
}

/** One line of a task's log, as written by the Rust side. */
/** A message that holds the words looked for, cut down to the part around them. */
export interface Said {
  task: string;
  ts: number;
  /** Said by you (or for you), not by the agent. */
  you: boolean;
  text: string;
}
export type LogEntry = { kind: string; ts: number } & Record<string, any>;

/** An image pasted into the message box: the full image for Claude, a small preview for the log. */
export type PastedImage = { mediaType: string; data: string; thumb: string };

/** What a spoken command means, worked out on this computer. */
/** One of the apps "Weather or WhatsApp?" offers. */
export type AppOption = { name: string; appId: string | null; windowId: number | null };

/** The files a design system is read from. */
export interface DesignFiles {
  name: string;
  files: { path: string; text: string }[];
  /** Folders in it that are an app or a package of their own. */
  places: string[];
  /** True when there was too much to read all of it. */
  cut: boolean;
}
/** A design system the user kept in the app. */
export interface KeptDesign {
  id: string;
  name: string;
  from: string;
  saved: number;
  colors: string[];
}

/** Something you keep asking for, that could be a skill. */
export interface Habit {
  id: string;
  /** The session it was noticed in. */
  task: string;
  at: number;
  days: number;
  /** Newest first. */
  asks: { task: string; session: string; at: number; text: string }[];
}

export interface Skill {
  /** Its folder, and what you type after the slash. */
  name: string;
  /** When Claude should use it. */
  about: string;
  body: string;
  /** Made in this app, so it can be changed and removed here. */
  ours: boolean;
  /** From a method, which is where it's changed. */
  method: boolean;
  /** Written by the main session and not saved yet. */
  draft: boolean;
  path: string;
}

/** The app's own pages that a spoken command can open. */
export type AppPage = "methods" | "skills" | "runs" | "learn" | "studio" | "creations" | "changes" | "site" | "design";

export type Intent =
  | { kind: "stopVoice" }
  | { kind: "pauseVoice" }
  | { kind: "resumeVoice" }
  | { kind: "repeat" }
  | { kind: "cancelTask"; taskId: string; name: string }
  | { kind: "newSession"; name: string | null }
  | { kind: "switchTo"; taskId: string; name: string }
  | { kind: "capture"; windowId: number; title: string; app: string }
  | { kind: "openApp"; name: string; appId: string | null; windowId: number | null; heardAs: string | null; confirm: boolean }
  | { kind: "chooseApp"; heardAs: string; options: AppOption[] }
  | { kind: "openWhat" }
  | { kind: "look" }
  | { kind: "instant"; what: string }
  | { kind: "replay"; said: string }
  | { kind: "plan"; text: string }
  | { kind: "goOn"; goal: string }
  | { kind: "openPage"; page: AppPage }
  | { kind: "approveStage"; pick: number | null }
  | { kind: "quick"; text: string }
  | { kind: "prompt"; text: string }
  | { kind: "unclear"; reason: string };
export type Routed = { intent: Intent; tier: "grammar" | "match" | "local" | "claude"; confidence: number };

/** A window that can be captured (Windows). */
export type WindowInfo = { id: number; title: string; app: string };

/** One control in a screen look. */
export type ScreenControl = {
  n: number;
  role: string;
  name: string;
  state: string | null;
  value: string | null;
  /** A list row's own fields, shown on the row's line. */
  fields: { name: string; value: string }[];
  password: boolean;
  focused: boolean;
  rect: { x: number; y: number; w: number; h: number };
};

/** A window read through Windows' accessibility tree (read only). */
export type ScreenLook = {
  state: string;
  windowId: number;
  title: string;
  app: string;
  controls: ScreenControl[];
  text: string[];
  /** Controls in parts scrolled out of view, as lines (no numbers). */
  offscreen: string[];
  seen: number;
  capped: boolean;
  within: number | null;
  ms: number;
  list: string;
  tokens: number;
};

/** One action on a control from a screen look. */
export type ScreenAct = {
  action: "focus" | "press" | "toggle" | "expand" | "collapse" | "select" | "scroll" | "set" | "type" | "key";
  /** "12", "o3", or null for the window (scroll, or key into what has focus). */
  target: string | null;
  /** The look's state id, e.g. "s4". */
  state: string;
  direction: "up" | "down" | "left" | "right" | null;
  dryRun: boolean;
  /** For set and type: the exact text ("\n" presses Enter when typed). */
  text?: string | null;
  /** For key: e.g. "enter" or "ctrl+s". */
  keys?: string | null;
  /** The control by name instead of number (later steps of a chain). */
  name?: string | null;
  role?: string | null;
  /** A chain, asked about once. */
  steps?: ScreenAct[];
  /** The user's words, to run a finished chain again by voice. */
  remember?: string | null;
};

/** Screen steps kept to run again when their words are said. */
export type RoutineStep = { action: string; role?: string; name?: string; direction?: string; keys?: string; to?: "on" | "off" };
export type Routine = { said: string; app: string; steps: RoutineStep[]; made: number; runs: number };

/** What an action did, with the window after it. */
export type ScreenActResult = {
  done: boolean;
  said: string;
  /** A risky press from the panel: the question to confirm first. */
  confirm: string | null;
  before: string;
  changes: string[] | null;
  look: ScreenLook | null;
};

/** How a planner task went. */
export type PlanRun = { done: boolean; said: string; steps: string[] };

/** One planner step as it runs. */
export type PlanStep = { n: number; line: string; said: string };

/** The main session wants to click: the user says yes or no. */
/** `text`: the exact text to set or type, shown whole under the question. */
/** `steps`: a chain's steps in order. `routine`: the words of remembered steps being run. */
export type ScreenAsk = {
  id: number;
  question: string;
  text: string | null;
  steps: string[] | null;
  routine: string | null;
  /** The voice planner's task, in the user's words, when it asks. */
  planner: string | null;
  /** The planner's first question, before it starts on the task. */
  start: boolean;
  risky: boolean;
  seconds: number;
  /** A click by position: the place, ringed, as a PNG in base64. */
  picture: string | null;
};

/** Text read from a picture on this computer. */
export type PictureText = { body: string; source: "ocr" | "window"; coverage: number; words: number };

/** A captured window: the picture (PNG), its text and its controls. */
export type WindowCapture = {
  mediaType: string;
  data: string;
  title: string;
  app: string;
  text: PictureText | null;
  marks: { n: number; role: string; name: string; rect: { x: number; y: number; w: number; h: number } }[];
};

export type Decision = "allow" | "always" | "deny" | "deny_and_stop";

/** A file the Studio can open. A picked one has no session, and its path is its place in the picked list. */
export interface Creation {
  taskId: string | null;
  path: string;
  name: string;
  kind: Kind;
  size: number;
  modified: number;
}
export interface Opened extends Creation {
  url: string;
  full: string;
}
/** A page packed to work without the internet, and what it may still ask the web for. */
export interface Packed {
  file: Creation;
  got: number;
  left: string[];
}

// ComfyUI

export interface ModelNeed {
  file: string;
  folder: string;
  size: number;
  url: string;
}
export interface ComfyInfo {
  running: boolean;
  url: string;
  error: string | null;
  version: string;
  /** As it says it itself: "2.7.1+cu118". */
  pytorch: string;
  gpu: string;
  /** Bytes on the graphics card, and how many are free. */
  memory: number;
  memoryFree: number;
  /** Held by other programs, not by ComfyUI. */
  memoryOthers: number;
  recipes: { id: string; name: string; what: string; ready: boolean; need: ModelNeed[]; update: boolean }[];
  /** From its own folders while it's off, when Settings says where it is. */
  models: Record<string, string[]>;
  home: ComfyHome | null;
}
/** The ComfyUI folder from Settings. */
export interface ComfyHome {
  folder: string;
  problem: string | null;
  /** The same folder, on a drive that has another letter now. */
  moved: string | null;
  canStart: boolean;
  /** Started from here: still going, or gone again. */
  started: boolean;
  ended: boolean;
}
export interface FlowField {
  name: string;
  kind: "int" | "float" | "text" | "bool" | "choice" | "picture" | "link";
  value: unknown;
  options?: unknown[];
  min: number | null;
  max: number | null;
  step: number | null;
  multiline: boolean;
}
export interface FlowNodeLook {
  id: string;
  class: string;
  title: string;
  /** From an add-on, so its code isn't ComfyUI's own. */
  addOn: boolean;
  /** Runs online and costs credits. */
  paid: boolean;
  output: boolean;
  fields: FlowField[];
}
export interface FlowProblem {
  node: string;
  input: string | null;
  text: string;
  need: ModelNeed | null;
}
export interface FlowLook {
  running: boolean;
  error: string | null;
  knobs: { name: string; at: [string, string][] }[];
  loras: { node: string; name: string; strength: number }[];
  takesLora: boolean;
  loraFiles: string[];
  nodes: FlowNodeLook[];
  problems: FlowProblem[];
}
/** One run of a workflow. Sent as "comfy-run" each time it moves on. */
export interface FlowRun {
  id: string;
  taskId: string | null;
  path: string;
  state: "waiting" | "running" | "done" | "failed" | "stopped";
  text: string;
  /** 0 to 1. */
  done: number;
  node: string | null;
  made: { path: string; name: string }[];
  started: number;
  /** When it got the graphics card and when it let go, 0 while it hasn't. */
  began: number;
  ended: number;
  /** The graphics card holding itself back, which the time alone hides. */
  slow: string | null;
}
/** What a model file is for, read from the file itself. */
export interface FileLook {
  family: string | null;
  /** Why it can't be used, for a damaged or half downloaded one. */
  broken: string | null;
}
/** Whether a workflow's model and LoRAs belong together. */
export interface Fit {
  model: string | null;
  models: Record<string, FileLook>;
  loras: Record<string, FileLook>;
  problems: string[];
  doubts: string[];
}
export interface Changed {
  path: string;
  from: string | null;
  what: "added" | "changed" | "deleted" | "moved" | "new" | "conflict";
  added: number;
  removed: number;
  binary: boolean;
}
export interface Changes {
  git: boolean;
  branch: string;
  base: string | null;
  files: Changed[];
  commits: string[];
}
/** Things you keep together: games, apps, whatever you call them. One thing can be in several. */
export interface Collection {
  name: string;
  items: { taskId: string | null; path: string; name: string; kind: Kind; size: number; modified: number; from: string | null; gone: boolean }[];
}
/** A web server running on this computer. */
export interface LocalSite {
  port: number;
  url: string;
  title: string;
  /** It asks not to be shown inside another page. */
  refuses: boolean;
}

export const api = {
  appInfo: () => invoke<{ build: string; dataDir: string; os: string; recovered?: string[] }>("app_info"),
  listTasks: () => invoke<Task[]>("list_tasks"),
  voiceStatus: () => invoke<VoiceStatus>("voice_status"),
  ttsPrepare: (text: string) => invoke<Sentence[]>("tts_prepare", { text }),
  /** One sentence as WAV audio. */
  ttsSpeak: (text: string, voice?: VoiceSettings) => invoke<ArrayBuffer>("tts_speak", { text, voice: voice ?? null }),
  /** A WAV recording, typed out. */
  sttTranscribe: (wav: Uint8Array) => invoke<string>("stt_transcribe", wav),
  /** Voice commands: start listening, feed sound (f32 little-endian), finish. */
  listenStart: (handsFree = false) => invoke<number>("listen_start", { handsFree }),
  listenFeed: (id: number, samples: Float32Array, rate: number) =>
    invoke<boolean>("listen_feed", new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), {
      headers: { "x-rate": String(rate), "x-listen": String(id) },
    }),
  /** `heldMs` and `micMs` (how long the key was down, and the mic took to start) only go in the log. */
  listenFinish: (id: number, heldMs?: number, micMs?: number) => invoke<{ text: string; heard: boolean }>("listen_finish", { id, heldMs, micMs }),
  listenCancel: () => invoke<void>("listen_cancel"),
  /** Hands-free: type out two stretches of speech together (a short one and the next). */
  listenJoin: (id: number, first: number, second: number) => invoke<string>("listen_join", { id, first, second }),
  /** Open a Start menu app, or bring an open window forward (Windows). */
  /** `name` is kept for a while so a name that could be two apps offers this one first. */
  openApp: (appId: string | null, windowId: number | null, name?: string) => invoke<void>("open_app", { appId, windowId, name: name ?? null }),
  setVoiceHotkey: () => invoke<void>("set_voice_hotkey"),
  /** Companion mode: the floating orb. */
  companionShow: (spot: OrbSpot | null) => invoke<void>("companion_show", { spot }),
  /** The settings' place for the orb; it moves there if it's another one. */
  companionPlace: (spot: OrbSpot) => invoke<void>("companion_place", { spot }),
  /** Where the orb is now becomes where it starts; the settings still have to save it. */
  companionKeep: () => invoke<OrbSpot>("companion_keep"),
  companionHide: () => invoke<void>("companion_hide"),
  companionDrag: () => invoke<void>("companion_drag"),
  companionReport: (kind: "ready" | "error" | "main", text: string) => invoke<void>("companion_report", { kind, text }),
  companionHits: (rects: { x: number; y: number; w: number; h: number }[]) => invoke<void>("companion_hits", { rects }),
  routeCommand: (text: string, current: string | null, companion = false) => invoke<Routed>("route_command", { text, current, companion }),
  rememberHeardApp: (heard: string, app: string) => invoke<void>("remember_heard_app", { heard, app }),
  forgetHeardApps: () => invoke<void>("forget_heard_apps"),
  heardApps: () => invoke<Record<string, string>>("heard_apps"),
  forgetHeardApp: (heard: string) => invoke<void>("forget_heard_app", { heard }),
  listWindows: () => invoke<WindowInfo[]>("list_windows"),
  /** Read a window's controls (read only). No window: the one behind agent-rs. */
  screenLook: (window: number | null = null, within: number | null = null) =>
    invoke<ScreenLook>("screen_look", { window, within }),
  screenAct: (act: ScreenAct, confirmed = false) => invoke<ScreenActResult>("screen_act", { act, confirmed }),
  screenAnswer: (id: number, yes: boolean) => invoke<void>("screen_answer", { id, yes }),
  /** Lift a pause; says what to pick up: the main session, or a voice task. */
  screenResume: () => invoke<{ main: boolean; plan: string | null }>("screen_resume"),
  screenRoutines: () => invoke<Routine[]>("screen_routines"),
  screenForgetRoutine: (said: string) => invoke<void>("screen_forget_routine", { said }),
  screenReplay: (said: string) => invoke<{ done: boolean; said: string }>("screen_replay", { said }),
  /** A spoken screen task for the hands planner: asks once, then runs its steps. */
  screenPlan: (goal: string, goOn = false) => invoke<PlanRun>("screen_plan", { goal, goOn }),
  /** Words said while a screen task may be running; "none" when no task took them. */
  screenCorrect: (text: string) => invoke<Heard>("screen_correct", { text }),
  /** Hold a running screen task back while the user speaks, or let it go on. */
  screenHold: (on: boolean) => invoke<void>("screen_hold", { on }),
  /** One key or one switch, straight away ("next tab"). Answers with a few words on what happened. */
  screenInstant: (what: string) => invoke<string>("screen_instant", { what }),
  /** Start the planner's session ahead of the first task. */
  screenPlanWarm: () => invoke<void>("screen_plan_warm"),
  captureWindow: (id: number, readText: boolean, marks: boolean) => invoke<WindowCapture>("capture_window", { id, readText, marks }),
  /** Windows' OCR on RGBA pixels; null where it isn't available. */
  readImageText: (rgba: Uint8Array, w: number, h: number) =>
    invoke<PictureText | null>("read_image_text", rgba, { headers: { "x-width": String(w), "x-height": String(h) } }),
  /** Fetch a built-in voice model; progress comes as `voice-download` events. */
  voiceDownload: (id: string) => invoke<void>("voice_download", { id }),
  voiceCancelDownload: (id: string) => invoke<void>("voice_cancel_download", { id }),
  voiceRemove: (id: string) => invoke<void>("voice_remove", { id }),
  /** Load Kokoro or Whisper ahead of use, so the first sentence comes quicker. */
  voiceWarm: (which: "kokoro" | "whisper") => invoke<void>("voice_warm", { which }),
  liveStates: () => invoke<Live[]>("live_states"),
  createTask: (task: {
    name: string;
    cwd: string;
    agent: Agent;
    mode: Mode;
    backend: Backend;
    model: string | null;
    level: Level;
  }) => invoke<Task>("create_task", { task }),
  setModel: (taskId: string, model: string | null) => invoke<void>("set_task_model", { taskId, model }),
  renameTask: (taskId: string, name: string) => invoke<void>("rename_task", { taskId, name }),
  setLevel: (taskId: string, level: Level) => invoke<void>("set_task_level", { taskId, level }),
  forgetAlwaysAllow: (taskId: string) => invoke<void>("forget_always_allow", { taskId }),
  archiveTask: (taskId: string, archived: boolean) => invoke<void>("archive_task", { taskId, archived }),
  deleteTask: (taskId: string) => invoke<void>("delete_task", { taskId }),
  /** What was said in your sessions that holds all these words, newest used session first. */
  searchSaid: (query: string) => invoke<Said[]>("search_said", { query }),
  history: (taskId: string) => invoke<LogEntry[]>("task_history", { taskId }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  probeAgent: (agent: Agent, backend: Backend, paths: ProgramPaths) =>
    invoke<AgentStatus>("probe_agent", { agent, backend, paths }),
  agentStatuses: (backend: Backend) => invoke<AgentStatus[]>("agent_statuses", { backend }),
  listModels: (agent: Agent, backend: Backend) => invoke<ModelOption[]>("list_models", { agent, backend }),
  signOut: (agent: Agent, backend: Backend) => invoke<void>("sign_out", { agent, backend }),
  loginOpen: (agent: Agent, backend: Backend, deviceCode: boolean, cols: number, rows: number) =>
    invoke<{ attached: boolean; replay: string; generation: number }>("login_open", { agent, backend, deviceCode, cols, rows }),
  wslAvailable: () => invoke<boolean>("wsl_available"),
  send: (taskId: string, text: string, images: PastedImage[] = []) => invoke<void>("send_message", { taskId, text, images }),
  perfMark: (label: string, detail?: string) => invoke<boolean>("perf_mark", { label, detail }).catch(() => false),
  /** Carry on in a fresh session with the kept notes and the latest messages. */
  carryOn: (taskId: string) => invoke<void>("carry_on", { taskId }),
  /** Return to the session before that. */
  goBack: (taskId: string) => invoke<void>("go_back", { taskId }),
  keptNotes: (taskId: string) => invoke<KeptNotes>("kept_notes", { taskId }),
  saveKeptNotes: (taskId: string, yours: string, kept: string) => invoke<KeptNotes>("save_kept_notes", { taskId, yours, kept }),
  react: (taskId: string, emoji: string, target: number) => invoke<void>("react_to_reply", { taskId, emoji, target }),
  respond: (taskId: string, requestId: string, decision: Decision, message?: string) =>
    invoke<void>("respond_permission", { taskId, requestId, decision, message: message ?? null, editedInput: null }),
  interrupt: (taskId: string) => invoke<void>("interrupt_task", { taskId }),
  stop: (taskId: string) => invoke<void>("stop_task", { taskId }),
  ptyOpen: (taskId: string, cols: number, rows: number) =>
    invoke<{ attached: boolean; replay: string }>("pty_open", { taskId, cols, rows }),
  ptyWrite: (taskId: string, data: string) => invoke<void>("pty_write", { taskId, data }),
  ptyResize: (taskId: string, cols: number, rows: number) => invoke<void>("pty_resize", { taskId, cols, rows }),
  ptyKill: (taskId: string) => invoke<void>("pty_kill", { taskId }),
  warmSession: (taskId: string) => invoke<void>("warm_session", { taskId }),
  newConversation: (taskId: string) => invoke<void>("new_conversation", { taskId }),
  checkClaudeLogin: () => invoke<LoginCheck>("check_claude_login"),
  claudeLoginInfo: () => invoke<ClaudeLoginInfo>("claude_login_info"),
  taskCommands: (taskId: string) => invoke<SlashCommand[]>("task_commands", { taskId }),
  openMainSession: () => invoke<Task>("open_main_session"),
  /** The companion's quick questions: its own empty folder, no tools, on `model`. */
  openQuickSession: (model: string) => invoke<Task>("open_quick_session", { model }),
  setColor: (taskId: string, color: number) => invoke<void>("set_task_color", { taskId, color }),
  methodsList: (folder?: string | null) => invoke<Method[]>("methods_list", { folder: folder || null }),
  /** `was` is the id it had before, when it's being changed. */
  methodSave: (method: Method, folder?: string | null, was?: string | null) => invoke<Method>("method_save", { method, folder: folder || null, was: was ?? null }),
  methodDelete: (id: string, source: MethodSource, folder?: string | null) => invoke<void>("method_delete", { id, source, folder: folder || null }),
  /** Writes it as a Claude skill and returns where. */
  methodExport: (method: Method, folder?: string | null) => invoke<string>("method_export", { method, folder: folder || null }),
  habitNow: () => invoke<Habit | null>("habit_now"),
  /** Answered either way: it isn't brought up again. */
  habitSettle: (id: string) => invoke<void>("habit_settle", { id }),
  habitsForget: () => invoke<void>("habits_forget"),
  /** The ones waiting for your look first. */
  skillsList: () => invoke<Skill[]>("skills_list"),
  /** `was` is the name it had: a draft's, or the skill's before a rename. */
  skillSave: (skill: Skill, was?: string | null) => invoke<Skill>("skill_save", { skill, was: was ?? null }),
  /** Says where a removed skill is kept. */
  skillRemove: (name: string, draft: boolean) => invoke<string>("skill_remove", { name, draft }),
  runsList: () => invoke<Run[]>("runs_list"),
  runStart: (method: Method, idea: string, folder: string, name?: string) => invoke<Run>("run_start", { method, idea, folder, name: name || null }),
  /** `step` is the place in the run's steps of the one that waits. */
  runApprove: (id: string, step: number, p: { pick?: number | null; path?: string | null; note?: string } = {}) =>
    invoke<void>("run_approve", { id, step, pick: p.pick ?? null, path: p.path ?? null, note: p.note || null }),
  runChange: (id: string, step: number, p: { pick?: number | null; note?: string } = {}) =>
    invoke<void>("run_change", { id, step, pick: p.pick ?? null, note: p.note || null }),
  /** Go on without a stage that waits. */
  runSkip: (id: string, step: number) => invoke<void>("run_skip", { id, step }),
  runRetry: (id: string, step: number | null = null) => invoke<void>("run_retry", { id, step }),
  /** null takes the cost limit away. */
  runLimit: (id: string, cents: number | null) => invoke<void>("run_limit", { id, cents }),
  runStop: (id: string) => invoke<void>("run_stop", { id }),
  /** Put a session's work into the project now. Says how many files changed. */
  runBring: (id: string, task: string) => invoke<number>("run_bring", { id, task }),
  runSortOut: (id: string, task: string) => invoke<void>("run_sort_out", { id, task }),
  runCopiesSize: (id: string) => invoke<number>("run_copies_size", { id }),
  runClearCopies: (id: string) => invoke<void>("run_clear_copies", { id }),
  runDelete: (id: string) => invoke<void>("run_delete", { id }),
  setDraft: (taskId: string, text: string) => invoke<void>("set_draft", { taskId, text }),
  previewUrl: (p: { taskId?: string; path?: string; html?: string }) =>
    invoke<string>("preview_url", { taskId: p.taskId ?? null, path: p.path ?? null, html: p.html ?? null }),
  readNotes: (taskId: string) => invoke<string | null>("read_notes", { taskId }),
  readTaskFile: (taskId: string, path: string) => invoke<string>("read_task_file", { taskId, path }),
  openPreview: (p: { taskId?: string; path?: string; html?: string }) =>
    invoke<void>("open_preview", { taskId: p.taskId ?? null, path: p.path ?? null, html: p.html ?? null }),
  studioOpen: (taskId: string | null, path: string) => invoke<Opened>("studio_open", { taskId, path }),
  studioDone: (url: string) => invoke<void>("studio_done", { url }),
  studioStat: (taskId: string | null, path: string) => invoke<[number, number]>("studio_stat", { taskId, path }),
  studioList: (taskId: string) => invoke<Creation[]>("studio_list", { taskId }),
  studioPick: () => invoke<Creation | null>("studio_pick"),
  /** Saves a beat, a scene or a workflow. `seen` is when it last changed as far as we know. */
  studioSave: (taskId: string | null, path: string, text: string, seen: number) => invoke<{ at: [number, number] }>("studio_save", { taskId, path, text, seen }),
  /** Puts a file made from this one beside it. */
  studioExport: (from: { taskId: string | null; path: string }, ending: "wav" | "mid" | "glb" | "png" | "json", bytes: Uint8Array<ArrayBuffer>) =>
    invoke<Creation>("studio_export", bytes, { headers: { "x-path": encodeURIComponent(from.path), "x-task": encodeURIComponent(from.taskId ?? ""), "x-ending": ending } }),
  /** One file with everything the page loads inside, beside it. */
  studioOffline: (taskId: string | null, path: string) => invoke<Packed>("studio_offline", { taskId, path }),
  comfyStatus: () => invoke<ComfyInfo>("comfy_status"),
  /** What a workflow takes, and what's missing before it can run. */
  comfyLook: (taskId: string | null, path: string, text: string) => invoke<FlowLook>("comfy_look", { taskId, path, text }),
  /** Null while Settings doesn't say where ComfyUI is. */
  comfyFit: (text: string) => invoke<Fit | null>("comfy_fit", { text }),
  comfyRun: (taskId: string | null, path: string, text: string) => invoke<FlowRun>("comfy_run", { taskId, path, text }),
  comfyStop: (id: string) => invoke<void>("comfy_stop", { id }),
  comfyRuns: (taskId: string | null, path: string) => invoke<FlowRun[]>("comfy_runs", { taskId, path }),
  /** The workflow with a LoRA more, or without the one at this node. */
  comfyLora: (text: string, to: { add?: string; remove?: string }) => invoke<string>("comfy_lora", { text, add: to.add ?? null, remove: to.remove ?? null }),
  /** A new workflow in the session's folder. Gives its path. */
  comfyNew: (taskId: string, recipe: string, w: { picture?: string; pasted?: { mediaType: string; data: string }; words?: string } = {}) =>
    invoke<string>("comfy_new", { taskId, recipe, picture: w.picture ?? null, pasted: w.pasted ?? null, words: w.words ?? null }),
  /** Copies a file beside the workflow. Gives its name there. */
  comfyBring: (taskId: string | null, path: string, from: string) => invoke<string>("comfy_bring", { taskId, path, from }),
  /** ComfyUI's own page, or a page a model comes from. */
  comfyOpen: (url?: string) => invoke<void>("comfy_open", { url: url ?? null }),
  comfyStart: () => invoke<void>("comfy_start"),
  /** Only the one started from here. */
  comfyQuit: () => invoke<void>("comfy_quit"),
  /** Where a model file of this kind goes, shown in Explorer with `open`. */
  comfyFolder: (kind: string, open: boolean) => invoke<string>("comfy_folder", { kind, open }),
  collections: () => invoke<Collection[]>("collections"),
  collectionPut: (taskId: string, path: string, name: string) => invoke<string>("collection_put", { taskId, path, name }),
  collectionTake: (name: string, taskId: string | null, path: string) => invoke<void>("collection_take", { name, taskId, path }),
  /** No `to` makes one, "" removes it, anything else is its new name. */
  collectionName: (name: string, to?: string) => invoke<void>("collection_name", { name, to: to ?? null }),
  studioOutside: (taskId: string | null, path: string, folder: boolean) => invoke<void>("studio_outside", { taskId, path, folder }),
  /** A picture of part of the app's own window (Windows). Sizes in CSS pixels. */
  studioShot: (x: number, y: number, w: number, h: number) => invoke<string>("studio_shot", { x, y, w, h, scale: window.devicePixelRatio }),
  designRead: (taskId: string, path?: string) => invoke<DesignFiles>("design_read", { taskId, path: path ?? null }),
  designPage: (url: string) => invoke<DesignFiles>("design_page", { url }),
  designFont: (taskId: string, sheet: string, what: string) => invoke<ArrayBuffer>("design_font", { taskId, sheet, what }),
  designKeep: (name: string, from: string, colors: string[], system: unknown) => invoke<KeptDesign>("design_keep", { name, from, colors, system }),
  designKept: () => invoke<KeptDesign[]>("design_kept"),
  designOpen: (id: string) => invoke<unknown>("design_open", { id }),
  designForget: (id: string) => invoke<void>("design_forget", { id }),
  /** Tells this folder's sessions to follow a design system, or none. */
  designFollow: (taskId: string, name: string | null, digest: string | null) => invoke<void>("design_follow", { taskId, name, digest }),
  designFollowing: (taskId: string) => invoke<string | null>("design_following", { taskId }),
  designExport: (name: string, text: string) => invoke<string | null>("design_export", { name, text }),
  /** What the Design tab shows, in words, for the main session. */
  designReport: (text: string) => invoke<void>("design_report", { text }),
  changesList: (taskId: string, wholeBranch: boolean) => invoke<Changes>("changes_list", { taskId, wholeBranch }),
  changesDiff: (taskId: string, path: string, from: string | null, wholeBranch: boolean) => invoke<string>("changes_diff", { taskId, path, from, wholeBranch }),
  sites: (also?: number) => invoke<LocalSite[]>("sites", { also: also ?? null }),
  localInfo: () => invoke<LocalInfo>("local_info"),
  connections: () => invoke<Connections>("connections"),
};

export function on<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (e) => handler(e.payload));
}

export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
