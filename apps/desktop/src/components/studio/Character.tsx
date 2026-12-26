import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Camera, Download, Eye, EyeOff, Grid3x3, ImageDown, Images, Maximize, Pause, PenLine, PenTool, Play, Plus, RotateCw, ScanFace, Trash2, Triangle, X } from "lucide-react";
import { api, type Opened } from "../../api";
import { Shapes } from "../../character/ask";
import { assemble, buildCharacter } from "../../character/build";
import {
  BACKS, BODY, BROWS, EARS, EYES, FACE, FRINGES, GARMENTS, HAIR, isRange, MOUTHS, paintOf, PORTRAIT, readCharacter, WEAR, wearNumber, wearWord, withWear, writeCharacter, type Character, type Garment,
} from "../../character/character";
import { views } from "../../character/look";
import { hearCharacter, SAYS } from "../../character/say";
import type { Shape } from "../../character/shape";
import { offer } from "../../controls";
import { toGlb } from "../../scene/build";
import { LIGHTS } from "../../scene/scene";
import { openFile } from "../../state";
import { clock, count, partNote, pictureNote, type ModelFacts } from "../../studio";
import { Button, IconButton, Segments } from "../ui";
import { useDraft } from "./draft";
import { Lighting } from "./Lighting";
import { Bar, css, Facts, Gap, Menu, Tool, useStudio, whereIs } from "./parts";
import { Changes, Chip, Dial, Problems, Swatch } from "./pieces";
import { Stage, type Look } from "./stage";

const read = (text: string) => {
  try {
    const { character, problems } = readCharacter(text);
    return { value: character as Character | null, problems };
  } catch (e) {
    return { value: null, problems: [(e as Error).message] };
  }
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const NAMES: Partial<Record<Garment, string>> = { top: "Shirt or top", coat: "Coat or jacket" };
const titled = (g: Garment) => NAMES[g] ?? cap(g);
type Pane = "body" | "face" | "hair" | "clothes" | "light";
type Range = readonly [number, number, number, string];
/** Which pane a piece on the stage belongs to. Clothes say so themselves. */
const PANES: Record<string, Pane> = { Body: "body", Head: "face", Eyes: "face", Hair: "hair", "Hair ties": "hair" };
const LIT = { Portrait: PORTRAIT, ...LIGHTS };
/** What only a slow part of the work reads: the body, and how the clothes are cut. Not their colours. */
const cutOf = (c: Character) => JSON.stringify([c.tall, c.heads, c.body, c.wear.map(({ color: _c, trim, inside, ...w }) => [w, !!trim, !!inside])]);
const GRID = "grid grid-cols-2 @3xl:grid-cols-1 gap-x-5 gap-y-1";

export function CharacterView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, shoot, fail } = useStudio();
  const { value: c, problems, change, draft } = useDraft(opened, version, read, writeCharacter);
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const shapes = useRef<Shapes | null>(null);
  const shape = useRef<Shape | null>(null);
  const cut = useRef("");
  const [look, setLook] = useState<Look>({ wire: false, grid: false, spin: false, light: 1 });
  const [facts, setFacts] = useState<ModelFacts | null>(null);
  const [pane, setPane] = useState<Pane>("body");
  const [worn, setWorn] = useState<number | null>(null);
  const [move, setMove] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [making, setMaking] = useState(false);
  const [broken, setBroken] = useState(false);
  const down = useRef<[number, number]>([0, 0]);
  const where = whereIs(opened, task);
  const w = worn != null ? c?.wear[worn] : undefined;

  useEffect(() => {
    try {
      const s = new Stage(host.current!, look, { line: css("--c-muted"), accent: css("--c-accent") });
      s.onTime = setAt;
      stage.current = s;
      shapes.current = new Shapes();
      return () => {
        s.dispose();
        stage.current = null;
        shapes.current?.stop();
        shapes.current = null;
      };
    } catch {
      setBroken(true);
    }
  }, []);

  // The shapes are made beside the window. While a dial that cuts new cloth
  // moves, a rougher one comes first and the fine one once you stop.
  useEffect(() => {
    if (!c || !shapes.current) return;
    let over = false;
    const show = (s: Shape | null) => {
      if (over || !s || !stage.current) return;
      const first = !shape.current;
      shape.current = s;
      try {
        const { root, clips } = assemble(c, s);
        setFacts(stage.current.show(root, clips, c.ground && paintOf(c, c.ground)));
        if (first) (stage.current.face("front"), playing("Idle"));
      } catch (e) {
        fail(e);
      }
    };
    const now = cutOf(c);
    const rough = !!cut.current && cut.current !== now;
    let timer = 0;
    if (rough) {
      void shapes.current.ask(c, true).then(show, () => {});
      timer = window.setTimeout(() => ((cut.current = now), void shapes.current?.ask(c).then(show, (e) => over || fail(e))), 400);
    } else {
      cut.current = now;
      void shapes.current.ask(c).then(show, (e) => over || fail(e));
    }
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [c?.name, c?.tall, c?.heads, c?.colors, c?.body, c?.face, c?.hair, c?.wear, c?.extras, c?.moves, c?.ground]);
  useEffect(() => void (c && stage.current?.light(c.light)), [c?.light, !!facts]);
  useEffect(() => stage.current?.set(look), [look]);

  const playing = useCallback((name: string | null) => {
    const s = stage.current;
    if (!s) return;
    const i = s.clips.findIndex((k) => k.name === name);
    if (i >= 0) s.play(i);
    else s.pause(true);
    setMove(i >= 0 ? name : null);
  }, []);
  const near = () => {
    const s = shape.current;
    if (s) stage.current?.near([s.chin[0], s.chin[1] + s.head * 0.45, s.chin[2]], s.head * 0.82);
  };
  const make = async (what: "glb" | "png", lines = false) => {
    if (!c || !stage.current) return;
    setMaking(true);
    try {
      let bytes: Uint8Array<ArrayBuffer>;
      if (what === "glb") {
        // The shapes are here already; only the skin and cloth are plain ones other programs know.
        const { root, clips } = shape.current ? assemble(c, shape.current, { look: "plain", lines }) : buildCharacter(c, { look: "plain", lines });
        bytes = await toGlb(root, clips);
      } else bytes = new Uint8Array(await (await stage.current.picture(css("--c-base"))).arrayBuffer());
      const made = await api.studioExport(opened, what, bytes);
      openFile({ taskId: made.taskId, path: made.path, name: made.name });
    } catch (e) {
      fail(e);
    }
    setMaking(false);
  };

  const flip = (k: "wire" | "grid" | "spin") => setLook((l) => ({ ...l, [k]: !l[k] }));
  const hear = (text: string): string | null => {
    const h = c && hearCharacter(c, text, stage.current?.clips.map((k) => k.name) ?? []);
    if (!h) return null;
    if ("character" in h) change(h.character);
    else if ("play" in h) playing(h.play);
    else if ("view" in h) {
      if (h.view === "fit") stage.current?.fit();
      else if (h.view === "near") near();
      else if (h.view === "spin" || h.view === "wire" || h.view === "grid") flip(h.view);
      else stage.current?.face(h.view);
    } else if (h.act === "undo" || h.act === "redo" || h.act === "restore") return draft[h.act]() ? h.said : h.act === "restore" ? "It is how it was" : `Nothing to ${h.act}`;
    else void make(h.act);
    return h.said;
  };
  const heard = useRef(hear);
  heard.current = hear;
  const name = c?.name ?? opened.name;
  useEffect(() => offer({ what: `${name}, a 3D character`, says: SAYS, hear: (t) => heard.current(t), owner: { taskId: opened.taskId, path: opened.path } }), [name, opened.taskId, opened.path]);

  /** One dial for each number something can be told. */
  const dials = <K extends string>(of: Record<K, Range>, values: Record<NoInfer<K>, number>, put: (key: K, v: number) => void) =>
    (Object.entries(of) as [K, Range][]).map(([k, [, low, high, label]]) => (
      <Dial key={k} label={label} value={values[k]} min={low} max={high} step={high - low > 20 ? 1 : (high - low) / 100} show={(v) => (high - low > 30 ? `${Math.round(v)}` : v.toFixed(2))} onChange={(v) => put(k, Math.round(v * 1e3) / 1e3)} />
    ));
  const chips = <T extends string>(label: string, of: readonly T[], on: T, put: (v: T) => void) => (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5 items-center">
      <span className="text-[12.5px] text-muted w-full">{label}</span>
      {of.map((v) => (
        <Chip key={v} on={on === v} onClick={() => put(v)}>
          {cap(v)}
        </Chip>
      ))}
    </div>
  );
  const swatch = (label: string, value: string, put: (v: string) => void) => (
    <div className="flex items-center gap-2.5 h-8 min-w-0">
      <Swatch label={label} value={value} onChange={put} />
      <span className="text-[13px] truncate">{label}</span>
    </div>
  );
  const color = (slot: string) => (v: string) => change((s) => ({ ...s, colors: { ...s.colors, [slot]: v } }), `color ${slot}`);
  const faceOf = (f: Partial<Character["face"]>, key?: string) => change((s) => ({ ...s, face: { ...s.face, ...f } }), key);
  const hairOf = (h: Partial<Character["hair"]>, key?: string) => change((s) => ({ ...s, hair: { ...s.hair, ...h } }), key);
  const wearOf = (i: number, x: Partial<Character["wear"][number]>, key?: string) => change((s) => withWear(s, i, x), key && `${key} ${i}`);
  /** A colour of one thing it wears. A new one is written on that thing, so nothing else changes with it. */
  const cloth = (i: number, key: "color" | "trim" | "inside", label: string) => swatch(label, paintOf(c!, String(c!.wear[i][key] ?? c!.wear[i].color)), (v) => wearOf(i, { [key]: v }, key));

  return (
    <>
      <Bar>
        <Changes draft={draft} />
        <span className="w-px h-5 bg-line mx-1" />
        <Tool label="Fit in view" onClick={() => stage.current?.fit()}>
          <Maximize />
        </Tool>
        {(["front", "side", "back"] as const).map((v) => (
          <Button key={v} small tone="quiet" className="capitalize !px-1.5" onClick={() => stage.current?.face(v)}>
            {v}
          </Button>
        ))}
        <Tool label="Close to the face" onClick={near}>
          <ScanFace />
        </Tool>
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
        <Tool label="Four views in one picture, to mark up and send" disabled={!facts} onClick={() => views({ text: writeCharacter(c!), shape: shape.current }).then((blob) => shoot({ blob, name: `${opened.name} views.png`, note: `Four views of \`${where}\`: front, side, back and the face.` }), fail)}>
          <Images />
        </Tool>
        <Menu
          label={making ? "Exporting…" : "Export"}
          icon={<Download className={making ? "animate-pulse" : ""} />}
          items={[
            { label: "Bones and moves (GLB)", icon: <Box />, run: () => void make("glb") },
            { label: "With ink outline too (GLB)", icon: <PenTool />, run: () => void make("glb", true) },
            { label: "This view (PNG)", icon: <ImageDown />, run: () => void make("png") },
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
                if (Math.hypot(e.clientX - down.current[0], e.clientY - down.current[1]) > 4 || !c) return;
                const hit = stage.current?.under(e.clientX, e.clientY);
                const i = /^@(\d+)\./.exec(hit?.from ?? "")?.[1];
                if (!hit) return;
                setWorn(i ? Number(i) : null);
                setPane(i ? "clothes" : (PANES[hit.name.replace(/ \d+$/, "")] ?? "clothes"));
              }}
              onDoubleClick={() => stage.current?.fit()}
            />
            {c && !facts && !broken && <p className="absolute inset-0 grid place-items-center text-[13px] text-muted pointer-events-none">Making the character…</p>}
          </div>
          {c && (
            <div className="shrink-0 flex flex-col min-h-0 bg-panel border-t @3xl:border-t-0 @3xl:border-l border-line h-[236px] @3xl:h-auto @3xl:w-[304px]">
              <div className="px-3 pt-2.5 pb-2 shrink-0">
                <Segments label="What to change" value={pane} onChange={setPane} options={(["body", "face", "hair", "clothes", "light"] as const).map((v) => ({ value: v, label: cap(v) }))} />
              </div>
              <div className="flex-1 min-h-0 overflow-auto px-3 pb-3">
                {pane === "body" ? (
                  <div className={GRID}>
                    {swatch("Skin", c.colors.skin, color("skin"))}
                    <Dial label="Height" value={c.tall} min={0.3} max={2.4} step={0.01} show={(v) => `${v.toFixed(2)} m`} onChange={(v) => change((s) => ({ ...s, tall: v }), "tall")} />
                    <Dial label="Heads tall" value={c.heads} min={2.5} max={9} step={0.1} show={(v) => v.toFixed(1)} onChange={(v) => change((s) => ({ ...s, heads: v }), "heads")} />
                    {dials(BODY, c.body, (k, v) => change((s) => ({ ...s, body: { ...s.body, [k]: v } }), k))}
                  </div>
                ) : pane === "face" ? (
                  <div className="space-y-2.5">
                    {chips("Mouth", MOUTHS, c.face.mouth, (mouth) => faceOf({ mouth }))}
                    {chips("Ears", EARS, c.face.ears, (ears) => faceOf({ ears }))}
                    <div className={GRID}>
                      {swatch("Eyes", c.colors.eye, color("eye"))}
                      {dials(EYES, c.face.eyes, (k, v) => change((s) => ({ ...s, face: { ...s.face, eyes: { ...s.face.eyes, [k]: v } } }), `eyes ${k}`))}
                      {dials(BROWS, c.face.brows, (k, v) => change((s) => ({ ...s, face: { ...s.face, brows: { ...s.face.brows, [k]: v } } }), `brows ${k}`))}
                      {dials(FACE, c.face, (k, v) => faceOf({ [k]: v }, `face ${k}`))}
                    </div>
                  </div>
                ) : pane === "hair" ? (
                  <div className="space-y-2.5">
                    {chips("At the front", FRINGES, c.hair.fringe, (fringe) => hairOf({ fringe }))}
                    {chips("At the back", BACKS, c.hair.back, (back) => hairOf({ back }))}
                    <div className={GRID}>
                      {swatch("Hair", paintOf(c, c.hair.color), (v) => (c.hair.color === "hair" ? color("hair")(v) : hairOf({ color: v }, "hair color")))}
                      {swatch("The ends", paintOf(c, c.hair.tips ?? c.hair.color), (v) => hairOf({ tips: v }, "tips"))}
                      {dials(HAIR, c.hair, (k, v) => hairOf({ [k]: v }, `hair ${k}`))}
                    </div>
                  </div>
                ) : pane === "light" ? (
                  <Lighting light={c.light} lights={LIT} change={(l, key) => change((s) => ({ ...s, light: { ...s.light, ...l } }), key)} />
                ) : w ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1">
                      <p className="font-medium text-[13.5px] truncate flex-1">{titled(w.kind)}</p>
                      <IconButton label={w.hide ? "Put it on" : "Take it off"} onClick={() => wearOf(worn!, { hide: w.hide ? undefined : true })}>
                        {w.hide ? <EyeOff /> : <Eye />}
                      </IconButton>
                      <IconButton label="Remove it" onClick={() => (change((s) => ({ ...s, wear: s.wear.filter((_, i) => i !== worn) })), setWorn(null))}>
                        <Trash2 />
                      </IconButton>
                      <IconButton label="Back to all clothes" onClick={() => setWorn(null)}>
                        <X />
                      </IconButton>
                    </div>
                    {Object.entries(WEAR[w.kind]).map(([k, r]) => !isRange(r) && <div key={k}>{chips(cap(k), r, wearWord(w, k), (v) => wearOf(worn!, { [k]: v }))}</div>)}
                    <div className={GRID}>
                      {cloth(worn!, "color", "Colour")}
                      {"band" in WEAR[w.kind] && cloth(worn!, "trim", "Trim")}
                      {(w.kind === "coat" || w.kind === "skirt") && cloth(worn!, "inside", "Inside")}
                      {Object.entries(WEAR[w.kind]).map(([k, r]) => isRange(r) && dials({ [k]: r }, { [k]: wearNumber(w, k) }, (key, v) => wearOf(worn!, { [key]: v }, key)))}
                    </div>
                    <Button small onClick={() => tell(partNote(where, titled(w.kind), ""))}>
                      <PenLine />
                      Ask for a change to it
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <ul className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-2">
                      {c.wear.map((x, i) => (
                        <li key={i}>
                          <button type="button" onClick={() => setWorn(i)} className={`w-full flex items-center gap-2.5 h-8 px-1.5 -mx-1.5 rounded-md text-left text-[13px] hover:bg-raised ${x.hide ? "opacity-50" : ""}`}>
                            <span className="size-3.5 rounded-[4px] border border-line shrink-0" style={{ background: paintOf(c, x.color) }} />
                            <span className="truncate">{titled(x.kind)}</span>
                            {x.hide && <EyeOff className="size-3.5 ml-auto text-muted" aria-label="Off" />}
                          </button>
                        </li>
                      ))}
                      {c.extras.map((x, i) => (
                        <li key={`e${i}`} className={`flex items-center gap-2.5 h-8 text-[13px] ${x.hide ? "opacity-50" : ""}`}>
                          <span className="size-3.5 rounded-[4px] border border-line shrink-0" style={{ background: paintOf(c, x.color) }} />
                          <span className="truncate flex-1">{x.name}</span>
                          <IconButton label={x.hide ? `Show ${x.name}` : `Hide ${x.name}`} onClick={() => change((s) => ({ ...s, extras: s.extras.map((e, k) => (k === i ? { ...e, hide: !e.hide } : e)) }))}>
                            {x.hide ? <EyeOff /> : <Eye />}
                          </IconButton>
                        </li>
                      ))}
                    </ul>
                    <div role="group" aria-label="Add" className="flex flex-wrap gap-1.5">
                      <span className="text-[12.5px] text-muted w-full">Add</span>
                      {GARMENTS.map((g) => (
                        <Chip key={g} on={false} onClick={() => (change((s) => ({ ...s, wear: [...s.wear, { kind: g, color: "#8a93a6" }] })), setWorn(c.wear.length))}>
                          <Plus className="size-3.5" />
                          {cap(g)}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <Bar bottom>
        {facts &&
          stage.current?.clips.map((m) => (
            <Chip key={m.name} on={move === m.name} onClick={() => playing(move === m.name ? null : m.name)}>
              {move === m.name ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {m.name}
            </Chip>
          ))}
        {move && (
          <span className="text-[12px] text-muted tabular-nums">
            {clock(at, true)} / {clock(stage.current?.clips.find((k) => k.name === move)?.duration ?? 0, true)}
          </span>
        )}
        <Gap />
        <Facts items={[facts && `${count(facts.triangles)} triangles`, facts && `${facts.bones} bones`]} />
      </Bar>
    </>
  );
}
