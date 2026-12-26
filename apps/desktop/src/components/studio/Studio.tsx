import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Blocks, Boxes, ExternalLink, FileDiff, Files, FolderOpen, Globe, Maximize2, Minimize2, Palette, PersonStanding, RefreshCw, WandSparkles, X } from "lucide-react";
import { api, type Task } from "../../api";
import { parseChart } from "../../chartSpec";
import { isWindows, shortcut } from "../../platform";
import { closeStudio, openBuild, openStudio, studioFull, useApp, type Snippet, type StudioFile } from "../../state";
import { folderOf, kindOf } from "../../studio";
import { Chart } from "../Chart";
import { Resizer, useStoredWidth } from "../Panels";
import { Diagram, Md } from "../Rich";
import { Button, IconButton, Segments } from "../ui";
import { ChangesTab } from "./Changes";
import { FilesTab } from "./Files";
import { Markup } from "./Markup";
import { focusBox, KindIcon, Menu, StudioContext, toBox, useFile, useStudio, type Shot } from "./parts";
import { SiteTab } from "./Site";
import { TakesView } from "./Takes";

// Each viewer, and the library behind it, loads the first time it's needed.
const PageView = lazy(() => import("./Page").then((m) => ({ default: m.PageView })));
const ModelView = lazy(() => import("./Model").then((m) => ({ default: m.ModelView })));
const VideoView = lazy(() => import("./Video").then((m) => ({ default: m.VideoView })));
const SoundView = lazy(() => import("./Sound").then((m) => ({ default: m.SoundView })));
const PictureView = lazy(() => import("./Picture").then((m) => ({ default: m.PictureView })));
const TableView = lazy(() => import("./Table").then((m) => ({ default: m.TableView })));
const SceneView = lazy(() => import("./Scene").then((m) => ({ default: m.SceneView })));
const CharacterView = lazy(() => import("./Character").then((m) => ({ default: m.CharacterView })));
const BeatView = lazy(() => import("./Beat").then((m) => ({ default: m.BeatView })));
const FlowView = lazy(() => import("./Flow").then((m) => ({ default: m.FlowView })));
const DesignTab = lazy(() => import("./Design").then((m) => ({ default: m.DesignTab })));
const TextView = lazy(() => import("./Text").then((m) => ({ default: m.TextView })));

function FileView({ file }: { file: StudioFile }) {
  const { task, fail } = useStudio();
  const { opened, version, error, gone, reload } = useFile(file);
  const kind = opened?.kind ?? kindOf(file.path);
  const outside = (folder: boolean) => void api.studioOutside(file.taskId, file.path, folder).catch(fail);
  const into = (recipe: string) => void import("../../comfy/make").then((m) => m.newFlow(task.id, recipe, { picture: opened!.full })).catch(fail);
  const own = async (makes: "character" | "scene") => openBuild({ taskId: task.id, own: { name: opened!.name.replace(/\.(character|scene)\.json$/i, ""), makes, start: await (await fetch(opened!.url)).text() } });
  const folder = opened && file.taskId ? folderOf(opened.path) : opened ? folderOf(opened.full) : "";
  return (
    <>
      <div className="flex items-center gap-2 px-2 h-10 border-b border-line shrink-0">
        <IconButton label="Back to the files" onClick={() => openStudio({ tab: "files", file: null })}>
          <ArrowLeft />
        </IconButton>
        <KindIcon kind={kind} className="size-4 text-muted shrink-0" />
        <p className="font-medium text-[13.5px] truncate shrink-0 max-w-[60%]" title={opened?.full}>
          {file.name}
        </p>
        <span className="text-[12px] text-muted truncate flex-1">{folder}</span>
        <Menu
          label="More for this file"
          items={[
            kind !== "code" && kind !== "other" && { label: kind === "page" ? "Open in your browser" : "Open in its own app", icon: <ExternalLink />, run: () => outside(false) },
            { label: isWindows ? "Show in File Explorer" : "Show in its folder", icon: <FolderOpen />, run: () => outside(true) },
            kind === "image" && !!opened && { label: "Change it with ComfyUI", icon: <WandSparkles />, run: () => into("change-picture") },
            kind === "image" && !!opened && { label: "Make it 3D", icon: <Boxes />, run: () => into("photo-3d") },
            kind === "image" && !!opened && { label: "Build a character from it", icon: <PersonStanding />, run: () => openBuild({ taskId: task.id, picture: { url: opened.url, name: file.name } }) },
            (kind === "character" || kind === "scene") && !!opened && { label: "Make a builder from it", icon: <Blocks />, run: () => void own(kind).catch(fail) },
            { label: "Read it again", icon: <RefreshCw />, run: reload },
          ]}
        />
      </div>
      {gone && <p className="px-3 py-2 text-[13px] text-wait border-b border-line">This file isn't there any more. Below is how it last was.</p>}
      {error && (
        <div className="p-4 text-[13px]">
          <p className="text-err-ink mb-2">{error}</p>
          <Button small onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {opened && !error && (
        <Suspense fallback={<p className="p-4 text-[13px] text-muted">Opening…</p>}>
          {kind === "page" ? (
            <PageView opened={opened} version={version} onReload={reload} />
          ) : kind === "model" ? (
            <ModelView opened={opened} version={version} />
          ) : kind === "video" ? (
            <VideoView opened={opened} />
          ) : kind === "audio" ? (
            <SoundView opened={opened} />
          ) : kind === "image" ? (
            <PictureView opened={opened} version={version} />
          ) : kind === "scene" ? (
            <SceneView opened={opened} version={version} />
          ) : kind === "character" ? (
            <CharacterView opened={opened} version={version} />
          ) : kind === "beat" ? (
            <BeatView opened={opened} version={version} />
          ) : kind === "flow" ? (
            <FlowView opened={opened} version={version} />
          ) : kind === "table" || kind === "data" ? (
            <TableView opened={opened} version={version} />
          ) : (
            <TextView opened={opened} version={version} />
          )}
        </Suspense>
      )}
    </>
  );
}

/** Something from a reply with no file of its own. */
function SnippetView({ snippet, task }: { snippet: Snippet; task: Task }) {
  const { fail } = useStudio();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (snippet.html) api.previewUrl({ taskId: task.id, html: snippet.html }).then((u) => live && setUrl(u), (e) => live && fail(e));
    return () => {
      live = false;
    };
  }, [snippet, task.id]);
  const chart = useMemo(() => (snippet.chart ? parseChart(snippet.chart) : null), [snippet]);
  return (
    <>
      <div className="flex items-center gap-2 px-2 h-10 border-b border-line shrink-0">
        <IconButton label="Back to the files" onClick={() => openStudio({ tab: "files", snippet: null })}>
          <ArrowLeft />
        </IconButton>
        <p className="font-medium text-[13.5px] truncate flex-1">{snippet.title}</p>
        {snippet.html && (
          <Button small tone="quiet" onClick={() => void api.openPreview({ html: snippet.html! }).catch(fail)}>
            <ExternalLink />
            Open in browser
          </Button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-base">
        {snippet.html ? (
          url && <iframe key={url} title={snippet.title} src={url} sandbox="allow-scripts allow-forms allow-modals" referrerPolicy="no-referrer" className="block size-full bg-white" />
        ) : snippet.mermaid ? (
          <div className="p-6">
            <Diagram code={snippet.mermaid} fit={false} />
          </div>
        ) : chart ? (
          <div className="p-6 max-w-[1100px] mx-auto">{typeof chart === "string" ? <p className="text-err-ink">{chart}</p> : <Chart spec={chart} tall />}</div>
        ) : (
          <div className="p-6">
            <Md text={snippet.markdown ?? ""} />
          </div>
        )}
      </div>
    </>
  );
}

const TABS = [
  { value: "files", label: "Files", icon: <Files /> },
  { value: "changes", label: "Changes", icon: <FileDiff /> },
  { value: "site", label: "Site", icon: <Globe /> },
  { value: "design", label: "Design", icon: <Palette /> },
] as const;

/**
 * What the sessions make, beside the chat: look at it, listen to it, go
 * through the changes, and point at what should be different. Notes land in
 * the message box, never straight with the session, so you always send them.
 */
export function Studio({ task }: { task: Task }) {
  const at = useApp((s) => s.studio.at[task.id]) ?? { tab: "files" as const };
  const full = useApp((s) => s.studio.full);
  const over = useApp((s) => s.narrow);
  const designOf = useApp((s) => s.tasks[at.designOf ?? ""]) ?? task;
  const [width, setWidth, initial] = useStoredWidth("studio", 560, 400, 1600);
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(0);

  const fail = useCallback((e: unknown) => setError(String((e as Error)?.message ?? e)), []);
  const add = useCallback(
    (text: string, pic?: { blob: Blob; name: string }) => {
      setError(null);
      toBox(task.id, text, pic).then(() => setAdded((n) => n + 1), fail);
    },
    [task.id, fail],
  );
  const ctx = useMemo(() => ({ task, tell: (t: string) => add(t), shoot: setShot, fail }), [task, add, fail]);

  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(0), 5000);
    return () => clearTimeout(t);
  }, [added]);
  useEffect(() => {
    setError(null);
    setShot(null);
  }, [at.tab, at.file, at.snippet, at.takes]);

  // Esc puts the full view back beside the chat, unless something in front wants it.
  useEffect(() => {
    if (!full) return;
    const f = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      studioFull(false);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [full]);

  const lying = over || full;
  return (
    <>
      {!lying && <Resizer label="Resize the Studio" side="right" width={width} onWidth={setWidth} initial={initial} onCollapse={closeStudio} />}
      <aside
        aria-label="Studio"
        style={full ? undefined : over ? { width: "min(92%, 720px)", boxShadow: "var(--c-shadow)" } : { width, maxWidth: "calc(100% - 340px)" }}
        className={`flex flex-col bg-panel min-h-0 min-w-0 ${full ? "absolute inset-0 z-30" : over ? "absolute right-0 inset-y-0 z-30 border-l border-line" : "relative shrink-0 border-l border-line"}`}
      >
        <div className="flex items-center gap-1.5 px-3 h-[53px] border-b border-line shrink-0">
          <Segments label="Studio" value={at.tab} onChange={(tab) => openStudio({ tab }, { taskId: task.id })} options={TABS} />
          <span className="flex-1" />
          <IconButton label={full ? "Back beside the chat (Esc)" : "Use the whole window"} onClick={() => studioFull(!full)}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
          <IconButton label={`Close the Studio (${shortcut("O")})`} onClick={closeStudio}>
            <X />
          </IconButton>
        </div>
        {error && (
          <p role="alert" className="flex gap-3 px-3 py-2 text-[13px] text-err-ink border-b border-line">
            <span className="flex-1">{error}</span>
            <button type="button" className="text-muted hover:text-text" onClick={() => setError(null)}>
              Close
            </button>
          </p>
        )}
        <StudioContext.Provider value={ctx}>
          {at.tab === "changes" ? (
            <ChangesTab key={task.id} task={task} />
          ) : at.tab === "site" ? (
            <SiteTab key={task.id} task={task} />
          ) : at.tab === "design" ? (
            <Suspense fallback={<p className="p-4 text-[13px] text-muted">Opening…</p>}>
              <DesignTab key={`${task.id} ${designOf.id}`} task={designOf} ask={at.design ?? null} />
            </Suspense>
          ) : at.takes ? (
            <TakesView title={at.takes.title} files={at.takes.files} />
          ) : at.snippet ? (
            <SnippetView snippet={at.snippet} task={task} />
          ) : at.file ? (
            <FileView key={`${at.file.taskId} ${at.file.path}`} file={at.file} />
          ) : (
            <FilesTab key={task.id} task={task} />
          )}
        </StudioContext.Provider>
        {full && added > 0 && (
          <div role="status" className="absolute bottom-16 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-lg border border-line bg-panel pl-3.5 pr-2 py-1.5 text-[13px]" style={{ boxShadow: "var(--c-shadow)" }}>
            Added to your message
            <Button small tone="primary" onClick={focusBox}>
              Go to the message
            </Button>
          </div>
        )}
        {shot && (
          <Markup
            shot={shot}
            onClose={() => setShot(null)}
            onDone={(blob, note) => {
              setShot(null);
              add(note, { blob, name: shot.name });
            }}
          />
        )}
      </aside>
    </>
  );
}
