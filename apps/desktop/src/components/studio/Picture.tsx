import { useEffect, useRef, useState } from "react";
import { Columns2, Maximize, Pencil, Pipette, ZoomIn, ZoomOut } from "lucide-react";
import type { Opened } from "../../api";
import { pictureNote, sizeText } from "../../studio";
import { Bar, canvasBlob, Facts, Gap, Tool, useStudio, whereIs } from "./parts";
import { Button } from "../ui";

interface Loaded {
  url: string;
  blob: Blob;
  w: number;
  h: number;
}

async function load(url: string): Promise<Loaded> {
  const blob = await (await fetch(url)).blob();
  const local = URL.createObjectURL(blob);
  const img = new Image();
  img.src = local;
  await img.decode();
  // An SVG with no size of its own still needs one to be drawn.
  return { url: local, blob, w: img.naturalWidth || 1024, h: img.naturalHeight || 1024 };
}

/** The picture's main colours, biggest first, leaving out near-doubles. */
function palette(img: HTMLImageElement): string[] {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 96, 96);
  const px = g.getImageData(0, 0, 96, 96).data;
  const bins = new Map<number, number[]>();
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const k = ((px[i] >> 5) << 6) | ((px[i + 1] >> 5) << 3) | (px[i + 2] >> 5);
    const b = bins.get(k) ?? [0, 0, 0, 0];
    b[0]++, (b[1] += px[i]), (b[2] += px[i + 1]), (b[3] += px[i + 2]);
    bins.set(k, b);
  }
  const out: number[][] = [];
  for (const [n, r, gr, b] of [...bins.values()].sort((a, b) => b[0] - a[0])) {
    const v = [r / n, gr / n, b / n];
    if (out.every((o) => Math.hypot(o[0] - v[0], o[1] - v[1], o[2] - v[2]) > 48)) out.push(v);
    if (out.length === 7) break;
  }
  return out.map((v) => `#${v.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`);
}

const CHECKS = "repeating-conic-gradient(color-mix(in srgb, var(--c-muted) 22%, transparent) 0% 25%, transparent 0% 50%) 0 0 / 16px 16px";

export function PictureView({ opened, version }: { opened: Opened; version: number }) {
  const { task, shoot, fail } = useStudio();
  const [now, setNow] = useState<Loaded | null>(null);
  const [was, setWas] = useState<Loaded | null>(null);
  const [comparing, setComparing] = useState(false);
  const [split, setSplit] = useState(50);
  // Null: fitted to the pane.
  const [zoom, setZoom] = useState<number | null>(null);
  const [colours, setColours] = useState<string[] | null>(null);
  const [copied, setCopied] = useState("");
  const img = useRef<HTMLImageElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const kept = useRef<Loaded[]>([]);

  useEffect(() => {
    let live = true;
    load(opened.url).then((l) => {
      if (!live) return URL.revokeObjectURL(l.url);
      kept.current.push(l);
      // The version before stays, to compare with.
      while (kept.current.length > 2) URL.revokeObjectURL(kept.current.shift()!.url);
      setNow(l);
      setWas(kept.current.length > 1 ? kept.current[0] : null);
      setColours(null);
    }, () => live && fail("That picture couldn't be read. It may still be being written."));
    return () => {
      live = false;
    };
  }, [opened.url]);
  useEffect(() => () => kept.current.forEach((l) => URL.revokeObjectURL(l.url)), []);

  const scale = () => (now && img.current ? img.current.getBoundingClientRect().width / now.w : 1);
  const step = (by: number) => setZoom(Math.min(16, Math.max(0.05, (zoom ?? scale()) * by)));
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      step(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  const mark = async () => {
    try {
      if (!now) return;
      // Drawn as a PNG, whatever it was, and an SVG at a readable size.
      const k = opened.name.toLowerCase().endsWith(".svg") ? Math.max(1, 1024 / Math.max(now.w, now.h)) : 1;
      const c = document.createElement("canvas");
      c.width = now.w * k;
      c.height = now.h * k;
      const i = new Image();
      i.src = now.url;
      await i.decode();
      c.getContext("2d")!.drawImage(i, 0, 0, c.width, c.height);
      shoot({ blob: await canvasBlob(c), name: opened.name.replace(/\.\w+$/, ".png"), note: pictureNote(whereIs(opened, task)) });
    } catch (e) {
      fail(e);
    }
  };

  const drag = (e: React.PointerEvent) => {
    const r = img.current!.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };
  const size = now && (zoom ? { width: now.w * zoom, height: now.h * zoom, maxWidth: "none" } : { maxWidth: "100%", maxHeight: "100%" });

  return (
    <>
      <Bar>
        <Tool label="Smaller" onClick={() => step(1 / 1.4)}>
          <ZoomOut />
        </Tool>
        <button type="button" className="w-12 text-center text-[12.5px] text-muted hover:text-text tabular-nums" title="Real size" onClick={() => setZoom(1)}>
          {zoom ? `${Math.round(zoom * 100)}%` : "Fit"}
        </button>
        <Tool label="Larger" onClick={() => step(1.4)}>
          <ZoomIn />
        </Tool>
        <Tool label="Fit in the Studio" onClick={() => setZoom(null)}>
          <Maximize />
        </Tool>
        <Tool label="Main colours" on={!!colours} onClick={() => setColours(colours ? null : palette(img.current!))} disabled={!now}>
          <Pipette />
        </Tool>
        {was && (
          <Button small tone={comparing ? "primary" : "quiet"} aria-pressed={comparing} onClick={() => setComparing((c) => !c)}>
            <Columns2 />
            Before and after
          </Button>
        )}
        <Gap />
        <Button small tone="quiet" onClick={mark} disabled={!now}>
          <Pencil />
          Mark up
        </Button>
      </Bar>
      {colours && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-line text-[12px]">
          {colours.map((c) => (
            <button
              key={c}
              type="button"
              title={`Copy ${c}`}
              onClick={() => {
                void navigator.clipboard?.writeText(c);
                setCopied(c);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-line pl-1 pr-2 h-7 font-mono hover:border-muted"
            >
              <span className="size-4.5 rounded" style={{ background: c }} />
              {copied === c ? "Copied" : c}
            </button>
          ))}
        </div>
      )}
      <div ref={pane} className="flex-1 min-h-0 overflow-auto bg-base p-4 grid" key={version > 0 ? "on" : "off"}>
        {now && size && (
          <div className="relative m-auto max-w-full max-h-full min-h-0 grid place-items-center" style={zoom ? { maxWidth: "none", maxHeight: "none" } : { height: "100%" }}>
            <div className="relative max-h-full max-w-full" style={zoom ? { maxWidth: "none", maxHeight: "none" } : { display: "grid" }}>
              <img ref={img} src={now.url} alt={opened.name} draggable={false} style={{ ...size, background: CHECKS, ...(zoom ? {} : { maxHeight: "calc(100% - 0px)", minHeight: 0 }) }} />
              {comparing && was && (
                <div className="absolute inset-0 cursor-ew-resize touch-none select-none" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), drag(e))} onPointerMove={(e) => e.buttons && drag(e)}>
                  <img src={was.url} alt="Before" draggable={false} className="absolute inset-0 size-full max-w-none object-fill bg-base" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
                  <span className="absolute inset-y-0 w-0.5 -ml-px bg-accent" style={{ left: `${split}%` }} />
                  <span className="absolute top-2 left-2 rounded bg-panel/90 px-1.5 text-[11.5px]">Before</span>
                  <span className="absolute top-2 right-2 rounded bg-panel/90 px-1.5 text-[11.5px]">After</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <Bar bottom>
        <Facts items={[now && `${now.w} × ${now.h}`, sizeText(opened.size), /\.(\w+)$/.exec(opened.name)?.[1].toUpperCase()]} />
      </Bar>
    </>
  );
}
