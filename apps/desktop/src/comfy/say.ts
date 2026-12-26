// What you can say to an open workflow. The words become the same changes the
// form makes. Anything about taste ("more dreamy") goes to the session.
import { numberIn, plain } from "../controls.ts";
import { knob, setKnob, shapeAt, SHAPES, valueOf, type Flow, type Knob } from "./flow.ts";

export const SAYS = ["run it", "another one", "stop", "set the prompt to a fox in the snow", "add soft fog to the prompt", "make it wider", "make it square", "30 steps", "show the nodes", "undo", "undo everything", "start ComfyUI", "open ComfyUI"];

export type Heard = { flow: Flow; said: string } | { act: "run" | "another" | "stop" | "undo" | "redo" | "restore" | "nodes" | "simple" | "comfy" | "begin"; said: string };

export function hearFlow(f: Flow, knobs: Knob[], text: string): Heard | null {
  const has = (name: string) => !!knob(knobs, name);
  const set = (name: string, value: unknown, said: string): Heard => ({ flow: setKnob(f, knobs, name, value), said });

  // Your own words go in as you said them.
  if (has("prompt")) {
    const whole = /^\W*(?:please\s+)?(?:set|change|make)\s+the\s+prompt\s+(?:to|say)[\s:,]+(.+?)[.\s]*$/i.exec(text) ?? /^\W*(?:the\s+)?prompt\s*[:,]\s*(.+?)[.\s]*$/i.exec(text);
    if (whole) return set("prompt", whole[1], "Prompt changed");
    const more = /^\W*(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|in|into)\s+the\s+prompt[.\s]*$/i.exec(text);
    if (more) return set("prompt", `${String(valueOf(f, knobs, "prompt") ?? "").replace(/[\s,.]+$/, "")}, ${more[1]}`, `Added ${more[1]}`);
  }

  const t = plain(text);
  if (!t || t.split(" ").length > 10) return null;
  if (/^(undo (everything|it all|all( of)?( it| that)?)|take back all my changes|put (it|everything) (all )?back (to )?(how|the way) it was)$/.test(t)) return { act: "restore", said: "Back to how it was" };
  if (/^(undo|go back|put (it|that) back)( that| it)?$/.test(t)) return { act: "undo", said: "Undone" };
  if (/^redo( that| it)?$/.test(t)) return { act: "redo", said: "Done again" };
  if (/^(stop|cancel|abort)( (it|that|this|the run|making it))?$/.test(t)) return { act: "stop", said: "Stopping" };
  if (/^(another|another (one|take|version|try)|one more|again|try again|(do|make|run) (it again|another( one)?|one more)|(a )?new seed|different one)$/.test(t)) return { act: "another", said: "Making another one" };
  if (/^(run|start|go|make|generate|render|create)( (it|this|that|the (workflow|picture|song|model)))?$/.test(t)) return { act: "run", said: "Running it" };
  if (/^(show|open|go to)( me)?( the)? (nodes|graph|node view)$/.test(t)) return { act: "nodes", said: "The nodes" };
  if (/^((show|open|go to)( me)?( the)? (simple (view|page)|form|simple)|hide the (nodes|graph))$/.test(t)) return { act: "simple", said: "The simple page" };
  if (/^(start|launch|turn on|switch on) comfy ?(ui|you i)?$/.test(t)) return { act: "begin", said: "Starting ComfyUI" };
  if (/^open comfy ?(ui|you i)?( page)?$/.test(t)) return { act: "comfy", said: "Opening ComfyUI" };

  if (has("width") && has("height")) {
    const at = shapeAt(Number(valueOf(f, knobs, "width")), Number(valueOf(f, knobs, "height")));
    const to = /\bsquare\b/.test(t) ? 2 : /\bwider\b/.test(t) ? at + 1 : /\b(taller|narrower)\b/.test(t) ? at - 1 : /\b(wide|widescreen)\b/.test(t) ? 4 : /\blandscape\b/.test(t) ? 3 : /\bportrait\b/.test(t) ? 1 : /\btall\b/.test(t) ? 0 : null;
    if (to != null) {
      const s = SHAPES[Math.min(SHAPES.length - 1, Math.max(0, to))];
      return { flow: setKnob(setKnob(f, knobs, "width", s.w), knobs, "height", s.h), said: `${s.name}, ${s.w} by ${s.h}` };
    }
  }
  const n = numberIn(t);
  if (n == null) return null;
  if (has("steps") && /\bsteps?\b/.test(t)) {
    const v = Math.min(100, Math.max(1, Math.round(n)));
    return set("steps", v, `${v} steps`);
  }
  if (has("seconds") && /\b(seconds?|minutes?)\b/.test(t)) {
    const v = Math.min(600, Math.max(10, Math.round(/\bminutes?\b/.test(t) ? n * 60 : n)));
    return set("seconds", v, `${v} seconds long`);
  }
  if (has("seed") && /\bseed\b/.test(t)) return set("seed", Math.round(n), `Seed ${Math.round(n)}`);
  return null;
}
