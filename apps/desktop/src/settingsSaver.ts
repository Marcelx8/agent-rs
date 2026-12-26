/**
 * Saves settings as they change. A change shows at once and is written a
 * moment later, so a slider being dragged is one write. Writes never overlap.
 * When one fails, what it changed goes back to what is really saved.
 */
export type SaveStatus = { phase: "idle" | "saved" } | { phase: "failed"; error: string };

interface Deps<S> {
  read: () => S;
  show: (s: S) => void;
  write: (s: S) => Promise<void>;
  onStatus: (s: SaveStatus, canUndo: boolean) => void;
  onSaved?: (before: S, now: S) => void;
  /** How long to wait for more changes, in ms. */
  wait?: number;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function createSaver<S extends object>({ read, show, write, onStatus, onSaved, wait = 250 }: Deps<S>) {
  /** What is saved, while a change is on its way there. */
  let saved: S | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: Promise<boolean> = Promise.resolve(true);
  /** What each save replaced, and where in Settings it was made. */
  let history: { before: Partial<S>; at?: string }[] = [];
  let failed: Partial<S> | null = null;
  let at: string | undefined;
  let undoing = false;
  /** A slider is being dragged: its changes wait for the end, as one save. */
  let held = false;

  const status = (s: SaveStatus) => onStatus(s, history.length > 0);

  async function writeOnce(): Promise<boolean> {
    if (!saved) return true;
    const before = saved;
    const now = read();
    const keys = (Object.keys(now) as (keyof S)[]).filter((k) => !same(before[k], now[k]));
    const wasUndo = undoing;
    undoing = false;
    if (!keys.length) {
      saved = null;
      return true;
    }
    const pick = (s: S) => Object.fromEntries(keys.map((k) => [k, s[k]])) as Partial<S>;
    try {
      await write(now);
    } catch (e) {
      // Put back what this write changed, unless it has been changed again since.
      const shown = read();
      const back = keys.filter((k) => same(shown[k], now[k]));
      failed = Object.fromEntries(back.map((k) => [k, now[k]])) as Partial<S>;
      show({ ...shown, ...Object.fromEntries(back.map((k) => [k, before[k]])) });
      if (same(read(), before)) saved = null;
      status({ phase: "failed", error: String(e) });
      return false;
    }
    saved = same(read(), now) ? null : now;
    if (!wasUndo) history.push({ before: pick(before), at });
    status({ phase: "saved" });
    onSaved?.(before, now);
    return true;
  }

  /** Write what is waiting now. False when it couldn't be saved. */
  function flush(): Promise<boolean> {
    clearTimeout(timer);
    last = last.then(writeOnce);
    return last;
  }

  /** False when it changes nothing. */
  function change(patch: Partial<S>, section?: string): boolean {
    const now = read();
    if ((Object.keys(patch) as (keyof S)[]).every((k) => same(now[k], patch[k]))) return false;
    saved ??= now;
    failed = null;
    at = section;
    show({ ...now, ...patch });
    clearTimeout(timer);
    if (!held) timer = setTimeout(() => void flush(), wait);
    return true;
  }

  /** Hold saves back while a slider is dragged, so the whole drag is one change to undo. */
  function hold(on: boolean) {
    if (held === on) return;
    held = on;
    // Before a drag this saves what came earlier on its own, after it the drag.
    void flush();
  }

  return {
    change,
    hold,
    flush,
    /** Take back the last save. Gives the place it was made, to show it there. */
    async undo(): Promise<string | undefined> {
      if (!(await flush())) return;
      const step = history.pop();
      if (!step) return;
      undoing = change(step.before, step.at);
      await flush();
      return step.at;
    },
    /** Try the change that couldn't be saved again. */
    retry() {
      if (failed) change(failed, at);
      return flush();
    },
    /** Start a new list of things to undo, for a new visit to Settings. */
    fresh() {
      history = [];
      failed = null;
      status({ phase: "idle" });
    },
  };
}
