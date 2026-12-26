// Words for what's in front of you, tried before anything goes to a model:
// first the view that's open, then the Files view, which opens for them.

import { controls } from "./controls";
import { hearFiles, setFilesLook } from "./files";
import { getState, openStudio } from "./state";

/** Does it and says what it did, or gives null when the words were for something else. */
export function hearHere(text: string, focused: boolean): string | null {
  const did = focused ? controls()?.hear(text) : null;
  if (did) return did;
  const files = hearFiles(text, null);
  if (!files?.look || !getState().selected) return null;
  setFilesLook(files.look);
  openStudio({ tab: "files", file: null, snippet: null, takes: null });
  return files.say;
}
