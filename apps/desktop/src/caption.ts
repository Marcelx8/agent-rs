/**
 * The line beside the companion orb, and when it goes away. No React and no
 * DOM, so scripts/caption.test.mjs can check it.
 */
export interface Caption {
  /** Show a line for this long. */
  say(text: string, ms: number): void;
  /** Take it away now. */
  clear(): void;
  /** What to show at this moment; empty when its time is up. */
  now(): string;
}

/** `changed` runs when the line comes, and again when its time is up. */
export function captions(changed: () => void): Caption {
  let text = "";
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    say(line, ms) {
      text = line;
      until = Date.now() + ms;
      clearTimeout(timer);
      // While the mic is off nothing else tells the orb, so the end has to.
      // A little late, since a timer can fire just before its time.
      timer = setTimeout(changed, ms + 20);
      changed();
    },
    clear() {
      until = 0;
      clearTimeout(timer);
    },
    now: () => (Date.now() < until ? text : ""),
  };
}
