// Words said while a screen task runs: what became of them, in words for the
// pill and the orb. Sorting them is the backend's job (correct.rs).

import { APP } from "./name.ts";

/** What the backend did with them. "none": no task took them, so they're a
 *  command like any other. */
export type Heard = "none" | "corrected" | "stopped" | "carryOn" | "pressYes" | "no";

export interface Reply {
  text: string;
  /** Worth saying out loud in companion mode: the user has to do something. */
  aloud?: boolean;
}

export function afterWords(heard: Heard, words: string): Reply | null {
  switch (heard) {
    case "corrected":
      return { text: `Changing it: “${words.trim()}”` };
    case "stopped":
      return { text: "Stopping…" };
    case "carryOn":
      return { text: "Carrying on…" };
    case "pressYes":
      return { text: `Press Yes on the card in ${APP}. Saying it doesn't count.`, aloud: true };
    case "no":
      return { text: "OK, not that." };
    default:
      return null;
  }
}

/** Why screen actions stopped: Esc twice, the user took the mouse or
 *  keyboard back while agent-rs was acting, or said stop; or a list ran into
 *  its limit with parts left. */
export type Why = "esc" | "mouse" | "key" | "voice" | "limit";

export const whyStopped = (why: string | null): Why => (why === "mouse" || why === "key" || why === "voice" || why === "limit" ? why : "esc");
