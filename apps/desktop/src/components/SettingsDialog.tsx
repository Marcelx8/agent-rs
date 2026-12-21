import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AudioLines,
  Cpu,
  Image,
  Info,
  MessageSquareText,
  Mic,
  Monitor,
  Moon,
  Orbit,
  Search,
  Settings2,
  SlidersHorizontal,
  SquarePlus,
  Sun,
  ScanEye,
  TriangleAlert,
  X,
} from "lucide-react";
import { AGENTS, api, type Learned, type Settings } from "../api";
import { AGENT_INFO } from "../agents";
import { LEVELS } from "../format";
import { setSettings, useApp } from "../state";
import { selectTask } from "../state";
import { Button, Dialog, Group, IconButton, inputClass, Row, Segments, Toggle } from "./ui";
import { VoiceSection } from "./VoiceSettings";
import { CommandsSection, CompanionSection, PicturesSection } from "./CommandSettings";
import { findSettings, SECTIONS, type SectionId } from "./settingsIndex";
import { hasMod, isMac, shortcut } from "../platform";

const STYLES = [
  { value: "brief", label: "Brief", hint: "A few sentences or a short list. No preamble, no recap." },
  { value: "balanced", label: "Balanced", hint: "The answer first, then only what changes your next step." },
  { value: "detailed", label: "Detailed", hint: "Reasoning, trade-offs and what to watch out for." },
] as const;

const MONTH = 30 * 24 * 3600 * 1000;

const THEMES = [
  { value: "system", label: "System", icon: <Monitor /> },
  { value: "dark", label: "Dark", icon: <Moon /> },
  { value: "light", label: "Light", icon: <Sun /> },
] as const;

const ICONS: Record<SectionId, ReactNode> = {
  general: <SlidersHorizontal />,
  replies: <MessageSquareText />,
  sessions: <SquarePlus />,
  local: <Cpu />,
  voice: <AudioLines />,
  commands: <Mic />,
  companion: <Orbit />,
  pictures: <Image />,
  screen: <ScanEye />,
  about: <Info />,
};

// The companion is not in the Mac app.
const HIDDEN: SectionId[] = isMac ? ["companion"] : [];

/** The section you were on last, so Settings opens there again. */
let lastSection: SectionId = "general";

export function SettingsDialog({ section, onClose, onAgents }: { section?: SectionId; onClose: () => void; onAgents: () => void }) {
  const current = useApp((s) => s.settings);
  // What is saved now, to tell whether anything was changed here.
  const [saved, setSaved] = useState<Settings | null>(current);
  const [s, setS] = useState<Settings | null>(current);
  const [at, setAt] = useState<SectionId>(section ?? lastSection);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<{ label: string } | null>(null);
  const [wsl, setWsl] = useState(false);
  const [info, setInfo] = useState<{ build: string; dataDir: string } | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<"close" | "agents" | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.wslAvailable().then(setWsl).catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
    const find = (e: KeyboardEvent) => {
      if (!hasMod(e) || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      search.current?.select();
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  const open = (id: SectionId) => {
    lastSection = id;
    setAt(id);
    setQuery("");
    page.current?.scrollTo(0, 0);
  };

  // Picked from the search: bring that setting into view and put the keyboard on it.
  useEffect(() => {
    if (!target) return;
    const row = page.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(target.label)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), select, textarea")?.focus({ preventScroll: true });
    row.classList.add("found");
    const t = setTimeout(() => row.classList.remove("found"), 1600);
    return () => {
      clearTimeout(t);
      row.classList.remove("found");
    };
  }, [target]);

  const dirty = useMemo(() => JSON.stringify(s) !== JSON.stringify(saved), [s, saved]);
  const results = useMemo(() => findSettings(query, HIDDEN), [query]);
  if (!s) return null;
  const set = (p: Partial<Settings>) => setS({ ...s, ...p });

  const leave = (to: "close" | "agents") => {
    // A second Esc goes back to the settings, so it can't throw changes away.
    if (leaving) setLeaving(null);
    else if (dirty) setLeaving(to);
    else if (to === "agents") onAgents();
    else onClose();
  };

  const save = async () => {
    const switched = current && current.localOnly !== s.localOnly;
    setSaveError(null);
    try {
      await api.saveSettings(s);
    } catch (e) {
      setSaveError(`Couldn't save: ${e}`);
      return;
    }
    setSettings(s);
    setSaved(s);
    // The voice command key may be taken by another app: say so and stay open.
    if (s.voice.commands && (current?.voice.hotkey !== s.voice.hotkey || !current?.voice.commands || keyError)) {
      const err = await api.setVoiceHotkey().then(
        () => null,
        (e) => String(e),
      );
      setKeyError(err);
      if (err) {
        open("commands");
        setTarget({ label: "Key to hold" });
        return;
      }
    }
    onClose();
    // The main session follows "Run everything locally", so reopen it on the right agent.
    if (switched) {
      const main = await api.openMainSession().catch(() => null);
      if (main) await selectTask(main.id);
    }
  };

  const jump = (r: { section: SectionId; label: string }) => {
    open(r.section);
    setTarget({ label: r.label });
  };

  const here = SECTIONS.find((x) => x.id === at)!;
  const voice = (v: Settings["voice"]) => set({ voice: v });

  return (
    <Dialog
      panes
      title="Settings"
      icon={<Settings2 />}
      onClose={() => leave("close")}
      footer={
        leaving ? (
          <>
            <p role="alert" className="flex-1 text-[13px]">
              Discard your changes?
            </p>
            <Button key="keep" autoFocus onClick={() => setLeaving(null)}>
              Keep editing
            </Button>
            <Button tone="danger" onClick={leaving === "agents" ? onAgents : onClose}>
              Discard
            </Button>
          </>
        ) : (
          <>
            <p role="status" className={`flex-1 min-w-0 text-[12.5px] ${saveError ? "text-err" : "text-muted"}`}>
              {saveError ?? (dirty ? "You have unsaved changes." : "")}
            </p>
            <Button tone="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button tone="primary" onClick={() => void save()}>
              Save
            </Button>
          </>
        )
      }
    >
      <div className="h-full flex">
        <div className="w-[196px] shrink-0 border-r border-line flex flex-col min-h-0">
          <div className="relative p-3 pb-2">
            <Search className="absolute left-5.5 top-1/2 -translate-y-1/2 mt-0.5 size-3.5 text-muted pointer-events-none" />
            <input
              ref={search}
              autoFocus={!section}
              className={`${inputClass} !pl-8`}
              value={query}
              placeholder="Find a setting"
              aria-label="Find a setting"
              title={shortcut("F")}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                } else if (e.key === "Enter" && results[0]) {
                  e.preventDefault();
                  jump(results[0]);
                }
              }}
            />
          </div>
          <nav aria-label="Settings sections" className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
            {SECTIONS.filter((x) => !HIDDEN.includes(x.id)).map((x) => {
              const on = x.id === at && !query.trim();
              return (
                <button
                  key={x.id}
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={() => open(x.id)}
                  className={`w-full h-8 rounded-md px-2.5 mb-0.5 flex items-center gap-2.5 text-left text-[13.5px] [&_svg]:size-4 [&_svg]:shrink-0 ${
                    on ? "bg-raised text-text [&_svg]:text-accent" : "text-muted hover:text-text hover:bg-raised/60"
                  }`}
                >
                  {ICONS[x.id]}
                  <span className="flex-1 truncate">{x.title}</span>
                  {x.id === "commands" && keyError && <TriangleAlert className="!text-err" aria-label="Needs a look" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div ref={page} className="flex-1 min-w-0 overflow-y-auto px-6 py-4">
          {query.trim() ? (
            <>
              <h3 className="text-[15px] font-semibold mb-2" role="status">
                {results.length ? `${results.length} setting${results.length > 1 ? "s" : ""} found` : `Nothing matches "${query.trim()}"`}
              </h3>
              {!results.length && <p className="text-[13px] text-muted">Try another word, or pick a section on the left.</p>}
              <ul className="divide-y divide-line">
                {results.map((r) => (
                  <li key={r.label}>
                    <button type="button" onClick={() => jump(r)} className="w-full text-left py-2.5 px-2 -mx-2 rounded-md hover:bg-raised/60 flex items-baseline gap-4">
                      <span className="flex-1 text-[13.5px]">{r.label}</span>
                      <span className="text-[12.5px] text-muted">{SECTIONS.find((x) => x.id === r.section)!.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h3 className="text-[15px] font-semibold">{here.title}</h3>
              <p className="text-[13px] text-muted mb-4 mt-0.5 max-w-[68ch]">{here.about}</p>

              {at === "general" && (
                <Group>
                  <Row label="Theme">
                    {() => <Segments label="Theme" value={s.theme} options={THEMES} onChange={(theme) => set({ theme })} />}
                  </Row>
                  <Toggle
                    checked={s.sendWithEnter}
                    onChange={(sendWithEnter) => set({ sendWithEnter })}
                    label="Send with Enter"
                    hint={s.sendWithEnter ? `Enter sends, Shift+Enter starts a new line. ${shortcut("Enter")} also sends.` : `${shortcut("Enter")} sends, Enter starts a new line.`}
                  />
                </Group>
              )}

              {at === "replies" && (
                <Group>
                  <Row label="Reply length" hint={STYLES.find((o) => o.value === s.replyStyle)?.hint}>
                    {() => <Segments label="Reply length" value={s.replyStyle} options={STYLES} onChange={(replyStyle) => set({ replyStyle })} />}
                  </Row>
                  <Toggle
                    checked={s.reactInsteadOfRepeating}
                    onChange={(v) => set({ reactInsteadOfRepeating: v })}
                    label="React instead of repeating me"
                    hint="A go-ahead or a thanks gets an emoji on your message, not a restatement of it."
                  />
                  <Toggle
                    checked={s.pushback}
                    onChange={(pushback) => set({ pushback })}
                    label="Push back on ideas that look like mistakes"
                    hint="It says so first, suggests a better way and asks before going ahead. Not for matters of taste."
                  />
                  <Kept learned={s.learned ?? []} onChange={(learned) => set({ learned })} />
                </Group>
              )}

              {at === "sessions" && (
                <Group>
                  <Row label="Agent for new sessions">
                    {(ids) => (
                      <select
                        {...ids}
                        className={`${inputClass} !w-[200px]`}
                        value={s.defaultAgent}
                        onChange={(e) => set({ defaultAgent: e.target.value as Settings["defaultAgent"] })}
                      >
                        {AGENTS.map((a) => (
                          <option key={a} value={a}>
                            {AGENT_INFO[a].label}
                          </option>
                        ))}
                      </select>
                    )}
                  </Row>
                  <Row label="Trust level for new sessions" hint="What a session may do without asking you first.">
                    {(ids) => (
                      <select
                        {...ids}
                        className={`${inputClass} !w-[200px]`}
                        value={s.defaultLevel}
                        onChange={(e) => set({ defaultLevel: e.target.value as Settings["defaultLevel"] })}
                      >
                        {LEVELS.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </Row>
                  {wsl && (
                    <Row label="Run new sessions in">
                      {(ids) => (
                        <select
                          {...ids}
                          className={`${inputClass} !w-[200px]`}
                          value={s.defaultBackend.kind}
                          onChange={(e) => set({ defaultBackend: e.target.value === "wsl" ? { kind: "wsl", distro: null } : { kind: "native" } })}
                        >
                          <option value="native">Windows</option>
                          <option value="wsl">WSL</option>
                        </select>
                      )}
                    </Row>
                  )}
                  <Row label="Agents and sign-in" hint="Sign-in, default models and where each agent is installed live in Agents.">
                    {(ids) => (
                      <Button {...ids} small onClick={() => leave("agents")}>
                        Open Agents
                      </Button>
                    )}
                  </Row>
                </Group>
              )}

              {at === "local" && (
                <Group>
                  <Row label="llama-server address" hint="Start llama-server yourself; agent-rs only talks to it.">
                    {(ids) => (
                      <input {...ids} className={`${inputClass} !w-[240px]`} value={s.localUrl} onChange={(e) => set({ localUrl: e.target.value })} placeholder="http://127.0.0.1:8080" />
                    )}
                  </Row>
                  <Toggle
                    checked={s.localOnly}
                    onChange={(localOnly) => set({ localOnly })}
                    label="Run everything locally"
                    hint="New sessions and the main session use the local model instead of Claude. For when Claude is off or not connected. Local sessions can't read or change files."
                  />
                </Group>
              )}

              {at === "voice" && <VoiceSection voice={s.voice} onChange={voice} />}
              {at === "commands" && <CommandsSection voice={s.voice} onChange={voice} keyError={keyError} />}
              {at === "companion" && <CompanionSection voice={s.voice} onChange={voice} />}
              {at === "pictures" && <PicturesSection images={s.images} onChange={(images) => set({ images })} />}
              {at === "screen" && <ScreenSection s={s} set={set} />}

              {at === "about" && (
                <Group>
                  <Row label="Build">{(ids) => <output {...ids} className="text-[13px] text-muted">{info?.build ?? "Checking"}</output>}</Row>
                  <Row label="Tasks and logs" hint="The folder agent-rs keeps them in." wide>
                    {(ids) => <output {...ids} className="block font-mono text-[12.5px] text-muted break-all select-text">{info?.dataDir ?? "Checking"}</output>}
                  </Row>
                </Group>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** What the main session may do on screen. Each step needs the one above it. */
function ScreenSection({ s, set }: { s: Settings; set: (p: Partial<Settings>) => void }) {
  const reading = s.screenReading ?? false;
  const acting = reading && (s.screenActions ?? false);
  return (
    <>
      <Group>
        <Toggle
          checked={reading}
          onChange={(v) => set({ screenReading: v })}
          label="Let the main session read the screen"
          hint="It can list a window's buttons, fields and text (read only, password values never). Saying 'what's on screen' and the Screen reading panel work either way."
        />
        <Toggle
          checked={acting}
          disabled={!reading}
          onChange={(v) => set({ screenActions: v })}
          label="Let the main session press, scroll and type there too"
          hint="It can press buttons, flip switches, open menus and scroll, through Windows' accessibility tree. It can also type and press keys. It asks you here before every click and all typing, showing the exact text; focus and scroll don't ask. It never types into password fields, terminals, PowerShell or the Run box. Press Esc twice, or move the mouse or press a key while it acts, to stop it."
        />
      </Group>
      <Group title="Once it may press, scroll and type">
        <Toggle
          checked={acting && (s.screenRoutines ?? true)}
          disabled={!acting}
          onChange={(v) => set({ screenRoutines: v })}
          label="Remember finished screen steps for voice"
          hint="When you ask for something you'll repeat (like turning Bluetooth off), the main session can keep the steps under your words. Saying them again by voice runs the steps here, with no model call, and still asks you once. Steps that type or that send, delete or pay are never kept. See and forget them in the Screen reading panel."
        />
        <Toggle
          checked={acting && (s.screenPlanner ?? true)}
          disabled={!acting}
          onChange={(v) => set({ screenPlanner: v })}
          label="Do spoken screen tasks with the hands planner"
          hint="Voice commands like “turn on Bluetooth” or “reply thanks to Mom on WhatsApp” go to a small Haiku session that works one step at a time, instead of to the main session. It asks you once before it starts. After that it clicks without asking, but it still asks before it types, presses keys, or does anything that sends, deletes or pays. It stops after 15 steps, a minute of its own work, or 20,000 tokens. Touching the mouse or keys stops it. Off: these commands go to the main session."
        />
      </Group>
    </>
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
    <Row
      wide
      label="Preferences it keeps"
      hint="Added when you press Keep under a reply, or here. Every session sees them. Ones older than a month ask whether they still hold."
    >
      {(ids) => (
        <>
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
          {...ids}
          className={`${inputClass} flex-1`}
          value={draft}
          placeholder="For example: use pnpm, not npm"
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
        </>
      )}
    </Row>
  );
}
