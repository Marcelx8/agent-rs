import { useEffect, useRef, useState } from "react";
import { Camera, Eye, EyeOff, Grid3x3, Info, Maximize, PenLine, Play, Pause, RotateCw, Sun, Triangle, X } from "lucide-react";
import type { Opened } from "../../api";
import { clock, count, modelAdvice, partNote, pictureNote, sizeText, spanText, type ModelFacts } from "../../studio";
import { Button, IconButton } from "../ui";
import { Bar, css, Facts, Gap, Tool, useStudio, whereIs } from "./parts";
import { Stage, type Look, type Part } from "./stage";

export function ModelView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, shoot, fail } = useStudio();
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [look, setLook] = useState<Look>({ wire: false, grid: true, spin: false, light: 1 });
  const [facts, setFacts] = useState<ModelFacts | null>(null);
  const [part, setPart] = useState<Part | null>(null);
  const [hidden, setHidden] = useState(0);
  const [info, setInfo] = useState(false);
  const [clips, setClips] = useState<{ name: string; long: number }[]>([]);
  const [clip, setClip] = useState(0);
  const [paused, setPaused] = useState(false);
  const [at, setAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const down = useRef<[number, number]>([0, 0]);
  const where = whereIs(opened, task);
  const ext = /\.(\w+)$/.exec(opened.name)?.[1].toLowerCase() ?? "";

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
      setError("This computer couldn't start 3D drawing. A graphics driver update often fixes that.");
    }
  }, []);
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    let live = true;
    setPart(null);
    setHidden(0);
    s.open(opened.url, ext).then(
      (f) => {
        if (!live || !f) return;
        setError(null);
        setFacts(f);
        setClips(s.clips.map((c, i) => ({ name: c.name || `Animation ${i + 1}`, long: c.duration })));
        setClip(0);
        setPaused(false);
      },
      (e) => live && setError(/KTX2/.test(String(e)) ? "Its textures are packed as KTX2, which the Studio can't unpack yet." : String((e as Error)?.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [version, opened.url, ext]);
  useEffect(() => stage.current?.set(look), [look]);

  const flip = (k: "wire" | "grid" | "spin") => setLook((l) => ({ ...l, [k]: !l[k] }));
  const advice = facts ? modelAdvice(facts, ext) : [];
  const tellPart = () => part && (tell(partNote(where, part.name, part.material)), setPart(null), stage.current?.pick(null));

  return (
    <>
      <Bar>
        <Tool label="Fit in view" onClick={() => stage.current?.fit()}>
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
        <label className="flex items-center gap-1.5 text-muted ml-1" title="Light">
          <Sun className="size-4" aria-hidden />
          <input type="range" min={0.3} max={2.5} step={0.05} value={look.light} aria-label="Light" onChange={(e) => setLook((l) => ({ ...l, light: Number(e.target.value) }))} className="w-16" />
        </label>
        <Gap />
        {hidden > 0 && (
          <Button small tone="quiet" onClick={() => (stage.current?.showAll(), setHidden(0))}>
            <Eye />
            Show {hidden} hidden
          </Button>
        )}
        <Tool label="What's in it" on={info} onClick={() => setInfo((i) => !i)} disabled={!facts}>
          <Info />
        </Tool>
        <Tool
          label="Picture of this view, to mark up and send"
          disabled={!facts}
          onClick={() => stage.current?.picture(css("--c-base")).then((blob) => shoot({ blob, name: `${opened.name}.png`, note: pictureNote(where) }), fail)}
        >
          <Camera />
        </Tool>
      </Bar>
      {error && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">{error}</p>}
      <div className="relative flex-1 min-h-0 bg-base">
        <div
          ref={host}
          className="absolute inset-0 cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => (down.current = [e.clientX, e.clientY])}
          onClick={(e) => {
            // A drag turns the model; only a real click picks.
            if (Math.hypot(e.clientX - down.current[0], e.clientY - down.current[1]) > 4) return;
            setPart(stage.current?.pickAt(e.clientX, e.clientY) ?? null);
          }}
          onDoubleClick={() => stage.current?.fit()}
        />
        {info && facts && (
          <div className="absolute top-3 right-3 w-60 rounded-lg border border-line bg-panel p-3 text-[12.5px]" style={{ boxShadow: "var(--c-shadow)" }}>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 tabular-nums [&_dt]:text-muted">
              {(
                [
                  ["Triangles", count(facts.triangles)],
                  ["Vertices", count(facts.vertices)],
                  ["Meshes", count(facts.meshes)],
                  ["Materials", count(facts.materials)],
                  ["Textures", facts.textures ? `${facts.textures}, up to ${facts.largest}` : "None"],
                  facts.bones > 0 && ["Bones", count(facts.bones)],
                  facts.clips > 0 && ["Animations", count(facts.clips)],
                  ["Size", spanText(facts.size, ext)],
                ] as (false | [string, string])[]
              ).map(
                (r) =>
                  r && (
                    <div key={r[0]} className="contents">
                      <dt>{r[0]}</dt>
                      <dd className="text-right">{r[1]}</dd>
                    </div>
                  ),
              )}
            </dl>
            {advice.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-line">
                <ul className="space-y-1.5 mb-2">
                  {advice.map((a) => (
                    <li key={a} className="text-wait">
                      {a}
                    </li>
                  ))}
                </ul>
                <Button small onClick={() => tell(`\`${where}\` has ${facts.triangles.toLocaleString("en")} triangles. Improve it: ${advice.join(" ")} `)}>
                  Ask to fix {advice.length === 1 ? "it" : "these"}
                </Button>
              </div>
            )}
          </div>
        )}
        {part && (
          <div className="absolute left-3 bottom-3 right-3 flex justify-center pointer-events-none">
            <div className="pointer-events-auto max-w-full flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-panel pl-3 pr-1.5 py-1.5" style={{ boxShadow: "var(--c-shadow)" }}>
              <div className="min-w-0 mr-2">
                <p className="truncate font-medium text-[13px]">{part.name || "A part with no name"}</p>
                <Facts items={[part.material, `${count(part.triangles)} triangles`]} />
              </div>
              <Button small tone="primary" onClick={tellPart}>
                <PenLine />
                Write about it
              </Button>
              <IconButton label="Hide this part" onClick={() => (stage.current?.hidePicked(), setHidden((h) => h + 1), setPart(null))}>
                <EyeOff />
              </IconButton>
              <IconButton label="Let go" onClick={() => (stage.current?.pick(null), setPart(null))}>
                <X />
              </IconButton>
            </div>
          </div>
        )}
      </div>
      <Bar bottom>
        {clips.length > 0 ? (
          <>
            <Tool label={paused ? "Play" : "Pause"} onClick={() => (stage.current?.pause(!paused), setPaused(!paused))}>
              {paused ? <Play /> : <Pause />}
            </Tool>
            {clips.length > 1 && (
              <select
                aria-label="Animation"
                value={clip}
                onChange={(e) => {
                  const i = Number(e.target.value);
                  setClip(i);
                  setPaused(false);
                  stage.current?.play(i);
                }}
                className="h-7 max-w-40 rounded-md border border-line bg-panel px-1.5"
              >
                {clips.map((c, i) => (
                  <option key={i} value={i}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="range"
              aria-label="Time in the animation"
              min={0}
              max={clips[clip]?.long ?? 0}
              step={0.01}
              value={at}
              onChange={(e) => {
                const t = Number(e.target.value);
                setAt(t);
                setPaused(true);
                stage.current?.pause(true);
                stage.current?.seek(t);
              }}
              className="flex-1 min-w-24"
            />
            <span className="text-[12px] text-muted tabular-nums">
              {clock(at, true)} / {clock(clips[clip]?.long ?? 0, true)}
            </span>
          </>
        ) : (
          <Facts items={[facts && `${count(facts.triangles)} triangles`, sizeText(opened.size), facts && spanText(facts.size, ext), !facts && !error && "Opening…"]} />
        )}
      </Bar>
    </>
  );
}
