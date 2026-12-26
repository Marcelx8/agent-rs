import { memo, useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Sparkles } from "lucide-react";
import { api, type Creation, type Task } from "../../api";
import { ago } from "../../format";
import { getState, openFile, openStudio, useApp } from "../../state";
import { filterFiles, filtersOf, folderOf, KIND_NAMES } from "../../studio";
import { Button } from "../ui";
import { Bar, Empty, Gap, KindIcon, useStudio } from "./parts";

type Found = Creation & { from?: string };

/** What each session's list last held, so coming back to it shows it at once. */
const known = new Map<string, { list: Found[]; text: string }>();

/** Rows drawn at first, and added each time you scroll near the end. */
const STEP = 60;

/** Everything a session made that you can look at or listen to. The main session shows them all. */
export function FilesTab({ task }: { task: Task }) {
  const { fail } = useStudio();
  const all = task.role === "main";
  const [list, setList] = useState<Found[] | null>(() => known.get(task.id)?.list ?? null);
  const filter = useApp((s) => s.studio.at[task.id]?.filter);
  const state = useApp((s) => s.live[task.id]?.state);

  useEffect(() => {
    let live = true;
    let timer = 0;
    const look = async () => {
      const from = performance.now();
      // The main session's list already holds every session's files, each once.
      // Asking the other sessions as well listed them twice.
      const got = document.hidden ? null : await api.studioList(task.id).catch(() => null);
      if (!live) return;
      const was = known.get(task.id);
      if (got || !(was || document.hidden)) {
        const { tasks } = getState();
        const list = (got ?? []).map((c): Found => (c.taskId && c.taskId !== task.id ? { ...c, from: tasks[c.taskId]?.name } : c));
        const text = JSON.stringify(list);
        if (text !== was?.text) (known.set(task.id, { list, text }), setList(list));
      }
      // The next look waits for this one to end, and a slow folder gets more rest.
      timer = window.setTimeout(look, Math.max(all ? 8000 : 3000, (performance.now() - from) * 10));
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [task.id, all, state]);

  const filters = useMemo(() => filtersOf(list ?? []), [list]);
  const shown = useMemo(() => filterFiles(list ?? [], filter), [list, filter]);
  const on = filters.some((f) => f.name === filter) ? filter : null;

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
        {filters.length > 1 &&
          [{ name: null, count: list!.length }, ...filters].map(({ name, count }) => (
            <button
              key={name ?? "all"}
              type="button"
              aria-pressed={on === name}
              onClick={() => openStudio({ filter: name }, { taskId: task.id })}
              className={`h-7 px-2.5 rounded-md text-[12.5px] ${on === name ? "bg-raised text-text" : "text-muted hover:text-text"}`}
            >
              {name ?? "All"} <span className="text-muted tabular-nums">{count}</span>
            </button>
          ))}
        <Gap />
        <Button small tone="quiet" onClick={pick}>
          <FolderOpen />
          Open a file
        </Button>
      </Bar>
      <div key={on ?? "all"} className="flex-1 min-h-0 overflow-auto p-2">
        {list && !list.length && (
          <Empty icon={<Sparkles />} title="Nothing to look at yet">
            <p>Pages, 3D models, video, sound, pictures, tables and documents that {all ? "your sessions make" : "this session makes"} show up here, and change here as they change on disk.</p>
          </Empty>
        )}
        <Rows files={shown} />
      </div>
    </>
  );
}

/** The list, drawn as far as you've scrolled: hundreds of rows at once make each filter slow. */
function Rows({ files }: { files: Found[] }) {
  const [upTo, setUpTo] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  const more = files.length > upTo;
  useEffect(() => {
    if (!more || !end.current) return;
    const o = new IntersectionObserver(([e]) => e.isIntersecting && setUpTo((n) => n + STEP), { root: end.current.parentElement, rootMargin: "800px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, [more, upTo]);
  return (
    <>
      <ul>
        {files.slice(0, upTo).map((c) => (
          <Row key={`${c.taskId} ${c.path}`} file={c} when={ago(c.modified)} />
        ))}
      </ul>
      {more && <div ref={end} className="h-px" />}
    </>
  );
}

const Row = memo(function Row({ file: c, when }: { file: Found; when: string }) {
  return (
    <li>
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
        <span className="text-[12px] text-muted shrink-0">{when}</span>
      </button>
    </li>
  );
});
