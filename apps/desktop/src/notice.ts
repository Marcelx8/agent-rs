// What the app may point out about a message before you send it: that it needs
// a loop, or that there's a cheaper way. Plain rules over your own words, so
// it costs nothing, works offline and never sends anything anywhere.
//
// Being wrong is worse than being quiet, so a rule only speaks when the words
// leave little doubt, and each kind goes quiet when you keep closing it.
import type { Habit, Method } from "./api.ts";
import { emptyStage, shortIdea } from "./methods.ts";

export interface Loop {
  /** "until": something has to become true. "each": a long list, one by one. */
  kind: "until" | "each";
  /** The finish line, or what the list is of. */
  line: string;
}

const CAP = 6000;
/** Your own words only: code, quotes and addresses say nothing about the job. */
export function plain(text: string): string {
  return text
    .slice(0, CAP)
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/`[^`\n]*`/g, (m) => (m.length < 42 && !/until|till/.test(m) ? m.slice(1, -1) : " it "))
    .replace(/\bhttps?:\/\/\S+/g, " it ")
    .replace(/^\s*>.*$/gm, "")
    .replace(/[“”]/g, '"');
}

const DOES = /\b(keep|keeps|repeat|retry|iterate|continue|carry on|go on|fix|improve|refine|optimi[sz]e|speed|run|test|reduce|migrate|refactor|rewrite|convert|tune|polish|loop|try|work|debug|clean|update|add|make|cut|shrink|lower|raise|build|hou aan|gaan aan|werk|maak|probeer|herhaal|verbeter)\b/;
/** "Wait until", "don't merge until": those hold something back. */
const HOLDS = /\b(wait|hold|pause|sleep|block|stay|leave|remember|valid|open|closed|available|not|never|don't|dont|do not|won't|can't|cannot|shouldn't|nothing|wag|moenie)\b/;
const NEVER_STOP = /\b(don't|dont|do not|never|moenie) (stop|give up|quit|ophou)\b/;
/** What comes after "until" when it's about the clock, or about people. */
const WHEN = /^(now|then|today|tonight|tomorrow|later|next|further|recently|i|we|you|he|she|someone|somebody|my|the (end|start|beginning|first|last)( of)?|this|last|after|before|around|about|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|midnight|noon|\d|ek|jy|ons|môre|more|vandag|nou)\b/;
const ASKS = /^(how|what|why|who|where|which|does|do you|is|are|can you (explain|tell)|explain|hoe|wat|hoekom|waarom)\b/;
const THINGS = "files?|pages?|components?|tests?|modules?|functions?|endpoints?|routes?|screens?|images?|pictures?|icons?|packages?|crates?|classes|tables?|queries|scripts?|stories|issues?|tickets?|rows?|records?|products?|posts?|articles?|translations?|strings?|levels?|scenes?|hooks?|services?|dependencies|warnings?|errors?|todos?";
const MANY = 8;
const COUNTS: Record<string, number> = { ten: 10, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100 };

const tidy = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;.!?-]+$/g, "")
    .slice(0, 160)
    .replace(/["`]/g, "");

/** Whether doing this well means going round: do it, check it, do it again. */
export function needsLoop(text: string): Loop | null {
  if (/^\s*\//.test(text)) return null;
  for (const raw of plain(text).split(/[\n;]+|(?<=[.!?])\s+(?=\S)/)) {
    const s = raw.trim();
    const low = s.toLowerCase().replace(/’/g, "'");
    if (low.length < 12 || ASKS.test(low)) continue;
    // "until the tests pass", "totdat dit werk"
    const u = /\b(until|till|totdat)\b/.exec(low);
    if (u) {
      const [head, tail] = [low.slice(0, u.index), low.slice(u.index + u[0].length).trim()];
      const doing = NEVER_STOP.exec(head) ?? [...head.matchAll(new RegExp(DOES, "g"))].pop();
      const between = doing ? head.slice(doing.index + doing[0].length) : "";
      if (
        doing &&
        tail.split(" ").length > 1 &&
        !WHEN.test(tail) &&
        !/\b(where|that|which|when|should|who|because)\b/.test(between) &&
        (NEVER_STOP.test(head) || !HOLDS.test(head.split(/,|\band\b|\bthen\b/).pop()!))
      ) {
        // Up to the next thing to do: "until it passes, then commit".
        const line = tidy(s.slice(u.index + u[0].length).split(/,\s*(?:then|and then|but|so)\b|\bthen\b/i)[0]);
        if (line) return { kind: "until", line };
      }
    }
    // "go through every page", "one by one", "all 40 components"
    const each =
      new RegExp(`\\b(?:go|work|loop|run) through (?:each|every|all)(?: of)?(?: the| my| our)? ((?:[\\w-]+ ){0,3}?(?:${THINGS}))\\b`).exec(low) ??
      new RegExp(`\\b(?:each|every|all)(?: of)?(?: the| my| our)? ((?:[\\w-]+ ){0,3}?(?:${THINGS}))\\b.*\\b(?:one by one|one at a time|one after (?:the other|another))\\b`).exec(low) ??
      new RegExp(`\\b(?:one by one|one at a time)\\b.*\\b((?:[\\w-]+ ){0,2}?(?:${THINGS}))\\b`).exec(low);
    if (each) return { kind: "each", line: tidy(each[1]) };
    const n = new RegExp(`\\b(?:all|each of|every one of)(?: of)?(?: the| my| our| these| those)? (\\d{1,5}|${Object.keys(COUNTS).join("|")}) ((?:[\\w-]+ ){0,3}?(?:${THINGS}))\\b`).exec(low);
    if (n && DOES.test(low) && (COUNTS[n[1]] ?? Number(n[1])) >= MANY) return { kind: "each", line: `${n[1]} ${tidy(n[2])}` };
  }
  return null;
}

/** The loop as a method, drawn and changed like any other. */
export function loopMethod(l: Loop): Method {
  const base = { id: "", about: "", avoid: "", from: "", goodFor: [], source: "mine" as const };
  if (l.kind === "until")
    return {
      ...base,
      name: shortIdea(`Until ${l.line}`, 48),
      line: `Works on it, checks it for real, and goes again until ${l.line}.`,
      when: "When one try won't settle it and you can say what done looks like.",
      stages: [
        { ...emptyStage(1), id: "do", name: "Do the work", why: "One step closer each round.", brief: `Do what the idea asks. It's finished only when this is true: ${l.line}.\nIf a check sent this back, start with what it found, and change your approach when the same thing fails twice. Say in a few lines what you changed.` },
        {
          ...emptyStage(2),
          id: "check",
          name: "Check",
          why: "By a session that didn't make it.",
          brief: `The finish line is: ${l.line}.\nFind out whether that's true now. Run what proves it and read the real output; don't take the last session's word for it, and don't accept a check that was weakened or switched off to pass. If it isn't true yet, say exactly what's in the way and where.`,
          readsOnly: true,
          gate: "check",
          backTo: "do",
          rounds: 5,
        },
      ],
    };
  return {
    ...base,
    name: shortIdea(`Every one of the ${l.line}`, 48),
    line: `Lists the ${l.line}, does a few at a time with a fresh session, and stops when none are left.`,
    when: "When the same job has to be done to many things, and the last ones matter as much as the first.",
    stages: [
      { ...emptyStage(1), id: "list", name: "Make the list", why: "So nothing gets skipped.", brief: `Find every one of the ${l.line} the idea is about. Write them to PROGRESS.md as a list of open boxes, one to a line, with what done means for each at the top. Change nothing else.` },
      { ...emptyStage(2), id: "work", name: "Do the next few", why: "A fresh session each round stays sharp.", brief: "Read PROGRESS.md. Take the next few open items, as many as you can do well, and do them as the idea says. Tick each one that's really done, and note anything the next session needs to know.", newEachRound: true },
      {
        ...emptyStage(3),
        id: "check",
        name: "Check the list",
        why: "It goes round until the list is done.",
        brief: "Read PROGRESS.md and look at what was ticked since the last round. Try a few of them yourself. It passes only when every box is ticked and what you tried is right. Otherwise say which items are open or wrong.",
        readsOnly: true,
        gate: "check",
        backTo: "work",
        rounds: 12,
      },
    ],
  };
}

export type Tip = { kind: "picture" | "photo3d" | "song" | "local" | "fresh"; text: string; act: string };
export interface Around {
  /** Pictures attached to the message. */
  pictures: number;
  /** ComfyUI has been used here, or answers now. */
  comfy: boolean;
  /** A model on this computer answers. */
  local: boolean;
  /** What the next message sends along: tokens in the conversation so far. */
  tokens: number;
  /** Since the last word in this session. */
  quietMs: number;
}
const CODE = /\b(svg|icons?|favicon|logo|diagrams?|charts?|graphs?|screenshots?|component|html|css|canvas|upload|gallery|docker|container|iso|vm|disk|page|website|app|button|tag|alt text|placeholder|api|function|endpoint|field|class|import|npm|code|three\.?js)\b/;

/** A better tool for this than the one it's typed into, or nothing. */
export function betterTool(text: string, a: Around): Tip | null {
  if (/^\s*\//.test(text)) return null;
  const low = plain(text).toLowerCase().replace(/\s+/g, " ").trim();
  const short = low.length < 400;
  if (a.comfy && short) {
    if (a.pictures === 1 && /\b(3d|glb|3-d)\b/.test(low) && /\b(make|turn|convert|create|build|into|model)\b/.test(low) && !/\b(css|three\.?js|code|effect)\b/.test(low))
      return { kind: "photo3d", text: "Photo to 3D makes this on your own card, without using Claude's tokens.", act: "Use this photo" };
    if (/\b(song|track|music)\b/.test(low) && /\b(sing|sings|singer|singing|sung|vocals?|lyrics)\b/.test(low) && /\b(make|create|write|generate|record)\b/.test(low))
      return { kind: "song", text: "The Song workflow can sing it, on your own card.", act: "Open Song" };
    if (!a.pictures && /\b(make|create|generate|draw|paint|give me)\b[^.]{0,40}\b(picture|image|photo|portrait|painting|wallpaper|illustration)\b (of|with|showing|where)\b/.test(low) && !CODE.test(low))
      return { kind: "picture", text: "Your own ComfyUI can make this picture, without using Claude's tokens.", act: "Make it there" };
  }
  if (a.local && !a.pictures && text.length > 3000) {
    const ask = `${text.slice(0, 200)} ${text.slice(-200)}`.toLowerCase();
    if (/\b(translate|summari[sz]e|summary|proofread|rephrase|reword|shorten|vertaal|opsom)\b/.test(ask) && !/```/.test(text))
      return { kind: "local", text: "Your local model can do this for free: it's only text.", act: "Do it there" };
  }
  if (a.tokens >= 120_000 && a.quietMs > 60 * 60_000 && low.length > 20)
    return { kind: "fresh", text: `This conversation is long and has gone quiet: your next message reads about ${Math.round(a.tokens / 10_000) * 10}k tokens again.`, act: "Start fresh, keep my text" };
  return null;
}

// ---- When to say nothing ----

interface Shown {
  /** When you closed it, newest last. */
  no: number[];
  /** When it was last shown, and in which message. */
  at?: number;
  off?: boolean;
}
export type Memory = Record<string, Shown>;
const DAY = 86_400_000;
const LOOP_REST = 30 * DAY;

/** Loops: three times closed is a month of quiet. Tips: twice closed is for good. */
export function may(m: Memory, kind: "loop" | Tip["kind"], now: number): boolean {
  const s = m[kind];
  if (kind === "loop") return !s || s.no.length < 3 || now - s.no[s.no.length - 1] > LOOP_REST;
  if (s?.off || (s?.at && now - s.at < DAY)) return false;
  return Object.entries(m).filter(([k, x]) => k !== "loop" && x.at && now - x.at < DAY).length < 2;
}
export function said(m: Memory, kind: string, now: number): Memory {
  return { ...m, [kind]: { ...(m[kind] ?? { no: [] }), at: now } };
}
export function closed(m: Memory, kind: string, now: number): Memory {
  const no = [...(m[kind]?.no ?? []), now].slice(-3);
  return { ...m, [kind]: { ...m[kind], no, off: kind !== "loop" && no.length >= 2 } };
}
/** Used it: what you closed before no longer counts. */
export const used = (m: Memory, kind: string): Memory => ({ ...m, [kind]: { ...m[kind], no: [], off: false } });

/** "Make a picture of a fox in the snow" asks for a fox in the snow. */
export function subject(text: string): string {
  const t = text.trim();
  const s = t.replace(/^(?:please )?(?:(?:can|could) you )?(?:please )?(?:make|create|generate|draw|paint|write|give) (?:me )?(?:an? |the )?(?:[\w-]+ ){0,2}?(?:picture|image|photo|illustration|song)(?: (?:of|showing|about))? /i, "");
  // "A watercolour painting of…" says how it should look, so that stays.
  return s === t ? t.replace(/^(?:please )?(?:(?:can|could) you )?(?:make|create|generate|draw|paint|give) (?:me )?/i, "") : s;
}

/** What the main session is asked, with where to look. */
export function askForSkill(h: Habit): string {
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const asks = h.asks.slice(0, 5).map((a) => `- ${day(a.at)}, session "${a.session}" (${a.task}): "${a.text.replace(/\s+/g, " ").slice(0, 240)}"`);
  return `I keep asking for the same kind of thing, ${h.asks.length} times on ${h.days} days. Write it as one skill with save_skill, so I don't have to explain it again. First read how those sessions ended up doing it (read_session), and what I corrected on the way. Keep what they have in common, leave out what was only for that day. If they turn out to have little in common, say so instead.\n\n${asks.join("\n")}`;
}
