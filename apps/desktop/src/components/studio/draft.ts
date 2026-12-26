import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Opened } from "../../api";
import { useStudio } from "./parts";

interface Read<T> {
  value: T | null;
  problems: string[];
}
interface State<T> {
  now: T | null;
  problems: string[];
  back: T[];
  ahead: T[];
}
const MOST = 100;
/** Changes this close together on the same thing are one step of undo: a drag. */
const ONE_STEP = 900;

/**
 * An open file you can change. It saves as you go, undo takes back a step at
 * a time, and when a session writes the file, its version comes in as one
 * more step, so nothing either of you did is lost.
 */
export function useDraft<T>(opened: Opened, version: number, read: (text: string) => Read<T>, write: (value: T) => string) {
  const { fail } = useStudio();
  const [state, setState] = useState<State<T>>({ now: null, problems: [], back: [], ahead: [] });
  const [saving, setSaving] = useState(false);
  const { taskId, path, url } = opened;
  const now = useRef(state);
  now.current = state;
  const disk = useRef({ text: "", seen: 0 });
  const timer = useRef(0);
  const busy = useRef<Promise<void> | null>(null);
  const last = useRef({ key: "", at: 0 });
  const live = useRef(true);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (busy.current) await busy.current;
    const value = now.current.now;
    if (value == null) return;
    const text = write(value);
    if (text === disk.current.text) return;
    const job = api.studioSave(taskId, path, text, disk.current.seen).then(
      ({ at }) => void (disk.current = { text, seen: at[0] }),
      (e) => void (live.current && fail(e)),
    );
    busy.current = job;
    if (live.current) setSaving(true);
    await job;
    busy.current = null;
    if (live.current) setSaving(false);
  }, [taskId, path, write, fail]);

  useEffect(() => {
    let on = true;
    (async () => {
      const [text, seen] = [await (await fetch(url)).text(), opened.modified];
      if (busy.current) await busy.current;
      // Our own words coming back.
      if (!on || text === disk.current.text) return;
      const got = read(text);
      disk.current = { text, seen };
      window.clearTimeout(timer.current);
      last.current.key = "";
      setState((s) => (got.value ? { now: got.value, problems: got.problems, back: s.now ? [...s.back, s.now].slice(-MOST) : [], ahead: [] } : { ...s, problems: got.problems }));
    })().catch(() => on && fail("That file couldn't be read."));
    return () => {
      on = false;
    };
  }, [url, version]);

  // What was changed last is saved when you leave, too.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) void save();
    };
  }, [save]);

  const later = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 500);
  }, [save]);

  /** `key` names what a drag changes, so one drag is one step of undo. */
  const change = useCallback(
    (next: T | ((v: T) => T), key = "") => {
      const same = !!key && key === last.current.key && performance.now() - last.current.at < ONE_STEP;
      last.current = { key, at: performance.now() };
      const s = now.current;
      if (s.now == null) return;
      const value = typeof next === "function" ? (next as (v: T) => T)(s.now) : next;
      if (value === s.now) return;
      now.current = { now: value, problems: [], back: same ? s.back : [...s.back, s.now].slice(-MOST), ahead: [] };
      setState(now.current);
      later();
    },
    [later],
  );
  const step = useCallback(
    (way: "back" | "ahead") => {
      const s = now.current;
      const from = s[way];
      if (!from.length || s.now == null) return false;
      const other = way === "back" ? "ahead" : "back";
      last.current.key = "";
      now.current = { ...s, now: from[from.length - 1], [way]: from.slice(0, -1), [other]: [...s[other], s.now], problems: [] };
      setState(now.current);
      later();
      return true;
    },
    [later],
  );
  const undo = useCallback(() => step("back"), [step]);
  const redo = useCallback(() => step("ahead"), [step]);

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !/^[zy]$/i.test(e.key)) return;
      // In a text box, undo is the box's own.
      if ((e.target as HTMLElement)?.closest?.('textarea, input:not([type="range"]):not([type="color"]), [contenteditable]')) return;
      e.preventDefault();
      if (e.key.toLowerCase() === "y" || e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [undo, redo]);

  return { value: state.now, problems: state.problems, change, undo, redo, canUndo: state.back.length > 0, canRedo: state.ahead.length > 0, saving, save };
}
