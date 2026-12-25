import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Sparkles } from "lucide-react";
import { api, type Creation, type Task } from "../../api";
import { ago } from "../../format";
import { getState, openFile, useApp } from "../../state";
import { folderOf, KIND_NAMES, type Kind } from "../../studio";
import { Button } from "../ui";
import { Bar, Empty, Gap, KindIcon, useStudio } from "./parts";

type Found = Creation & { from?: string };

/** Everything a session made that you can look at or listen to. The main session shows them all. */
export function FilesTab({ task }: { task: Task }) {
  const { fail } = useStudio();
  const all = task.role === "main";
  const [list, setList] = useState<Found[] | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const state = useApp((s) => s.live[task.id]?.state);
  const same = useRef("");

  useEffect(() => {
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      const from: Task[] = all ? Object.values(getState().tasks).filter((t) => !t.archived && t.mode === "chat") : [task];
      const got = await Promise.all(from.map((t) => api.studioList(t.id).then((l) => l.map((c): Found => (all && t.id !== task.id ? { ...c, from: t.name } : c)), () => [])));
      if (!live) return;
      const next = got.flat().sort((a, b) => b.modified - a.modified);
      const now = JSON.stringify(next);
      if (now !== same.current) (setList(next), (same.current = now));
    };
    void look();
    const timer = setInterval(look, all ? 8000 : 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [task.id, all, state]);

  const kinds = useMemo(() => {
    const n = new Map<Kind, number>();
    for (const c of list ?? []) n.set(c.kind, (n.get(c.kind) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [list]);
  const shown = (list ?? []).filter((c) => !kind || c.kind === kind);

  const pick = async () => {
    try {
      const c = await api.studioPick();
      if (c) openFile({ taskId: c.taskId, path: c.path, name: c.name });
    } catch (e) {
      fail(e);
    }
  };

  return (
    <>
      <Bar>
        {kinds.length > 1 &&
          [[null, list!.length] as const, ...kinds].map(([k, n]) => (
            <button
              key={k ?? "all"}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`h-7 px-2.5 rounded-md text-[12.5px] ${kind === k ? "bg-raised text-text" : "text-muted hover:text-text"}`}
            >
              {k ? KIND_NAMES[k][1] : "All"} <span className="text-muted tabular-nums">{n}</span>
            </button>
          ))}
        <Gap />
        <Button small tone="quiet" onClick={pick}>
          <FolderOpen />
          Open a file
        </Button>
      </Bar>
      <div className="flex-1 min-h-0 overflow-auto p-2">
        {list && !list.length && (
          <Empty icon={<Sparkles />} title="Nothing to look at yet">
            <p>Pages, 3D models, video, sound, pictures, tables and documents that {all ? "your sessions make" : "this session makes"} show up here, and change here as they change on disk.</p>
          </Empty>
        )}
        <ul>
          {shown.map((c) => (
            <li key={`${c.taskId} ${c.path}`}>
              <button
                type="button"
                onClick={() => openFile({ taskId: c.taskId, path: c.path, name: c.name })}
                className="w-full flex items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-raised"
              >
                <span className="grid place-items-center size-8 rounded-md bg-base border border-line text-muted shrink-0">
                  <KindIcon kind={c.kind} className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-[13.5px]">{c.name}</span>
                  <span className="block truncate text-[12px] text-muted">{[c.from, folderOf(c.path)].filter(Boolean).join(", ") || KIND_NAMES[c.kind][0]}</span>
                </span>
                <span className="text-[12px] text-muted shrink-0">{ago(c.modified)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
