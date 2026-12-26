// A session can't see the window. When it writes a character or a scene, it
// gets a picture of it from several sides in its folder, to look at its own work.
import { api } from "./api";
import { views } from "./character/look";

const waiting = new Map<string, number>();

/** Drawn once the file has been still for a moment, so ten quick edits make one picture. */
export function look(taskId: string, path: string) {
  const key = `${taskId}\n${path}`;
  clearTimeout(waiting.get(key));
  waiting.set(
    key,
    window.setTimeout(() => {
      waiting.delete(key);
      void draw(taskId, path).catch(() => {}); // The session goes on without it.
    }, 300),
  );
}

async function draw(taskId: string, path: string) {
  const { url } = await api.studioOpen(taskId, path);
  try {
    const text = await (await fetch(url)).text();
    await api.studioLook(taskId, path, new Uint8Array(await (await views({ text })).arrayBuffer()));
  } finally {
    void api.studioDone(url);
  }
}
