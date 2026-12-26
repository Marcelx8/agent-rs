import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { Check, ChevronDown, Folder, FolderOpen, FolderTree, Grid2x2, LayoutGrid, Library, List, Sparkles, X } from "lucide-react";
import { api, type Collection, type Task } from "../../api";
import { offer } from "../../controls";
import { arrowTo, FILES_SAYS, groupFiles, hearFiles, idOf, newest, setFilesLook, useFilesLook, VIEW_NAMES, VIEWS, type Found, type View } from "../../files";
import { getState, openFile, useApp } from "../../state";
import { KIND_NAMES, type Kind } from "../../studio";
import { FileItem } from "./FileItem";
import { Bar, Empty, Gap, Menu, Tool, useStudio } from "./parts";
import { PutIn } from "./PutIn";

const ICON: Record<View, React.ReactNode> = { list: <List />, tiles: <Grid2x2 />, thumbs: <LayoutGrid /> };
const GRID: Record<View, string> = {
  list: "",
  tiles: "grid gap-2 grid-cols-[repeat(auto-fill,minmax(230px,1fr))]",
  thumbs: "grid gap-1 grid-cols-[repeat(auto-fill,minmax(116px,1fr))]",
};
/** Where you were in each session's files, for coming back from one of them. */
const places = new Map<string, { top: number; id: string }>();

/** Everything a session made that you can look at or listen to. The main session shows them all. */
export function FilesTab({ task }: { task: Task }) {
  const { fail } = useStudio();
  const all = task.role === "main";
  const [made, setMade] = useState<Found[] | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [putting, setPutting] = useState<Found | null>(null);
  const { view, folders, kind, collection } = useFilesLook();
  const state = useApp((s) => s.live[task.id]?.state);
  const same = useRef("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      // For the main session this is already every session's.
      const got = await api.studioList(task.id).catch(() => null);
      if (!live || !got) return;
      const { tasks } = getState();
      const next = got.map((c): Found => (all && c.taskId !== task.id ? { ...c, from: tasks[c.taskId!]?.name } : c)).sort(newest);
      const now = JSON.stringify(next);
      if (now === same.current) return;
      same.current = now;
      // What didn't change stays the same object, so its tile isn't drawn again.
      setMade((was) => {
        const old = new Map((was ?? []).map((c) => [idOf(c), c]));
        return next.map((c) => {
          const o = old.get(idOf(c));
          return o && o.modified === c.modified && o.size === c.size && o.from === c.from ? o : c;
        });
      });
    };
    void look();
    const timer = setInterval(look, all ? 8000 : 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [task.id, all, state]);

  useEffect(() => {
    let live = true;
    const look = () => void api.collections().then((c) => live && setCollections(c), fail);
    look();
    const off = listen("collections", look);
    return () => {
      live = false;
      void off.then((f) => f());
    };
  }, [fail]);

  const chosen = collections.find((c) => c.name === collection);
  const list: Found[] | null = chosen ? chosen.items : made;
  const kinds = useMemo(() => {
    const n = new Map<Kind, number>();
    for (const c of list ?? []) n.set(c.kind, (n.get(c.kind) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [list]);
  // A kind you filtered on in one session may not be in the next.
  const only = kinds.some(([k]) => k === kind) ? kind : null;
  const shown = useMemo(() => (list ?? []).filter((c) => !only || c.kind === only), [list, only]);
  const groups = useMemo(() => (folders ? groupFiles(shown) : [{ folder: "", from: null, files: shown }]), [folders, shown]);

  const here = `${task.id} ${collection ?? ""}`;
  const open = useCallback(
    (c: Found) => {
      places.set(here, { top: box.current?.scrollTop ?? 0, id: idOf(c) });
      openFile({ taskId: c.taskId, path: c.path, name: c.name }, { taskId: task.id });
    },
    [here, task.id],
  );
  // Back from a file: the same place, with the cursor on the file you had.
  const [at, setAt] = useState<string | null>(() => places.get(here)?.id ?? null);
  const back = useRef(places.get(here));
  useLayoutEffect(() => {
    if (!back.current || !shown.length) return;
    box.current!.scrollTop = back.current.top;
    box.current!.querySelector<HTMLElement>("[data-file][tabindex='0']")?.focus({ preventScroll: true });
    back.current = undefined;
    places.delete(here);
  }, [shown.length, here]);

  const drawn = useMemo(() => groups.flatMap((g) => (closed.has(`${g.from}\n${g.folder}`) ? [] : g.files)), [groups, closed]);
  const first = drawn.some((c) => idOf(c) === at) ? at : drawn[0] && idOf(drawn[0]);

  const said = useRef({ files: shown, collections: collections.map((c) => c.name), open });
  said.current = { files: shown, collections: collections.map((c) => c.name), open };
  useEffect(
    () =>
      offer({
        what: "The files",
        says: FILES_SAYS,
        owner: null,
        hear: (text) => {
          const a = hearFiles(text, said.current);
          if (a?.look) setFilesLook(a.look);
          if (a?.open) said.current.open(a.open);
          return a?.say ?? null;
        },
      }),
    [],
  );

  const onKey = (e: KeyboardEvent) => {
    if (!/^(Arrow|Home$|End$)/.test(e.key) || !(e.target as HTMLElement).matches("[data-file]")) return;
    const all = [...box.current!.querySelectorAll<HTMLElement>("[data-file]")];
    const to = arrowTo(all.map((b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }), all.indexOf(e.target as HTMLElement), e.key);
    e.preventDefault();
    all[to]?.focus();
    all[to]?.scrollIntoView({ block: "nearest" });
    if (drawn[to]) setAt(idOf(drawn[to]));
  };

  const pick = async () => {
    try {
      const c = await api.studioPick();
      if (c) openFile({ taskId: c.taskId, path: c.path, name: c.name });
    } catch (e) {
      fail(e);
    }
  };
  const take = useCallback((c: Found) => void api.collectionTake(collection!, c.taskId, c.path).catch(fail), [collection, fail]);
  const show = useCallback((c: Found) => void api.studioOutside(c.taskId, c.path, true).catch(fail), [fail]);
  const items = (files: Found[]) => (
    <ul className={GRID[view]}>
      {files.map((c) => (
        <FileItem key={idOf(c)} c={c} view={view} grouped={folders} first={idOf(c) === first} collection={chosen ? collection : null} onOpen={open} onPut={setPutting} onTake={take} onShow={show} />
      ))}
    </ul>
  );

  return (
    <>
      <Bar>
        {chosen && (
          <button type="button" onClick={() => setFilesLook({ collection: null, kind: null })} title="Back to this session's files" className="h-7 pl-2 pr-1.5 mr-1 rounded-md inline-flex items-center gap-1.5 text-[12.5px] font-medium bg-raised text-accent [&_svg]:size-3.5">
            <Library />
            {chosen.name}
            <X />
          </button>
        )}
        {kinds.length > 1 &&
          [[null, list!.length] as const, ...kinds].map(([k, n]) => (
            <button
              key={k ?? "all"}
              type="button"
              aria-pressed={only === k}
              onClick={() => setFilesLook({ kind: k })}
              className={`h-7 px-2.5 rounded-md text-[12.5px] ${only === k ? "bg-raised text-text" : "text-muted hover:text-text"}`}
            >
              {k ? KIND_NAMES[k][1] : "All"} <span className="text-muted tabular-nums">{n}</span>
            </button>
          ))}
        <Gap />
        <div className="flex items-center" role="group" aria-label="How files are shown">
          {VIEWS.map((v) => (
            <Tool key={v} label={VIEW_NAMES[v]} on={view === v} onClick={() => setFilesLook({ view: v })}>
              {ICON[v]}
            </Tool>
          ))}
        </div>
        <Tool label="Group by folder" on={folders} onClick={() => setFilesLook({ folders: !folders })}>
          <FolderTree />
        </Tool>
        <span className="w-px h-5 bg-line mx-1" />
        <Menu
          label="Collections"
          icon={<Library />}
          items={[
            { label: all ? "Everything your sessions made" : "This session's files", icon: chosen ? <Folder /> : <Check />, run: () => setFilesLook({ collection: null, kind: null }) },
            ...collections.map((c) => ({
              label: c.items.length ? `${c.name} (${c.items.length})` : c.name,
              icon: c.name === collection ? <Check /> : <Library />,
              run: () => setFilesLook({ collection: c.name, kind: null }),
            })),
          ]}
        />
        <Tool label="Open a file" onClick={pick}>
          <FolderOpen />
        </Tool>
      </Bar>
      <div ref={box} onKeyDown={onKey} className="flex-1 min-h-0 overflow-auto p-2">
        {list && !list.length && (
          <Empty icon={chosen ? <Library /> : <Sparkles />} title={chosen ? `Nothing in ${chosen.name} yet` : "Nothing to look at yet"}>
            <p>
              {chosen
                ? "On any file, open its menu and choose Put in a collection. One file can be in several."
                : `Pages, 3D models, video, sound, pictures, tables and documents that ${all ? "your sessions make" : "this session makes"} show up here, and change here as they change on disk.`}
            </p>
          </Empty>
        )}
        {groups.map((g) => {
          if (!folders) return <div key="all">{items(g.files)}</div>;
          const key = `${g.from}\n${g.folder}`;
          const shut = closed.has(key);
          return (
            <section key={key} className="mb-3">
              <h3 className="sticky -top-2 z-10 bg-panel">
                <button
                  type="button"
                  aria-expanded={!shut}
                  onClick={() => setClosed((was) => { const next = new Set(was); if (!next.delete(key)) next.add(key); return next; })}
                  className="w-full flex items-center gap-1.5 h-8 px-1.5 text-left text-[12.5px] text-muted hover:text-text [&_svg]:size-3.5"
                >
                  <ChevronDown className={shut ? "-rotate-90" : ""} />
                  <span className="truncate font-medium text-text">{[g.from, g.folder].filter(Boolean).join(", ") || "In the session's folder"}</span>
                  <span className="tabular-nums">{g.files.length}</span>
                </button>
              </h3>
              {!shut && items(g.files)}
            </section>
          );
        })}
      </div>
      {putting && <PutIn file={putting} collections={collections} onClose={() => setPutting(null)} />}
    </>
  );
}
