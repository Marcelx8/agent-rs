import { APP } from "../name.ts";

/** Where every setting lives, for the menu on the left of Settings and its search. */

export type SectionId =
  | "general"
  | "replies"
  | "sessions"
  | "local"
  | "voice"
  | "commands"
  | "companion"
  | "pictures"
  | "screen"
  | "about";

export const SECTIONS: { id: SectionId; title: string; about: string }[] = [
  { id: "general", title: "General", about: `How ${APP} looks and how you send a message.` },
  { id: "replies", title: "Replies", about: "How the AI talks to you. Claude and local sessions use this. Open sessions pick it up with your next message." },
  { id: "sessions", title: "Sessions", about: "What a new session starts with, and what happens when one gets long." },
  { id: "local", title: "Local model", about: "A model on your own computer, through llama-server." },
  { id: "voice", title: "Voice", about: "Replies read aloud, and the mic that types for you." },
  { id: "commands", title: "Voice commands", about: `Talk to ${APP} from any app.` },
  { id: "companion", title: "Companion", about: "The floating orb listens without a key. Start it with the orb button at the top of the session list." },
  { id: "pictures", title: "Pictures", about: "Pasted and captured pictures are made smaller before they're sent, because their size decides what they cost." },
  { id: "screen", title: "Screen", about: "What the main session may see and do in the windows of your other apps." },
  { id: "about", title: "About", about: "This build, and where it keeps things." },
];

/** `label` is the name on screen; `words` are other things someone might type to find it. */
export const SETTINGS: { section: SectionId; label: string; words?: string }[] = [
  { section: "general", label: "Theme", words: "dark light system appearance" },
  { section: "general", label: "Colour theme", words: "color colors palette look accent switchboard ink black white monochrome tide cyan heather purple green plum pink walnut brown warm" },
  { section: "general", label: "Send with Enter", words: "ctrl shift new line composer keyboard" },

  { section: "replies", label: "Reply length", words: "brief balanced detailed short long style tone" },
  { section: "replies", label: "React instead of repeating me", words: "emoji reaction thanks" },
  { section: "replies", label: "Push back on ideas that look like mistakes", words: "pushback disagree challenge" },
  { section: "replies", label: "Open new work beside the chat", words: "studio preview auto show files 3d video sound page" },
  { section: "replies", label: "Teach Claude the Studio's beats and 3D", words: "skills plugin music scene model format" },
  { section: "replies", label: "Point out loops, skills and better tools", words: "notice nudge suggestion hint repeat habit tip" },
  { section: "replies", label: "Forget what it noticed", words: "habits privacy clear history requests skills" },
  { section: "replies", label: "Preferences it keeps", words: "learned memory remember rules keep" },

  { section: "sessions", label: "Agent for new sessions", words: "claude codex chatgpt gemini default" },
  { section: "sessions", label: "Trust level for new sessions", words: "permissions approve ask edits default" },
  { section: "sessions", label: "Run new sessions in", words: "wsl windows linux" },
  { section: "sessions", label: "When a conversation gets long", words: "context tokens compact fresh carry on memory notes cost cheaper" },
  { section: "sessions", label: "Long means", words: "context tokens limit size carry on fresh" },
  { section: "sessions", label: "Agents and sign-in", words: "login account model install path" },

  { section: "local", label: "ComfyUI address", words: "url port pictures images songs 3d lora workflow" },
  { section: "local", label: "ComfyUI folder", words: "path drive portable start models checkpoints loras where" },
  { section: "local", label: "llama-server address", words: "url port llama.cpp gguf" },
  { section: "local", label: "Run everything locally", words: "offline claude off local only" },

  { section: "voice", label: "Kokoro and Whisper", words: "engine built in servers download speech models storage folder" },
  { section: "voice", label: "Kokoro address", words: "server url port" },
  { section: "voice", label: "Whisper address", words: "server url port" },
  { section: "voice", label: "Read new replies aloud", words: "speak tts auto read" },
  { section: "voice", label: "Voice blend", words: "american british female male tts" },
  { section: "voice", label: "Speed", words: "faster slower rate reading" },
  { section: "voice", label: "Pause after a full stop", words: "sentence gap" },
  { section: "voice", label: "Language you speak", words: "afrikaans english auto dictation mic microphone" },
  { section: "voice", label: "Speech model", words: "whisper turbo small base size gpu accuracy dictation mic microphone" },
  { section: "voice", label: "App names it learnt", words: "teach open mishears" },

  { section: "commands", label: "Hold a key and talk", words: "push to talk ptt hotkey voice commands" },
  { section: "commands", label: "Key to hold", words: "shortcut hotkey ctrl alt v" },
  { section: "commands", label: "Filter out background noise", words: "denoise fan mic microphone" },
  { section: "commands", label: "How strict it listens", words: "sensitivity threshold vad mic microphone" },
  { section: "commands", label: "Shortest speech it listens to", words: "minimum length vad" },
  { section: "commands", label: "Read the answer as it's written", words: "speak stream aloud tts" },
  { section: "commands", label: "Model for quick questions", words: "haiku sonnet fast" },

  { section: "companion", label: "When it listens", words: "orb wake hands-free always" },
  { section: "companion", label: "Where the orb starts", words: "position place default corner screen monitor side pin spot" },
  { section: "companion", label: "Wake words", words: "hey claude orb phrase teach" },

  { section: "pictures", label: "Longest side of a picture you send", words: "image size tokens cost screenshot" },
  { section: "pictures", label: "Read the text in pictures", words: "ocr image words" },
  { section: "pictures", label: "Send only the text when that's enough", words: "ocr image tokens" },
  { section: "pictures", label: "Number the buttons and fields in captured windows", words: "marks capture" },

  { section: "screen", label: "Let the main session read the screen", words: "accessibility windows see" },
  { section: "screen", label: "Let the main session press, scroll and type there too", words: "click mouse keyboard actions control" },
  { section: "screen", label: "Ask before", words: "approve approval confirm card risky every action permission screen" },
  { section: "screen", label: "Remember finished screen steps for voice", words: "routines replay repeat" },
  { section: "screen", label: "Do spoken screen tasks with the hands planner", words: "haiku voice tasks" },

  { section: "about", label: "Build", words: "version commit" },
  { section: "about", label: "Tasks and logs", words: "data folder files path" },
];

/** What gets the keyboard when search goes to a setting: the choice that's picked, or else its first control. */
export const startOf = (row: ParentNode) =>
  row.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
  row.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), select, textarea");

/** The companion is not in the Mac app. */
export const hiddenSections = (mac: boolean): SectionId[] => (mac ? ["companion"] : []);

/** Settings that hold every word typed, the ones with it in their name first. */
export function findSettings(query: string, hidden: SectionId[] = []) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return SETTINGS.filter((s) => !hidden.includes(s.section))
    .map((s) => {
      const name = s.label.toLowerCase();
      const all = `${name} ${SECTIONS.find((x) => x.id === s.section)!.title.toLowerCase()} ${s.words ?? ""}`;
      return { ...s, hit: words.every((w) => all.includes(w)), named: words.every((w) => name.includes(w)) };
    })
    .filter((s) => s.hit)
    .sort((a, b) => Number(b.named) - Number(a.named));
}
