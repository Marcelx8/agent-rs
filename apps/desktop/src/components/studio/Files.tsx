import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { Check, ChevronDown, Folder, FolderOpen, FolderTree, Grid2x2, LayoutGrid, Library, List, Plus, Sparkles, X } from "lucide-react";
import { api, type Collection, type Task } from "../../api";
import { RECIPES } from "../../comfy/recipes";
import { offer } from "../../controls";
import { ago } from "../../format";
import { arrowTo, FILES_SAYS, groupFiles, hearFiles, idOf, newest, setFilesLook, useFilesLook, VIEW_NAMES, VIEWS, type Found, type View } from "../../files";
import { getState, openBuild, openFile, openStudio, useApp } from "../../state";
import { filterFiles, filtersOf } from "../../studio";
import { FileItem } from "./FileItem";
import { Bar, Empty, Gap, KindIcon, Menu, Tool, useStudio } from "./parts";
import { PutIn } from "./PutIn";

const ICON: Record<View, React.ReactNode> = { list: <List />, tiles: <Grid2x2 />, thumbs: <LayoutGrid /> };
const GRID: Record<View, string> = {
  list: "",
  tiles: "grid gap-2 grid-cols-[repeat(auto-fill,minmax(230px,1fr))]",
  thumbs: "grid gap-1 grid-cols-[repeat(auto-fill,minmax(116px,1fr))]",
};
/** Where you were in each session's files, for coming back from one of them. */
const places = new Map<string, { top: number; id: string; drawn: number }>();

/** What each session's list last held, so coming back to it shows it at once. */
const known = new Map<string, { list: Found[]; text: string }>();
/** Files drawn at first, and added each time you scroll near the end. */
const STEP = 60;

/** Everything a session made that you can look at or listen to. The main session shows them all. */
export function FilesTab({ task }: { task: Task }) {
  const { fail } = useStudio();
  const all = task.role === "main";
  const [made, setMade] = useState<Found[] | null>(() => known.get(task.id)?.list ?? null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [putting, setPutting] = useState<Found | null>(null);
  const { view, folders, collection } = useFilesLook();
  const filter = useApp((s) => s.studio.at[task.id]?.filter);
  const setFilter = useCallback((name: string | null) => openStudio({ filter: name }, { taskId: task.id }), [task.id]);
  const state = useApp((s) => s.live[task.id]?.state);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    let timer = 0;
    const look = async () => {
      const from = performance.now();
      // The main session's list already holds every session's files, each once.
      const got = document.hidden ? null : await api.studioList(task.id).catch(() => null);
      if (!live) return;
      const was = known.get(task.id);
      if (got || !(was || document.hidden)) {
        const { tasks } = getState();
        const next = (got ?? []).map((c): Found => (c.taskId && c.taskId !== task.id ? { ...c, from: tasks[c.taskId]?.name } : c)).sort(newest);
        const text = JSON.stringify(next);
        if (text !== was?.text) {
          // What didn't change stays the same object, so its tile isn't drawn again.
          const old = new Map(was?.list.map((c) => [idOf(c), c]));
          const list = next.map((c) => {
            const o = old.get(idOf(c));
            return o && o.modified === c.modified && o.size === c.size && o.from === c.from ? o : c;
          });
          known.set(task.id, { list, text });
          setMade(list);
        }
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
  const filters = useMemo(() => filtersOf(list ?? []), [list]);
  const shown = useMemo(() => filterFiles(list ?? [], filter), [list, filter]);
  const on = filters.some((f) => f.name === filter) ? filter : null;
  const groups = useMemo(() => (folders ? groupFiles(shown) : [{ folder: "", from: null, files: shown }]), [folders, shown]);

  const here = `${task.id} ${collection ?? ""}`;
  const open = useCallback(
    (c: Found) => {
      places.set(here, { top: box.current?.scrollTop ?? 0, id: idOf(c), drawn: box.current?.querySelectorAll("[data-file]").length ?? 0 });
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
  // Drawn as far as you've scrolled: hundreds at once make each filter slow.
  const [upTo, setUpTo] = useState(() => Math.max(STEP, back.current?.drawn ?? 0));
  const end = useRef<HTMLDivElement>(null);
  const more = drawn.length > upTo;
  useEffect(() => {
    if (!more || !end.current) return;
    const o = new IntersectionObserver(([e]) => e.isIntersecting && setUpTo((n) => n + STEP), { root: box.current, rootMargin: "800px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, [more, upTo]);
  // Another filter or collection starts at the top again.
  const list0 = `${here} ${filter ?? ""}`;
  const was = useRef(list0);
  useLayoutEffect(() => {
    if (was.current === list0) return;
    was.current = list0;
    box.current!.scrollTop = 0;
    setUpTo(STEP);
  }, [list0]);
  let room = upTo;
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
          if (a && "filter" in a) setFilter(a.filter!);
          if (a?.open) said.current.open(a.open);
          return a?.say ?? null;
        },
      }),
    [setFilter],
  );
  const showCollection = (name: string | null) => {
    setFilesLook({ collection: name });
    setFilter(null);
  };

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
        <FileItem key={idOf(c)} c={c} view={view} when={c.modified ? ago(c.modified) : ""} grouped={folders} first={idOf(c) === first} collection={chosen ? collection : null} onOpen={open} onPut={setPutting} onTake={take} onShow={show} />
      ))}
    </ul>
  );

  return (
    <>
      <Bar>
        {chosen && (
          <button type="button" onClick={() => showCollection(null)} title="Back to this session's files" className="h-7 pl-2 pr-1.5 mr-1 rounded-md inline-flex items-center gap-1.5 text-[12.5px] font-medium bg-raised text-accent [&_svg]:size-3.5">
            <Library />
            {chosen.name}
            <X />
          </button>
        )}
        {filters.length > 1 &&
          [{ name: null, count: list!.length }, ...filters].map(({ name, count }) => (
            <button
              key={name ?? "all"}
              type="button"
              aria-pressed={on === name}
              onClick={() => setFilter(name)}
              className={`h-7 px-2.5 rounded-md text-[12.5px] ${on === name ? "bg-raised text-text" : "text-muted hover:text-text"}`}
            >
              {name ?? "All"} <span className="text-muted tabular-nums">{count}</span>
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
            { label: all ? "Everything your sessions made" : "This session's files", icon: chosen ? <Folder /> : <Check />, run: () => showCollection(null) },
            ...collections.map((c) => ({
              label: c.items.length ? `${c.name} (${c.items.length})` : c.name,
              icon: c.name === collection ? <Check /> : <Library />,
              run: () => showCollection(c.name),
            })),
          ]}
        />
        <Menu
          label="Make something new"
          icon={<Plus />}
          items={[{ label: "Make something in 3D", icon: <KindIcon kind="character" />, run: () => openBuild({ taskId: task.id }) }, ...RECIPES.map((r) => ({ label: r.label, icon: <KindIcon kind={r.id === "song" ? "audio" : r.id.startsWith("photo") ? "model" : "image"} />, run: () => void import("../../comfy/make").then((m) => m.startRecipe(task.id, r.id)).catch(fail) }))]}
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
          if (!folders) return <div key="all">{items(g.files.slice(0, room))}</div>;
          if (room <= 0) return null;
          const key = `${g.from}\n${g.folder}`;
          const shut = closed.has(key);
          const part = shut ? [] : g.files.slice(0, room);
          room -= part.length;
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
              {!shut && items(part)}
            </section>
          );
        })}
        {more && <div ref={end} className="h-px" />}
      </div>
      {putting && <PutIn file={putting} collections={collections} onClose={() => setPutting(null)} />}
    </>
  );
}
