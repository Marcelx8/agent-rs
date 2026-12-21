import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { AGENT_INFO } from "../agents";
import { find, sessionOrder, type Entry } from "../find";
import { folderName } from "../format";
import { getState, selectTask, useApp, useNow } from "../state";
import { sessionLine } from "../status";
import { AgentMark } from "./AgentMark";
import { hiddenSections, SECTIONS, SETTINGS, type SectionId } from "./settingsIndex";
import { Lamp } from "./ui";
import { hasMod, isMac } from "../platform";

/** Something you can do from the box. */
export interface Action {
  id: string;
  label: string;
  words?: string;
  icon: ReactNode;
  /** The shortcut that does the same. */
  keys?: string;
  run: () => void;
}

interface Item extends Entry {
  icon: ReactNode;
  /** On the right: where it stands, its shortcut or its section. */
  side?: ReactNode;
  run: () => void;
}

/** Whether a yes card is up. It is drawn over the box and answers Esc first. */
export const askingYes = () => !!document.querySelector('[role="alertdialog"]');

/**
 * Choosing gives the keyboard to something else, like the message box. If
 * Enter is still held down, its repeats mustn't send or press anything there.
 */
function dropHeldEnter() {
  const drop = (e: KeyboardEvent) => {
    if (e.type === "keydown" && e.key === "Enter" && e.repeat) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else {
      window.removeEventListener("keydown", drop, true);
      window.removeEventListener("keyup", drop, true);
    }
  };
  window.addEventListener("keydown", drop, true);
  window.addEventListener("keyup", drop, true);
}

/** Sessions listed before anything is typed. */
const FIRST = 6;

/** Ctrl+K: go to a session, do something, or find a setting, without the mouse. */
export function FindBox({
  actions,
  onSetting,
  onLeave,
  onClose,
}: {
  actions: Action[];
  onSetting: (at: SectionId, label: string) => void;
  /** Going somewhere else in the app: close what's open over it. */
  onLeave: () => void;
  onClose: () => void;
}) {
  const live = useApp((s) => s.live);
  const now = useNow(true);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => input.current?.focus(), []);

  // The one you're in isn't somewhere to go, and the main session is under Actions.
  // The rest keep the order they had when the box opened, so one replying doesn't move them
  // under your finger.
  const [tasks] = useState(() => {
    const s = getState();
    return sessionOrder(Object.values(s.tasks), (id) => s.live[id]?.state === "waiting").filter((t) => t.id !== s.selected && t.role !== "main");
  });

  const items = useMemo<Item[]>(() => {
    const open = tasks.filter((t) => !t.archived);
    return [
      ...tasks.map((t) => ({
        id: t.id,
        group: "Sessions" as const,
        label: t.name,
        words: `session ${folderName(t.cwd)} ${AGENT_INFO[t.agent].label} ${t.archived ? "archived" : ""}`,
        quiet: t.archived || open.indexOf(t) >= FIRST,
        icon: (
          <span className="relative">
            <AgentMark agent={t.agent} size={20} />
            <span className="absolute -right-1 -bottom-1 rounded-full ring-2 ring-panel leading-none">
              <Lamp state={live[t.id]?.state ?? "idle"} />
            </span>
          </span>
        ),
        side: t.archived ? (
          "Archived"
        ) : (
          <span className={live[t.id]?.state === "waiting" ? "text-wait" : ""}>{sessionLine(t, live[t.id], now)}</span>
        ),
        run: () => {
          onLeave();
          void selectTask(t.id);
        },
      })),
      ...actions.map((a) => ({
        ...a,
        group: "Actions" as const,
        side: a.keys && <kbd>{a.keys}</kbd>,
        run: () => {
          onLeave();
          a.run();
        },
      })),
      ...SETTINGS.filter((s) => !hiddenSections(isMac).includes(s.section) && s.label !== "Agents and sign-in").map((s) => {
        const title = SECTIONS.find((x) => x.id === s.section)!.title;
        return {
          id: `setting:${s.label}`,
          group: "Settings" as const,
          label: s.label,
          words: `settings ${title} ${s.words ?? ""}`,
          quiet: true,
          icon: <SlidersHorizontal />,
          side: title,
          run: () => onSetting(s.section, s.label),
        };
      }),
    ];
  }, [tasks, live, now, actions]);

  const groups = useMemo(() => find(items, text), [items, text]);
  const flat = groups.flatMap((g) => g.entries);
  const at = flat.find((i) => i.id === picked) ?? flat[0];

  useEffect(() => {
    if (at === flat[0]) list.current?.scrollTo(0, 0);
    else document.getElementById(`find-${at?.id}`)?.scrollIntoView({ block: "nearest" });
  }, [at?.id, text]);

  /** Give the keyboard back first, so whatever opens next knows where it was. */
  const close = () => {
    if (from?.isConnected) from.focus();
    onClose();
  };
  const choose = (i: Item) => {
    close();
    i.run();
  };

  // On the window, before anything else sees the key: what's under the box,
  // like Settings, mustn't take it too.
  const onKey = (e: KeyboardEvent) => {
    if (askingYes() && (e.key === "Escape" || document.activeElement !== input.current)) return;
    if (document.activeElement !== input.current) input.current?.focus();
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (by && flat.length) setPicked(flat[(flat.indexOf(at) + by + flat.length) % flat.length].id);
    else if (e.key === "Enter") {
      if (e.isComposing) return;
      if (at && !e.repeat) {
        dropHeldEnter();
        choose(at);
      }
    } else if (e.key === "Escape" || (hasMod(e) && e.key.toLowerCase() === "k")) close();
    else if (!by && e.key !== "Tab" && !hasMod(e)) return;
    // Copy, paste and the like still work; the app's own shortcuts wait.
    if (!hasMod(e) || e.key.toLowerCase() === "k") e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-center items-start bg-black/45 px-6 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Find or do something"
        onMouseDown={(e) => e.target !== input.current && e.preventDefault()}
        className="rise w-full max-w-[600px] rounded-xl border border-line bg-panel overflow-hidden"
        style={{ boxShadow: "var(--c-shadow)" }}
      >
        <div className="flex items-center gap-3 px-4 border-b border-line">
          <Search className="size-[18px] text-muted shrink-0" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="find-list"
            aria-activedescendant={at && `find-${at.id}`}
            aria-label="Find a session, an action or a setting"
            className="flex-1 min-w-0 h-12 bg-transparent text-[15px] placeholder:text-muted !outline-none"
            placeholder="Find a session, an action or a setting"
            value={text}
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(null);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div ref={list} id="find-list" role="listbox" aria-label="Results" className="max-h-[min(420px,60vh)] overflow-y-auto p-2">
          {!flat.length && (
            <p role="status" className="px-2.5 py-3 text-[13px] text-muted">
              Nothing matches "{text.trim()}". Try a session's name, or a word like "voice", "dark" or "new".
            </p>
          )}
          {groups.map((g) => (
            <div key={g.group} role="group" aria-label={g.group} className="mb-1.5 last:mb-0">
              <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-muted" aria-hidden>
                {g.group}
              </p>
              {g.entries.map((i) => (
                <div
                  key={i.id}
                  id={`find-${i.id}`}
                  role="option"
                  aria-selected={i === at}
                  onMouseMove={() => i !== at && setPicked(i.id)}
                  onClick={() => choose(i)}
                  className={`flex items-center gap-3 h-9 rounded-md px-2.5 cursor-default ${i === at ? "bg-accent/16" : ""}`}
                >
                  <span className="w-5 shrink-0 grid place-items-center text-muted [&>svg]:size-4">{i.icon}</span>
                  <span className="shrink-0 max-w-[70%] truncate text-[13.5px]">{i.label}</span>
                  <span className="flex-1 min-w-0 truncate py-1 text-right text-[12.5px] text-muted">{i.side}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
