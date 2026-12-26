// The colour themes. Their colours are in styles.css, each in dark and in
// light; `value` is what the settings file keeps and what [data-palette] holds.

import { APP } from "./name.ts";

export const PALETTES = [
  { value: "switchboard", label: "Switchboard", hint: `Blue graphite with a clear blue. The one ${APP} came with.` },
  { value: "ink", label: "Ink", hint: "Black, white and nothing else, so the green, amber and red lamps stand out most." },
  { value: "tide", label: "Tide", hint: "Deep sea blue-green with bright cyan." },
  { value: "heather", label: "Heather", hint: "Moorland green with heather purple." },
  { value: "plum", label: "Plum", hint: "Dark plum with pink." },
  { value: "walnut", label: "Walnut", hint: "Warm brown with steel blue." },
] as const;

/** The theme with this name, or the first one for a name this version doesn't know. */
export const paletteOf = (name: string | undefined) => PALETTES.find((p) => p.value === name) ?? PALETTES[0];
