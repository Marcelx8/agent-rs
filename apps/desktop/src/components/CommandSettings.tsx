import type { KeyboardEvent } from "react";
import type { ImageSettings, VoiceSettings } from "../api";
import { DEFAULT_MAX_SIDE, tokensFor } from "../compose";
import { isWindows } from "../platform";
import { Field, inputClass, Toggle } from "./ui";
import { Slider } from "./VoiceSettings";
import { TeachWake, WAKE_PRESETS } from "./Teach";

/** "Ctrl+Alt+V" from a key press, in the form the hotkey wants. */
function accelerator(e: KeyboardEvent): string | null {
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean) as string[];
  const c = e.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) key = c;
  else if (["Space", "Backquote", "Pause", "ScrollLock", "Insert", "Home", "End", "PageUp", "PageDown"].includes(c)) key = c;
  if (!key) return null;
  // A bare letter would fire while you type, so letters need a modifier.
  if (!mods.length && !/^F\d/.test(key) && !["Pause", "ScrollLock", "Insert"].includes(key)) return null;
  return [...mods, key].join("+");
}

/** Push-to-talk voice commands: the key, how strict the listening is, and where answers go. */
export function CommandsSection({
  voice,
  onChange,
  keyError,
}: {
  voice: VoiceSettings;
  onChange: (v: VoiceSettings) => void;
  keyError: string | null;
}) {
  const set = (p: Partial<VoiceSettings>) => onChange({ ...voice, ...p });
  return (
    <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
      <legend className="px-1 text-[13px] font-medium">Voice commands</legend>
      <Toggle
        checked={voice.commands}
        onChange={(commands) => set({ commands })}
        label="Hold a key and talk"
        hint={`Works from any app. Say "stop", "switch to" a session, "capture" an app, "quick question…", or just a message for the session you're in. Pressing the key stops anything being read aloud; work is only cancelled when you say "cancel".`}
      />
      {voice.commands && (
        <>
          <Field label="Key to hold" hint={keyError ? <span className="text-err">{keyError}</span> : "Click the box, then press the keys together. The key out of the box is Ctrl+Alt+V. If another app already uses a key, agent-rs says so when you save."}>
            <input
              className={`${inputClass} max-w-[220px]`}
              value={voice.hotkey}
              readOnly
              onKeyDown={(e) => {
                if (e.key === "Tab") return;
                e.preventDefault();
                const a = accelerator(e);
                if (a) set({ hotkey: a });
              }}
              aria-label="Key to hold for voice commands"
            />
          </Field>
          <Toggle
            checked={voice.denoise}
            onChange={(denoise) => set({ denoise })}
            label="Filter out background noise"
            hint="Removes fans, typing and room noise before listening for speech, on top of the noise filter the mic already has."
          />
          <div className="grid grid-cols-2 gap-3">
            <Slider
              label="How strict it listens"
              value={voice.vadThreshold}
              min={0.3}
              max={0.9}
              step={0.05}
              show={(v) => (v >= 0.7 ? `Strict, ${v.toFixed(2)}` : v <= 0.45 ? `Loose, ${v.toFixed(2)}` : v.toFixed(2))}
              onChange={(vadThreshold) => set({ vadThreshold })}
            />
            <Slider
              label="Shortest speech it listens to"
              value={voice.minSpeechMs}
              min={100}
              max={1000}
              step={50}
              show={(v) => `${(v / 1000).toFixed(2)} s`}
              onChange={(minSpeechMs) => set({ minSpeechMs })}
            />
          </div>
          <Toggle
            checked={voice.speakReplies}
            onChange={(speakReplies) => set({ speakReplies })}
            label="Read the answer as it's written"
            hint="After a spoken message, the reply is read a sentence at a time while Claude is still writing it."
          />
          <Field label="Model for quick questions" hint={`"Quick question…" goes to a session called Quick questions on this model, kept ready so it answers fast.`}>
            <select className={`${inputClass} max-w-[180px]`} value={voice.quickModel} onChange={(e) => set({ quickModel: e.target.value })}>
              <option value="haiku">Haiku (fastest)</option>
              <option value="sonnet">Sonnet</option>
            </select>
          </Field>
        </>
      )}
    </fieldset>
  );
}

/** Companion mode: the floating orb that listens hands-free. */
export function CompanionSection({ voice, onChange }: { voice: VoiceSettings; onChange: (v: VoiceSettings) => void }) {
  const set = (p: Partial<VoiceSettings>) => onChange({ ...voice, ...p });
  return (
    <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
      <legend className="px-1 text-[13px] font-medium">Companion</legend>
      <p className="text-[12px] text-muted -mt-1">
        The orbit button at the top of the session list shrinks agent-rs to a small orb that floats over your other apps. The mic stays on, what
        you say is handled like a voice command, and answers are read out. Click the orb to come back. It uses the noise filter and the listening
        settings above.
      </p>
      <Field label="When it listens">
        <select
          className={`${inputClass} max-w-[320px]`}
          value={voice.companionListen}
          onChange={(e) => set({ companionListen: e.target.value as VoiceSettings["companionListen"] })}
        >
          <option value="wake">Only after the wake words (suggested)</option>
          <option value="open">Everything I say is for it</option>
        </select>
      </Field>
      {voice.companionListen === "wake" ? (
        <Field
          label="Wake words"
          hint="Say them before a request, or on their own and then the request. For a few seconds after an answer, a follow-up needs no wake words."
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {WAKE_PRESETS.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={voice.wakeWord.trim().toLowerCase() === w.toLowerCase()}
                  className="h-7 rounded-md border border-line px-2 text-[13px] aria-pressed:border-accent aria-pressed:text-text text-muted hover:text-text"
                  onClick={() => set({ wakeWord: w })}
                >
                  {w}
                </button>
              ))}
              <input
                className={`${inputClass} max-w-[180px]`}
                value={voice.wakeWord}
                onChange={(e) => set({ wakeWord: e.target.value })}
                aria-label="Wake words"
              />
            </div>
            <p className="text-[12px] text-muted">
              Whisper often mishears a short name on its own. A phrase with clear, common words, such as "Hey Computer" or "Okay agent",
              usually wakes it more reliably.
            </p>
            <TeachWake voice={voice} onChange={onChange} />
          </div>
        </Field>
      ) : (
        <p className="text-[12px] text-muted">
          Anything it hears is taken as a request, so it suits a quiet room. While it's reading an answer, only "stop" or "pause"
          count, so its own voice isn't taken as you.
        </p>
      )}
    </fieldset>
  );
}

/** How pasted and captured pictures are made smaller before they're sent. */
export function PicturesSection({ images, onChange }: { images: ImageSettings; onChange: (i: ImageSettings) => void }) {
  const set = (p: Partial<ImageSettings>) => onChange({ ...images, ...p });
  const example = tokensFor(2560, 1440);
  const now = tokensFor(images.maxSide, Math.round((images.maxSide * 1440) / 2560));
  return (
    <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
      <legend className="px-1 text-[13px] font-medium">Pictures</legend>
      <Slider
        label="Longest side of a picture you send"
        value={images.maxSide}
        min={640}
        max={2560}
        step={64}
        show={(v) => `${v} px${v === DEFAULT_MAX_SIDE ? " (suggested)" : ""}`}
        onChange={(maxSide) => set({ maxSide })}
      />
      <p className="-mt-2 text-[12px] text-muted">
        A 2560 × 1440 screenshot costs about {example.toLocaleString()} tokens as it is, and about {now.toLocaleString()} at this size. Each picture can still be sent at its original size.
      </p>
      <Toggle
        checked={images.readText}
        onChange={(readText) => set({ readText })}
        label="Read the text in pictures"
        hint={isWindows ? "Windows reads the words on this computer and they go with the picture, so Claude doesn't have to make them out." : "Works on Windows only for now."}
      />
      {images.readText && (
        <Toggle
          checked={images.textWhenEnough}
          onChange={(textWhenEnough) => set({ textWhenEnough })}
          label="Send only the text when that's enough"
          hint="For pictures that are mostly words, like an error or a page of text, the picture itself is left out. You can turn it back on for each one."
        />
      )}
      <Toggle
        checked={images.marks}
        onChange={(marks) => set({ marks })}
        label="Number the buttons and fields in captured windows"
        hint={'So you and Claude can say "press 4" instead of describing where it is.'}
      />
    </fieldset>
  );
}
