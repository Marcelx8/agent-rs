import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AudioLines,
  Check,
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
  Undo2,
  X,
} from "lucide-react";
import { AGENTS, api, type Learned, type Settings } from "../api";
import { AGENT_INFO } from "../agents";
import { LEVELS } from "../format";
import { changeSettings, flushSettings, freshSettings, getState, retrySettings, undoSettings, useApp } from "../state";
import { Button, Dialog, Group, IconButton, inputClass, Row, Segments, TextInput, Toggle } from "./ui";
import { VoiceSection } from "./VoiceSettings";
import { CommandsSection, CompanionSection, PicturesSection } from "./CommandSettings";
import { ComfyFolder } from "./ComfyHome";
import { ThemePicker } from "./ThemePicker";
import { findSettings, hiddenSections, SECTIONS, startOf, type SectionId } from "./settingsIndex";
import { paletteOf } from "../themes";
import { hasMod, isMac, shortcut } from "../platform";
import { APP } from "../name";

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

const HIDDEN = hiddenSections(isMac);

/** The section you were on last, so Settings opens there again. */
let lastSection: SectionId = "general";

/** `find` opens the section and goes to that setting. */
export function SettingsDialog({
  section,
  find,
  onClose,
  onAgents,
  onMain,
}: {
  section?: SectionId;
  find?: { label: string };
  onClose: () => void;
  onAgents: () => void;
  onMain: () => void;
}) {
  const s = useApp((x) => x.settings);
  const save = useApp((x) => x.save);
  const keyError = useApp((x) => x.keyError);
  const [at, setAt] = useState<SectionId>(section ?? lastSection);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<{ label: string } | null>(null);
  const [wsl, setWsl] = useState(false);
  const [info, setInfo] = useState<{ build: string; dataDir: string } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    freshSettings();
    api.wslAvailable().then(setWsl).catch(() => {});
    api.appInfo().then(setInfo).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !hasMod(e) || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      search.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const open = (id: SectionId) => {
    lastSection = id;
    setAt(id);
    setQuery("");
    page.current?.scrollTo(0, 0);
  };

  // Opened, or sent here again, for one section or setting.
  useEffect(() => {
    if (section) open(section);
    setTarget(find ?? null);
  }, [section, find]);

  // The main session follows "Run everything locally": once you're done here, reopen it on the right agent.
  const main = useRef(onMain);
  main.current = onMain;
  useEffect(() => {
    const was = getState().settings?.localOnly;
    return () =>
      void flushSettings().then(() => {
        if (getState().settings?.localOnly !== was) main.current();
      });
  }, []);

  // Picked from the search: bring that setting into view and put the keyboard on it.
  useEffect(() => {
    if (!target) return;
    const row = page.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(target.label)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    startOf(row)?.focus({ preventScroll: true });
    row.classList.add("found");
    const t = setTimeout(() => row.classList.remove("found"), 1600);
    return () => {
      clearTimeout(t);
      row.classList.remove("found");
    };
  }, [target]);

  const results = useMemo(() => findSettings(query, HIDDEN), [query]);
  if (!s) return null;
  const set = (p: Partial<Settings>) => void changeSettings(p, at);
  // From the newest settings: teaching the wake words takes a while, and others can change meanwhile.
  const voice = (p: Partial<Settings["voice"]>) => set({ voice: { ...getState().settings!.voice, ...p } });
  const images = (p: Partial<Settings["images"]>) => set({ images: { ...getState().settings!.images, ...p } });

  /** Go once everything is saved. If something couldn't be, stay and say so. */
  const leave = async (go: () => void) => {
    // A text box counts when the keyboard leaves it.
    (document.activeElement as HTMLElement | null)?.blur();
    if (await flushSettings()) go();
  };

  const undo = async () => {
    const back = await undoSettings();
    if (back) open(back as SectionId);
  };

  const jump = (r: { section: SectionId; label: string }) => {
    open(r.section);
    setTarget({ label: r.label });
  };

  const here = SECTIONS.find((x) => x.id === at)!;

  return (
    <Dialog
      panes
      title="Settings"
      icon={<Settings2 />}
      onClose={() => void leave(onClose)}
      footer={
        <>
          <p role="status" className={`flex-1 min-w-0 flex items-center gap-1.5 text-[12.5px] ${save.status.phase === "failed" ? "text-err-ink" : "text-muted"}`}>
            {save.status.phase === "failed" ? (
              `Couldn't save, so it's back to how it was: ${save.status.error}`
            ) : save.status.phase === "saved" ? (
              <>
                <Check className="size-3.5 text-run" />
                Saved
              </>
            ) : (
              "Changes save as you make them."
            )}
          </p>
          {save.status.phase === "failed" ? (
            <Button onClick={() => void retrySettings()}>Try again</Button>
          ) : (
            save.canUndo && (
              <Button tone="quiet" onClick={() => void undo()}>
                <Undo2 />
                Undo last change
              </Button>
            )
          )}
          <Button tone="primary" onClick={() => void leave(onClose)}>
            Done
          </Button>
        </>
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
                  {x.id === "commands" && keyError && <TriangleAlert className="!text-err-ink" aria-label="Needs a look" />}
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
                  <Row label="Colour theme" hint={paletteOf(s.palette).hint} wide>
                    {(ids) => <ThemePicker {...ids} value={s.palette} onChange={(palette) => set({ palette })} />}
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
                  <Toggle
                    checked={s.studioAuto}
                    onChange={(studioAuto) => set({ studioAuto })}
                    label="Open new work beside the chat"
                    hint="A page, model, video or sound a session just made opens in the Studio by itself. Off: it waits on a card under the reply."
                  />
                  <Toggle
                    checked={s.studioSkills}
                    onChange={(studioSkills) => set({ studioSkills })}
                    label="Teach Claude the Studio's beats and 3D"
                    hint="Two short skills, only in the sessions started here, so “make me a beat” or “make a robot” gives something you can play, turn and change. Sessions pick it up when they next start."
                  />
                  <Toggle
                    checked={s.notices}
                    onChange={(notices) => {
                      set({ notices });
                      if (notices) localStorage.removeItem("agentrs.notices");
                    }}
                    label="Point out loops, skills and better tools"
                    hint="One quiet line above the message box when a request needs a loop, when you keep asking for the same thing, or when there's a cheaper way. It's worked out on this computer. Closing one a few times stops that kind; turning this off and on starts over."
                  />
                  <Forget />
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
                  <Row label="When a conversation gets long" hint="For Claude. Carrying on means the same chat in a fresh session, with short notes and your latest messages, so every step sends far less. Never during a turn, a question or a background job.">
                    {(ids) => (
                      <select {...ids} className={`${inputClass} !w-[200px]`} value={s.carry} onChange={(e) => set({ carry: e.target.value as Settings["carry"] })}>
                        <option value="auto">Carry on by itself</option>
                        <option value="ask">Offer it</option>
                        <option value="off">Leave it to me</option>
                      </select>
                    )}
                  </Row>
                  {s.carry !== "off" && (
                    <Row label="Long means" hint="What one step sends. Lower is cheaper and forgets fine detail sooner. A chat always gets 40k of room above what it starts with.">
                      {(ids) => (
                        <select {...ids} className={`${inputClass} !w-[200px]`} value={s.carryAt} onChange={(e) => set({ carryAt: Number(e.target.value) })}>
                          {[...new Set([80, 120, 200, 400, s.carryAt])].sort((a, b) => a - b).map((k) => (
                            <option key={k} value={k}>
                              {k}k tokens
                            </option>
                          ))}
                        </select>
                      )}
                    </Row>
                  )}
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
                      <Button {...ids} small onClick={() => void leave(onAgents)}>
                        Open Agents
                      </Button>
                    )}
                  </Row>
                </Group>
              )}

              {at === "local" && (
                <Group>
                  <Row label="llama-server address" hint={`Start llama-server yourself; ${APP} only talks to it.`}>
                    {(ids) => (
                      <TextInput {...ids} className="!w-[240px]" value={s.localUrl} onCommit={(localUrl) => set({ localUrl })} placeholder="http://127.0.0.1:8080" />
                    )}
                  </Row>
                  <Row label="ComfyUI address" hint="Where it answers. For pictures, songs and 3D made on this computer.">
                    {(ids) => (
                      <TextInput {...ids} className="!w-[240px]" value={s.comfyUrl} onCommit={(comfyUrl) => set({ comfyUrl })} placeholder="http://127.0.0.1:8188" />
                    )}
                  </Row>
                  <Row label="ComfyUI folder" hint="The portable folder or the ComfyUI folder in it, on any drive. Gives you a Start button, and the exact place for a missing model file. Nothing is written there.">
                    {(ids) => (
                      <ComfyFolder {...ids} />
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
              {at === "pictures" && <PicturesSection images={s.images} onChange={images} />}
              {at === "screen" && <ScreenSection s={s} set={set} />}

              {at === "about" && (
                <Group>
                  <Row label="Build">{(ids) => <output {...ids} className="text-[13px] text-muted">{info?.build ?? "Checking"}</output>}</Row>
                  <Row label="Tasks and logs" hint={`The folder ${APP} keeps them in.`} wide>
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
          hint="It can press buttons, flip switches, open menus and scroll, through Windows' accessibility tree. It can also type and press keys. It asks you here first, as often as you choose below; focus and scroll don't ask. It never types into password fields, terminals, PowerShell or the Run box. Press Esc twice, or move the mouse or press a key while it acts, to stop it."
        />
      </Group>
      <Group title="Once it may press, scroll and type">
        <Row
          label="Ask before"
          hint="Every action: a card before each click and all typing, with the exact text. Only risky ones: ordinary clicks and typing into an empty or open text field just happen. It still asks before it sends, deletes, pays, closes, replaces text, presses Enter or a shortcut, or types where it can't see the field."
        >
          {(ids) => (
            <select
              {...ids}
              className={`${inputClass} !w-[200px]`}
              disabled={!acting}
              value={s.screenAsk ?? "every"}
              onChange={(e) => set({ screenAsk: e.target.value as Settings["screenAsk"] })}
            >
              <option value="every">Every action</option>
              <option value="risky">Only risky ones</option>
            </select>
          )}
        </Row>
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
          hint="Voice commands like “turn on Bluetooth” or “reply thanks to Mom on WhatsApp” go to a small Haiku session that works one step at a time, instead of to the main session. It asks you once before it starts. After that it clicks without asking, but it still asks before it types, presses keys, or does anything that sends, deletes or pays. It stops after 15 steps, a minute of its own work, or 20,000 tokens. A request with several parts becomes a list, with those limits for each part and 60 steps, 5 minutes and 80,000 tokens for the whole list. Where Windows has no names for a window's buttons, it sends Claude a small picture of that window and clicks by position. Touching the mouse or keys stops it. To change what it's doing, hold your voice key and say what you want instead. Off: these commands go to the main session."
        />
      </Group>
    </>
  );
}

/** Preferences you chose to keep from replies. Old ones ask to be confirmed, so they don't quietly go stale. */
function Forget() {
  const [said, setSaid] = useState("");
  return (
    <Row label="Forget what it noticed" hint="To spot work you repeat, it keeps your last 90 days of requests in the app's data folder. This empties that list.">
      {(ids) => (
        <span className="flex items-center gap-2">
          {said && <span role="status" className="text-[12.5px] text-muted">{said}</span>}
          <Button {...ids} small onClick={() => void api.habitsForget().then(() => setSaid("Forgotten."), (e) => setSaid(String(e)))}>
            Forget
          </Button>
        </span>
      )}
    </Row>
  );
}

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
              <TextInput
                className="flex-1"
                value={l.text}
                aria-label="Preference"
                onCommit={(text) => onChange(learned.map((x, j) => (j === i ? { ...x, text } : x)))}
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
