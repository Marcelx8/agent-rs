// Hearing the wake words in what Whisper typed out.
//
// There's no separate always-on keyword model: the speech detector already
// drops everything that isn't a voice, and Whisper types out each stretch of
// speech. So the wake words are looked for in that text, loosely, because
// Whisper writes "Hey Claude" as "Hey, Cloud", "A Claude" or "Hey Clyde".

const GREETINGS = new Set(["hey", "hi", "hay", "hei", "he", "a", "ok", "okay", "yo", "oi", "hello", "high", "eh"]);

/** Lower case, letters and digits only, split into words. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/** How alike two words are, 0 to 1 (edit distance against the longer word). */
export function alike(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** Words Whisper often writes for "Claude". */
const CLAUDE_LIKE = new Set(["claude", "claud", "cloud", "clawed", "clod", "clyde", "clode", "klaud", "klod", "glod", "claudia", "clout", "clawd"]);

/**
 * More of Whisper's spellings of "Claude", but common words too ("Code the
 * login page"), so they only count after a greeting: "Hey code, open WhatsApp".
 * A looser score would also take "Hey, could you ...", said to someone else.
 */
const CLAUDE_AFTER_GREETING = new Set(["code", "cod", "codes", "claw", "claws", "clued"]);

function isName(word: string, name: string, greeted = false): boolean {
  if (alike(word, name) >= 0.6) return true;
  if (name !== "claude") return false;
  return CLAUDE_LIKE.has(word) || (greeted && CLAUDE_AFTER_GREETING.has(word));
}

/**
 * A rough sound of a word: its consonants in groups that sound alike, with
 * vowels and soft letters (h, w, y, r) dropped. "Claude" is "klt", and so
 * Whisper's guesses at a lone "Claude" ("Lord", "load", "good") come close.
 */
export function soundKey(word: string): string {
  const groups: Record<string, string> = { b: "p", p: "p", c: "k", k: "k", q: "k", g: "k", d: "t", t: "t", f: "f", v: "f", s: "s", z: "s", x: "s", m: "n", n: "n", j: "j", l: "l" };
  let key = "";
  for (const ch of word.toLowerCase()) {
    const g = groups[ch];
    if (g && !key.endsWith(g)) key += g;
  }
  return key;
}

/**
 * The loose match, for a short stretch heard on its own (under about a
 * second, three words at most): the name only has to sound close. Whisper
 * often mishears a lone "Hey Claude" ("Take Lord.", "Fight load"), and all
 * this does is wake it to listen, so a near miss costs little.
 */
export function wakeLoose(text: string, wakeWord: string, taught: string[] = []): boolean {
  if (taughtAt(words(text), taught) > 0) return true;
  const want = words(wakeWord);
  const name = want[want.length - 1];
  const said = words(text);
  if (!name || !said.length || said.length > 3) return false;
  const target = soundKey(name);
  if (target.length < 2) return false;
  return said.slice(0, 2).some((w) => {
    const k = soundKey(w);
    return k.length >= 2 && alike(k, target) >= 0.6;
  });
}

/**
 * Whether `text` starts with the wake words, and what was said after them.
 * The name may stand first, or second after a greeting ("hey", "ok"), so a
 * sentence that only mentions the cloud halfway through doesn't wake it.
 */
export function wakeSplit(text: string, wakeWord: string, taught: string[] = []): { woke: boolean; rest: string } {
  const want = words(wakeWord);
  const name = want[want.length - 1];
  if (!name) return { woke: false, rest: text };
  const said = words(text);
  let at = -1;
  const t = taughtAt(said, taught);
  if (t > 0) at = t - 1;
  else if (said[0] && isName(said[0], name)) at = 0;
  else if (said[1] && GREETINGS.has(said[0]) && isName(said[1], name, true)) at = 1;
  // "Hey Claude" said as one word: "heyclaude".
  else if (said[0] && want.length > 1 && alike(said[0], want.join("")) >= 0.7) at = 0;
  if (at < 0) return { woke: false, rest: text };
  // The rest, from the original text, so its punctuation and case survive.
  const rest = dropWords(text, at + 1).replace(/^[\s,.!?;:-]+/, "").trim();
  return { woke: true, rest };
}

/**
 * How many words of `said` a taught version of the wake words covers, or 0.
 * Taught versions are what Whisper typed when the user said the wake words
 * in Settings ("take load" for "Hey Claude"). A word matches when it's the
 * same, or sounds the same ("take lord" for "take load"), so one take
 * covers the near misses around it.
 */
export function taughtAt(said: string[], taught: string[]): number {
  let best = 0;
  for (const t of taught) {
    const want = words(t);
    if (want.length <= best || want.length > said.length) continue;
    const fits = want.every((w, i) => {
      if (said[i] === w) return true;
      const a = soundKey(w);
      return a.length >= 2 && a === soundKey(said[i]);
    });
    if (fits) best = want.length;
  }
  return best;
}

/**
 * Whether a take is good to keep as a taught version of the wake words:
 * long enough that everyday speech won't start with it by chance. "Take a"
 * or "Okay" would wake it all day.
 */
export function teachable(text: string): boolean {
  const w = words(text);
  if (!w.length || w.length > 4) return false;
  if (NOISE.has(w.join(" "))) return false;
  return w.join("").length >= 6 && w.some((x) => x.length >= 4);
}

/** `text` without its first `n` words. */
function dropWords(text: string, n: number): string {
  let left = text;
  for (let i = 0; i < n; i++) {
    const m = /^[^\p{L}\p{N}]*[\p{L}\p{N}']+/u.exec(left);
    if (!m) return "";
    left = left.slice(m[0].length);
  }
  return left;
}

/** What Whisper writes for a cough, a click or silence; never meant as a command. */
const NOISE = new Set([
  "you",
  "thank you",
  "thanks",
  "thank you very much",
  "thanks for watching",
  "thank you for watching",
  "bye",
  "bye bye",
  "okay",
  "ok",
  "so",
  "um",
  "uh",
  "hmm",
  "mm",
  "oh",
  "the",
  "i",
  "yeah",
]);

/** Single words that are commands in their own right. */
const ONE_WORD = new Set([
  "stop",
  "pause",
  "wait",
  "continue",
  "resume",
  "repeat",
  "cancel",
  "quiet",
  "enough",
  // Instant commands (instant.rs). Not "back", "copy", "play" or "skip": too easily misheard.
  "undo",
  "redo",
  "again",
  "louder",
  "quieter",
  "minimize",
  "minimise",
  "maximize",
  "maximise",
  "unmute",
]);

/** Whether open-mic text looks like a real request, not a noise Whisper typed out. */
export function meant(text: string): boolean {
  const cleaned = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ");
  const w = words(cleaned);
  if (!w.length) return false;
  if (NOISE.has(w.join(" "))) return false;
  if (w.length === 1) return ONE_WORD.has(w[0]);
  return true;
}

/** While a reply is being read: is this a request to stop or pause it? */
export function stopWords(text: string): "stop" | "pause" | null {
  const w = words(text).join(" ");
  if (/\b(pause|hold on|wait|one sec|one second)\b/.test(w)) return "pause";
  if (/\b(stop|quiet|enough|shut up|be quiet|that's enough|thats enough|okay stop|ok stop)\b/.test(w)) return "stop";
  return null;
}
