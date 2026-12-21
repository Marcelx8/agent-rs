import { useEffect, useState } from "react";
import { Mic, X } from "lucide-react";
import { api, type VoiceSettings } from "../api";
import { hearOnce } from "../commands";
import { startCompanion, stopCompanion, useCompanionOn } from "../companion";
import { teachable, wakeSplit, words } from "../wake";
import { Button, inputClass, Row } from "./ui";

/** How many times you say the wake words when teaching them. */
const TAKES = 4;
/** Taught versions kept per wake phrase. */
const MAX_TAUGHT = 12;
/** Wake phrases to pick from; the first ones Whisper tends to hear well. */
export const WAKE_PRESETS = ["Hey Claude", "Hey Computer", "Okay agent"];
/** Words said before an app's name that aren't part of it. */
const OPEN_WORDS = new Set(["open", "start", "launch", "run", "show", "please"]);

/**
 * The mic is shared: while teaching, the companion's listening stops, and
 * it starts again after. Runs `work` with the companion off.
 */
async function withMic<T>(companionOn: boolean, work: () => Promise<T>): Promise<T> {
  if (companionOn) await stopCompanion();
  try {
    return await work();
  } finally {
    if (companionOn) void startCompanion();
  }
}

/** A thin bar that moves with the mic's level while it listens. */
function Level({ level }: { level: number }) {
  return (
    <span className="inline-block h-1.5 w-24 rounded-full bg-line overflow-hidden align-middle" aria-hidden>
      <span className="block h-full bg-accent transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
    </span>
  );
}

/**
 * Say the wake words a few times; what Whisper types for them in your
 * voice ("Take load" for "Hey Claude") is kept and wakes it from then on.
 */
export function TeachWake({ voice, onChange }: { voice: VoiceSettings; onChange: (v: VoiceSettings) => void }) {
  const companionOn = useCompanionOn();
  const wake = voice.wakeWord.trim() || "Hey Claude";
  const mine = voice.wakeHeardFor.trim().toLowerCase() === wake.toLowerCase();
  const taught = mine ? voice.wakeHeard : [];
  const [take, setTake] = useState(0);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState<string[]>([]);
  const [note, setNote] = useState("");

  const teach = () =>
    void withMic(companionOn, async () => {
      setNote("");
      const got: string[] = [];
      setHeard([]);
      try {
        for (let i = 1; i <= TAKES; i++) {
          setTake(i);
          const text = await hearOnce(setLevel);
          got.push(text);
          setHeard([...got]);
        }
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
      } finally {
        setTake(0);
        setLevel(0);
      }
      // Keep what it wouldn't already wake on, if it's long enough to be safe.
      const keep = new Set(taught);
      let fine = 0;
      let short = 0;
      for (const t of got) {
        if (!t) continue;
        if (wakeSplit(t, wake).woke) fine++;
        else if (teachable(t)) keep.add(words(t).join(" "));
        else short++;
      }
      const next = [...keep].slice(-MAX_TAUGHT);
      const added = next.length - taught.length;
      if (got.length) onChange({ ...voice, wakeHeard: next, wakeHeardFor: wake });
      const parts = [];
      if (added > 0) parts.push(`Learnt ${added} new way${added === 1 ? "" : "s"} it hears "${wake}".`);
      if (fine) parts.push(`${fine} of ${got.length} already worked.`);
      if (short) parts.push(`${short} ${short === 1 ? "was" : "were"} too short to use safely, since everyday speech could start the same way.`);
      if (!got.some(Boolean)) parts.push("It didn't hear anything. Check the mic and try again.");
      if (parts.length) setNote(parts.join(" "));
    });

  const drop = (t: string) => onChange({ ...voice, wakeHeard: taught.filter((x) => x !== t), wakeHeardFor: wake });

  return (
    <div className="space-y-2">
      <p className="text-[12px] text-muted">
        If it misses "{wake}" in your voice, teach it: say the wake words {TAKES} times, each on its own, and what it hears is kept.
        {companionOn ? " The companion stops listening while you do, and starts again after." : ""}
      </p>
      <div className="flex items-center gap-3">
        <Button small onClick={teach} disabled={take > 0}>
          <Mic />
          {take > 0 ? `Say "${wake}" (${take} of ${TAKES})` : taught.length ? "Teach it again" : "Teach the wake words"}
        </Button>
        {take > 0 && <Level level={level} />}
      </div>
      {heard.length > 0 && (
        <p className="text-[12px] text-muted">
          Heard: {heard.map((h, i) => <span key={i}>{i ? ", " : ""}"{h || "nothing"}"</span>)}
        </p>
      )}
      {note && <p className="text-[12px] text-muted">{note}</p>}
      {taught.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Taught wake words">
          {taught.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 rounded-md border border-line px-2 h-6 text-[12px]">
              {t}
              <button type="button" className="text-muted hover:text-text" aria-label={`Forget "${t}"`} onClick={() => drop(t)}>
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Names Whisper hears for apps in your voice ("water" for WhatsApp): learnt
 * when you say yes to "Open WhatsApp?", or taught here.
 */
export function LearntApps() {
  const companionOn = useCompanionOn();
  const [names, setNames] = useState<Record<string, string>>({});
  const [app, setApp] = useState("");
  const [take, setTake] = useState(0);
  const [level, setLevel] = useState(0);
  const [note, setNote] = useState("");
  const load = () => void api.heardApps().then(setNames).catch(() => {});
  useEffect(load, []);

  const teach = () =>
    void withMic(companionOn, async () => {
      const name = app.trim();
      if (!name) return;
      setNote("");
      const learnt: string[] = [];
      let right = 0;
      try {
        for (let i = 1; i <= 3; i++) {
          setTake(i);
          const said = words(await hearOnce(setLevel));
          while (said.length && OPEN_WORDS.has(said[0])) said.shift();
          const heard = said.join(" ");
          if (!heard) continue;
          if (heard.replace(/\s+/g, "") === words(name).join("")) right++;
          else if (!learnt.includes(heard)) {
            await api.rememberHeardApp(heard, name);
            learnt.push(heard);
          }
        }
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
      } finally {
        setTake(0);
        setLevel(0);
      }
      load();
      if (learnt.length) setNote(`Learnt ${learnt.map((h) => `"${h}"`).join(", ")} as ${name}.`);
      else if (right) setNote(`It heard "${name}" right, so there's nothing to learn.`);
    });

  const entries = Object.entries(names);
  return (
    <Row
      label="App names it learnt"
      hint={`When it mishears an app's name and you say yes to its guess ("Open WhatsApp?"), it remembers what it heard. You can also teach a name here: type it, then say "open" and the name three times.`}
      wide
    >
      {(ids) => (
        <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          {...ids}
          className={`${inputClass} max-w-[180px]`}
          value={app}
          placeholder="WhatsApp"
          onChange={(e) => setApp(e.target.value)}
        />
        <Button small onClick={teach} disabled={take > 0 || !app.trim()}>
          <Mic />
          {take > 0 ? `Say "open ${app.trim()}" (${take} of 3)` : "Teach it"}
        </Button>
        {take > 0 && <Level level={level} />}
      </div>
      {note && <p className="text-[12px] text-muted">{note}</p>}
      {entries.length > 0 && (
        <ul className="space-y-1" aria-label="Learnt app names">
          {entries.map(([heard, name]) => (
            <li key={heard} className="flex items-center gap-2 text-[12px]">
              <span>
                "{heard}" opens {name}
              </span>
              <button
                type="button"
                className="text-muted hover:text-text"
                aria-label={`Forget "${heard}"`}
                onClick={() => void api.forgetHeardApp(heard).then(load)}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
        </div>
      )}
    </Row>
  );
}
