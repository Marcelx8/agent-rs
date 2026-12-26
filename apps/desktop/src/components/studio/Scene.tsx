import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Camera, Download, Eye, EyeOff, Grid3x3, ImageDown, Maximize, Pause, PenLine, Play, Redo2, RotateCw, Trash2, Triangle, Undo2, X } from "lucide-react";
import { api, type Opened } from "../../api";
import { offer } from "../../controls";
import { buildScene, toGlb, type Kept } from "../../scene/build";
import { hearScene, SAYS } from "../../scene/say";
import { colourOf, dropPart, FINISHES, LIGHTS, paint, readScene, recolour, sourceOf, withPart, writeScene, type Finish, type Light, type Scene } from "../../scene/scene";
import { openFile } from "../../state";
import { clock, count, partNote, pictureNote, type ModelFacts } from "../../studio";
import { Button, IconButton, Segments } from "../ui";
import { useDraft } from "./draft";
import { Bar, css, Facts, Gap, Menu, Tool, useStudio, whereIs } from "./parts";
import { Dial, Problems, Swatch } from "./pieces";
import { Stage, type Look } from "./stage";

const read = (text: string) => {
  try {
    const { scene, problems } = readScene(text);
    return { value: scene as Scene | null, problems };
  } catch (e) {
    return { value: null, problems: [(e as Error).message] };
  }
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
type Pane = "colours" | "light" | "parts";

export function SceneView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, shoot, fail } = useStudio();
  const { value: scene, problems, change, undo, redo, canUndo, canRedo } = useDraft(opened, version, read, writeScene);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const kept = useRef<Kept>(new Map());
  const [look, setLook] = useState<Look>({ wire: false, grid: false, spin: false, light: 1 });
  const [facts, setFacts] = useState<ModelFacts | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [pane, setPane] = useState<Pane>("colours");
  const [move, setMove] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [making, setMaking] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const down = useRef<[number, number]>([0, 0]);
  const where = whereIs(opened, task);
  const part = (picked && scene?.parts.find((p) => p.name === picked)) || null;

  useEffect(() => {
    try {
      const s = new Stage(host.current!, look, { line: css("--c-muted"), accent: css("--c-accent") });
      s.onTime = setAt;
      stage.current = s;
      return () => {
        s.dispose();
        stage.current = null;
      };
    } catch {
      setBroken(true);
    }
  }, []);
  // Only what changes a shape or a colour draws the scene again. A light just moves.
  useEffect(() => {
    if (!scene || !stage.current) return;
    if (scene.parts.length) {
      try {
        const { root, clips } = buildScene(scene, kept.current);
        setFacts(stage.current.show(root, clips, scene.ground && colourOf(scene, scene.ground)));
        if (picked) stage.current.pickName(markOf(scene, picked));
      } catch (e) {
        fail(e);
      }
    }
  }, [scene?.parts, scene?.colors, scene?.moves, scene?.ground]);
  useEffect(() => void (scene && stage.current?.light(scene.light)), [scene?.light]);
  useEffect(() => stage.current?.set(look), [look]);
  useEffect(() => stage.current?.pickName(scene && picked ? markOf(scene, picked) : ""), [picked]);

  const play = useCallback((name: string | null) => {
    const s = stage.current;
    if (!s) return;
    const i = s.clips.findIndex((c) => c.name === name);
    if (i >= 0) s.play(i);
    else s.pause(true);
    setMove(i >= 0 ? name : null);
  }, []);
  const make = async (what: "glb" | "png") => {
    if (!scene || !stage.current) return;
    setMaking(what);
    try {
      let bytes: Uint8Array<ArrayBuffer>;
      if (what === "glb") {
        // Built apart from the one on the stage, which may be halfway through a move.
        const { root, clips } = buildScene(scene);
        bytes = await toGlb(root, clips);
      } else bytes = new Uint8Array(await (await stage.current.picture(css("--c-base"))).arrayBuffer());
      const made = await api.studioExport(opened, what, bytes);
      openFile({ taskId: made.taskId, path: made.path, name: made.name });
    } catch (e) {
      fail(e);
    }
    setMaking(null);
  };

  const flip = (k: "wire" | "grid" | "spin") => setLook((l) => ({ ...l, [k]: !l[k] }));
  const hear = (text: string): string | null => {
    const h = scene && hearScene(scene, text, picked);
    if (!h) return null;
    if ("scene" in h) change(h.scene);
    else if ("play" in h) play(h.play);
    else if ("view" in h) {
      if (h.view === "fit") stage.current?.fit();
      else if (h.view === "spin" || h.view === "wire" || h.view === "grid") flip(h.view);
      else stage.current?.face(h.view);
    } else if (h.act === "undo" || h.act === "redo") return (h.act === "undo" ? undo : redo)() ? h.said : `Nothing to ${h.act}`;
    else if (h.act === "pick") setPicked(h.name!);
    else void make(h.act);
    return h.said;
  };
  const heard = useRef(hear);
  heard.current = hear;
  const name = scene?.name ?? opened.name;
  useEffect(() => offer({ what: `${name}, a 3D scene`, says: SAYS, hear: (t) => heard.current(t), owner: { taskId: opened.taskId, path: opened.path } }), [name, opened.taskId, opened.path]);

  const light = (l: Partial<Light>, key: string) => change((s) => ({ ...s, light: { ...s.light, ...l } }), key);
  const on = scene && Object.keys(LIGHTS).find((k) => JSON.stringify(LIGHTS[k]) === JSON.stringify(scene.light));
  const long = scene?.moves.find((m) => m.name === move)?.long ?? 0;
  const used = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of scene?.parts ?? []) for (const c of new Set([p.color, ...(p.of ?? []).map((f) => f.color)])) n.set(c, (n.get(c) ?? 0) + 1);
    return n;
  }, [scene?.parts]);

  return (
    <>
      <Bar>
        <Tool label="Undo (Ctrl+Z)" onClick={undo} disabled={!canUndo}>
          <Undo2 />
        </Tool>
        <Tool label="Redo (Ctrl+Y)" onClick={redo} disabled={!canRedo}>
          <Redo2 />
        </Tool>
        <span className="w-px h-5 bg-line mx-1" />
        <Tool label="Fit in view" onClick={() => (setPicked(null), stage.current?.fit())}>
          <Maximize />
        </Tool>
        {(["front", "side", "top"] as const).map((w) => (
          <Button key={w} small tone="quiet" className="capitalize !px-1.5" onClick={() => stage.current?.face(w)}>
            {w}
          </Button>
        ))}
        <span className="w-px h-5 bg-line mx-1" />
        <Tool label="Floor grid" on={look.grid} onClick={() => flip("grid")}>
          <Grid3x3 />
        </Tool>
        <Tool label="Wireframe" on={look.wire} onClick={() => flip("wire")}>
          <Triangle />
        </Tool>
        <Tool label="Turn slowly" on={look.spin} onClick={() => flip("spin")}>
          <RotateCw />
        </Tool>
        <Gap />
        <Tool label="Picture of this view, to mark up and send" disabled={!facts} onClick={() => stage.current?.picture(css("--c-base")).then((blob) => shoot({ blob, name: `${opened.name}.png`, note: pictureNote(where) }), fail)}>
          <Camera />
        </Tool>
        <Menu
          label={making ? "Exporting…" : "Export"}
          icon={<Download className={making ? "animate-pulse" : ""} />}
          items={[
            { label: "3D file for Blender or a game (GLB)", icon: <Box />, run: () => void make("glb") },
            { label: "Picture of this view (PNG)", icon: <ImageDown />, run: () => void make("png") },
          ]}
        />
      </Bar>
      <Problems list={problems} tell={() => tell(`\`${where}\` has mistakes. Fix them:\n${problems.map((p) => `- ${p}`).join("\n")}`)} />
      {broken && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">This computer couldn't start 3D drawing. A graphics driver update often fixes that.</p>}
      <div className="@container flex-1 min-h-0">
        <div className="h-full flex flex-col @3xl:flex-row min-h-0">
          <div className="relative flex-1 min-h-0 min-w-0 bg-base">
            <div
              ref={host}
              className="absolute inset-0 cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => (down.current = [e.clientX, e.clientY])}
              onClick={(e) => {
                if (Math.hypot(e.clientX - down.current[0], e.clientY - down.current[1]) > 4 || !scene) return;
                const hit = stage.current?.pickAt(e.clientX, e.clientY);
                const from = hit && sourceOf(scene, hit.name.replace(/ (shape|end \d+)$/, ""));
                setPicked(from?.name ?? null);
                if (from) setPane("parts");
              }}
              onDoubleClick={() => stage.current?.fit()}
            />
          </div>
          {scene && (
            <div className="shrink-0 flex flex-col min-h-0 bg-panel border-t @3xl:border-t-0 @3xl:border-l border-line h-[236px] @3xl:h-auto @3xl:w-[288px]">
              <div className="px-3 pt-2.5 pb-2 shrink-0">
                <Segments
                  label="What to change"
                  value={pane}
                  onChange={setPane}
                  options={[
                    { value: "colours", label: "Colours" },
                    { value: "light", label: "Light" },
                    { value: "parts", label: "Parts" },
                  ]}
                />
              </div>
              <div className="flex-1 min-h-0 overflow-auto px-3 pb-3">
                {pane === "colours" ? (
                  <ul className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-3">
                    {Object.entries(scene.colors).map(([key, c]) => (
                      <li key={key} className="flex items-center gap-2.5 h-9 min-w-0">
                        <Swatch label={`Colour of ${key}`} value={c} onChange={(v) => change((s) => recolour(s, key, v), `color ${key}`)} />
                        <span className="truncate text-[13px]">{cap(key)}</span>
                        <span className="ml-auto text-[12px] text-muted shrink-0">{used.has(key) ? `${used.get(key)} ${used.get(key) === 1 ? "part" : "parts"}` : key === scene.ground ? "Ground" : "Not used"}</span>
                      </li>
                    ))}
                  </ul>
                ) : pane === "light" ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {Object.keys(LIGHTS).map((k) => (
                        <Chip key={k} on={on === k} onClick={() => change((s) => ({ ...s, light: LIGHTS[k] }))}>
                          {k}
                        </Chip>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-5 gap-y-1.5">
                      <Dial label="Strength" value={scene.light.strength} min={0} max={6} step={0.05} show={(v) => v.toFixed(1)} onChange={(v) => light({ strength: v }, "strength")} />
                      <Dial label="All around" value={scene.light.fill} min={0} max={2} step={0.02} show={(v) => v.toFixed(1)} onChange={(v) => light({ fill: v }, "fill")} />
                      <Dial label="From" value={scene.light.from} min={-180} max={180} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => light({ from: v }, "from")} />
                      <Dial label="Height" value={scene.light.high} min={0} max={90} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => light({ high: v }, "high")} />
                      <div className="flex items-center gap-2.5 h-8">
                        <Swatch label="Colour of the light" value={scene.light.color} onChange={(v) => light({ color: v }, "light color")} />
                        <span className="text-[13px]">Colour of the light</span>
                      </div>
                    </div>
                  </div>
                ) : part ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1">
                      <Swatch label={`Colour of ${part.name}`} value={colourOf(scene, part.color)} onChange={(v) => change((s) => paint(s, part.name, v), `paint ${part.name}`)} />
                      <p className="font-medium text-[13.5px] truncate ml-1.5 flex-1">{part.name}</p>
                      <IconButton label={part.hide ? "Show it" : "Hide it"} onClick={() => change((s) => withPart(s, part.name, { hide: !part.hide }))}>
                        {part.hide ? <EyeOff /> : <Eye />}
                      </IconButton>
                      <IconButton label="Remove it, and what sits on it" onClick={() => (change((s) => dropPart(s, part.name)), setPicked(null))}>
                        <Trash2 />
                      </IconButton>
                      <IconButton label="Back to all parts" onClick={() => setPicked(null)}>
                        <X />
                      </IconButton>
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Finish">
                      {FINISHES.map((f) => (
                        <Chip key={f} on={part.finish === f} onClick={() => change((s) => withPart(s, part.name, { finish: f as Finish }))}>
                          {cap(f)}
                        </Chip>
                      ))}
                    </div>
                    <PartDials key={part.name} part={part} radius={facts ? Math.hypot(...facts.size) / 2 : 1} change={(p, key) => change((s) => withPart(s, part.name, p), `${key} ${part.name}`)} />
                    <Button small onClick={() => tell(partNote(where, part.name, ""))}>
                      <PenLine />
                      Ask for a change to it
                    </Button>
                  </div>
                ) : (
                  <ul className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-2">
                    {scene.parts.map((p) => (
                      <li key={p.name}>
                        <button type="button" onClick={() => setPicked(p.name)} className={`w-full flex items-center gap-2.5 h-8 px-1.5 -mx-1.5 rounded-md text-left text-[13px] hover:bg-raised ${p.hide ? "opacity-50" : ""}`}>
                          <span className="size-3.5 rounded-[4px] border border-line shrink-0" style={{ background: colourOf(scene, p.color) }} />
                          <span className="truncate">{p.name}</span>
                          {p.hide && <EyeOff className="size-3.5 ml-auto text-muted" aria-label="Hidden" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <Bar bottom>
        {scene && scene.moves.length > 0 && (
          <>
            {scene.moves.map((m) => (
              <Chip key={m.name} on={move === m.name} onClick={() => play(move === m.name ? null : m.name)}>
                {move === m.name ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                {m.name}
              </Chip>
            ))}
            {move && (
              <span className="text-[12px] text-muted tabular-nums">
                {clock(at, true)} / {clock(long, true)}
              </span>
            )}
          </>
        )}
        <Gap />
        <Facts items={[facts && `${count(facts.triangles)} triangles`, !scene && !problems.length && "Opening…"]} />
      </Bar>
    </>
  );
}

/** What to mark on the stage for a part of the file: the first of the ones it makes. */
const markOf = (s: Scene, name: string) => {
  const p = s.parts.find((x) => x.name === name);
  return p?.mirror ? `${name} left` : p?.around ? `${name} 1` : name;
};

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[12.5px] ${on ? "border-accent text-accent-ink bg-accent/10" : "border-line text-muted hover:text-text hover:border-muted"}`}>
      {children}
    </button>
  );
}

/** Size, place and turn, counted from how the part was when you picked it. */
function PartDials({ part, radius, change }: { part: Scene["parts"][number]; radius: number; change: (p: Partial<Scene["parts"][number]>, key: string) => void }) {
  const start = useRef(part.size);
  const by = part.size[0] / start.current[0];
  const reach = Math.max(0.05, Math.round(radius * 100) / 100);
  const put = <K extends "at" | "turn">(k: K, i: number, v: number) => change({ [k]: part[k].map((n, j) => (j === i ? v : n)) as [number, number, number] }, `${k}${i}`);
  return (
    <div className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-5 gap-y-1">
      <Dial label="Size" value={by} min={0.3} max={3} step={0.01} show={(v) => `${Math.round(v * 100)}%`} onChange={(v) => change({ size: start.current.map((n) => Math.round(n * v * 1e4) / 1e4) as [number, number, number] }, "size")} />
      {(["Sideways", "Up", "Forward"] as const).map((l, i) => (
        <Dial key={l} label={l} value={part.at[i]} min={Math.min(-reach, part.at[i])} max={Math.max(reach, part.at[i])} step={reach / 200} show={(v) => `${v.toFixed(2)} m`} onChange={(v) => put("at", i, Math.round(v * 1e4) / 1e4)} />
      ))}
      <Dial label="Turn" value={part.turn[1]} min={-180} max={180} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => put("turn", 1, v)} />
      <Dial label="Tilt" value={part.turn[0]} min={-180} max={180} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => put("turn", 0, v)} />
    </div>
  );
}
