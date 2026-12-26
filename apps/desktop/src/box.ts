import { getImages, setImages, type Attachment } from "./compose";
import { getDraft, setDraft } from "./drafts";

/** Something outside the message box puts words or pictures in it. */
const showing = new Set<(taskId: string) => void>();

export function onBox(f: (taskId: string) => void): () => void {
  showing.add(f);
  return () => void showing.delete(f);
}

/** Sessions with a message on its way. Kept here: the box goes when you switch sessions, the message doesn't. */
export const going = new Set<string>();

/** Show a session's box as it is now, if it's on screen. */
export const refreshBox = (taskId: string) => showing.forEach((f) => f(taskId));

/** Put this in the box in place of what's there. */
export function putInBox(taskId: string, text: string) {
  setDraft(taskId, text);
  refreshBox(taskId);
}

/** Adds to what's already typed, on a new line. */
export function addToBox(taskId: string, text: string, images: Attachment[] = []) {
  const now = getDraft(taskId);
  setDraft(taskId, now.trim() ? `${now.replace(/\s+$/, "")}\n${text}` : text);
  if (images.length) setImages(taskId, [...getImages(taskId), ...images]);
  refreshBox(taskId);
}

/** Its words went somewhere else. Left alone when you typed on meanwhile. */
export function clearBox(taskId: string, text: string) {
  if (getDraft(taskId).trim() !== text.trim()) return;
  setDraft(taskId, "");
  refreshBox(taskId);
}
