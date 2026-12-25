/** What the Ctrl+K box lists, and which of it matches what you typed. */

export type Group = "Sessions" | "Actions" | "Settings" | "Said in your sessions";
const ORDER: Group[] = ["Sessions", "Actions", "Settings"];

export interface Entry {
  id: string;
  group: Group;
  label: string;
  /** Other words someone might type for it. */
  words?: string;
  /** Only listed once something is typed. */
  quiet?: boolean;
}

/** How well it matches: the start of its name beats a word in it, which beats any other mention. 0 is no match. */
function score(e: Entry, query: string, typed: string[]): number {
  const name = e.label.toLowerCase();
  const all = `${name} ${(e.words ?? "").toLowerCase()}`;
  if (!typed.every((w) => all.includes(w))) return 0;
  if (name.startsWith(query)) return 4;
  const starts = name.split(/[^\p{L}\p{N}]+/u);
  if (typed.every((w) => starts.some((s) => s.startsWith(w)))) return 3;
  return typed.every((w) => name.includes(w)) ? 2 : 1;
}

/**
 * The matches under their headings. The heading with the best match comes
 * first, so Enter takes the best one. In each, better matches come first
 * and equal ones keep the order they came in.
 */
export function find<T extends Entry>(entries: T[], text: string): { group: Group; entries: T[] }[] {
  const query = text.trim().toLowerCase();
  const typed = query.split(/\s+/).filter(Boolean);
  const hits = entries
    .map((entry) => ({ entry, score: typed.length ? score(entry, query, typed) : entry.quiet ? 0 : 1 }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
  return ORDER.map((group) => hits.filter((h) => h.entry.group === group))
    .filter((g) => g.length)
    .sort((a, b) => b[0].score - a[0].score)
    .map((g) => ({ group: g[0].entry.group, entries: g.map((h) => h.entry) }));
}

/** Sessions you'd most likely go to next: ones waiting on you, then the newest used. */
export function sessionOrder<T extends { id: string; updatedAt: number }>(tasks: T[], waiting: (id: string) => boolean): T[] {
  return [...tasks].sort((a, b) => Number(waiting(b.id)) - Number(waiting(a.id)) || b.updatedAt - a.updatedAt);
}

/** Fewest letters worth looking for in everything that was said. */
export const SAID_FROM = 3;

/** Cut a piece of text into parts, the ones that match a typed word marked. */
export function marked(text: string, query: string): { text: string; hit: boolean }[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!words.length) return [{ text, hit: false }];
  const any = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return text
    .split(any)
    .map((part, i) => ({ text: part, hit: i % 2 === 1 }))
    .filter((p) => p.text);
}

/** Sessions listed before anything is typed. */
const FIRST = 6;

/**
 * The sessions in the box. The one you're in comes last and only once its
 * name is typed: Enter then stays in it, instead of taking End or Archive,
 * which have that name in them too. The main session is under Actions, so
 * it's only here while you're in it.
 */
export function boxSessions<T extends { id: string; updatedAt: number; archived: boolean; role?: string | null }>(
  tasks: T[],
  selected: string | null | undefined,
  waiting: (id: string) => boolean,
): { task: T; here: boolean; quiet: boolean }[] {
  const others = sessionOrder(tasks, waiting).filter((t) => t.id !== selected && t.role !== "main");
  const open = others.filter((t) => !t.archived);
  return [
    ...others.map((task) => ({ task, here: false, quiet: task.archived || open.indexOf(task) >= FIRST })),
    ...tasks.filter((t) => t.id === selected).map((task) => ({ task, here: true, quiet: true })),
  ];
}
