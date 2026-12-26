import { useEffect, useState } from "react";
import { AudioLines, Check, Download, RefreshCw, Trash2, X, Zap } from "lucide-react";
import { api, type ModelState, type VoicePart, type VoiceSettings, type VoiceStatus } from "../api";
import { KNOWN_VOICES, preview, VOICE_GROUPS, voiceName } from "../voice";
import { flushSettings } from "../state";
import { busy, cancel, download, mb, needModel, remove, useDownloads } from "../voiceModels";
import { ModelOffer } from "./ModelOffer";
import { LearntApps } from "./Teach";
import { Button, Group, inputClass, Row, Segments, Slider, TextInput, Toggle } from "./ui";
import { APP } from "../name";

const SAMPLE = "The build passed. Your release is ready at 9:30, and it cost $4.20 to run.";

/** Kokoro reads replies aloud; Whisper types what you say. Both run on this computer,
 *  inside the app by default, or as servers of your own. */
export function VoiceSection({ voice, onChange }: { voice: VoiceSettings; onChange: (p: Partial<VoiceSettings>) => void }) {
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
  // The check asks about the saved servers, so save a change to them first.
  useEffect(() => void flushSettings().then(check), [voice.engine, voice.kokoroUrl, voice.whisperUrl]);

  // A download finishing or a model being removed changes what's installed.
  const downloads = useDownloads();
  const finished = Object.entries(downloads)
    .filter(([, p]) => p.phase === "ready")
    .map(([id]) => id)
    .join();
  useEffect(() => {
    if (finished) check();
  }, [finished]);

  const builtin = voice.engine !== "servers";
  const offered = builtin
    ? status?.engine === "builtin" && status.voices.length
      ? status.voices
      : KNOWN_VOICES
    : status?.engine === "servers" && status.voices.length
      ? status.voices
      : KNOWN_VOICES;
  // The Whisper model the language set here would use: English only is smaller and quicker.
  const english = !voice.whisperLanguage.trim() || voice.whisperLanguage.trim().toLowerCase() === "en";
  const size = voice.whisperSize || "base";
  const has = (id: string) => (status?.models ?? []).some((m) => m.id === id && m.installed);
  // Whisper turbo runs on an NVIDIA card, in builds that include it.
  const turboRuns = !!status?.turboBuilt && !status.turboNote;
  const best = turboRuns && has(TURBO) ? "turbo" : has("whisper-small.en") ? "small" : has("whisper-distil-small.en") ? "distil-small" : "base";
  const used = size === "best" ? best : size;
  const whisperId =
    used === "turbo" && status?.turboBuilt ? TURBO : !english ? "whisper-base" : used === "small" ? "whisper-small.en" : used === "distil-small" ? "whisper-distil-small.en" : "whisper-base.en";
  // With "best", the larger English models are offered for download too.
  const offerBig = (id: string) => english && size === "best" && (id === "whisper-small.en" || id === "whisper-distil-small.en" || (id === TURBO && turboRuns));
  const spotter = voice.companionListen !== "open";
  const shown = (status?.models ?? []).filter(
    (m) => m.id === "kokoro" || m.id === whisperId || offerBig(m.id) || (m.id === "silero-vad" && voice.commands) || (m.id === KWS && spotter) || m.installed,
  );
  const sizes = SIZES.filter((z) => (z.id === "turbo" ? !!status?.turboBuilt : english || z.id === "base"));
  const removeModel = (id: string) => {
    remove(id)
      .then(check)
      .catch((e) => setError(String(e)));
  };
  const set = onChange;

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
    <>
      <Group title="Where the voices run">
        <Row label="Kokoro and Whisper" hint="Kokoro reads replies aloud and Whisper types what you say, both on this computer." wide>
          {() => (
            <div className="space-y-2.5">
              <Segments
                label="Where Kokoro and Whisper run"
                value={builtin ? "builtin" : "servers"}
                options={[
                  { value: "builtin", label: "Built into the app" },
                  { value: "servers", label: "My own servers" },
                ]}
                onChange={(engine) => set({ engine })}
              />
              {builtin ? (
                <div className="space-y-1.5">
                  {shown.map((m) => (
                    <ModelRow key={m.id} m={m} whisperId={whisperId} onRemove={() => removeModel(m.id)} />
                  ))}
                  {!status && <p className="text-[12.5px] text-muted">Checking what's downloaded…</p>}
                  <p className="text-[12.5px] leading-snug text-muted pt-1">
                    Each needs a one-time download, loads the first time you use it and is let go after 15 minutes without use.
                    {status?.folder && (
                      <>
                        {" "}
                        They're kept in <span className="break-all">{status.folder}</span>, which every build of {APP} uses, so a new build doesn't download them again.
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
                    <Running label="Kokoro, for reading aloud" ok={status?.engine === "servers" ? status.kokoro.running : undefined} />
                    <Running label="Whisper, for the mic" ok={status?.engine === "servers" ? status.whisper.running : undefined} />
                    <Button small tone="quiet" onClick={check} disabled={checking}>
                      <RefreshCw className={checking ? "animate-spin" : ""} />
                      Check again
                    </Button>
                  </div>
                  {status?.engine !== "servers" ? (
                    <p className="text-[12.5px] text-muted">Checking your servers…</p>
                  ) : (
                    (!status.kokoro.running || !status.whisper.running) && (
                      <p className="text-[12.5px] text-muted">Start them yourself; the guide has the commands. {APP} only talks to them on this computer.</p>
                    )
                  )}
                </>
              )}
            </div>
          )}
        </Row>
        {!builtin && (
          <>
            <Row label="Kokoro address">
              {(ids) => (
                <TextInput {...ids} className="!w-[260px]" value={voice.kokoroUrl} onCommit={(kokoroUrl) => set({ kokoroUrl })} placeholder="http://127.0.0.1:8880" />
              )}
            </Row>
            <Row label="Whisper address">
              {(ids) => (
                <TextInput {...ids} className="!w-[260px]" value={voice.whisperUrl} onCommit={(whisperUrl) => set({ whisperUrl })} placeholder="http://127.0.0.1:8081" />
              )}
            </Row>
          </>
        )}
      </Group>

      <Group title="Reading aloud">
        <Toggle
          checked={voice.autoRead}
          onChange={(autoRead) => set({ autoRead })}
          label="Read new replies aloud"
          hint="When a session you're looking at finishes, its last reply is read. Code, tables, links and commit ids are skipped; times and amounts are read."
        />
        <Row label="Voice blend" hint="Pick up to one voice of each kind. Their shares set how much each one comes through." wide>
          {() => (
            <div className="space-y-2">
              <div className="space-y-1.5">
                {VOICE_GROUPS.map((g) => {
                  const part = partFor(g.prefix);
                  const choices = offered.filter((id) => id.startsWith(g.prefix));
                  return (
                    <div key={g.prefix} className="grid grid-cols-[92px_1fr_140px_28px] items-center gap-3">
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
              <div className="flex flex-wrap items-center gap-2">
                <Button small onClick={tryIt} disabled={trying || !voice.voices.length}>
                  <AudioLines className={trying ? "animate-pulse" : ""} />
                  Try this voice
                </Button>
                {!voice.voices.length && <span className="text-[12.5px] text-muted">Pick at least one voice.</span>}
                {error && needModel(error) ? (
                  <ModelOffer {...needModel(error)!} onReady={() => void tryIt()} />
                ) : (
                  error && <span className="text-[12.5px] text-err-ink">{error}</span>
                )}
              </div>
            </div>
          )}
        </Row>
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
      </Group>

      <Group title="Typing what you say">
        <Row label="Language you speak" hint="en uses the quicker English model. A code like af, or auto, uses the model that knows many languages.">
          {(ids) => (
            <TextInput
              {...ids}
              className="!w-[90px]"
              value={voice.whisperLanguage}
              onCommit={(whisperLanguage) => set({ whisperLanguage })}
              placeholder="en"
              title="A language code such as en or af, or auto to detect it"
            />
          )}
        </Row>
        {(english || status?.turboBuilt) && (
          <Row
            label="Speech model"
            hint={
              <>
                {SIZES.find((z) => z.id === size)?.hint} A larger model hears accents and short commands better. Download it in the list above.
                {size === "turbo" && status?.turboNote ? ` ${status.turboNote}` : ""}
              </>
            }
          >
            {(ids) => (
              <select {...ids} className={`${inputClass} !w-[240px]`} value={size} onChange={(e) => set({ whisperSize: e.target.value })}>
                {sizes.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
            )}
          </Row>
        )}
        {english && <LearntApps />}
      </Group>
    </>
  );
}

/** The English speech models, smallest first. Times are estimates per clip on a laptop processor (base measured at 0.3 to 0.5 s). */
const SIZES = [
  { id: "base", label: "Base (fastest, suggested)", hint: "About 210 MB to download, 160 MB on disk. Around 0.2 to 0.5 s per clip." },
  { id: "best", label: "The best one downloaded", hint: "Uses small if it's downloaded, then distil-small, then base." },
  { id: "distil-small", label: "Distil-small (more accurate, quicker than small)", hint: "About 450 MB to download, 300 MB on disk. Roughly 1 to 1.5 s per clip." },
  { id: "small", label: "Small (more accurate)", hint: "About 640 MB to download, 375 MB on disk. Roughly 1 to 2 s per clip." },
  {
    id: "turbo",
    label: "Large-v3-turbo on the graphics card",
    hint: "About 875 MB to download. Runs on an NVIDIA card, any language, and is primed with your wake words and app names. Falls back to base without a card.",
  },
];

const TURBO = "whisper-large-v3-turbo";
const KWS = "kws-gigaspeech";

/** One built-in model: download it, watch it come in, see if it's loaded, remove it. */
function ModelRow({ m, whisperId, onRemove }: { m: ModelState; whisperId: string; onRemove: () => void }) {
  const p = useDownloads()[m.id];
  const going = busy(p) || (m.downloading && p?.phase !== "ready" && p?.phase !== "cancelled" && p?.phase !== "error");
  const installed = m.installed || p?.phase === "ready";
  const pct = p && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  const role =
    m.id === "silero-vad"
      ? "Hears when you're speaking, for voice commands"
      : m.id === KWS
        ? "Listens for your wake words in the sound itself, so waking doesn't depend on how Whisper types them"
        : m.id === "kokoro"
          ? "Reads replies aloud"
          : m.id === TURBO
            ? "Types what you say on the graphics card, primed with your wake words and app names"
            : m.id.endsWith(".en")
              ? "Types what you say, in English"
              : "Types what you say, in many languages";
  const unused = m.id !== "kokoro" && m.id !== "silero-vad" && m.id !== KWS && m.id !== whisperId;
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-md bg-raised/60 px-2.5 py-2">
      <div className="min-w-0">
        <p className="text-[13px]">
          {m.title}
          <span className="ml-2 text-[12px] text-muted">{mb(m.bytes)}</span>
        </p>
        <p className="text-[12px] text-muted">
          {role}
          {unused && installed ? ". Not used with the language and model set below." : ""}
        </p>
        {going && (
          <div className="mt-1.5 flex items-center gap-2">
            <span className="h-1 flex-1 rounded-full bg-line overflow-hidden" aria-hidden>
              <span className="block h-full bg-accent transition-[width]" style={{ width: `${p?.phase === "unpacking" ? 100 : pct}%` }} />
            </span>
            <span className="text-[11.5px] tabular-nums text-muted" aria-live="polite">
              {p?.phase === "unpacking" ? "Unpacking…" : `${pct}%`}
            </span>
          </div>
        )}
        {m.note && !going && p?.phase !== "ready" && <p className="mt-0.5 text-[12px] text-muted">{m.note}</p>}
        {p?.phase === "error" && <p className="mt-1 text-[12px] text-err-ink">The download failed: {p.error}</p>}
      </div>
      <div className="flex items-center gap-1.5">
        {going ? (
          <Button small tone="quiet" onClick={() => cancel(m.id)}>
            <X />
            Cancel
          </Button>
        ) : installed ? (
          <>
            {m.outdated && p?.phase !== "ready" && (
              <Button small onClick={() => download(m.id)} title="Replaces the older model once the download finishes">
                <Download />
                Get full model
              </Button>
            )}
            <span className="inline-flex items-center gap-1 text-[12px] text-run" title={m.loaded ? "In memory now. Let go after 15 minutes without use." : "Downloaded. Loads the first time you use it."}>
              {m.loaded ? <Zap className="size-3.5" /> : <Check className="size-3.5" />}
              {m.loaded ? "Loaded" : "Ready"}
            </span>
            <Button small tone="quiet" onClick={onRemove} title="Delete the download to free the space" aria-label={`Remove ${m.title}`}>
              <Trash2 />
            </Button>
          </>
        ) : !m.available ? (
          <span className="text-[12px] text-muted" title="This build doesn't have its fingerprint yet, so it can't check the download">
            Not in this build yet
          </span>
        ) : (
          <Button small onClick={() => download(m.id)}>
            <Download />
            Download
          </Button>
        )}
      </div>
    </div>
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
