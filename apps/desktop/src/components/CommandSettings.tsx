import { useRef, useState, type KeyboardEvent } from "react";
import type { ImageSettings, VoiceSettings } from "../api";
import { DEFAULT_MAX_SIDE, tokensFor } from "../compose";
import { keyCatcher } from "../keyCatch";
import { SPOTS, spotAfter, spotIndex, type OrbSpot } from "../orbSpot";
import { isMac, isWindows } from "../platform";
import { Group, inputClass, Row, Segments, Slider, TextInput, Toggle } from "./ui";
import { TeachWake, WAKE_PRESETS } from "./Teach";
import { APP } from "../name";

/**
 * The key you hold. It listens only after a click or Enter, for one press:
 * the new key is saved at once, so a shortcut meant for the app mustn't land here.
 */
function KeyBox({
  ids,
  value,
  disabled,
  bad,
  onChange,
  onTaken,
}: {
  ids: object;
  value: string;
  disabled: boolean;
  bad: boolean;
  onChange: (key: string) => void;
  /** Another app got this combination instead; null when it listens again. */
  onTaken: (key: string | null) => void;
}) {
  const [listening, setListening] = useState(false);
  const keys = useRef(keyCatcher());
  return (
    <button
      type="button"
      {...ids}
      disabled={disabled}
      className={`${inputClass} !w-[160px] text-[12.5px] text-center disabled:opacity-50 ${listening ? "!border-accent text-muted" : "font-mono"} ${bad ? "!border-err" : ""}`}
      onClick={() => {
        keys.current = keyCatcher();
        onTaken(null);
        setListening(true);
      }}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (!listening || e.key === "Tab") return;
        e.preventDefault();
        e.stopPropagation();
        const key = e.key === "Escape" ? null : keys.current.down(e);
        if (key) onChange(key);
        if (key || e.key === "Escape") setListening(false);
      }}
      onKeyUp={(e) => {
        const key = listening && keys.current.up(e);
        if (!key) return;
        setListening(false);
        // agent-rs holds its own key, so that one doesn't get here either.
        if (key !== value) onTaken(key);
      }}
    >
      {listening ? "Press the keys" : value}
    </button>
  );
}

/** Push-to-talk voice commands: the key, how strict the listening is, and where answers go. */
export function CommandsSection({
  voice,
  onChange,
  keyError,
}: {
  voice: VoiceSettings;
  onChange: (p: Partial<VoiceSettings>) => void;
  keyError: string | null;
}) {
  const set = onChange;
  const [taken, setTaken] = useState<string | null>(null);
  const problem = taken ? `Another app seems to be using ${taken}: the press went there. Your key is still ${voice.hotkey}.` : keyError;
  return (
    <>
      <Group title="Push to talk">
        <Toggle
          checked={voice.commands}
          onChange={(commands) => set({ commands })}
          label="Hold a key and talk"
          hint={`Works from any app. Say "stop", "switch to" a session, "capture" an app, "quick question…", or just a message for the session you're in. Pressing the key stops anything being read aloud; work is only cancelled when you say "cancel".`}
        />
        <Row
          label="Key to hold"
          disabled={!voice.commands}
          hint={
            problem ? (
              <span className="text-err-ink" role="alert">{problem}</span>
            ) : (
              `Click the box, then press the keys together. The key out of the box is Ctrl+Alt+V. If another app already uses a key, ${APP} says so here.`
            )
          }
        >
          {(ids) => (
            <KeyBox ids={ids} value={voice.hotkey} disabled={!voice.commands} bad={!!problem} onChange={(hotkey) => set({ hotkey })} onTaken={setTaken} />
          )}
        </Row>
      </Group>

      <Group title={isMac ? "Listening" : "Listening, for the key and the companion"}>
        <Toggle
          checked={voice.denoise}
          onChange={(denoise) => set({ denoise })}
          label="Filter out background noise"
          hint="Removes fans, typing and room noise before listening for speech, on top of the noise filter the mic already has."
        />
        <Slider
          label="How strict it listens"
          hint="Stricter ignores more noise. Looser catches quieter speech."
          value={voice.vadThreshold}
          min={0.3}
          max={0.9}
          step={0.05}
          show={(v) => (v >= 0.7 ? `Strict, ${v.toFixed(2)}` : v <= 0.45 ? `Loose, ${v.toFixed(2)}` : v.toFixed(2))}
          onChange={(vadThreshold) => set({ vadThreshold })}
        />
        <Slider
          label="Shortest speech it listens to"
          hint="For hands-free listening. With the voice key held, a quick word like &quot;stop&quot; always counts."
          value={voice.minSpeechMs}
          min={100}
          max={1000}
          step={50}
          show={(v) => `${(v / 1000).toFixed(2)} s`}
          onChange={(minSpeechMs) => set({ minSpeechMs })}
        />
      </Group>

      <Group title="Answers">
        <Toggle
          checked={voice.speakReplies}
          onChange={(speakReplies) => set({ speakReplies })}
          label="Read the answer as it's written"
          hint="After a spoken message, the reply is read a sentence at a time while Claude is still writing it."
        />
        <Row
          label="Model for quick questions"
          hint={`"Quick question…" goes to a session called Quick questions on this model, kept ready so it answers fast.`}
        >
          {(ids) => (
            <select {...ids} className={`${inputClass} !w-[160px]`} value={voice.quickModel} onChange={(e) => set({ quickModel: e.target.value })}>
              <option value="haiku">Haiku (fastest)</option>
              <option value="sonnet">Sonnet</option>
            </select>
          )}
        </Row>
      </Group>
    </>
  );
}

/** A small screen with the places the orb can start in. One you dragged it to shows as well. */
function SpotPicker({ value, onChange }: { value: OrbSpot; onChange: (s: OrbSpot) => void }) {
  const at = spotIndex(value);
  const go = (i: number) => onChange({ x: SPOTS[i].x, y: SPOTS[i].y, screen: null });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const from = [...e.currentTarget.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
    const next = spotAfter(from, e.key);
    if (next === from) return;
    go(next);
    e.currentTarget.querySelectorAll("button")[next].focus();
  };
  const inside = (v: number) => Math.min(1, Math.max(0, v));
  const spot = (x: number, y: number) => ({ left: `${10 + inside(x) * 80}%`, top: `${15 + inside(y) * 70}%` });
  return (
    <div className="flex items-end gap-3">
      <div role="radiogroup" aria-label="Where the orb starts" onKeyDown={onKeyDown} className="relative w-[176px] h-[99px] rounded-md border border-line bg-base">
        {SPOTS.map((o, i) => (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={i === at}
            aria-label={o.label}
            title={o.label}
            tabIndex={i === at || (at < 0 && i === SPOTS.length - 1) ? 0 : -1}
            onClick={() => go(i)}
            style={spot(o.x, o.y)}
            className="group absolute grid place-items-center size-7 -translate-x-1/2 -translate-y-1/2 rounded-full"
          >
            <span className={`rounded-full ${i === at ? "size-4 bg-accent" : "size-2 bg-muted/50 group-hover:bg-text"}`} />
          </button>
        ))}
        {at < 0 && <span aria-hidden style={spot(value.x, value.y)} className="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent pointer-events-none" />}
      </div>
      <span className="text-[13px] text-muted">{at < 0 ? "Where you kept it" : SPOTS[at].label}</span>
    </div>
  );
}

/** Companion mode: the floating orb that listens hands-free. */
export function CompanionSection({ voice, onChange }: { voice: VoiceSettings; onChange: (p: Partial<VoiceSettings>) => void }) {
  const set = onChange;
  const wake = voice.companionListen === "wake";
  return (
    <Group>
      <Row
        label="Where the orb starts"
        wide
        hint="Pick a place, or drag the orb to where you want it, hover over it and click the pin. Its answers show on the side with room for them."
      >
        {() => <SpotPicker value={voice.companionSpot} onChange={(companionSpot) => set({ companionSpot })} />}
      </Row>
      <Row
        label="When it listens"
        wide
        hint={
          wake
            ? "It ignores everything until it hears the wake words. For a few seconds after an answer, a follow-up needs no wake words."
            : `Anything it hears is taken as a request, so it suits a quiet room. While it's reading an answer, only "stop" or "pause" count, so its own voice isn't taken as you.`
        }
      >
        {() => (
          <Segments
            label="When it listens"
            value={voice.companionListen}
            options={[
              { value: "wake", label: "Only after the wake words (suggested)" },
              { value: "open", label: "Everything I say is for it" },
            ]}
            onChange={(companionListen) => set({ companionListen })}
          />
        )}
      </Row>
      {wake && (
        <Row
          label="Wake words"
          wide
          hint={`Say them before a request, or on their own and then the request. Whisper often mishears a short name on its own. A phrase with clear, common words, such as "Hey Computer" or "Okay agent", usually wakes it more reliably.`}
        >
          {(ids) => (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {WAKE_PRESETS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={voice.wakeWord.trim().toLowerCase() === w.toLowerCase()}
                    className="h-8 rounded-md border border-line px-2.5 text-[13px] aria-pressed:border-accent aria-pressed:text-text text-muted hover:text-text"
                    onClick={() => set({ wakeWord: w })}
                  >
                    {w}
                  </button>
                ))}
                <TextInput {...ids} className="!w-[180px]" value={voice.wakeWord} onCommit={(wakeWord) => set({ wakeWord })} />
              </div>
              <TeachWake voice={voice} onChange={onChange} />
            </div>
          )}
        </Row>
      )}
    </Group>
  );
}

/** How pasted and captured pictures are made smaller before they're sent. */
export function PicturesSection({ images, onChange }: { images: ImageSettings; onChange: (p: Partial<ImageSettings>) => void }) {
  const set = onChange;
  const example = tokensFor(2560, 1440);
  const now = tokensFor(images.maxSide, Math.round((images.maxSide * 1440) / 2560));
  return (
    <Group>
      <Slider
        label="Longest side of a picture you send"
        hint={`A 2560 × 1440 screenshot costs about ${example.toLocaleString()} tokens as it is, and about ${now.toLocaleString()} at this size. Each picture can still be sent at its original size.`}
        value={images.maxSide}
        min={640}
        max={2560}
        step={64}
        show={(v) => `${v} px${v === DEFAULT_MAX_SIDE ? " (suggested)" : ""}`}
        onChange={(maxSide) => set({ maxSide })}
      />
      <Toggle
        checked={images.readText}
        onChange={(readText) => set({ readText })}
        label="Read the text in pictures"
        hint={isWindows ? "Windows reads the words on this computer and they go with the picture, so Claude doesn't have to make them out." : "Works on Windows only for now."}
      />
      <Toggle
        checked={images.readText && images.textWhenEnough}
        disabled={!images.readText}
        onChange={(textWhenEnough) => set({ textWhenEnough })}
        label="Send only the text when that's enough"
        hint="For pictures that are mostly words, like an error or a page of text, the picture itself is left out. You can turn it back on for each one."
      />
      <Toggle
        checked={images.marks}
        onChange={(marks) => set({ marks })}
        label="Number the buttons and fields in captured windows"
        hint={'So you and Claude can say "press 4" instead of describing where it is.'}
      />
    </Group>
  );
}
