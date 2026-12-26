import { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, GitCommitHorizontal, MessageSquarePlus, Send, Trash2 } from "lucide-react";
import { api, type Changed, type Changes, type Task } from "../../api";
import { useApp } from "../../state";
import { folderOf, nameOf, parseDiff, reviewText, type DiffLine, type LineNote } from "../../studio";
import { Button, IconButton, Segments } from "../ui";
import { Bar, Empty, Gap, useStudio } from "./parts";

const MARK: Record<Changed["what"], [string, string, string]> = {
  added: ["A", "Added", "text-run"],
  new: ["N", "New, not in git yet", "text-run"],
  changed: ["M", "Changed", "text-wait"],
  deleted: ["D", "Deleted", "text-err-ink"],
  moved: ["R", "Moved", "text-accent"],
  conflict: ["!", "In conflict", "text-err-ink"],
};
/** Longer than this is shown in pieces, a click for the next. */
const PIECE = 1500;

// Notes you're still writing stay while you look elsewhere.
const kept = new Map<string, LineNote[]>();

export function ChangesTab({ task }: { task: Task }) {
  const { tell } = useStudio();
  const [whole, setWhole] = useState(false);
  const [got, setGot] = useState<Changes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [patch, setPatch] = useState<string | null>(null);
  const [most, setMost] = useState(PIECE);
  const [notes, setRaw] = useState<LineNote[]>(() => kept.get(task.id) ?? []);
  const [writing, setWriting] = useState<string | null>(null);
  const state = useApp((s) => s.live[task.id]?.state);
  const setNotes = (n: LineNote[]) => (kept.set(task.id, n), setRaw(n));
  const file = got?.files.find((f) => f.path === at) ?? null;
  const same = useRef("");

  // What git says now, again whenever the session may have changed something.
  useEffect(() => {
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      try {
        const c = await api.changesList(task.id, whole);
        const now = JSON.stringify(c);
        if (!live || now === same.current) return;
        same.current = now;
        setGot(c);
        setError(null);
        setAt((a) => (c.files.some((f) => f.path === a) ? a : (c.files[0]?.path ?? null)));
      } catch (e) {
        if (live) setError(String(e));
      }
    };
    same.current = "";
    void look();
    const timer = setInterval(look, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [task.id, whole, state]);

  useEffect(() => {
    setPatch(null);
    setMost(PIECE);
    setWriting(null);
  }, [at, whole]);
  useEffect(() => {
    if (!file || file.binary) return;
    let live = true;
    const look = () => !document.hidden && api.changesDiff(task.id, file.path, file.from, whole).then((p) => live && setPatch(p), (e) => live && setError(String(e)));
    void look();
    const timer = setInterval(look, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [task.id, file?.path, file?.from, file?.binary, whole]);
  const hunks = useMemo(() => (patch ? parseDiff(patch) : []), [patch]);

  const step = (by: number) => {
    if (!got?.files.length) return;
    const i = got.files.findIndex((f) => f.path === at);
    setAt(got.files[Math.min(got.files.length - 1, Math.max(0, i + by))].path);
  };
  const send = () => {
    tell(reviewText(notes));
    setNotes([]);
  };
  const total = got?.files.reduce((a, f) => [a[0] + f.added, a[1] + f.removed], [0, 0]) ?? [0, 0];

  if (got && !got.git)
    return (
      <Empty icon={<GitBranch />} title="This folder isn't in git">
        <p>Changes are read from git. With it on you can go through every change here, and go back to how things were.</p>
        <Button onClick={() => tell("Put this folder under git, with a sensible .gitignore, and make a first commit.")}>Ask to set it up</Button>
      </Empty>
    );

  let left = most;
  return (
    <>
      <Bar>
        <Segments
          label="Which changes"
          value={whole ? "branch" : "now"}
          onChange={(v) => setWhole(v === "branch")}
          options={[
            { value: "now", label: "Not committed" },
            { value: "branch", label: "Whole branch" },
          ]}
        />
        {got && (
          <span className="flex items-center gap-1 min-w-0 ml-1 text-[12.5px] text-muted" title={got.base ? `Compared with ${got.base}` : undefined}>
            <GitBranch className="size-3.5 shrink-0" />
            <span className="truncate">{got.branch || "No branch"}</span>
          </span>
        )}
        <Gap />
        {notes.length > 0 ? (
          <Button small tone="primary" onClick={send}>
            <Send />
            Send {notes.length} {notes.length === 1 ? "note" : "notes"}
          </Button>
        ) : (
          !whole && !!got?.files.length && (
            <Button small tone="quiet" onClick={() => tell("Commit these changes in sensible steps, each with a clear message.")}>
              <GitCommitHorizontal />
              Ask to commit
            </Button>
          )
        )}
      </Bar>
      {error && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">{error}</p>}
      {got && !got.files.length && (
        <Empty icon={<GitCommitHorizontal />} title={whole ? "Nothing on this branch yet" : "Nothing has changed"}>
          <p>{whole ? (got.base ? `It's the same as ${got.base}.` : "There's no other branch to compare it with.") : "Everything in this folder is committed. “Whole branch” shows what the commits changed."}</p>
        </Empty>
      )}
      {!!got?.files.length && (
        <div className="@container flex-1 min-h-0">
          <div className="h-full flex flex-col @[760px]:flex-row">
            <ul
              aria-label="Changed files"
              className="shrink-0 overflow-auto border-line p-1.5 max-h-[34%] border-b @[760px]:max-h-none @[760px]:w-[280px] @[760px]:border-b-0 @[760px]:border-r"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.preventDefault(), step(e.key === "ArrowDown" ? 1 : -1));
              }}
            >
              {got.files.map((f) => {
                const [letter, says, tone] = MARK[f.what];
                const n = notes.filter((x) => x.path === f.path).length;
                return (
                  <li key={f.path}>
                    <button
                      type="button"
                      aria-current={f.path === at || undefined}
                      onClick={() => setAt(f.path)}
                      title={f.from ? `${f.from} → ${f.path}` : f.path}
                      className={`w-full flex items-center gap-2 rounded-md px-2 h-7 text-left text-[12.5px] ${f.path === at ? "bg-raised" : "hover:bg-raised/60"}`}
                    >
                      <span className={`w-3 text-center font-mono font-medium ${tone}`} title={says}>
                        {letter}
                      </span>
                      <span className="truncate">{nameOf(f.path)}</span>
                      <span className="truncate text-muted flex-1 min-w-0 text-[12px]">{folderOf(f.path)}</span>
                      {n > 0 && <span className="rounded bg-accent/20 text-accent-ink px-1 text-[11px]">{n}</span>}
                      <span className="tabular-nums shrink-0 text-[11.5px]">
                        {f.added > 0 && <span className="text-run">+{f.added}</span>} {f.removed > 0 && <span className="text-err-ink">−{f.removed}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex-1 min-h-0 min-w-0 overflow-auto bg-base">
              {file?.binary ? (
                <p className="p-6 text-[13px] text-muted">This file isn't text, so there are no lines to compare.</p>
              ) : file && patch != null && !hunks.some((h) => h.lines.length) ? (
                <p className="p-6 text-[13px] text-muted">{file.what === "moved" ? "Moved, with nothing in it changed." : file.what === "new" ? "A new file with nothing in it yet." : "No lines changed."}</p>
              ) : (
                <div className="w-max min-w-full font-mono text-[12.5px] leading-5 pb-6">
                  {hunks.map((h, i) => {
                    if (left <= 0) return null;
                    const lines = h.lines.slice(0, left);
                    left -= lines.length;
                    return (
                      <div key={i}>
                        <p className="sticky left-0 px-3 py-1 text-[12px] text-muted bg-panel border-y border-line first:border-t-0">
                          Line {lines.find((l) => l.now)?.now ?? lines[0]?.old} {h.title && <span className="ml-2">{h.title}</span>}
                        </p>
                        {lines.map((l, j) => (
                          <Line
                            key={j}
                            line={l}
                            path={file!.path}
                            notes={notes}
                            writing={writing}
                            onWrite={setWriting}
                            onNote={(n) => (setNotes([...notes.filter((x) => !(x.path === n.path && x.line === n.line && x.removed === n.removed)), n]), setWriting(null))}
                            onDrop={(n) => setNotes(notes.filter((x) => x !== n))}
                          />
                        ))}
                      </div>
                    );
                  })}
                  {left <= 0 && (
                    <div className="sticky left-0 p-3">
                      <Button small onClick={() => setMost(most + PIECE * 2)}>
                        Show more of this file
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {!!got?.files.length && (
        <Bar bottom>
          <span className="text-[12px] text-muted tabular-nums">
            {got.files.length} {got.files.length === 1 ? "file" : "files"}, <span className="text-run">{total[0]} added</span>, <span className="text-err-ink">{total[1]} removed</span>
          </span>
          <Gap />
          <span className="text-[12px] text-muted">Click a line to leave a note</span>
        </Bar>
      )}
    </>
  );
}

function Line({ line: l, path, notes, writing, onWrite, onNote, onDrop }: { line: DiffLine; path: string; notes: LineNote[]; writing: string | null; onWrite: (k: string | null) => void; onNote: (n: LineNote) => void; onDrop: (n: LineNote) => void }) {
  if (l.kind === "note") return <p className="px-3 text-muted italic">{l.text}</p>;
  const removed = l.kind === "del";
  const n = (removed ? l.old : l.now)!;
  const key = `${removed ? "-" : ""}${n}`;
  const note = notes.find((x) => x.path === path && x.line === n && x.removed === removed);
  const [a, b] = l.part ?? [0, 0];
  const tone = l.kind === "add" ? "diff-add" : removed ? "diff-del" : "";
  return (
    <>
      <div className={`group/line flex cursor-pointer ${tone || "hover:bg-panel"}`} onClick={() => !getSelection()?.toString() && onWrite(writing === key ? null : key)}>
        <span className="w-10 shrink-0 text-right pr-1.5 text-muted/80 select-none tabular-nums">{l.old ?? ""}</span>
        <span className="w-10 shrink-0 text-right pr-1.5 text-muted/80 select-none tabular-nums">{l.now ?? ""}</span>
        <span className="w-5 shrink-0 text-center select-none text-muted">
          <MessageSquarePlus className="hidden group-hover/line:inline size-3.5 text-accent" aria-hidden />
          <span className="group-hover/line:hidden">{l.kind === "add" ? "+" : removed ? "−" : ""}</span>
        </span>
        <span className="whitespace-pre pr-6">
          {l.part ? (
            <>
              {l.text.slice(0, a)}
              <mark className="diff-part">{l.text.slice(a, b)}</mark>
              {l.text.slice(b)}
            </>
          ) : (
            l.text || " "
          )}
        </span>
      </div>
      {writing === key ? (
        <NoteBox start={note?.text ?? ""} onClose={() => onWrite(null)} onDone={(text) => onNote({ path, line: n, removed, code: l.text, text })} />
      ) : (
        note && (
          <div className="sticky left-0 w-[min(100%,560px)] flex items-start gap-2 my-1 ml-25 mr-3 rounded-lg border border-accent/40 bg-panel px-3 py-2 font-sans text-[13px]">
            <button type="button" className="flex-1 min-w-0 text-left whitespace-pre-wrap break-words" onClick={() => onWrite(key)}>
              {note.text}
            </button>
            <IconButton label="Remove this note" onClick={() => onDrop(note)}>
              <Trash2 />
            </IconButton>
          </div>
        )
      )}
    </>
  );
}

function NoteBox({ start, onDone, onClose }: { start: string; onDone: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(start);
  const add = () => (text.trim() ? onDone(text.trim()) : onClose());
  return (
    <div className="sticky left-0 w-[min(100%,560px)] my-1 pl-25 pr-3 font-sans">
      <textarea
        autoFocus
        value={text}
        rows={2}
        aria-label="Note on this line"
        placeholder="What about this line?"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose());
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), add());
        }}
        className="block w-full rounded-lg border border-accent bg-panel px-3 py-2 text-[13px] outline-none resize-y"
      />
      <div className="mt-1.5 flex gap-1.5">
        <Button small tone="primary" onClick={add}>
          Keep note
        </Button>
        <Button small tone="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
