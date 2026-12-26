// What your voice can reach in the view that's open. A viewer says what it
// understands while it's on screen; the voice asks here before anything goes
// to a model, so "louder drums" is instant and free.

export interface Controls {
  /** What's open, in a few words: "Night drive, a beat". */
  what: string;
  /** Things you can say, as you'd say them. Shown in "What can I say?". */
  says: string[];
  /** Does it and says what it did, or gives null when it wasn't meant for this view. */
  hear: (text: string) => string | null;
  /** The session a bigger change goes to, and the file it's about. */
  owner: { taskId: string | null; path: string } | null;
}

let open: Controls[] = [];
const watchers = new Set<() => void>();

/** Gives the way to take it back, for when the view closes. */
export function offer(c: Controls): () => void {
  open = [...open, c];
  for (const w of watchers) w();
  return () => {
    open = open.filter((o) => o !== c);
    for (const w of watchers) w();
  };
}
/** The view opened last is the one you mean. */
export const controls = () => open[open.length - 1] ?? null;
export const watchControls = (w: () => void) => (watchers.add(w), () => void watchers.delete(w));

/** Spoken words without the politeness and the punctuation around them. */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[.,!?;:"“”]/g, " ")
    .replace(/\b(please|can you|could you|would you|just|okay|ok|hey|now|then)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const WORDS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/** "a hundred and twenty" or "120". */
export function numberIn(text: string): number | null {
  const digits = /\d+(?:\.\d+)?/.exec(text);
  if (digits) return Number(digits[0]);
  let n: number | null = null;
  for (const w of text.replace(/-/g, " ").split(" ")) {
    if (w === "hundred") n = (n || 1) * 100;
    else if (w in WORDS) n = (n ?? 0) + WORDS[w];
    else if (n != null && w !== "and") break;
  }
  return n;
}

/** Words that start a request, so they don't name anything by themselves: an "Open hat" isn't meant by "open". */
const VERBS = /^(open|close|play|stop|add|put|make|show|hide)$/;
/** The name said, out of these: the whole name first, then without its ending, then one word of it. */
export function nameIn(text: string, names: string[]): string | null {
  const words = ` ${text} `;
  const said = (n: string) => n && (words.includes(` ${n} `) || words.includes(` ${n}s `) || (n.endsWith("s") && words.includes(` ${n.slice(0, -1)} `)));
  const long = [...names].sort((a, b) => b.length - a.length);
  const whole = long.find((n) => said(n.toLowerCase()));
  if (whole) return whole;
  const some = long.filter((n) => n.toLowerCase().split(/\s+/).some((w) => w.length > 2 && !VERBS.test(w) && said(w)));
  return some.length === 1 ? some[0] : null;
}
