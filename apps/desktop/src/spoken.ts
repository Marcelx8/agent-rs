// The app's own actions, by voice. Each action in the Ctrl+K box can carry the
// names people use for it; a sentence has to be a verb and one of those names
// and nothing else, so a request for Claude is never taken for a button.
// Ending, archiving and deleting carry no names: they stay a click.

import { plain } from "./controls.ts";
import { APP } from "./name.ts";

export interface Spoken {
  label: string;
  /** What you'd call it: "session list", "sidebar". Lower case, no "the". */
  say?: string[];
  /** Whether it's open or on now. Without this it only opens. */
  on?: boolean;
  /** A whole sentence that presses it, for what isn't opened or closed: "build the loop". */
  does?: string[];
  /** What it says after that. */
  done?: string;
  /** Its sentences count whatever window is in front, and it leaves that window there. */
  anywhere?: boolean;
  run: () => void;
  /** Closes it, when `run` doesn't switch it both ways. */
  close?: () => void;
}

const ON = /^(?:open up|open|show me|show|bring up|pull up|go to|take me to|start|turn on|switch on)\s+/;
const OFF = /^(?:close|hide|turn off|switch off)\s+/;
const bare = (t: string) => t.replace(/^(the|my|your|a)\s+/, "");
/** The app was named, so this is for it whatever window is in front. */
const NAMED = new RegExp(`\\s+(?:in|on|of|for)\\s+(?:${APP.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "[ -]?")}|the app|this app)$`, "u");

/** What's asked of the app, and whether its name was said. */
export function toApp(text: string): { t: string; named: boolean } {
  const t = plain(text);
  return { t: t.replace(NAMED, ""), named: NAMED.test(t) };
}

export function hearAction(t: string, list: Spoken[]): { say: string; run?: () => void; anywhere?: boolean } | null {
  // `t` has lost its small words ("now", "please"), so the sentences lose them too.
  const whole = list.find((x) => x.does?.some((d) => plain(d) === t));
  if (whole) return { say: whole.done ?? `${whole.label}.`, run: whole.run, anywhere: whole.anywhere };
  const want = ON.test(t) ? true : OFF.test(t) ? false : null;
  if (want === null) return null;
  const name = bare(t.replace(want ? ON : OFF, "").replace(/\s+(on|off)$/, ""));
  const a = list.find((x) => x.say?.includes(name));
  if (!a) return null;
  // "Close the guide" when nothing of that name can close is for someone else.
  if (a.on === undefined) return want ? { say: `Opened the ${name}.`, run: a.run } : null;
  // "Open it" isn't about what's open already.
  if (want && /^(this|that|it)$/.test(name)) return null;
  if (a.on === want) return { say: `That's already ${want ? "open" : "closed"}.` };
  const the = /^(this|that|it)$/.test(name) ? name : `the ${name}`;
  return { say: `${want ? "Opened" : "Closed"} ${the}.`, run: want ? a.run : (a.close ?? a.run) };
}

/** "File this under games", "mark it as a game", "put this in the Trees collection". */
export function hearFiling(text: string, collections: string[]): string | null {
  const t = plain(text);
  const m = /^(file|mark|put|add|save|keep) (?:this|it|that)(?: one| file| beat| scene| page| picture| video| sound)? (?:under|as|in|into|to|with) (.+)$/.exec(t);
  if (!m) return null;
  const named = / (?:collection|topic)$/.test(m[2]);
  const said = bare(m[2].replace(/ (?:collection|topic)$/, "")).replace(/^an /, "");
  if (!said || said.split(" ").length > 4) return null;
  const known = collections.find((c) => [said, `${said}s`].includes(c.toLowerCase()));
  if (known) return known;
  // A new one only for words that can't mean a place in a file.
  if (!named && !/^(file|mark)$/.test(m[1])) return null;
  const name = m[1] === "mark" && !named && !said.endsWith("s") ? `${said}s` : said;
  return name[0].toUpperCase() + name.slice(1);
}

/** "Use the plan first method", "run tests first on the login page". */
export function hearMethod<T extends { name: string }>(t: string, methods: T[]): T | null {
  const m = /^(?:start|use|run|open|show me|show) (?:the )?(.+?)(?: method)?$/.exec(t);
  if (!m) return null;
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // A name of one word needs "method" said: "run review" is work for a session.
  return methods.find((x) => flat(x.name) === flat(m[1]) && (/ method$/.test(t) || flat(x.name).includes(" "))) ?? null;
}

/** "Switch to the light theme", "use the tide colors". */
export function hearTheme(t: string, palettes: readonly { value: string; label: string }[]): { say: string; theme?: string; palette?: string } | null {
  const m = /^(?:use|switch to|change to|turn on|go to|set) (?:the )?(.+?) (?:theme|colou?rs?)$/.exec(t);
  if (!m) return null;
  if (/^(dark|light|system)$/.test(m[1])) return { say: m[1] === "system" ? "It follows your computer now." : `The ${m[1]} theme is on.`, theme: m[1] };
  const p = palettes.find((x) => x.label.toLowerCase() === m[1]);
  return p ? { say: `${p.label} is on.`, palette: p.value } : null;
}

export const asksWhat = (t: string) =>
  /^(?:what (?:else )?can i (?:say|do by voice|tell you)(?: here)?|(?:show me |show |open )?(?:the |all )?(?:voice commands|voice help|things i can say))$/.test(t);

/** Whether words are about changing what's open: "make it sadder", "add a scarf". */
export const aboutThis = (t: string) =>
  /^(?:make|add|change|give|turn|put|remove|take|swap|replace|try|move|set|more|less|use|write|build|let|i want|i'd like)\b/.test(t) || /\b(?:this|it|here)\b/.test(t);
