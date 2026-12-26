// What you can say to an open 3D scene. The words become the same changes
// the buttons make, so undo works on both.
import { nameIn, plain } from "../controls.ts";
import { dropPart, LIGHTS, paint, recolour, withPart, FINISHES, type Finish, type Scene } from "./scene.ts";

export const SAYS = ["make the scarf red", "light it like sunset", "brighter", "make the backpack bigger", "hide the leaf", "make the boots glossy", "play the wave", "show it from the side", "undo", "undo everything", "export it"];

const COLOURS: Record<string, string> = {
  red: "#d23b34", orange: "#ec7f2a", yellow: "#f2c335", gold: "#d6a441", green: "#4f9d4a", mint: "#8fd8b4", teal: "#2a9d8f", blue: "#3a74d8", navy: "#22356b", purple: "#7b4fc4", violet: "#7b4fc4", pink: "#ee7fae", brown: "#7a4e2d", black: "#1d1e22", white: "#f4f2ec", grey: "#8b9099", gray: "#8b9099", silver: "#c3c8d0", cream: "#f1e4c8", beige: "#d9c4a0", turquoise: "#3cc8c0", maroon: "#7a2432", olive: "#7a7f35", copper: "#b8693d",
};
const mix = (a: string, b: string, by: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - by) + parseInt(b.slice(i, i + 2), 16) * by).toString(16).padStart(2, "0")).join("")}`;
/** "dark red" and "light blue" too. */
export function colourIn(text: string): string | null {
  const m = new RegExp(`\\b(?:(dark|deep|light|pale|bright)(?:er)? )?(${Object.keys(COLOURS).join("|")})\\b`).exec(text);
  if (!m) return null;
  const c = COLOURS[m[2]];
  return m[1] === "dark" || m[1] === "deep" ? mix(c, "#000000", 0.4) : m[1] === "light" || m[1] === "pale" ? mix(c, "#ffffff", 0.5) : c;
}

export type Heard =
  | { scene: Scene; said: string }
  | { view: "front" | "side" | "top" | "fit" | "spin" | "wire" | "grid"; said: string }
  | { play: string | null; said: string }
  | { act: "undo" | "redo" | "restore" | "glb" | "png" | "pick"; name?: string; said: string };

export function hearScene(s: Scene, text: string, picked: string | null): Heard | null {
  const t = plain(text);
  if (!t || t.split(" ").length > 14) return null;
  if (/^(undo (everything|it all|all( of)?( it| that)?)|take back all my changes|put (it|everything) (all )?back (to )?(how|the way) it was)$/.test(t)) return { act: "restore", said: "Back to how it was" };
  if (/^(undo|go back|put (it|that) back)( that| it)?$/.test(t)) return { act: "undo", said: "Undone" };
  if (/^redo( that| it)?$/.test(t)) return { act: "redo", said: "Done again" };
  if (/\b(export|save)\b/.test(t) && !/\bas a? ?(png|picture|image)\b/.test(t)) return { act: "glb", said: "Exporting it as a GLB file" };
  if (/\b(take|save|export)\b.*\b(picture|image|png|photo)\b/.test(t)) return { act: "png", said: "Saving a picture of it" };
  if (/\b(from|show|look)\b.*\b(front|side|top|above)\b/.test(t)) {
    const v = /side/.test(t) ? "side" : /top|above/.test(t) ? "top" : "front";
    return { view: v, said: `From the ${v}` };
  }
  if (/\b(turn|spin|rotate)\b( it| slowly| around)*$/.test(t)) return { view: "spin", said: "Turning" };
  if (/\bwire ?frame\b/.test(t)) return { view: "wire", said: "Wireframe" };
  if (/\bgrid\b/.test(t)) return { view: "grid", said: "Grid" };
  if (/\b(fit|whole thing|zoom out|reset the view)\b/.test(t)) return { view: "fit", said: "All of it in view" };
  if (/^(stop|pause|hold still)( the| moving| animation| it)*$/.test(t)) return { play: null, said: "Paused" };

  // Its light.
  const light = Object.keys(LIGHTS).find((l) => new RegExp(`\\b${l.toLowerCase()}\\b`).test(t));
  if (light && /\b(light|lit|lighting|like|make it)\b/.test(t)) return { scene: { ...s, light: LIGHTS[light] }, said: `${light} light` };
  const change = (k: "strength" | "fill" | "high" | "from", v: number, said: string): Heard => ({ scene: { ...s, light: { ...s.light, [k]: Math.round(v * 100) / 100 } }, said });
  const colour = colourIn(t);
  if (/\blight(ing)?\b/.test(t) && colour && !/\blight (red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y)\b/.test(t)) return { scene: { ...s, light: { ...s.light, color: mix(colour, "#ffffff", 0.35) } }, said: "Changed the light's colour" };
  if (/\bbrighter|more light\b/.test(t)) return change("strength", Math.min(12, s.light.strength * 1.3 + 0.1), "Brighter");
  if (/\bdarker|dimmer|less light\b/.test(t) && !colour) return change("strength", s.light.strength / 1.3, "Darker");
  if (/\bsofter (light|shadows?)\b/.test(t)) return change("fill", Math.min(4, s.light.fill + 0.3), "Softer light");
  if (/\bharder (light|shadows?)|more contrast\b/.test(t)) return change("fill", Math.max(0, s.light.fill - 0.25), "Harder light");

  const move = nameIn(t, s.moves.map((m) => m.name));
  if (move && (/\b(play|show|do|start|animate)\b/.test(t) || new RegExp(`^(make|let) (it|him|her|them) ${move.toLowerCase()}$`).test(t))) return { play: move, said: `Playing ${move}` };
  if (/^(play|start|animate)( it)?$/.test(t) && s.moves.length) return { play: s.moves[0].name, said: `Playing ${s.moves[0].name}` };

  // One part, by name or the one you clicked.
  const part = nameIn(t, s.parts.map((p) => p.name)) ?? (/\b(it|this|that|part)\b/.test(t) ? picked : null);
  if (colour) {
    // "make the fur green" means the named colour when there's no part called fur.
    const key = nameIn(t.replace(/\b(to|into) .*$/, ""), Object.keys(s.colors));
    const word = Object.entries(COLOURS).find(([w]) => new RegExp(`\\b${w}\\b`).test(t))![0];
    if (part) return { scene: paint(s, part, colour), said: `${part} is ${word}` };
    if (key) return { scene: recolour(s, key, colour), said: `${key} is ${word}` };
    return null;
  }
  if (!part) return null;
  const p = s.parts.find((q) => q.name === part)!;
  const finish = FINISHES.find((f) => new RegExp(`\\b${f}\\b`).test(t)) ?? (/\bshin(y|ier)\b/.test(t) ? "glossy" : /\bmetallic|chrome\b/.test(t) ? "metal" : /\bglow(ing|s)?\b/.test(t) ? "glow" : /\bsee.through|transparent\b/.test(t) ? "glass" : null);
  if (finish && FINISHES.includes(finish as Finish)) return { scene: withPart(s, part, { finish: finish as Finish }), said: `${part} is ${finish} now` };
  const by = /\b(much|a lot|way|far)\b/.test(t) ? 1.5 : /\b(a (bit|little)|slightly)\b/.test(t) ? 1.08 : 1.2;
  const size = (f: number) => ({ scene: withPart(s, part, { size: p.size.map((n) => Math.round(n * f * 1e4) / 1e4) as typeof p.size }), said: `${part} is ${f > 1 ? "bigger" : "smaller"}` });
  if (/\b(bigger|larger)\b/.test(t)) return size(by);
  if (/\bsmaller\b/.test(t)) return size(1 / by);
  const slide = (axis: 0 | 1 | 2, way: number, said: string) => {
    const step = Math.max(...p.size) * 0.12 * way * (by / 1.2) * (p.of ? 0.1 : 1);
    return { scene: withPart(s, part, { at: p.at.map((n, i) => (i === axis ? Math.round((n + step) * 1e4) / 1e4 : n)) as typeof p.at }), said };
  };
  if (/\b(higher|up)\b/.test(t)) return slide(1, 1, `${part} is higher`);
  if (/\b(lower|down)\b/.test(t)) return slide(1, -1, `${part} is lower`);
  if (/\b(hide|without)\b/.test(t)) return { scene: withPart(s, part, { hide: true }), said: `${part} is hidden` };
  if (/\bshow\b/.test(t)) return { scene: withPart(s, part, { hide: false }), said: `${part} is back` };
  if (/\b(remove|delete|take off|lose)\b/.test(t)) return { scene: dropPart(s, part), said: `${part} is gone` };
  if (/\b(select|pick|this one)\b/.test(t)) return { act: "pick", name: part, said: part };
  return null;
}
