import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { Boxes, ChevronDown, Dices, Download, ExternalLink, FolderOpen, ImagePlus, Play, Plus, Square, ThermometerSun, TriangleAlert, WandSparkles, Workflow, X } from "lucide-react";
import { api, type ComfyInfo, type Creation, type FileLook, type Fit, type FlowLook, type FlowRun, type ModelNeed, type Opened } from "../../api";
import { newFlow, pickPicture } from "../../comfy/make";
import { knob, madeBy, newSeed, plainValue, readFlow, setInput, setKnob, SHAPES, usesAceMusic, valueOf, wholeNumber, writeFlow, type Flow } from "../../comfy/flow";
import { groupFiles, slowCard, tookWords, tooOld } from "../../comfy/fit";
import { hearFlow, SAYS } from "../../comfy/say";
import { offer } from "../../controls";
import { idOf, newest, type Found } from "../../files";
import { APP } from "../../name";
import { openFile, useApp } from "../../state";
import { clock, folderOf, kindOf, nameOf, sizeText } from "../../studio";
import { ComfyOff } from "../ComfyHome";
import { Button, IconButton, inputClass, Segments, TextInput } from "../ui";
import { useDraft } from "./draft";
import { Still } from "./FileItem";
import { NodeMap } from "./FlowNodes";
import { Bar, Facts, Gap, Menu, useStudio, whereIs } from "./parts";
import { Changes, Dial, Problems } from "./pieces";
import { useMedia } from "./Video";

const read = (text: string) => {
  const { flow, problems } = readFlow(text);
  return { value: flow, problems };
};
const PAGES = [
  { value: "simple", label: "Simple" },
  { value: "nodes", label: "Nodes" },
] as const;
type Page = (typeof PAGES)[number]["value"];
let lastPage: Page = "simple";
/** What a knob is called on the page. */
const LABELS: Record<string, string> = { prompt: "Prompt", negative: "Leave out", lyrics: "Lyrics", seconds: "Length", model: "Model", steps: "Steps", detail: "Detail", faces: "Triangles", seed: "Seed", width: "Width", height: "Height" };
const HINTS: Record<string, string> = { detail: "Higher is sharper, slower, and takes more of the graphics card", faces: "Fewer is lighter for a game or a web page", steps: "More is slower, and only better up to a point" };
const busy = (r: FlowRun | undefined) => r?.state === "waiting" || r?.state === "running";

export function FlowView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, fail } = useStudio();
  const { value: flow, problems, change, draft } = useDraft(opened, version, read, writeFlow);
  const [page, setPage] = useState<Page>(lastPage);
  const [look, setLook] = useState<FlowLook | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [runs, setRuns] = useState<FlowRun[]>([]);
  const [sending, setSending] = useState(false);
  /** Started by voice or the menu, so its line looks again. */
  const [begun, setBegun] = useState(0);
  const { taskId, path } = opened;
  const text = useMemo(() => (flow ? writeFlow(flow) : null), [flow]);
  const now = useRef({ flow, text });
  now.current = { flow, text };
  const go = (p: Page) => setPage((lastPage = p));

  // What it takes and what's missing, asked again a moment after each change.
  const asked = useRef(0);
  const ask = useCallback(async () => {
    if (!now.current.text) return;
    const n = ++asked.current;
    try {
      const l = await api.comfyLook(taskId, path, now.current.text);
      if (n === asked.current) setLook(l);
    } catch (e) {
      if (n === asked.current) fail(e);
    }
  }, [taskId, path, fail]);
  const first = !look;
  useEffect(() => {
    const t = setTimeout(ask, first ? 0 : 350);
    return () => clearTimeout(t);
  }, [text, ask]);
  // Once you start ComfyUI, or the file it missed has arrived, the page goes on by itself.
  const waits = !!look && (!look.running || look.problems.some((p) => p.need));
  useEffect(() => {
    if (!waits) return;
    const t = setInterval(() => !document.hidden && void ask(), 4000);
    return () => clearInterval(t);
  }, [waits, ask]);

  useEffect(() => {
    let live = true;
    const put = (r: FlowRun) => setRuns((all) => [r, ...all.filter((o) => o.id !== r.id)].sort((a, b) => b.started - a.started));
    const off = listen<FlowRun>("comfy-run", ({ payload: r }) => live && r.taskId === taskId && r.path === path && put(r));
    api.comfyRuns(taskId, path).then((all) => live && all.forEach(put), fail);
    return () => {
      live = false;
      void off.then((f) => f());
    };
  }, [taskId, path, fail]);
  const run = runs.find((r) => r.state === "running") ?? runs.filter(busy).at(-1) ?? runs[0];
  const running = busy(run);
  const results = useResults(opened, runs);
  const took = useMemo(() => new Map(runs.filter((r) => r.state === "done" && r.began && r.ended).flatMap((r) => r.made.map((m) => [m.path, { time: tookWords(r.ended - r.began), slow: r.slow }] as const))), [runs]);

  // The card, asked again after a run and when you come back from closing something.
  const [card, setCard] = useState<ComfyInfo | null>(null);
  useEffect(() => {
    if (!look?.running) return setCard(null);
    let live = true;
    const see = () =>
      void api.comfyStatus().then(
        (s) => {
          if (!live) return;
          setCard(s);
          // Closed meanwhile: the page should say so before you press Run.
          if (!s.running) void ask();
        },
        () => {},
      );
    see();
    window.addEventListener("focus", see);
    return () => {
      live = false;
      window.removeEventListener("focus", see);
    };
  }, [look?.running, running, ask]);
  // Which of your files belong together, once Settings says where they are.
  const [fit, setFit] = useState<Fit | null>(null);
  const home = useApp((s) => s.settings?.comfyFolder ?? "");
  const files = JSON.stringify([valueOf(flow ?? {}, look?.knobs ?? [], "model"), look?.loras.map((l) => l.name), look?.loraFiles.length, home]);
  const damaged = !!fit?.problems.length;
  useEffect(() => {
    if (!home || !now.current.text) return setFit(null);
    let live = true;
    const see = () => void api.comfyFit(now.current.text!).then((f) => live && setFit(f), () => {});
    see();
    // A file you downloaded again keeps its name, so coming back looks again.
    window.addEventListener("focus", see);
    const t = damaged ? setInterval(() => !document.hidden && see(), 4000) : undefined;
    return () => {
      live = false;
      window.removeEventListener("focus", see);
      clearInterval(t);
    };
  }, [files, damaged]);
  const crowded = !!card?.memory && card.memoryOthers > Math.max(3e9, card.memory / 4);

  const knobs = look?.knobs ?? [];
  const lacks = [...new Map((look?.problems ?? []).flatMap((p) => (p.need ? [[p.need.file, p.need] as const] : []))).values()];
  const noPicture = !!knob(knobs, "picture") && !valueOf(flow ?? {}, knobs, "picture");
  // An empty picture box says so itself, and the files have a list of their own.
  const wrong = (look?.problems ?? []).filter((p) => !p.need && !(noPicture && p.text.startsWith("Choose your picture")));
  const old = flow && card && usesAceMusic(flow) ? tooOld(wrong.map((p) => p.text), card.version, "0.49.0", "Songs") : null;
  const bad = old ? [old] : [...wrong.map((p) => p.text), ...(fit?.problems ?? [])];
  const stop = !look ? "Opening" : !look.running ? "ComfyUI isn't running" : noPicture ? "Choose a picture first" : lacks.length ? "Some model files aren't there yet" : bad[0];

  // The same words with the same seed make the same picture, so a second Run takes a new seed.
  const sent = useRef("");
  const start = async (fresh = false): Promise<string | null> => {
    if (!now.current.flow || sending) return null;
    if (stop) return stop;
    let f = now.current.flow;
    if (knob(knobs, "seed") && (fresh || sent.current === now.current.text)) change((f = setKnob(f, knobs, "seed", newSeed())));
    const t = writeFlow(f);
    setSending(true);
    try {
      const r = await api.comfyRun(taskId, path, t);
      sent.current = t;
      setRuns((all) => (all.some((o) => o.id === r.id) ? all : [r, ...all]));
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
    }
    return null;
  };
  const end = () => run && void api.comfyStop(run.id).catch(fail);

  const lora = (to: { add?: string; remove?: string }) =>
    text &&
    void api.comfyLora(text, to).then((t) => {
      const { flow: next } = readFlow(t);
      if (next) change(next);
    }, fail);
  const bring = async (node: string, input: string) => {
    try {
      const from = await pickPicture();
      if (!from) return;
      const name = await api.comfyBring(taskId, path, from);
      const k = knob(knobs, "picture");
      change((f) => (k?.at.some(([n, i]) => n === node && i === input) ? setKnob(f, knobs, "picture", name) : setInput(f, node, input, name)));
    } catch (e) {
      fail(e);
    }
  };

  const hear = (words: string): string | null => {
    const h = flow && hearFlow(flow, knobs, words);
    if (!h) return null;
    if ("flow" in h) change(h.flow);
    else if (h.act === "stop") {
      if (!running) return null;
      end();
    } else if (h.act === "run" || h.act === "another") {
      if (stop) return `${stop}.`.replace("..", ".");
      void start(h.act === "another");
    } else if (h.act === "undo" || h.act === "redo" || h.act === "restore") return draft[h.act]() ? h.said : h.act === "restore" ? "It is how it was" : `Nothing to ${h.act}`;
    else if (h.act === "comfy") void api.comfyOpen().catch(fail);
    else if (h.act === "begin") {
      if (look?.running) return "ComfyUI is already running";
      void api.comfyStart().then(() => setBegun((n) => n + 1), fail);
    }
    else go(h.act);
    return h.said;
  };
  const heard = useRef(hear);
  heard.current = hear;
  const name = opened.name.replace(/\.comfy\.json$/i, "");
  useEffect(() => offer({ what: `${name}, a workflow`, says: SAYS, hear: (t) => heard.current(t), owner: { taskId, path } }), [name, taskId, path]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.repeat || running) return;
    e.preventDefault();
    void start();
  };
  const where = whereIs(opened, task);
  const strange = look?.nodes.filter((n) => n.addOn || n.paid) ?? [];

  return (
    <div className="flex flex-col flex-1 min-h-0" onKeyDown={onKeyDown}>
      <Bar>
        {running ? (
          <Button small onClick={end}>
            <Square className="fill-current !size-3" />
            Stop
          </Button>
        ) : (
          <Button small tone="primary" onClick={() => void start()} disabled={!flow || !!stop || sending} title={stop ?? "Run (Ctrl+Enter)"}>
            <Play className="fill-current !size-3" />
            Run
          </Button>
        )}
        {knob(knobs, "seed") && (
          <Button small tone="quiet" onClick={() => void start(true)} disabled={!flow || !!stop || sending} title="The same again with a new seed">
            <Dices />
            Another one
          </Button>
        )}
        <span className="w-px h-5 bg-line mx-1" />
        <Changes draft={draft} />
        <Gap />
        <Segments label="How it's shown" value={page} onChange={go} options={PAGES} />
        <Menu
          label="More for this workflow"
          items={[
            { label: "Open ComfyUI", icon: <ExternalLink />, run: () => void api.comfyOpen().catch(fail) },
            ...(card?.home?.started ? [{ label: "Stop ComfyUI", icon: <Square />, run: () => void api.comfyQuit().then(ask, fail) }] : []),
            { label: "Ask for a change to it", icon: <WandSparkles />, run: () => tell(`About the ComfyUI workflow \`${where}\`: `) },
          ]}
        />
      </Bar>
      <Problems list={problems} tell={() => tell(`\`${where}\` can't be opened as a ComfyUI workflow:\n${problems.map((p) => `- ${p}`).join("\n")}`)} />
      {look && !look.running && (
        <ComfyOff key={begun} error={look.error} />
      )}
      {old && (
        <Notice>
          <p>{old}</p>
        </Notice>
      )}
      {look?.running && !old && bad.length > 0 && (
        <Problems list={bad} tell={() => tell(`The ComfyUI workflow \`${where}\` can't run yet. Fix these:\n${bad.map((p) => `- ${p}`).join("\n")}`)} />
      )}
      {crowded && !running && (
        <Notice>
          <p>{`Other programs hold ${sizeText(card.memoryOthers)} of your graphics card. If one is a local language model, stop it first, or this can run out of memory.`}</p>
        </Notice>
      )}
      {strange.length > 0 && (
        <Notice>
          {strange.some((n) => n.paid) && <p>{names(strange.filter((n) => n.paid))} runs online and costs credits each time.</p>}
          {strange.some((n) => n.addOn) && <p>{names(strange.filter((n) => n.addOn))} comes from an add-on, not from ComfyUI itself. Run it if you trust where you got it.</p>}
        </Notice>
      )}
      {run && (running || run.state === "failed") && <Progress run={run} />}
      {flow && page === "nodes" ? (
        <NodeMap flow={flow} look={look} run={running ? run : undefined} picked={picked} onPick={setPicked} change={change} onPicture={bring} />
      ) : (
        <div className="@container flex-1 min-h-0 overflow-auto bg-base">
          {flow && look && (
            <div className="grid gap-x-6 gap-y-4 p-4 @3xl:grid-cols-[minmax(0,1fr)_340px] @3xl:items-start max-w-[1320px] mx-auto">
              <Results results={results} running={running} waiting={lacks.length > 0} recipeKind={outputOf(look)} took={took} onChange={(c) => void again(c, "change-picture")} onShape={(c) => void again(c, "photo-3d")} />
              <div className="min-w-0">
                {lacks.length > 0 && <Lacks list={lacks} />}
                <Form flow={flow} look={look} fit={fit} change={change} onLora={lora} onPicture={bring} taskId={taskId} path={path} onNodes={() => go("nodes")} />
              </div>
            </div>
          )}
        </div>
      )}
      <Bar bottom>
        <Facts items={[flow ? `${Object.keys(flow).length} nodes` : !problems.length && "Opening…", card && [card.gpu, card.memory > 0 && `${sizeText(card.memoryFree)} free`].filter(Boolean).join(", ")]} />
        {card && slowCard(card.pytorch) && (
          <span className="ml-3 text-[12px] text-muted underline decoration-dotted underline-offset-2" title={slowCard(card.pytorch)!}>
            Slower than it could be
          </span>
        )}
        <Gap />
        {flow && usesAceMusic(flow) && (
          <button type="button" className="text-[12px] text-muted underline decoration-line underline-offset-2 hover:text-text" onClick={() => void api.comfyOpen("https://acemusic.ai").catch(fail)}>
            Made with ACE Music
          </button>
        )}
      </Bar>
    </div>
  );

  /** On from a result to the next step: the picture goes into a new workflow. */
  async function again(c: Found, recipe: string) {
    try {
      const o = await api.studioOpen(c.taskId, c.path);
      void api.studioDone(o.url);
      await newFlow(c.taskId ?? task.id, recipe, { picture: o.full });
    } catch (e) {
      fail(e);
    }
  }
}

const names = (list: { title: string }[]) => {
  const all = [...new Set(list.map((n) => n.title))];
  return all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more` : all.join(", ");
};
/** What comes out at the end, to say what will show up. */
const outputOf = (look: FlowLook): "image" | "audio" | "model" => {
  const ends = look.nodes.map((n) => n.class).join(" ");
  return /SaveGLB|Save3D|Preview3D/.test(ends) ? "model" : /SaveAudio|PreviewAudio/.test(ends) ? "audio" : "image";
};

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 px-3 py-2 text-[12.5px] border-b border-line">
      <TriangleAlert className="size-4 shrink-0 mt-0.5 text-wait" aria-hidden />
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

function Progress({ run }: { run: FlowRun }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!busy(run)) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy(run)]);
  if (run.state === "failed")
    return (
      <p role="alert" className="px-3 py-2 text-[12.5px] text-err-ink border-b border-line">
        {run.text}
      </p>
    );
  return (
    <div className="px-3 pt-2 pb-2.5 border-b border-line">
      <p className="flex gap-3 text-[12.5px] mb-1.5">
        <span className="flex-1 truncate" role="status">
          {run.text}
        </span>
        <span className="text-muted tabular-nums">{clock((Date.now() - (run.began || run.started)) / 1000)}</span>
      </p>
      <div className="h-1 rounded-full bg-raised overflow-hidden" role="progressbar" aria-label="How far it is" aria-valuenow={Math.round(run.done * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full bg-accent transition-[width] duration-300 ${run.done ? "" : "animate-pulse"}`} style={{ width: `${Math.max(2, run.done * 100)}%` }} />
      </div>
      {run.slow && <Hot>{run.slow}</Hot>}
    </div>
  );
}

/** The card holds itself back: the time says little about the model. */
function Hot({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-1.5 mt-1.5 text-[12.5px]">
      <ThermometerSun className="size-3.5 shrink-0 mt-[3px] text-wait" aria-hidden />
      {children}
    </p>
  );
}

/** Everything this workflow has made that's still beside it, newest first. */
function useResults(opened: Opened, runs: FlowRun[]): Found[] {
  const [files, setFiles] = useState<Creation[]>([]);
  const { taskId, path, name } = opened;
  const done = runs.filter((r) => r.state === "done").length;
  useEffect(() => {
    if (!taskId) return;
    let live = true;
    const dir = folderOf(path);
    api.studioList(taskId).then((all) => live && setFiles(all.filter((c) => c.taskId === taskId && c.path !== path && folderOf(c.path) === dir && madeBy(name, c.name))), () => {});
    return () => {
      live = false;
    };
  }, [taskId, path, name, done]);
  return useMemo(() => {
    const got = new Map<string, Found>();
    for (const r of runs) for (const m of r.made) got.set(m.path, { taskId, path: m.path, name: m.name, kind: kindOf(m.name), size: 1, modified: r.started });
    for (const c of files) got.set(c.path, c);
    return [...got.values()].sort(newest);
  }, [files, runs, taskId]);
}

function Results({ results, took, running, waiting, recipeKind, onChange, onShape }: { results: Found[]; took: Map<string, { time: string; slow: string | null }>; running: boolean; waiting: boolean; recipeKind: "image" | "audio" | "model"; onChange: (c: Found) => void; onShape: (c: Found) => void }) {
  const [at, setAt] = useState<string | null>(null);
  // Something new is what you look at.
  const top = results[0] && idOf(results[0]);
  useEffect(() => setAt(null), [top]);
  const c = results.find((r) => idOf(r) === at) ?? results[0];
  const run = c && took.get(c.path);
  if (!c)
    return (
      <div className={`${waiting ? "hidden @3xl:grid" : "grid"} place-items-center rounded-lg border border-dashed border-line text-muted text-[13px] h-[150px] @3xl:h-auto @3xl:aspect-[4/3] @3xl:max-h-[62vh] w-full`}>
        {running ? "It shows up here when it's done" : `Your ${recipeKind === "audio" ? "song" : recipeKind === "model" ? "3D model" : "picture"} shows up here`}
      </div>
    );
  return (
    <div className="min-w-0">
      <Result key={idOf(c)} c={c} />
      <div className="flex flex-wrap items-center gap-1.5 mt-2">
        <p className="text-[12.5px] truncate flex-1 min-w-[80px]" title={c.path}>
          {c.name}
          {run && <span className="text-muted ml-2 tabular-nums">{`took ${run.time}`}</span>}
        </p>
        {c.kind === "image" && (
          <>
            <Button small tone="quiet" onClick={() => onChange(c)}>
              <WandSparkles />
              Change it
            </Button>
            <Button small tone="quiet" onClick={() => onShape(c)}>
              <Boxes />
              Make it 3D
            </Button>
          </>
        )}
        <Button small onClick={() => openFile({ taskId: c.taskId, path: c.path, name: c.name })}>Open</Button>
      </div>
      {run?.slow && <Hot>{run.slow}</Hot>}
      {results.length > 1 && (
        <div className="flex gap-1.5 mt-2.5 overflow-x-auto pb-1" role="group" aria-label="What it made before">
          {results.slice(0, 40).map((r) => (
            <button key={idOf(r)} type="button" title={r.name} aria-label={r.name} aria-pressed={r === c} onClick={() => setAt(idOf(r))} className={`shrink-0 rounded-md p-0.5 border ${r === c ? "border-accent" : "border-transparent hover:border-line"}`}>
              <Still c={r} cover className="size-14 rounded" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Result({ c }: { c: Found }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let got = "";
    if (c.kind === "image" || c.kind === "audio") api.studioOpen(c.taskId, c.path).then((o) => (live ? setUrl((got = o.url)) : void api.studioDone(o.url)), () => {});
    return () => {
      live = false;
      if (got) void api.studioDone(got);
    };
  }, [c.taskId, c.path]);
  const open = () => openFile({ taskId: c.taskId, path: c.path, name: c.name });
  if (c.kind === "audio") return <div className="rounded-lg border border-line bg-panel p-3">{url && <Listen url={url} />}</div>;
  if (c.kind === "image")
    return (
      <button type="button" onClick={open} aria-label={`Open ${c.name}`} className="block w-full rounded-lg overflow-hidden min-h-[160px]">
        {url && <img src={url} alt="" draggable={false} className="block mx-auto max-w-full max-h-[38vh] @3xl:max-h-[62vh] rounded-lg" />}
      </button>
    );
  return (
    <button type="button" onClick={open} aria-label={`Open ${c.name}`} className="block w-full">
      <Still c={c} cover={false} className="w-full aspect-[4/3] max-h-[38vh] @3xl:max-h-[62vh] rounded-lg" />
    </button>
  );
}
function Listen({ url }: { url: string }) {
  const src = useMedia(url);
  return <audio controls src={src ?? undefined} className="w-full h-10" />;
}

/** The model files it misses: which, how big, where from and where to. */
function Lacks({ list }: { list: ModelNeed[] }) {
  const { fail } = useStudio();
  const all = list.reduce((n, x) => n + x.size, 0);
  const home = useApp((s) => !!s.settings?.comfyFolder);
  // The whole path, when Settings says where ComfyUI is.
  const [paths, setPaths] = useState<Record<string, string>>({});
  const kinds = [...new Set(list.map((n) => n.folder))].join("|");
  useEffect(() => {
    if (!home) return setPaths({});
    let live = true;
    void Promise.all(kinds.split("|").map(async (k) => [k, await api.comfyFolder(k, false).catch(() => "")] as const)).then((all) => live && setPaths(Object.fromEntries(all.filter(([, p]) => p))));
    return () => void (live = false);
  }, [home, kinds]);
  return (
    <section className="rounded-lg border border-line bg-panel px-3 py-2.5 mb-4">
      <h3 className="text-[13px] font-medium">
        {list.length === 1 ? "One model file" : `${list.length} model files`} to download first{all > 0 && `, ${sizeText(all)}`}
      </h3>
      <p className="text-[12px] text-muted mb-1.5">Save each in the folder under its name{!home && ", inside ComfyUI's models folder"}. This page sees them arrive.</p>
      <ul>
        {list.map((n) => (
          <li key={n.file} className="flex items-center gap-2 py-1.5 border-t border-line/60">
            <span className="flex-1 min-w-0">
              <span className="block text-[12.5px] truncate" title={n.file}>
                {nameOf(n.file)}
              </span>
              <span className="block text-[12px] text-muted [overflow-wrap:anywhere]">
                {[paths[n.folder] ?? `models/${n.folder}`, n.size > 0 && sizeText(n.size)].filter(Boolean).join(", ")}
              </span>
            </span>
            {paths[n.folder] && (
              <IconButton label="Open that folder" onClick={() => void api.comfyFolder(n.folder, true).catch(fail)}>
                <FolderOpen />
              </IconButton>
            )}
            {n.url && (
              <Button small onClick={() => void api.comfyOpen(n.url).catch(fail)}>
                <Download />
                Download
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface FormProps {
  flow: Flow;
  look: FlowLook;
  fit: Fit | null;
  change: (next: Flow | ((f: Flow) => Flow), key?: string) => void;
  onLora: (to: { add?: string; remove?: string }) => void;
  onPicture: (node: string, input: string) => void;
  taskId: string | null;
  path: string;
  onNodes: () => void;
}
/** The few values worth changing, in the order you'd think of them. */
function Form({ flow, look, fit, change, onLora, onPicture, taskId, path, onNodes }: FormProps) {
  const { knobs } = look;
  const has = (n: string) => !!knob(knobs, n);
  const value = (n: string) => valueOf(flow, knobs, n);
  const set = (n: string, v: unknown, key = "") => change((f) => setKnob(f, knobs, n, v), key);
  const field = (n: string) => {
    const [node, input] = knob(knobs, n)!.at[0];
    return look.nodes.find((x) => x.id === node)?.fields.find((f) => f.name === input);
  };
  if (!knobs.length)
    return (
      <div className="text-[13px] text-muted">
        <p className="mb-2">Nothing here that this page knows a simple name for. Every value is on its node.</p>
        <Button small onClick={onNodes}>
          <Workflow />
          Show the nodes
        </Button>
      </div>
    );
  const words = (n: string, rows: number, hint?: string) =>
    has(n) && (
      <label key={n} className="block mb-3.5">
        <span className="block text-[13px] font-medium mb-1">{LABELS[n]}</span>
        <textarea rows={rows} value={String(value(n) ?? "")} placeholder={hint} onChange={(e) => set(n, e.target.value, n)} className={`${inputClass} !h-auto py-1.5 leading-snug resize-y [field-sizing:content] max-h-[45vh]`} />
      </label>
    );
  const w = Number(value("width"));
  const h = Number(value("height"));
  const picture = knob(knobs, "picture")?.at[0];
  const seconds = Number(value("seconds"));
  const song = has("lyrics");
  // It names a model you don't have: maybe you have another.
  const elsewhere = has("model") && !!field("model")?.options?.length && !field("model")?.options?.includes(value("model"));
  const more = ["model", "steps", "detail", "faces", "seed"].filter(has);
  return (
    <div>
      {picture && <PictureBox name={String(value("picture") ?? "")} taskId={taskId} path={path} onPick={() => onPicture(...picture)} />}
      {words("prompt", song ? 2 : 4, song ? "The style: instruments, mood, tempo, the voice" : picture ? "What to change" : "What the picture shows")}
      {words("lyrics", 6, "[verse], [chorus] and the words. Empty is a song without singing")}
      {words("negative", 2, "What you don't want in it")}
      {has("seconds") && (
        <div className="mb-3">
          <Dial label="Length" value={seconds} min={10} max={600} step={5} show={(v) => clock(v)} onChange={(v) => set("seconds", v, "seconds")} />
        </div>
      )}
      {has("width") && has("height") && (
        <div className="mb-3.5">
          <span className="block text-[13px] font-medium mb-1">
            Shape <span className="font-normal text-muted text-[12px] tabular-nums ml-1">{`${w} × ${h}`}</span>
          </span>
          <div role="group" aria-label="Shape" className="flex gap-1.5">
            {SHAPES.map((s) => (
              <button key={s.name} type="button" title={`${s.name}, ${s.w} × ${s.h}`} aria-label={s.name} aria-pressed={s.w === w && s.h === h} onClick={() => change((f) => setKnob(setKnob(f, knobs, "width", s.w), knobs, "height", s.h))} className={`grid place-items-center size-11 rounded-md border ${s.w === w && s.h === h ? "border-accent bg-accent/16" : "border-line hover:border-muted"}`}>
                <span className="block rounded-[2px] border border-current" style={{ width: (24 * s.w) / Math.max(s.w, s.h), height: (24 * s.h) / Math.max(s.w, s.h) }} />
              </button>
            ))}
          </div>
        </div>
      )}
      {(look.loras.length > 0 || (look.takesLora && look.loraFiles.length > 0 && outputOf(look) === "image")) && (
        <div className="mb-3.5">
          <span className="block text-[13px] font-medium mb-0.5">LoRAs</span>
          {look.loras.map((l) => {
            const n = flow[l.node];
            const strength = Number(n?.inputs.strength_model ?? l.strength);
            const f = fit?.loras[l.name];
            const off = !f ? null : f.broken ? "This file can't be used." : f.family && fit.model && f.family !== fit.model ? `Made for ${f.family}, and this model is ${fit.model}, so it won't do what it should.` : null;
            return (
              <div key={l.node}>
                <div className="flex items-center gap-2 h-8 text-[12.5px]">
                  <span className="flex-1 min-w-0 truncate" title={l.name}>
                    {short(l.name)}
                  </span>
                  <input type="range" aria-label={`How strong ${short(l.name)} is`} className="w-24" min={0} max={1.5} step={0.05} value={strength} onChange={(e) => {
                    const v = Number(e.target.value);
                    change((f) => ["strength_model", "strength_clip"].reduce((a, i) => (i in (a[l.node]?.inputs ?? {}) ? setInput(a, l.node, i, v) : a), f), `lora ${l.node}`);
                  }} />
                  <span className="w-8 text-right tabular-nums">{strength.toFixed(2)}</span>
                  <IconButton label={`Take ${short(l.name)} out`} onClick={() => onLora({ remove: l.node })}>
                    <X />
                  </IconButton>
                </div>
                {off && (
                  <p className="flex items-start gap-1.5 text-[12px] text-muted pb-1.5">
                    <TriangleAlert className="size-3.5 shrink-0 mt-px text-wait" aria-hidden />
                    {off}
                  </p>
                )}
              </div>
            );
          })}
          {look.loraFiles.length > 0 && (
            <label className="relative inline-flex items-center gap-1.5 h-7 px-2 rounded-md border border-line bg-raised text-[13px] hover:border-muted focus-within:border-accent mt-1">
              <Plus className="size-[15px]" aria-hidden />
              Add a LoRA
              <select aria-label="Add a LoRA" value="" onChange={(e) => onLora({ add: e.target.value })} className="absolute inset-0 opacity-0 cursor-pointer">
                <option value="" disabled>
                  Choose one
                </option>
                <Files names={look.loraFiles} looks={fit?.loras} family={fit?.model} />
              </select>
            </label>
          )}
        </div>
      )}
      {more.length > 0 && (
        <details className="group border-t border-line pt-1" open={(!has("prompt") && !song) || elsewhere}>
          <summary className="flex items-center gap-1.5 h-9 cursor-pointer text-[13px] font-medium list-none [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 text-muted -rotate-90 group-open:rotate-0" aria-hidden />
            Details
          </summary>
          {more.map((n) => {
            const f = field(n);
            const v = value(n);
            const options = f?.options ?? [];
            return (
              <label key={n} className="flex items-center gap-3 min-h-9 text-[13px]" title={HINTS[n]}>
                <span className="w-[72px] shrink-0 text-muted">{LABELS[n]}</span>
                {options.length ? (
                  <select className={`${inputClass} min-w-0 flex-1`} value={options.includes(v) ? String(v) : ""} onChange={(e) => set(n, options.find((o) => String(o) === e.target.value))}>
                    {!options.includes(v) && <option value="">{`${short(String(v))} (not there)`}</option>}
                    <Files names={options.map(String)} looks={n === "model" ? fit?.models : undefined} />
                  </select>
                ) : n === "model" ? (
                  <span className="truncate" title={String(v)}>{short(String(v ?? ""))}</span>
                ) : (
                  <TextInput inputMode="numeric" className="tabular-nums flex-1" value={String(plainValue(v) ?? "")} onCommit={(t) => /^\s*\d+\s*$/.test(t) && set(n, wholeNumber(t))} />
                )}
                {n === "seed" && (
                  <IconButton label="A new seed" onClick={() => set("seed", newSeed())}>
                    <Dices />
                  </IconButton>
                )}
              </label>
            );
          })}
        </details>
      )}
    </div>
  );
}
/** Files to choose from, under what each was made for when that's known. */
function Files({ names, looks, family }: { names: string[]; looks?: Record<string, FileLook>; family?: string | null }) {
  const row = (n: string, off = false) => (
    <option key={n} value={n} disabled={off}>
      {short(n)}
    </option>
  );
  if (!looks || !Object.keys(looks).length) return names.map((n) => row(n));
  return groupFiles(names, looks, family ?? null).map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.names.map((n) => row(n, g.broken))}
    </optgroup>
  ));
}
/** A model file without its folder and its ending. */
const short = (file: string) => file.replace(/^.*[\\/]/, "").replace(/\.(safetensors|ckpt|pt|pth|gguf|sft)$/i, "");

/** The picture it works on, shown small, with a button to choose another. */
function PictureBox({ name, taskId, path, onPick }: { name: string; taskId: string | null; path: string; onPick: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let got = "";
    setUrl(null);
    if (name) api.studioOpen(taskId, path.replace(/[^\\/]*$/, "") + name).then((o) => (live ? setUrl((got = o.url)) : void api.studioDone(o.url)), () => {});
    return () => {
      live = false;
      if (got) void api.studioDone(got);
    };
  }, [name, taskId, path]);
  return (
    <div className="mb-3.5">
      <span className="block text-[13px] font-medium mb-1">Picture</span>
      <button type="button" onClick={onPick} className={`w-full flex items-center gap-3 rounded-lg border p-2 text-left ${name ? "border-line bg-panel hover:border-muted" : "border-dashed border-accent text-accent"}`}>
        <span className="grid place-items-center size-14 rounded-md bg-raised overflow-hidden shrink-0">{url ? <img src={url} alt="" className="size-full object-cover" /> : <ImagePlus className="size-5" aria-hidden />}</span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] text-text">{name || "Choose a picture"}</span>
          <span className="block text-[12px] text-muted">{name ? "Choose another" : `${APP} copies it beside the workflow`}</span>
        </span>
      </button>
    </div>
  );
}
