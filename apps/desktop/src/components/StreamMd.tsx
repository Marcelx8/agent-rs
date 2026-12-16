import { useEffect, useRef, useState } from "react";
import { MdPart } from "./Rich";

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Text that arrives in bursts, revealed at an even pace. The pace follows the
 * backlog, so a long burst still catches up in about a fifth of a second, and
 * nothing is ever held back for long.
 */
export function useSmoothText(target: string): string {
  // Opening a session mid-reply shows what's there; only new text is eased in.
  const len = useRef(target.length);
  const targetRef = useRef(target);
  targetRef.current = target;
  const [, tick] = useState(0);
  const frame = useRef(0);

  useEffect(() => {
    if (target.length < len.current) len.current = target.length;
    if (reduceMotion()) {
      len.current = target.length;
      tick((n) => n + 1);
      return;
    }
    if (frame.current) return;
    const step = () => {
      const goal = targetRef.current.length;
      const backlog = goal - len.current;
      if (backlog <= 0) {
        frame.current = 0;
        return;
      }
      let next = len.current + Math.max(2, Math.ceil(backlog / 12));
      // Finish the word rather than stop inside it.
      const text = targetRef.current;
      for (let i = 0; i < 12 && next < goal && !/\s/.test(text[next]); i++) next++;
      len.current = Math.min(goal, next);
      tick((n) => n + 1);
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [target]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return target.slice(0, len.current);
}

/** Split markdown into blocks at blank lines outside code fences. */
export function splitBlocks(md: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  for (const line of md.split("\n")) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
    }
    if (!fence && !line.trim()) {
      if (cur.length) out.push(cur.join("\n"));
      cur = [];
      continue;
    }
    cur.push(line);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

/** The block still being written, shaped so it doesn't change form when the rest arrives. */
export function steadyTail(block: string): string {
  const lines = block.split("\n");
  // A table shows as raw pipes until its divider line arrives, then snaps into a
  // table. Hold it back until it can be drawn as one.
  if (lines[0]?.trimStart().startsWith("|")) {
    if (lines.length < 2 || !/^\s*\|?\s*:?-{3,}/.test(lines[1])) return "";
    // A half-written row would draw as a short row, then fill in.
    const last = lines[lines.length - 1];
    if (lines.length > 2 && !last.trimEnd().endsWith("|")) lines.pop();
    return lines.join("\n");
  }
  // A heading or list marker on its own reads as a stray symbol for a moment.
  if (/^\s*(#{1,6}|[-*+]|\d+[.)])\s*$/.test(lines[lines.length - 1])) lines.pop();
  return lines.join("\n");
}

/**
 * A reply that is still arriving. Finished blocks are drawn once and left
 * alone; only the block being written redraws, so a long reply stays cheap.
 */
export function StreamMd({ text }: { text: string }) {
  const shown = useSmoothText(text);
  const blocks = splitBlocks(shown);
  const last = blocks.length - 1;
  return (
    <div className="prose-claude">
      {blocks.map((b, i) => (i < last ? <MdPart key={i} text={b} /> : <MdPart key={i} text={steadyTail(b)} writing />))}
    </div>
  );
}
