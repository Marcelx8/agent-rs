import { useEffect, useState } from "react";
import { Monitor, Moon, Settings2, Sun, UsersRound, X } from "lucide-react";
import { AGENTS, api, type Learned, type Settings } from "../api";
import { AGENT_INFO } from "../agents";
import { LEVELS } from "../format";
import { setSettings, useApp } from "../state";
import { selectTask } from "../state";
import { Button, Dialog, Field, IconButton, inputClass, Toggle } from "./ui";
import { VoiceSection } from "./VoiceSettings";
import { CommandsSection, CompanionSection, PicturesSection } from "./CommandSettings";
import { isMac, shortcut } from "../platform";

const STYLES = [
  { value: "brief", label: "Brief", hint: "A few sentences or a short list. No preamble, no recap." },
  { value: "balanced", label: "Balanced", hint: "The answer first, then only what changes your next step." },
  { value: "detailed", label: "Detailed", hint: "Reasoning, trade-offs and what to watch out for." },
] as const;

const MONTH = 30 * 24 * 3600 * 1000;

const THEMES = [
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
] as const;

export function SettingsDialog({ onClose, onAgents }: { onClose: () => void; onAgents: () => void }) {
  const current = useApp((s) => s.settings);
  const [s, setS] = useState<Settings | null>(current);
  const [wsl, setWsl] = useState(false);
  const [info, setInfo] = useState<{ build: string; dataDir: string } | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  if (!s) return null;

  const save = async () => {
    const switched = current && current.localOnly !== s.localOnly;
    await api.saveSettings(s);
    setSettings(s);
    // The voice command key may be taken by another app: say so and stay open.
    if (s.voice.commands && (current?.voice.hotkey !== s.voice.hotkey || !current?.voice.commands)) {
      const err = await api.setVoiceHotkey().then(
        () => null,
        (e) => String(e),
      );
      setKeyError(err);
      if (err) return;
    }
    onClose();
    // The main session follows "Run everything locally", so reopen it on the right agent.
    if (switched) {
      const main = await api.openMainSession().catch(() => null);
      if (main) await selectTask(main.id);
    }
  };

  return (
    <Dialog
      title="Settings"
      icon={<Settings2 />}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button tone="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="text-[13px] font-medium mb-1.5">Theme</legend>
        <div className="inline-flex rounded-md border border-line p-0.5 bg-base" role="radiogroup" aria-label="Theme">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={s.theme === value}
              onClick={() => setS({ ...s, theme: value })}
              className={`h-7 px-3 rounded inline-flex items-center gap-1.5 text-[13px] [&_svg]:size-[14px] ${
                s.theme === value ? "bg-raised text-text" : "text-muted hover:text-text"
              }`}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2.5">
        <Toggle
          checked={s.sendWithEnter}
          onChange={(v) => setS({ ...s, sendWithEnter: v })}
          label="Send with Enter"
          hint={s.sendWithEnter ? `Enter sends, Shift+Enter starts a new line. ${shortcut("Enter")} also sends.` : `${shortcut("Enter")} sends, Enter starts a new line.`}
        />
      </div>

      <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
        <legend className="px-1 text-[13px] font-medium">How the AI talks to you</legend>
        <div>
          <p className="text-[13px] mb-1.5">Reply length</p>
          <div className="inline-flex rounded-md border border-line p-0.5 bg-base" role="radiogroup" aria-label="Reply length">
            {STYLES.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={s.replyStyle === o.value}
                title={o.hint}
                onClick={() => setS({ ...s, replyStyle: o.value })}
                className={`h-7 px-3 rounded text-[13px] ${s.replyStyle === o.value ? "bg-raised text-text" : "text-muted hover:text-text"}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="text-[12px] text-muted mt-1">{STYLES.find((o) => o.value === s.replyStyle)?.hint}</p>
        </div>
        <Toggle
          checked={s.reactInsteadOfRepeating}
          onChange={(v) => setS({ ...s, reactInsteadOfRepeating: v })}
          label="React instead of repeating me"
          hint="A go-ahead or a thanks gets an emoji on your message, not a restatement of it."
        />
        <Toggle
          checked={s.pushback}
          onChange={(v) => setS({ ...s, pushback: v })}
          label="Push back on ideas that look like mistakes"
          hint="It says so first, suggests a better way and asks before going ahead. Not for matters of taste."
        />
        <Kept learned={s.learned ?? []} onChange={(learned) => setS({ ...s, learned })} />
        <p className="text-[12px] text-muted">Claude and local sessions use this. Open sessions pick it up with your next message.</p>
      </fieldset>

      <VoiceSection voice={s.voice} onChange={(voice) => setS({ ...s, voice })} />
      <CommandsSection voice={s.voice} onChange={(voice) => setS({ ...s, voice })} keyError={keyError} />
      {!isMac && <CompanionSection voice={s.voice} onChange={(voice) => setS({ ...s, voice })} />}
      <PicturesSection images={s.images} onChange={(images) => setS({ ...s, images })} />

      <div className="grid grid-cols-2 gap-3">
        <Field label="Agent for new sessions">
          <select
            className={inputClass}
            value={s.defaultAgent}
            onChange={(e) => setS({ ...s, defaultAgent: e.target.value as Settings["defaultAgent"] })}
          >
            {AGENTS.map((a) => (
              <option key={a} value={a}>
                {AGENT_INFO[a].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trust level for new sessions">
          <select
            className={inputClass}
            value={s.defaultLevel}
            onChange={(e) => setS({ ...s, defaultLevel: e.target.value as Settings["defaultLevel"] })}
          >
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {wsl && (
        <Field label="Run new sessions in">
          <select
            className={inputClass}
            value={s.defaultBackend.kind}
            onChange={(e) =>
              setS({
                ...s,
                defaultBackend: e.target.value === "wsl" ? { kind: "wsl", distro: null } : { kind: "native" },
              })
            }
          >
            <option value="native">Windows</option>
            <option value="wsl">WSL</option>
          </select>
        </Field>
      )}

      <fieldset className="rounded-lg border border-line px-3 py-3 space-y-3">
        <legend className="px-1 text-[13px] font-medium">Local model</legend>
        <Field label="llama-server address" hint="Start llama-server yourself; agent-rs only talks to it.">
          <input className={inputClass} value={s.localUrl} onChange={(e) => setS({ ...s, localUrl: e.target.value })} placeholder="http://127.0.0.1:8080" />
        </Field>
        <Toggle
          checked={s.localOnly}
          onChange={(v) => setS({ ...s, localOnly: v })}
          label="Run everything locally"
          hint="New sessions and the main session use the local model instead of Claude. For when Claude is off or not connected. Local sessions can't read or change files."
        />
        <Toggle
          checked={s.screenReading ?? false}
          onChange={(v) => setS({ ...s, screenReading: v })}
          label="Let the main session read the screen"
          hint="It can list a window's buttons, fields and text (read only, password values never). Saying 'what's on screen' and the Screen reading panel work either way."
        />
        {s.screenReading && (
          <Toggle
            checked={s.screenActions ?? false}
            onChange={(v) => setS({ ...s, screenActions: v })}
            label="Let the main session press, scroll and type there too"
            hint="It can press buttons, flip switches, open menus and scroll, through Windows' accessibility tree. It can also type and press keys. It asks you here before every click and all typing, showing the exact text; focus and scroll don't ask. It never types into password fields, terminals, PowerShell or the Run box. Press Esc twice, or move the mouse or press a key while it acts, to stop it."
          />
        )}
        {s.screenReading && s.screenActions && (
          <Toggle
            checked={s.screenRoutines ?? true}
            onChange={(v) => setS({ ...s, screenRoutines: v })}
            label="Remember finished screen steps for voice"
            hint="When you ask for something you'll repeat (like turning Bluetooth off), the main session can keep the steps under your words. Saying them again by voice runs the steps here, with no model call, and still asks you once. Steps that type or that send, delete or pay are never kept. See and forget them in the Screen reading panel."
          />
        )}
        {s.screenReading && s.screenActions && (
          <Toggle
            checked={s.screenPlanner ?? true}
            onChange={(v) => setS({ ...s, screenPlanner: v })}
            label="Do spoken screen tasks with the hands planner"
            hint="Voice commands like “turn on Bluetooth” or “reply thanks to Mom on WhatsApp” go to a small Haiku session that works one step at a time, instead of to the main session. It asks you once before it starts. After that it clicks without asking, but it still asks before it types, presses keys, or does anything that sends, deletes or pays. It stops after 15 steps, a minute of its own work, or 20,000 tokens. Touching the mouse or keys stops it. Off: these commands go to the main session."
          />
        )}
      </fieldset>

      <div className="rounded-lg border border-line px-3 py-2.5 flex items-center gap-3">
        <UsersRound className="size-4 text-muted shrink-0" />
        <p className="flex-1 text-[13px] text-muted">Sign-in, default models and where each agent is installed live in Agents.</p>
        <Button small onClick={onAgents}>
          Open Agents
        </Button>
      </div>

      {info && (
        <p className="text-[12px] text-muted">
          Build {info.build}. Tasks and logs are kept in {info.dataDir}.
        </p>
      )}
    </Dialog>
  );
}

/** Preferences you chose to keep from replies. Old ones ask to be confirmed, so they don't quietly go stale. */
function Kept({ learned, onChange }: { learned: Learned[]; onChange: (l: Learned[]) => void }) {
  const [draft, setDraft] = useState("");
  const now = Date.now();
  const add = () => {
    const t = draft.trim();
    if (!t) return;
    onChange([...learned, { text: t, at: Date.now() }]);
    setDraft("");
  };
  return (
    <div>
      <p className="text-[13px]">Preferences it keeps</p>
      <p className="text-[12px] text-muted mb-1.5">
        Added when you press Keep under a reply, or here. Every session sees them. Ones older than a month ask whether they still hold.
      </p>
      <ul className="space-y-1.5">
        {learned.map((l, i) => {
          const old = now - l.at > MONTH;
          return (
            <li key={i} className="flex items-center gap-2">
              <input
                className={`${inputClass} flex-1`}
                value={l.text}
                aria-label="Preference"
                onChange={(e) => onChange(learned.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              />
              {old && (
                <Button small tone="quiet" title="Mark it as still true" onClick={() => onChange(learned.map((x, j) => (j === i ? { ...x, at: Date.now() } : x)))}>
                  Still true
                </Button>
              )}
              <IconButton label="Remove this preference" onClick={() => onChange(learned.filter((_, j) => j !== i))}>
                <X />
              </IconButton>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-2 mt-1.5">
        <input
          className={`${inputClass} flex-1`}
          value={draft}
          placeholder="For example: use pnpm, not npm"
          aria-label="New preference"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button small onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
    </div>
  );
}
