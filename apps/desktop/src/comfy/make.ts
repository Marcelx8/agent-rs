// The workflows this app comes with, and starting one from anywhere.
import { api } from "../api.ts";
import { openFile } from "../state.ts";
import { nameOf } from "../studio.ts";
import { RECIPES } from "./recipes.ts";

/** Puts a new workflow in the session's folder and opens it. */
export async function newFlow(taskId: string, recipe: string, start?: Parameters<typeof api.comfyNew>[2]) {
  const path = await api.comfyNew(taskId, recipe, start);
  openFile({ taskId, path, name: nameOf(path) }, { taskId });
}

/** A picture of yours, or nothing when you closed the window. */
export async function pickPicture(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const p = await open({ title: "Choose a picture", filters: [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp"] }] });
  return typeof p === "string" ? p : null;
}

/** One that works on a picture asks for it first. */
export async function startRecipe(taskId: string, id: string) {
  if (!RECIPES.find((r) => r.id === id)?.picture) return newFlow(taskId, id);
  const p = await pickPicture();
  if (p) await newFlow(taskId, id, { picture: p });
}

/** Where ComfyUI is, or nothing when you closed the window. */
export async function pickComfy(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const dir = await open({ directory: true, multiple: false, title: "Choose your ComfyUI folder" });
  return typeof dir === "string" ? dir : null;
}
