// Ways to make something in 3D: the ones the app comes with, and the words
// each puts in the message box. No drawing here, so it can be tested alone.
import type { Builder } from "../api.ts";

export type Makes = Builder["makes"];

export interface BuiltIn {
  id: "character" | "scene" | "photo";
  name: string;
  /** Under the name in the list. */
  line: string;
  about: string;
  /** What comes out, and what doesn't. */
  gives: string;
  /** Photo to 3D goes through ComfyUI, so it has no file of its own to write. */
  makes?: Makes;
  /** An example in the empty box. */
  like?: string;
}
export const BUILT_IN: BuiltIn[] = [
  {
    id: "character",
    name: "Anime character",
    line: "A person with bones, clothes and moves",
    about: "From your words, or from drawings of the character. You get a person with a face, hair and clothes that you can change by hand afterwards.",
    gives: "Exports a GLB with bones for the body, long hair and coats, and an idle, walk, run and wave. Other programs show plain colors, without the drawn look, and hair and coats don't swing by themselves there. No VRM yet.",
    makes: "character",
    like: "A courier in her twenties with short silver hair, an orange rain jacket and one glove",
  },
  {
    id: "scene",
    name: "Simple figure or prop",
    line: "Objects, animals and small scenes",
    about: "From your words. Built from rounded shapes, so it suits toys, animals, robots, furniture and game props better than people.",
    gives: "Exports a GLB with its movement. No bones.",
    makes: "scene",
    like: "A small brass lantern with a moth circling it",
  },
  {
    id: "photo",
    name: "Photo to 3D",
    line: "One picture, through your ComfyUI",
    about: "Your graphics card turns one clear photo of a thing into a 3D model with its colors. Best with the whole thing in view on a plain background.",
    gives: "Gives a GLB with a picture on it. No bones, and the back is a guess.",
  },
];

/** How files of each sort end. */
export const ENDING: Record<Makes, string> = { character: ".character.json", scene: ".scene.json" };
const THING: Record<Makes, string> = { character: "character", scene: "3D scene" };

export interface Ask {
  makes: Makes;
  /** What you want, in your words. */
  words: string;
  /** What to call it. Empty leaves that to the session. */
  name?: string;
  /** How many drawings go along. */
  pictures?: number;
  /** A file that's already there, to change instead of starting from nothing. */
  file?: string;
  /** One of your own builders, for its rules. */
  own?: Pick<Builder, "name" | "rules">;
  /** Claude Code sessions have the skill that explains the file. */
  skill?: boolean;
}
/** What goes in the message box. You read it before anything is sent. */
export function askFor(a: Ask): string {
  const words = a.words.trim().replace(/\s+$/, "");
  const said = words && (/[.!?]$/.test(words) ? words : `${words}.`);
  const with_ = a.skill ? ` with the agentrs-studio:${a.makes} skill` : "";
  const out: string[] = [];
  if (a.file) out.push(`Change \`${a.file}\`${with_}${said ? ` into this: ${said}` : a.pictures ? "." : " to follow the rules below."}`);
  else out.push(`Make a ${THING[a.makes]}${with_}${said ? `: ${said}` : "."}`);
  if (a.pictures) out.push(a.pictures === 1 ? "The picture is the drawing to work from. Keep its proportions, hair, clothes and colors." : `The ${a.pictures} pictures are drawings of the same ${THING[a.makes]} to work from. Keep its proportions, hair, clothes and colors.`);
  if (!a.file) out.push(a.name?.trim() ? `Save it as \`${fileName(a.name)}${ENDING[a.makes]}\`.` : `Save it under a short name that ends in \`${ENDING[a.makes]}\`.`);
  if (a.skill) out.push("When it's written, look at the picture the app draws of it and fix what's off.");
  else out.push("Keep it one valid JSON file with the same fields.");
  const text = out.join(" ");
  const rules = a.own?.rules.trim();
  return rules ? `${text}\n\nFollow the rules of my builder "${a.own!.name}":\n${rules}` : text;
}

/** A name as a file: letters, numbers and single dashes. */
export const fileName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "new";

/** Asks a picture model for the drawing that a character is easiest to build from. */
export const drawingWords = (words: string) =>
  `Character model sheet of one original anime character, three full body views side by side: front, side and back. Standing straight, arms a little away from the body, feet flat, same size and same height in every view. Plain light grey background, even light, clean lines, flat colors, no text.${words.trim() ? ` The character: ${words.trim()}` : ""}`;

/** What stops this builder from being saved, or nothing. */
export function wrongWith(b: Pick<Builder, "name" | "rules" | "start">): string {
  if (!/[\p{L}\p{N}]/u.test(b.name)) return "Give it a name with a letter or a number in it.";
  if (!b.rules.trim() && !b.start.trim()) return "Give it rules, a file to start from, or both.";
  if (b.rules.trim().length > 4000) return "The rules can be up to 4000 letters long.";
  return "";
}
