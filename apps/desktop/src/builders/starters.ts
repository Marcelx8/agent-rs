// The characters and the scene this app comes with, to start from.
import type { Makes } from "./builders.ts";
import moss from "./starters/moss.scene.json?raw";
import mossPic from "./starters/moss.webp";
import pip from "./starters/pip.character.json?raw";
import pipPic from "./starters/pip.webp";
import tam from "./starters/tam.character.json?raw";
import tamPic from "./starters/tam.webp";
import wren from "./starters/wren.character.json?raw";
import wrenPic from "./starters/wren.webp";

export interface Starter {
  name: string;
  makes: Makes;
  text: string;
  picture: string;
}
export const STARTERS: Starter[] = [
  { name: "Wren", makes: "character", text: wren, picture: wrenPic },
  { name: "Tam", makes: "character", text: tam, picture: tamPic },
  { name: "Pip", makes: "character", text: pip, picture: pipPic },
  { name: "Moss", makes: "scene", text: moss, picture: mossPic },
];
