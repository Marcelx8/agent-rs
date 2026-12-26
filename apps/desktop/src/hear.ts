// Words for what's in front of you, tried before anything goes to a model:
// the app's own buttons by their names, then the view that's open, then the rest.

import { api, type Settings } from "./api";
import { controls } from "./controls";
import { hearFiles, setFilesLook } from "./files";
import { aboutThis, asksWhat, hearAction, hearFiling, hearMethod, hearTheme, toApp, type Spoken } from "./spoken";
import { changeSettings, getState, openMethods, openStudio } from "./state";
import { PALETTES } from "./themes";

let actions: () => Spoken[] = () => [];
/** The window hands over what it can do; asked again for each sentence. */
export const offerActions = (list: () => Spoken[]) => void (actions = list);
/** "What can I say?", which the window opens. */
export const WHAT = "voice commands";

/** The file you're looking at, when a session made it. */
function openNow(): { taskId: string; path: string; name: string } | null {
  const { studio, selected } = getState();
  const file = studio.open && selected ? studio.at[selected]?.file : null;
  return file?.taskId ? { taskId: file.taskId, path: file.path, name: file.name } : null;
}

/** Does it and says what it did, or gives null when the words were for something else. */
export async function hearHere(text: string, focused: boolean): Promise<string | null> {
  const { t, named } = toApp(text);
  // "Open settings" means Windows' own unless you're in here or say the name.
  const here = named || document.hasFocus();
  // An action's name is exact, and a view listens loosely: a beat with an
  // "Open hat" would take "open the guide" for itself.
  const act = hearAction(t, here ? actions() : actions().filter((a) => a.anywhere));
  if (act) {
    if (act.run && !act.anywhere) await inFront();
    act.run?.();
    return act.say;
  }
  const did = focused ? controls()?.hear(text) : null;
  if (did) return did;
  const files = hearFiles(text, null);
  if (files?.look && getState().selected) {
    setFilesLook(files.look);
    openStudio({ tab: "files", file: null, snippet: null, takes: null });
    return files.say;
  }
  return here ? hearApp(text, t) : null;
}

/** Something to look at is no use behind another window. */
const inFront = () => (document.hasFocus() ? undefined : api.companionHide());

async function hearApp(text: string, t: string): Promise<string | null> {
  if (asksWhat(t)) {
    await inFront();
    actions().find((a) => a.say?.includes(WHAT))?.run();
    return "Here's what you can say.";
  }
  const look = hearTheme(t, PALETTES);
  if (look) {
    void changeSettings(look.theme ? { theme: look.theme as Settings["theme"] } : { palette: look.palette });
    return look.say;
  }
  // Only asks for the lists when the sentence could be about them.
  if (/^(file|mark|put|add|save|keep) (this|it|that)\b/.test(t)) {
    const into = hearFiling(text, (await api.collections().catch(() => [])).map((c) => c.name));
    const file = into ? openNow() : null;
    if (into && file) return `${file.name} is in ${await api.collectionPut(file.taskId, file.path, into)}.`;
  }
  if (/^(start|use|run|open|show)\b/.test(t)) {
    const { selected, tasks } = getState();
    const m = hearMethod(t, await api.methodsList(selected ? tasks[selected]?.cwd : null).catch(() => []));
    if (m) {
      await inFront();
      openMethods({ page: "library", id: m.id });
      return `${m.name}. Say what it should work on, then press Start.`;
    }
  }
  return null;
}

/**
 * Words that go to a session while a beat or a scene is open: they go to the
 * session that made it, with the file named, so "make it sadder" needs no more.
 */
export function aboutOpen(text: string): { taskId: string; text: string } | null {
  const c = document.hasFocus() ? controls() : null;
  if (!c?.owner?.taskId || !getState().tasks[c.owner.taskId] || !aboutThis(toApp(text).t)) return null;
  return { taskId: c.owner.taskId, text: `${text}\n\nOpen in the Studio: ${c.owner.path}` };
}
