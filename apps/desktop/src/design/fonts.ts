// Shows a system in its own fonts: the ones its project ships are loaded from
// there under a name of their own, so they never change how the app looks.
import { useEffect, useState } from "react";
import { api } from "../api";
import { split } from "./color.ts";
import type { Raw } from "./read.ts";

const GENERIC = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|BlinkMacSystemFont|emoji|math|inherit|initial)$/i;
export const familiesOf = (value: string) => split(value, /,/).map((f) => f.trim().replace(/^(["'])(.*)\1$/, "$2")).filter(Boolean);
/** The font a value asks for first. */
export const firstOf = (value: string) => familiesOf(value)[0] ?? value;
const own = (family: string) => `design ${family}`;

let pen: CanvasRenderingContext2D | null = null;
const seen = new Map<string, boolean>();
/** True when this computer has the font. */
export function hasFont(family: string): boolean {
  if (GENERIC.test(family)) return true;
  const was = seen.get(family);
  if (was != null) return was;
  pen ??= document.createElement("canvas").getContext("2d");
  const wide = (font: string) => ((pen!.font = `72px ${font}`), pen!.measureText("mmMwWLliI0O&g").width);
  const has = ["monospace", "serif"].some((f) => Math.abs(wide(`"${family.replace(/"/g, "")}", ${f}`) - wide(f)) > 0.1);
  seen.set(family, has);
  return has;
}

const loads = new Map<string, Promise<FontFace | null>>();
function load(task: string, family: string, weight: number, file: string, src: string) {
  const key = [task, file, src, weight].join("\n");
  let p = loads.get(key);
  if (!p) {
    p = api
      .designFont(task, file, src)
      .then((data) => new FontFace(own(family), data, { weight: String(weight) }).load())
      .then((f) => (document.fonts.add(f), f), () => null);
    loads.set(key, p);
  }
  return p;
}

export interface Fonts {
  /** The same value, with the loaded fonts in it. */
  use: (value: string) => string;
  /** False when the first font of the value can't be shown, so a stand-in is. */
  real: (value: string) => boolean;
  ready: boolean;
}
export function useFonts(task: string, raw: Raw, mine: boolean): Fonts {
  const [got, setGot] = useState<{ raw: Raw; have: Set<string> } | null>(null);
  const faces = raw.faces;
  const key = faces.map((f) => f.src).join();
  useEffect(() => {
    let live = true;
    const all = mine ? faces.slice(0, 16) : [];
    void Promise.all(all.map(async (f) => ((await load(task, f.family, f.weight, f.file, f.src)) ? f.family : null))).then((names) => live && setGot({ raw, have: new Set(names.filter((n): n is string => !!n)) }));
    return () => {
      live = false;
    };
  }, [task, key, mine]);
  const have = got?.have ?? new Set<string>();
  return {
    use: (value) => familiesOf(value).map((f) => (have.has(f) ? `"${own(f)}"` : GENERIC.test(f) ? f : `"${f.replace(/["\\]/g, "")}"`)).join(", "),
    real: (value) => have.has(firstOf(value)) || hasFont(firstOf(value)),
    ready: !!got,
  };
}
