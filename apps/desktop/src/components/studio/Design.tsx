import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Bookmark, Check, Copy, Download, Eye, FolderSearch, Globe, Image, LayoutGrid, Moon, PenLine, Redo2, RefreshCw, Sparkles, Sun, Trash2, Undo2 } from "lucide-react";
import { api, type KeptDesign, type Task } from "../../api";
import { changeNote, FORMATS, slug, twinOf, write, type Format } from "../../design/out.ts";
import { ago } from "../../format";
import { useFonts } from "../../design/fonts.ts";
import { answer, change, changed, discard, followText, idOf, keep, open, put, redo, reread, themeOf, undo, useSheet, type Sheet } from "../../design/store.ts";
import { look, type Token, type View } from "../../design/view.ts";
import { openFile, openStudio, useApp, type DesignAsk } from "../../state";
import { nameOf } from "../../studio";
import { Button, Dialog, IconButton, inputClass } from "../ui";
import { DesignEdit } from "./DesignEdit";
import { DesignSheet, DesignThemes } from "./DesignSheet";
import { Bar, Gap, Menu, Tool, useStudio } from "./parts";
import "../../design/design.css";

const allOf = (v: View): Token[] => [...v.colors, ...v.fonts, ...v.sizes, ...v.radii, ...v.spaceTokens, ...v.shadows, ...v.motion];
const selectClass = "h-7 min-w-0 rounded-md border border-line bg-base px-1.5 text-[13px] text-text";

/**
 * A project's design system, drawn in itself. Changes are only shown, until
 * you keep them or ask the session to put them in the project.
 */
export function DesignTab({ task, ask }: { task: Task; ask: DesignAsk | null }) {
  const s = useSheet(task.id);
  const { task: beside } = useStudio();
  const [asking, setAsking] = useState(false);
  const busyWith = useRef<DesignAsk | null>(null);

  useEffect(() => {
    if (ask) {
      if (busyWith.current === ask) return;
      busyWith.current = ask;
      setAsking(!!ask.address);
      openStudio({ design: null }, { taskId: beside.id });
      void answer(task, ask);
    } else if (busyWith.current || s.busy) return;
    // The project may have changed while the tab was closed.
    else if (s.raw) void reread(task.id);
    else if (!s.error) void open(task.id, { kind: "folder" });
  }, [ask]);

  // A session that just worked in the project may have changed it.
  const running = useApp((x) => x.live[task.id]?.state === "running");
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) void reread(task.id);
    was.current = running;
  }, [running]);

  if (!s.raw || asking) return <Start task={task} s={s} onClose={s.raw ? () => setAsking(false) : undefined} onRead={() => setAsking(false)} />;
  return <Shown task={task} s={s} onOther={() => setAsking(true)} />;
}

/** The message box can be another session's, like the main one's: then a note says whose project it's about. */
function useTell(task: Task) {
  const { task: beside, tell } = useStudio();
  return (text: string) => tell(beside.id === task.id ? text : `For the session "${task.name}":\n${text}`);
}

// ---- Where to read from ----

function Way({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[20px_1fr] gap-x-3 py-4 border-b border-line last:border-0">
      <span className="pt-0.5 text-muted [&_svg]:size-[18px]">{icon}</span>
      <div className="min-w-0">
        <h3 className="mb-2 text-[13.5px] font-medium">{title}</h3>
        {children}
      </div>
    </div>
  );
}

function Start({ task, s, onClose, onRead }: { task: Task; s: Sheet; onClose?: () => void; onRead: () => void }) {
  const { task: beside, fail } = useStudio();
  const tell = useTell(task);
  const [url, setUrl] = useState(s.address);
  const [words, setWords] = useState("");
  const [kept, setKept] = useState<KeptDesign[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  useEffect(() => void api.designKept().then(setKept, fail), []);
  useEffect(() => {
    if (s.address) setUrl(s.address);
  }, [s.address]);
  // Another system takes the place of this one, and its changes with it.
  const [sure, setSure] = useState<(() => void) | null>(null);
  const read = (run: () => Promise<void>) => {
    const go = () => {
      setSure(null);
      const before = s.raw;
      void run().then(() => before && onRead());
    };
    if (changed(s).length) setSure(() => go);
    else go();
  };
  const page = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) read(() => open(task.id, { kind: "page", url: url.trim() }));
  };
  const make = () => {
    const name = slug(words.split(/\s+/).slice(0, 4).join(" ")) || "design";
    tell(
      `Make a new design system: ${words.trim()}\n\nWrite it to design/${name}.tokens.json in the W3C design tokens format (2025.10), with a "light" group and a "dark" group that hold the same names: colors named for their job (base, panel, raised, text, muted, line, accent, success, warning, danger), fonts (sans, mono), text sizes, spacing, corners and shadows. Every text color needs a contrast of 4.5 or more on every surface. Don't change anything else in the project. End your reply with a line that says only \`show: design/${name}.tokens.json\`.`,
    );
  };
  return (
    <div className="relative flex-1 min-h-0 overflow-y-auto">
      <div className="mx-auto max-w-[620px] px-5 py-5">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <h2 className="text-[17px] font-semibold">Open a design system</h2>
            <p className="mt-0.5 text-[13px] text-muted">It's read on this computer, without a model. Nothing in the source is changed.</p>
          </div>
          {onClose && (
            <Button small onClick={onClose}>
              Back
            </Button>
          )}
        </div>
        {s.error && (
          <p role="alert" className="mt-3 text-[13px] text-err-ink">
            {s.error}
          </p>
        )}
        {s.busy && (
          <p role="status" className="mt-3 text-[13px] text-muted">
            Reading…
          </p>
        )}
        {sure && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-wait px-3 py-2 text-[13px]">
            <span className="flex-1">Your {changed(s).length === 1 ? "change" : `${changed(s).length} changes`} to {s.raw?.name} will be gone.</span>
            <Button small onClick={() => setSure(null)}>
              Stay
            </Button>
            <Button small tone="danger" onClick={sure}>
              Open the other
            </Button>
          </div>
        )}
        <div className="mt-2">
          <Way icon={<FolderSearch />} title={beside.id === task.id ? "This session's project" : `The project of ${task.name}`}>
            <div className="flex flex-wrap gap-2">
              <Button small onClick={() => read(() => open(task.id, { kind: "folder" }))}>
                Read the whole project
              </Button>
              {beside.id !== task.id && (
                <Button small onClick={() => openStudio({ designOf: beside.id }, { taskId: beside.id })}>
                  This session's own project
                </Button>
              )}
              {s.places.slice(0, 8).map((p) => (
                <Button key={p} small onClick={() => read(() => open(task.id, { kind: "folder", path: p }))}>
                  {p}
                </Button>
              ))}
            </div>
          </Way>
          <Way icon={<Globe />} title="A web page">
            <form onSubmit={page} className="flex gap-2">
              <input aria-label="Address of the page" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com or localhost:5173" spellCheck={false} className={inputClass} />
              <Button type="submit" disabled={!url.trim() || s.busy}>
                Read
              </Button>
            </form>
          </Way>
          <Way icon={<Image />} title="A file or a picture">
            <div className="flex flex-wrap gap-2">
              <Button small onClick={() => file.current?.click()}>
                Choose a file
              </Button>
              <Button small onClick={() => picture.current?.click()}>
                Choose a picture
              </Button>
            </div>
            <p className="mt-1.5 text-[12.5px] text-muted">Design tokens, a stylesheet, a DESIGN.md or a saved page. A picture gives its colors.</p>
            <input ref={file} type="file" hidden accept=".json,.css,.scss,.md,.html,.htm" onChange={(e) => pickFile(e.currentTarget, (f) => read(() => open(task.id, { kind: "file", name: f.name }, f)))} />
            <input ref={picture} type="file" hidden accept="image/*" onChange={(e) => pickFile(e.currentTarget, (f) => read(() => open(task.id, { kind: "picture", name: f.name, blob: f })))} />
          </Way>
          <Way icon={<Sparkles />} title="A new one">
            <textarea aria-label="What it should feel like" value={words} onChange={(e) => setWords(e.target.value)} rows={3} placeholder="A calm look for a reading app: warm paper, one deep green, a serif for titles" className={`${inputClass} !h-auto py-2 resize-y`} />
            <div className="mt-2 flex items-center gap-3">
              <Button small disabled={!words.trim()} onClick={make}>
                Write the request
              </Button>
              <span className="text-[12.5px] text-muted">It goes in the message box for you to send.</span>
            </div>
          </Way>
          {!!kept.length && (
            <Way icon={<Bookmark />} title="Kept in the app">
              <ul className="-mx-2">
                {kept.map((k) => (
                  <li key={k.id} className="flex items-center gap-1 rounded-md hover:bg-raised">
                    <button type="button" className="flex flex-1 min-w-0 items-center gap-3 px-2 h-10 text-left" onClick={() => read(() => open(task.id, { kind: "kept", id: k.id }))}>
                      <span className="flex shrink-0 overflow-hidden rounded-[5px] border border-line" aria-hidden>
                        {k.colors.slice(0, 5).map((c, i) => (
                          <span key={i} className="w-3 h-5" style={{ background: c }} />
                        ))}
                      </span>
                      <span className="truncate text-[13.5px]">{k.name}</span>
                      <span className="truncate text-[12px] text-muted">
                        kept {ago(k.saved)}
                        {k.from !== "this project" && `, from ${k.from}`}
                      </span>
                    </button>
                    <Forget kept={k} onGone={() => setKept((all) => all.filter((x) => x.id !== k.id))} />
                  </li>
                ))}
              </ul>
            </Way>
          )}
        </div>
      </div>
    </div>
  );
}
function pickFile(el: HTMLInputElement, use: (f: File) => void) {
  const f = el.files?.[0];
  el.value = "";
  if (f) use(f);
}
function Forget({ kept, onGone }: { kept: KeptDesign; onGone: () => void }) {
  const { fail } = useStudio();
  const [sure, setSure] = useState(false);
  return sure ? (
    <span className="flex gap-1 pr-1">
      <Button small tone="danger" autoFocus onBlur={() => setSure(false)} onClick={() => void api.designForget(kept.id).then(onGone, fail)}>
        Delete it
      </Button>
    </span>
  ) : (
    <IconButton label={`Delete ${kept.name}`} className="mr-1" onClick={() => setSure(true)}>
      <Trash2 />
    </IconButton>
  );
}

// ---- The system itself ----

const OTHER = "\u0000other";
function Shown({ task, s, onOther }: { task: Task; s: Sheet; onOther: () => void }) {
  const { task: beside, fail } = useStudio();
  const tell = useTell(task);
  const raw = s.raw!;
  const theme = themeOf(s);
  const [before, setBefore] = useState(false);
  const [all, setAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [following, setFollowing] = useState<string | null>(null);
  const folder = s.source?.kind === "folder" ? s.source : null;
  const fonts = useFonts(task.id, raw, !!folder || s.source?.kind === "kept");
  const edits = before ? NONE : s.edits;
  const view = useMemo(() => look(raw, theme, edits), [raw, theme, edits]);
  // The sheet may fall a frame behind a drag. The editor never does.
  const calm = useDeferredValue(view);
  const token = s.pick && !before ? allOf(view).find((t) => idOf(t) === s.pick) : undefined;
  const list = changed(s);
  const twin = twinOf(raw, theme);
  const from = useRef<HTMLElement | null>(null);
  // Picked with the keyboard: go to its editor, rather than past everything after it.
  const byKey = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (s.pick && byKey.current) editor.current?.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus();
    byKey.current = false;
  }, [s.pick]);

  useEffect(() => void api.designFollowing(task.id).then(setFollowing, fail), [task.id]);
  useEffect(() => {
    if (!list.length) setBefore(false);
  }, [list.length]);
  useEffect(() => {
    if (!s.said) return;
    const t = setTimeout(() => put(task.id, { said: null }), 5000);
    return () => clearTimeout(t);
  }, [s.said]);

  const calls = useRef({ pick: (_: Token) => {}, set: (_: Record<string, string>) => {} });
  calls.current.pick = (t) => {
    from.current = document.activeElement as HTMLElement | null;
    byKey.current = !!from.current?.matches(":focus-visible");
    setBefore(false);
    put(task.id, { pick: s.pick === idOf(t) ? null : idOf(t) });
  };
  calls.current.set = (values) => (setBefore(false), change(task.id, values));
  const [pick] = useState(() => (t: Token) => calls.current.pick(t));
  const [set] = useState(() => (v: Record<string, string>) => calls.current.set(v));

  const keys = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const el = e.target as HTMLElement;
    if (el.matches("textarea, input:not([type=range])")) return;
    const k = e.key.toLowerCase();
    if (k !== "z" && k !== "y") return;
    e.preventDefault();
    if (k === "y" || e.shiftKey) redo(task.id);
    else undo(task.id);
  };
  const follow = (on: boolean) => {
    api.designFollow(task.id, on ? raw.name : null, on ? followText(s) : null).then(
      () => (setFollowing(on ? raw.name : null), put(task.id, { said: on ? `Sessions in this folder now follow ${raw.name}.` : "Sessions in this folder no longer follow a design system." })),
      fail,
    );
  };
  const where = folder ? (folder.path ?? "") : "";
  const other = !folder || (where && !s.places.includes(where));

  return (
    <div className="@container flex-1 min-h-0 flex flex-col" onKeyDown={keys}>
      <Bar>
        <select
          aria-label="What to read"
          className={`${selectClass} max-w-[150px]`}
          value={other ? "shown" : where}
          onChange={(e) => {
            const v = e.target.value;
            if (v === OTHER || list.length) onOther();
            else void open(task.id, { kind: "folder", path: v || undefined });
          }}
        >
          {other && <option value="shown">{raw.name}</option>}
          <option value="">{beside.id === task.id ? "Whole project" : task.name}</option>
          {s.places.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
          <option value={OTHER}>Something else…</option>
        </select>
        {raw.themes.length > 1 && (
          <select aria-label="Theme" className={`${selectClass} max-w-[170px]`} value={theme.id} onChange={(e) => put(task.id, { theme: e.target.value })}>
            {raw.themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        {twin && (
          <Tool label={`Show ${twin.name}`} onClick={() => put(task.id, { theme: twin.id })}>
            {twin.mode === "light" ? <Sun /> : <Moon />}
          </Tool>
        )}
        {raw.themes.length > 1 && (
          <Tool label="All themes side by side" on={all} onClick={() => setAll(!all)}>
            <LayoutGrid />
          </Tool>
        )}
        <Gap />
        <Button small tone="quiet" onClick={() => setExporting(true)}>
          <Download />
          Export
        </Button>
        <Menu
          label="More for this design system"
          items={[
            { label: "Keep it in the app…", icon: <Bookmark />, run: () => setKeeping(true) },
            { label: following === raw.name ? "Tell sessions here its latest values" : "Have sessions here follow it", icon: <Check />, run: () => follow(true) },
            !!following && { label: `Stop following ${following}`, icon: <Undo2 />, run: () => follow(false) },
            !folder && { label: "Ask to use it in this project", icon: <PenLine />, run: () => tell(`Make this project follow this design system. Change its colors, fonts, sizes, corners and spacing where they're set, and nothing else.\n\n${followText(s)}`) },
            { label: folder ? "Read it again" : "Open another", icon: <RefreshCw />, run: folder ? () => void reread(task.id) : onOther },
          ]}
        />
      </Bar>
      {(s.cut || s.error || s.said) && (
        <p role={s.error ? "alert" : "status"} className={`px-3 py-1.5 text-[12.5px] border-b border-line ${s.error ? "text-err-ink" : "text-muted"}`}>
          {s.error ?? s.said ?? "This project is large, so only part of it was read. Pick one app above to read all of that."}
        </p>
      )}
      <div className="flex-1 min-h-0 flex flex-col @[860px]:flex-row">
        <div data-sheet className="relative flex-1 min-h-0 min-w-0 overflow-y-auto">
          {all ? (
            <DesignThemes raw={raw} edits={edits} now={theme} fonts={fonts} onPick={(t) => (put(task.id, { theme: t.id }), setAll(false))} />
          ) : (
            <DesignSheet raw={raw} view={calm} edits={edits} fonts={fonts} picked={token ? s.pick : null} pick={pick} set={set} />
          )}
        </div>
        {token && !all && (
          <div ref={editor} className="shrink-0 max-h-[52%] overflow-y-auto border-t border-line bg-panel @[860px]:max-h-none @[860px]:w-[330px] @[860px]:border-t-0 @[860px]:border-l">
            <DesignEdit
              token={token}
              raw={raw}
              view={view}
              edits={s.edits}
              fonts={fonts}
              onSet={(values, one) => change(task.id, values, one)}
              onClose={() => (put(task.id, { pick: null }), from.current?.isConnected && from.current.focus())}
              onOpen={folder ? (path) => openFile({ taskId: task.id, path, name: nameOf(path) }, { taskId: beside.id }) : undefined}
            />
          </div>
        )}
      </div>
      {(list.length > 0 || s.past.length > 0 || s.future.length > 0) && (
        <Bar bottom>
          <span role="status" className="mr-1 whitespace-nowrap">
            {list.length ? `${list.length} change${list.length === 1 ? "" : "s"}, only shown here` : "No changes"}
          </span>
          <Tool label="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={() => undo(task.id)}>
            <Undo2 />
          </Tool>
          <Tool label="Redo (Ctrl+Y)" disabled={!s.future.length} onClick={() => redo(task.id)}>
            <Redo2 />
          </Tool>
          <Tool label="See how it was" on={before} disabled={!list.length} onClick={() => setBefore(!before)}>
            <Eye />
          </Tool>
          <Gap />
          {!!list.length && (
            <>
              <Button small tone="quiet" onClick={() => discard(task.id)}>
                {list.length === 1 ? "Drop it" : "Drop them"}
              </Button>
              <Button small onClick={() => setKeeping(true)}>
                Keep…
              </Button>
              {folder && (
                <Button small tone="primary" onClick={() => tell(changeNote(raw, s.edits))} title="Writes the changes in the message box, for you to send">
                  Ask to apply
                </Button>
              )}
            </>
          )}
        </Bar>
      )}
      {exporting && <Export s={s} onClose={() => setExporting(false)} />}
      {keeping && <Keep task={task} s={s} onClose={() => setKeeping(false)} />}
    </div>
  );
}
const NONE = {};

function Keep({ task, s, onClose }: { task: Task; s: Sheet; onClose: () => void }) {
  const [name, setName] = useState(s.raw!.name);
  const [wrong, setWrong] = useState("");
  const [taken, setTaken] = useState<string[]>([]);
  useEffect(() => void api.designKept().then((k) => setTaken(k.map((x) => x.name.toLowerCase())), () => {}), []);
  const go = (e?: FormEvent) => {
    e?.preventDefault();
    keep(task.id, name.trim()).then(onClose, (x) => setWrong(String(x)));
  };
  const n = changed(s).length;
  return (
    <Dialog
      title="Keep this design system"
      icon={<Bookmark />}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={!name.trim()} onClick={() => go()}>
            Keep
          </Button>
        </>
      }
    >
      <form onSubmit={go}>
        <input autoFocus aria-label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </form>
      <p className="text-[13px] text-muted">
        A copy stays in the app{n ? ` with your ${n === 1 ? "change" : `${n} changes`} in it` : ""}. The project isn't changed.
        {taken.includes(name.trim().toLowerCase()) && " It takes the place of the one already kept under this name."}
      </p>
      {wrong && <p className="text-[13px] text-err-ink">{wrong}</p>}
    </Dialog>
  );
}

function Export({ s, onClose }: { s: Sheet; onClose: () => void }) {
  const raw = s.raw!;
  const [format, setFormat] = useState<Format>("tokens");
  const [did, setDid] = useState("");
  const [wrong, setWrong] = useState("");
  const f = FORMATS.find((x) => x.id === format)!;
  const text = useMemo(() => write(format, raw, themeOf(s), s.edits), [format, raw, s.theme, s.edits]);
  const list = raw.themes.length > 1 ? FORMATS : FORMATS.filter((x) => x.id !== "all");
  const said = (t: string) => (setDid(t), setWrong(""));
  return (
    <Dialog
      title={`Export ${raw.name}`}
      icon={<Download />}
      onClose={onClose}
      panes
      footer={
        <>
          <span role="status" className={`flex-1 text-[13px] ${wrong ? "text-err-ink" : "text-muted"}`}>
            {wrong || did}
          </span>
          <Button onClick={() => void navigator.clipboard.writeText(text).then(() => said("Copied."), (e) => setWrong(String(e)))}>
            <Copy />
            Copy
          </Button>
          <Button tone="primary" onClick={() => void api.designExport(f.file(slug(raw.name)), text).then((n) => n && said(`Saved as ${n}.`), (e) => setWrong(String(e)))}>
            <Download />
            Save as…
          </Button>
        </>
      }
    >
      <div className="h-full grid grid-cols-[250px_1fr]">
        <div role="radiogroup" aria-label="Format" className="border-r border-line p-2 space-y-0.5 overflow-y-auto">
          {list.map((x, i) => (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={x.id === format}
              tabIndex={x.id === format ? 0 : -1}
              onClick={() => (setFormat(x.id), setDid(""))}
              onKeyDown={(e) => {
                const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                if (!by) return;
                e.preventDefault();
                const to = (i + by + list.length) % list.length;
                setFormat(list[to].id);
                (e.currentTarget.parentElement!.children[to] as HTMLElement).focus();
              }}
              className={`block w-full rounded-md px-3 py-2 text-left ${x.id === format ? "bg-raised" : "hover:bg-raised/60"}`}
            >
              <span className="block text-[13.5px] font-medium">{x.label}</span>
              <span className="block text-[12.5px] text-muted">{x.hint}</span>
            </button>
          ))}
        </div>
        <pre tabIndex={0} aria-label={`${f.label}, as it will be saved`} className="overflow-auto p-4 text-[12px] leading-[1.55] font-mono bg-base">
          {text}
        </pre>
      </div>
    </Dialog>
  );
}
