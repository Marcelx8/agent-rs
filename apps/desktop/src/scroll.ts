// Where the conversation rests. While a turn runs the view stays put, so text
// that's arriving doesn't move under your eyes. It goes to your message when
// you send it, and to the answer when the turn is done.

/**
 * - end: keep to the bottom.
 * - reply: show the finished answer, from its first line if it's a long one.
 * - free: you scrolled away; leave the view alone.
 */
export type Hold = "end" | "reply" | "free";

/** Room left above a long answer's first line, px. */
const ABOVE = 16;

export interface Box {
  /** scrollTop now. */
  top: number;
  /** scrollHeight. */
  full: number;
  /** clientHeight. */
  view: number;
}

/** The scrollTop to rest at. `reply`: the answer's top inside the scrolled page. */
export function restAt(hold: Hold, box: Box, reply: number | null): number {
  const end = Math.max(0, box.full - box.view);
  if (hold === "free") return box.top;
  if (hold === "reply" && reply != null) return Math.max(0, Math.min(end, reply - ABOVE));
  return end;
}

/** What a scroll means. `set`: where the app itself last put the view. */
export function scrolled(hold: Hold, box: Box, set: number): Hold {
  const moved = box.top - set;
  const gap = box.full - box.view - box.top;
  if (Math.abs(moved) <= 2) return hold;
  if (moved < 0) {
    // The page got shorter and took the view with it: not you.
    if (gap < 2) return hold === "free" ? "end" : hold;
    return "free";
  }
  if (gap < 80) return "end";
  // Reading on through a long answer.
  return hold === "reply" ? "free" : hold;
}

/** Whether new content moves the view: not while a turn is writing. */
export function follows(active: boolean, waiting: boolean, hold: Hold): boolean {
  return hold !== "free" && (!active || waiting);
}
