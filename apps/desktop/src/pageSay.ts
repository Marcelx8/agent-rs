// What you can say to an open page.
import { plain } from "./controls.ts";

export const SAYS = ["make it work offline", "phone width", "full width", "start it again", "point at something"];

export type PageOrder = "offline" | "phone" | "tablet" | "full" | "again" | "point";

export function hearPage(text: string): { order: PageOrder; said: string } | null {
  const t = plain(text);
  if (/^(make|keep) (it|this|the page|the game|this page|this game) (work(ing)?|run(ning)?|play(ing)?|available)? ?(offline|without (the )?internet)$/.test(t) || /^(save|pack|export) (it|this|the page|the game)?( to use)? ?offline$/.test(t))
    return { order: "offline", said: "Packing the page" };
  const width = /^(?:show (?:it|this|the page) (?:at|as|on|in) (?:a )?)?(phone|tablet|full)(?: (?:width|size|view|screen))?$/.exec(t);
  if (width) return { order: width[1] as PageOrder, said: width[1] === "full" ? "Full width" : `${width[1] === "phone" ? "Phone" : "Tablet"} width` };
  if (/^(reload|restart|refresh|start|run)( (it|this|the page|the game))?( (again|over|from the (start|beginning)))?$/.test(t) && !/^(start|run)( (it|this))?$/.test(t)) return { order: "again", said: "Started again" };
  if (/^(let me )?point( at (something|an element|it))?$/.test(t)) return { order: "point", said: "Click something on the page" };
  return null;
}
