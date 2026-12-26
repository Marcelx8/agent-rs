// What you can say to an open character. The words become the same changes the
// buttons make, so undo works on both.
import { nameIn, plain } from "../controls.ts";
import { colourIn, hearScene } from "../scene/say.ts";
import { BACKS, BODY, EARS, EYES, FRINGES, HAIR, isRange, MOUTHS, WEAR, wearNumber, withWear, type Character, type Garment } from "./character.ts";

export const SAYS = ["make the hair blue", "longer hair", "give her a ponytail", "bigger eyes", "make him smile", "make the coat red", "a longer skirt", "add a scarf", "take off the belt", "make her taller", "light it like sunset", "walk", "show the face", "undo"];

export type Heard =
  | { character: Character; said: string }
  | { view: "front" | "side" | "top" | "back" | "near" | "fit" | "spin" | "wire" | "grid"; said: string }
  | { play: string | null; said: string }
  | { act: "undo" | "redo" | "restore" | "glb" | "png"; said: string };

/** Other words for what it can wear. */
const CALLED: [RegExp, Garment][] = [
  [/\b(coat|jacket|cloak|robe|cape|hoodie|cardigan|blazer)s?\b/, "coat"],
  [/\b(top|shirt|t-shirt|tee|sweater|jumper|blouse)s?\b/, "top"],
  [/\b(trousers|pants|jeans|shorts|leggings)\b/, "trousers"],
  [/\b(skirt|dress)(es|s)?\b/, "skirt"],
  [/\b(socks?|stockings?|tights)\b/, "socks"],
  [/\b(shoes?|boots?|sneakers?|trainers?)\b/, "shoes"],
  [/\bgloves?\b/, "gloves"],
  [/\bbelts?\b/, "belt"],
  [/\bscar(f|ves)\b/, "scarf"],
];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const held = (v: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, v)) * 1000) / 1000;

export function hearCharacter(c: Character, text: string, moves: string[]): Heard | null {
  const t = plain(text);
  if (!t || t.split(" ").length > 14) return null;
  if (/\b(show|look at|see|zoom in on|close up of)\b.*\b(the|her|his|their|its) (face|head)$/.test(t) || /^(the )?face$/.test(t)) return { view: "near", said: "The face" };
  if (/\b(from|show|look)\b.*\b(back|behind)\b/.test(t)) return { view: "back", said: "From the back" };
  const colour = colourIn(t);
  const much = /\b(much|a lot|way|far)\b/.test(t) ? 2 : /\b(a (bit|little)|slightly)\b/.test(t) ? 0.5 : 1;
  const more = /\b(bigger|larger|wider|longer|taller|higher|fuller|thicker|more|looser)\b/.test(t) ? 1 : /\b(smaller|narrower|shorter|lower|thinner|less|tighter)\b/.test(t) ? -1 : 0;
  const recolour = (slot: string, what: string): Heard => ({ character: { ...c, colors: { ...c.colors, [slot]: colour! } }, said: `${what} ${what.endsWith("s") ? "are" : "is"} another colour` });

  // What it wears comes before the body: "longer sleeves on the coat" is about the coat.
  const kind = CALLED.find(([re]) => re.test(t))?.[1];
  if (kind) {
    const i = c.wear.map((w) => w.kind).lastIndexOf(kind);
    if (/\b(add|wear|wearing|put on|give (her|him|them|it))\b/.test(t) && !/\b(off|away)\b/.test(t)) {
      if (i >= 0 && !c.wear[i].hide) return colour ? { character: withWear(c, i, { color: colour }), said: `The ${kind} is another colour` } : { character: c, said: `There's one already` };
      if (i >= 0) return { character: withWear(c, i, { hide: undefined, ...(colour && { color: colour }) }), said: `${cap(kind)} on` };
      return { character: { ...c, wear: [...c.wear, { kind, color: colour ?? "#8a93a6" }] }, said: `${cap(kind)} on` };
    }
    if (i < 0) return null;
    if (/\b(remove|delete|take off|take the|lose|without|no|hide)\b/.test(t)) return { character: withWear(c, i, { hide: true }), said: `${cap(kind)} off` };
    if (/\bshow\b/.test(t)) return { character: withWear(c, i, { hide: undefined }), said: `${cap(kind)} on` };
    if (colour) return { character: withWear(c, i, { [/\b(trim|edge|edges|rim)\b/.test(t) ? "trim" : /\b(lining|inside)\b/.test(t) ? "inside" : "color"]: colour }), said: `The ${kind} is another colour` };
    if (more) {
      const key = /\bsleeves?\b/.test(t) && WEAR[kind].sleeve ? "sleeve" : /\b(looser|tighter)\b/.test(t) && WEAR[kind].loose ? "loose" : WEAR[kind].long ? "long" : WEAR[kind].high ? "high" : null;
      const r = key ? WEAR[kind][key] : null;
      if (key && isRange(r ?? undefined)) {
        const [, low, high] = r as unknown as [number, number, number];
        return { character: withWear(c, i, { [key]: held(wearNumber(c.wear[i], key) + more * much * 0.15 * (high - low), low, high) }), said: more > 0 ? "More of it" : "Less of it" };
      }
    }
  }
  if (/\b(hair|fringe|bangs|ponytail|twin ?tails|pigtails|bun|bob)\b/.test(t)) {
    const hair = (h: Partial<Character["hair"]>, said: string): Heard => ({ character: { ...c, hair: { ...c.hair, ...h } }, said });
    if (colour) return /\b(tips|ends)\b/.test(t) ? hair({ tips: colour }, "The ends are another colour") : { character: { ...c, colors: { ...c.colors, hair: colour }, hair: { ...c.hair, color: "hair" } }, said: "The hair is another colour" };
    if (more && /\bhair\b/.test(t)) {
      const key = /\b(fuller|thicker|thinner|bigger|smaller)\b/.test(t) ? "full" : "long";
      const [, low, high] = HAIR[key];
      return hair({ [key]: held(c.hair[key] * (1 + more * much * 0.22), low, high) }, key === "long" ? (more > 0 ? "Longer hair" : "Shorter hair") : "Changed the hair");
    }
    const back = /\b(twin ?tails|pigtails)\b/.test(t) ? "twintails" : BACKS.find((b) => b !== "none" && new RegExp(`\\b${b}\\b`).test(t));
    if (/\b(fringe|bangs)\b/.test(t)) {
      const fringe = /\b(no|without|remove)\b/.test(t) ? "none" : FRINGES.find((x) => new RegExp(`\\b${x}\\b`).test(t));
      return fringe ? hair({ fringe }, "Changed the fringe") : null;
    }
    if (back) return hair({ back, ...(back !== "short" && back !== "bob" && back !== "bun" && c.hair.long < 1.8 && { long: 2.4 }) }, "Changed the hair");
    if (/\bmess(y|ier)\b/.test(t)) return hair({ messy: held(c.hair.messy + 0.3, 0, 1) }, "Messier hair");
    if (/\b(neat|neater|tidy|tidier)\b/.test(t)) return hair({ messy: held(c.hair.messy - 0.3, 0, 1) }, "Neater hair");
  }
  if (/\beyes?\b/.test(t)) {
    if (colour) return recolour("eye", "The eyes");
    if (more) return { character: { ...c, face: { ...c.face, eyes: { ...c.face.eyes, wide: held(c.face.eyes.wide + more * much * 0.1, EYES.wide[1], EYES.wide[2]), tall: held(c.face.eyes.tall + more * much * 0.12, EYES.tall[1], EYES.tall[2]) } } }, said: more > 0 ? "Bigger eyes" : "Smaller eyes" };
  }
  if (/\bskin\b/.test(t) && colour) return recolour("skin", "The skin");
  if (/\bears?\b/.test(t)) {
    const ears = /\b(no|without)\b/.test(t) ? "none" : /\b(elf|elven|pointed|pointy)\b/.test(t) ? "pointed" : EARS.find((e) => new RegExp(`\\b${e}\\b`).test(t));
    if (ears) return { character: { ...c, face: { ...c.face, ears } }, said: "Changed the ears" };
  }
  const mouth = /\bsmil(e|es|ing)\b/.test(t) ? "smile" : /\b(sad|frown|angry)\b/.test(t) ? "frown" : /\b(serious|neutral)\b/.test(t) ? "flat" : MOUTHS.find((m) => /\bmouth\b/.test(t) && new RegExp(`\\b${m}\\b`).test(t)) ?? (/\bgrin(ning)?\b/.test(t) ? "grin" : null);
  if (mouth) return { character: { ...c, face: { ...c.face, mouth } }, said: "Changed the mouth" };
  if (/\b(taller|shorter)\b/.test(t) && !kind) return { character: { ...c, tall: held(c.tall * (1 + more * much * 0.05), 0.3, 4) }, said: more > 0 ? "Taller" : "Shorter" };
  if (/\bblush\b/.test(t)) return { character: { ...c, face: { ...c.face, blush: /\b(no|less|without)\b/.test(t) ? 0 : held(c.face.blush + 0.3, 0, 1) } }, said: "Changed the blush" };
  if (/\b(stronger|slimmer|heavier|thinner|broader)\b/.test(t)) {
    const up = /\b(stronger|heavier|broader)\b/.test(t) ? 1 : -1;
    const body = { ...c.body };
    for (const k of /\bbroader\b/.test(t) ? (["shoulders"] as const) : (["build", "arms"] as const)) body[k] = held(body[k] + up * much * 0.12, BODY[k][1], BODY[k][2]);
    return { character: { ...c, body }, said: "Changed the build" };
  }
  const move = nameIn(t, moves);
  if (move && (t === move.toLowerCase() || /\b(play|show|do|start|animate|make|let)\b/.test(t))) return { play: move, said: `Playing ${move}` };

  // The light, the view and undo are the same as for any scene.
  const h = hearScene({ name: c.name, colors: {}, ground: c.ground, light: c.light, parts: [], moves: moves.map((name) => ({ name, long: 1, parts: {} })) }, text, null);
  if (!h) return null;
  if ("scene" in h) return { character: { ...c, light: h.scene.light }, said: h.said };
  if ("act" in h) return h.act === "pick" ? null : { act: h.act, said: h.said };
  return h;
}
