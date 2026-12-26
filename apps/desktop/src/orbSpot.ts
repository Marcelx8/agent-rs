// Where the companion's orb sits, and where its caption goes around it.
// No React and no window in here, so scripts/orbSpot.test.mjs can check it.

/** A place for the orb: 0 (left, top) to 1 (right, bottom) over the part of
 *  the screen it can start in. The store's `OrbSpot`. */
export interface OrbSpot {
  x: number;
  y: number;
  /** The screen it was kept on. Null is the screen the app is on. */
  screen: string | null;
}

/** From the middle of the orb to each edge of the screen, in CSS pixels, and
 *  whether it's where it starts. Rust's `Room`. */
export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
  home: boolean;
}

/** The places offered in Settings, row by row. The middle would sit on your work. */
export const SPOTS = [
  { x: 0, y: 0, label: "Top left" },
  { x: 0.5, y: 0, label: "Top" },
  { x: 1, y: 0, label: "Top right" },
  { x: 0, y: 0.5, label: "Left" },
  { x: 1, y: 0.5, label: "Right" },
  { x: 0, y: 1, label: "Bottom left" },
  { x: 0.5, y: 1, label: "Bottom" },
  { x: 1, y: 1, label: "Bottom right" },
] as const;

/** Which of them a place is, or -1 for one you dragged it to. */
export const spotIndex = (s: OrbSpot) => (s.screen ? -1 : SPOTS.findIndex((o) => o.x === s.x && o.y === s.y));

/** The place an arrow key goes to from `at`: the next one that way, in the
 *  same row or column if there is one. */
export function spotAfter(at: number, key: string): number {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  const from = SPOTS[at];
  if (!by || !from) return at;
  const far = (o: { x: number; y: number }) => {
    const [dx, dy] = [o.x - from.x, o.y - from.y];
    const along = dx * by[0] + dy * by[1];
    return along <= 0 || dx * by[1] + dy * by[0] !== 0 ? Infinity : along;
  };
  const best = SPOTS.reduce((b, o, i) => (far(o) < far(SPOTS[b]) ? i : b), at);
  return far(SPOTS[best]) === Infinity ? at : best;
}

/** From the middle of the orb to its caption, and the widest a caption gets.
 *  Four lines of it are about 90 high. */
export const GAP = 52;
export const WIDEST = 254;
const TALLEST = 92;
/** Kept free between a caption and the edge of the screen. */
const AIR = 8;

export interface CaptionSpot {
  side: "left" | "right" | "above" | "below";
  /** Beside the orb, whether more lines go up or down. */
  grow: "up" | "down";
  /** The widest it may be there. */
  width: number;
}

/**
 * Where the caption goes: towards the middle of the screen, so it never runs
 * off an edge. Beside the orb when it's on the left or the right; over or
 * under it when it's in between, where beside it would cover your work on one
 * side for no reason.
 */
export function captionSpot(r: Room): CaptionSpot {
  const across = r.left / Math.max(1, r.left + r.right);
  const grow = r.top >= r.bottom ? "up" : "down";
  if (across > 1 / 3 && across < 2 / 3) {
    const wide = 2 * (Math.min(r.left, r.right) - AIR);
    const tall = Math.max(r.top, r.bottom) - GAP - AIR;
    if (wide >= WIDEST && tall >= TALLEST) return { side: grow === "up" ? "above" : "below", grow, width: WIDEST };
  }
  const side = r.left > r.right ? "left" : "right";
  return { side, grow, width: Math.max(80, Math.min(WIDEST, Math.max(r.left, r.right) - GAP - AIR)) };
}
