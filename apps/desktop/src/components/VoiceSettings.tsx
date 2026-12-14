import { useEffect, useState } from "react";
import { AudioLines, RefreshCw } from "lucide-react";
import { api, type VoicePart, type VoiceSettings, type VoiceStatus } from "../api";
import { KNOWN_VOICES, preview, VOICE_GROUPS, voiceName } from "../voice";
import { Button, Field, inputClass, Toggle } from "./ui";

const SAMPLE = "The build passed. Your release is ready at 9:30, and it cost $4.20 to run.";

/** Kokoro reads replies aloud; Whisper types what you say. Both run on this computer. */
export function VoiceSection({ voice, onChange }: { voice: VoiceSettings; onChange: (v: VoiceSettings) => void }) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [trying, setTrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = () => {
    setChecking(true);
    api
      .voiceStatus()
      .then(setStatus)
      .catch(() => setStatus(null))
      .finally(() => setChecking(false));
  };
  useEffect(check, []);

  const offered = status?.voices.length ? status.voices : KNOWN_VOICES;
  const set = (p: Partial<VoiceSettings>) => onChange({ ...voice, ...p });

  // One row per accent and voice type, so a blend can mix US and UK, male and female.
  const partFor = (prefix: string) => voice.voices.find((v) => v.id.startsWith(prefix));
  const setPart = (prefix: string, part: VoicePart | null) => {
    const rest = voice.voices.filter((v) => !v.id.startsWith(prefix));
    set({ voices: part ? [...rest, part] : rest });
  };

  const tryIt = async () => {
    setTrying(true);
    setError(null);
    try {
      await preview(SAMPLE, voice);
    } catch (e) {
      setError(String(e));
    } finally {
      setTrying(false);
    }
  };

  return (
    <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
      <legend className="px-1 text-[13px] font-medium">Voice</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
        <Running label="Kokoro, for reading aloud" ok={status?.kokoro.running} />
        <Running label="Whisper, for the mic" ok={status?.whisper.running} />
        <Button small tone="quiet" onClick={check} disabled={checking}>
          <RefreshCw className={checking ? "animate-spin" : ""} />
          Check again
        </Button>
      </div>
      {status && (!status.kokoro.running || !status.whisper.running) && (
        <p className="text-[12px] text-muted">Start them yourself; the guide has the commands. agent-rs only talks to them on this computer.</p>
      )}

      <div>
        <p className="text-[13px]">Voice blend</p>
        <p className="text-[12px] text-muted mb-2">Pick up to one voice of each kind. Their shares set how much each one comes through.</p>
        <div className="space-y-1.5">
          {VOICE_GROUPS.map((g) => {
            const part = partFor(g.prefix);
            const choices = offered.filter((id) => id.startsWith(g.prefix));
            return (
              <div key={g.prefix} className="grid grid-cols-[92px_1fr_120px_28px] items-center gap-2">
                <span className="text-[12.5px] text-muted">{g.label}</span>
                <select
                  className={inputClass}
                  aria-label={`${g.label} voice`}
                  value={part?.id ?? ""}
                  onChange={(e) => setPart(g.prefix, e.target.value ? { id: e.target.value, weight: part?.weight ?? 1 } : null)}
                >
                  <option value="">None</option>
                  {choices.map((id) => (
                    <option key={id} value={id}>
                      {voiceName(id)}
                    </option>
                  ))}
                </select>
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  disabled={!part}
                  aria-label={`${g.label} share`}
                  value={part?.weight ?? 1}
                  onChange={(e) => part && setPart(g.prefix, { ...part, weight: +e.target.value })}
                  className="accent-[var(--c-accent)] disabled:opacity-40"
                />
                <span className="text-[12px] tabular-nums text-muted">{part ? `×${part.weight}` : ""}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Button small onClick={tryIt} disabled={trying || !voice.voices.length}>
            <AudioLines className={trying ? "animate-pulse" : ""} />
            Try this voice
          </Button>
          {!voice.voices.length && <span className="text-[12px] text-muted">Pick at least one voice.</span>}
          {error && <span className="text-[12px] text-err">{error}</span>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Slider label="Speed" value={voice.speed} min={0.5} max={2} step={0.05} show={(v) => `${v.toFixed(2)}×`} onChange={(speed) => set({ speed })} />
        <Slider
          label="Pause after a full stop"
          value={voice.pauseMs}
          min={0}
          max={1500}
          step={50}
          show={(v) => (v ? `${(v / 1000).toFixed(2)} s` : "None")}
          onChange={(pauseMs) => set({ pauseMs })}
        />
      </div>

      <Toggle
        checked={voice.autoRead}
        onChange={(autoRead) => set({ autoRead })}
        label="Read new replies aloud"
        hint="When a session you're looking at finishes, its last reply is read. Code, tables, links and commit ids are skipped; times and amounts are read."
      />

      <div className="grid grid-cols-[1fr_1fr_110px] gap-3">
        <Field label="Kokoro address">
          <input className={inputClass} value={voice.kokoroUrl} onChange={(e) => set({ kokoroUrl: e.target.value })} placeholder="http://127.0.0.1:8880" />
        </Field>
        <Field label="Whisper address">
          <input className={inputClass} value={voice.whisperUrl} onChange={(e) => set({ whisperUrl: e.target.value })} placeholder="http://127.0.0.1:8081" />
        </Field>
        <Field label="Language">
          <input
            className={inputClass}
            value={voice.whisperLanguage}
            onChange={(e) => set({ whisperLanguage: e.target.value })}
            placeholder="en"
            title="A language code such as en or af, or auto to detect it"
          />
        </Field>
      </div>
    </fieldset>
  );
}

function Running({ label, ok }: { label: string; ok: boolean | undefined }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-2 rounded-full ${ok ? "bg-run" : ok === false ? "bg-line" : "bg-line animate-pulse"}`} aria-hidden />
      {label}
      <span className="text-muted">{ok ? "is running" : ok === false ? "isn't running" : ""}</span>
    </span>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex justify-between text-[13px]">
        {label}
        <span className="text-[12px] tabular-nums text-muted">{show(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-1 w-full accent-[var(--c-accent)]" />
    </label>
  );
}
