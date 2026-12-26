import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Hash, Pencil, Square, Undo2, X } from "lucide-react";
import { Button, IconButton } from "../ui";
import { canvasBlob, Tool, type Shot } from "./parts";

type P = [number, number];
type Shape = { kind: "arrow" | "box" | "number"; from: P; to: P } | { kind: "pen"; points: P[] };
const TOOLS = [
  { kind: "arrow", label: "Arrow", icon: <ArrowUpRight /> },
  { kind: "box", label: "Box", icon: <Square /> },
  { kind: "pen", label: "Pen", icon: <Pencil /> },
  { kind: "number", label: "Numbered point", icon: <Hash /> },
] as const;
type ToolKind = (typeof TOOLS)[number]["kind"];

// Seen on any picture, light or dark: one strong colour with a white edge.
const INK = "#e5322d";

function draw(g: CanvasRenderingContext2D, shapes: Shape[], u: number) {
  let n = 0;
  for (const s of shapes) {
    const path = new Path2D();
    if (s.kind === "pen") s.points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    else if (s.kind === "box") path.roundRect(Math.min(s.from[0], s.to[0]), Math.min(s.from[1], s.to[1]), Math.abs(s.to[0] - s.from[0]), Math.abs(s.to[1] - s.from[1]), u * 4);
    else if (s.kind === "arrow") {
      const a = Math.atan2(s.to[1] - s.from[1], s.to[0] - s.from[0]);
      const head = u * 14;
      path.moveTo(...s.from);
      path.lineTo(...s.to);
      for (const by of [-0.5, 0.5]) {
        path.moveTo(...s.to);
        path.lineTo(s.to[0] - head * Math.cos(a + by), s.to[1] - head * Math.sin(a + by));
      }
    }
    g.lineCap = g.lineJoin = "round";
    if (s.kind === "number") {
      const r = u * 12;
      g.beginPath();
      g.arc(s.to[0], s.to[1], r, 0, 7);
      g.fillStyle = INK;
      g.fill();
      g.strokeStyle = "#fff";
      g.lineWidth = u * 3;
      g.stroke();
      g.fillStyle = "#fff";
      g.font = `600 ${r * 1.2}px "IBM Plex Sans", system-ui`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(++n), s.to[0], s.to[1] + r * 0.06);
    } else {
      g.strokeStyle = "rgba(255,255,255,.85)";
      g.lineWidth = u * 7;
      g.stroke(path);
      g.strokeStyle = INK;
      g.lineWidth = u * 4;
      g.stroke(path);
    }
  }
}

/** Draw on a picture before it goes to a session. */
export function Markup({ shot, onDone, onClose }: { shot: Shot; onDone: (blob: Blob, note: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [tool, setTool] = useState<ToolKind>("arrow");
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [now, setNow] = useState<Shape | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    createImageBitmap(shot.blob).then((b) => live && setImg(b), () => live && setError("That picture couldn't be read."));
    return () => {
      live = false;
    };
  }, [shot]);

  // One unit is about a pixel of the picture at the size it's shown.
  const unit = img ? Math.max(1, Math.max(img.width / 900, img.height / 700)) : 1;
  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    draw(g, now ? [...shapes, now] : shapes, unit);
  }, [img, shapes, now, unit]);

  const at = (e: React.PointerEvent): P => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * img!.width, ((e.clientY - r.top) / r.height) * img!.height];
  };
  const undo = useCallback(() => setShapes((s) => s.slice(0, -1)), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey) && (e.target as HTMLElement).tagName !== "INPUT") {
        e.preventDefault();
        e.stopPropagation();
        undo();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose, undo]);

  const done = async () => {
    try {
      onDone(shapes.length ? await canvasBlob(canvas.current!) : shot.blob, shot.note + text.trim());
    } catch (e) {
      setError(String(e));
    }
  };
  const numbers = shapes.filter((s) => s.kind === "number").length;

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-panel" role="dialog" aria-label="Mark up the picture">
      <div className="flex items-center gap-1 px-3 h-11 border-b border-line shrink-0">
        {TOOLS.map((t) => (
          <Tool key={t.kind} label={t.label} on={tool === t.kind} onClick={() => setTool(t.kind)}>
            {t.icon}
          </Tool>
        ))}
        <span className="w-px h-5 bg-line mx-1" />
        <Tool label="Undo (Ctrl+Z)" disabled={!shapes.length} onClick={undo}>
          <Undo2 />
        </Tool>
        <span className="flex-1" />
        <IconButton label="Close without sending (Esc)" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {error && <p className="px-3 py-2 text-[13px] text-err-ink">{error}</p>}
      <div className="flex-1 min-h-0 grid place-items-center p-4 bg-base overflow-hidden select-none">
        <canvas
          ref={canvas}
          className="max-w-full max-h-full min-h-0 rounded border border-line cursor-crosshair touch-none"
          // A drag here draws; without this the browser selects the picture and drags that.
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!img || e.button) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = at(e);
            setNow(tool === "pen" ? { kind: "pen", points: [p] } : { kind: tool, from: p, to: p });
          }}
          onPointerMove={(e) => {
            if (!now) return;
            const p = at(e);
            setNow(now.kind === "pen" ? { kind: "pen", points: [...now.points, p] } : { ...now, to: p });
          }}
          onPointerUp={() => {
            if (!now) return;
            // A click with the arrow or the box draws nothing.
            const small = now.kind === "pen" ? now.points.length < 2 : now.kind !== "number" && Math.hypot(now.to[0] - now.from[0], now.to[1] - now.from[1]) < unit * 6;
            if (!small) setShapes((s) => [...s, now]);
            setNow(null);
          }}
          onPointerCancel={() => setNow(null)}
        />
      </div>
      <form
        className="flex items-center gap-2 p-3 border-t border-line shrink-0"
        onSubmit={(e) => {
          e.preventDefault();
          void done();
        }}
      >
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={numbers ? "What about 1, 2…?" : "What should change?"}
          aria-label="What should change"
          className="flex-1 min-w-0 h-8 rounded-md border border-line bg-base px-2.5 outline-none focus:border-accent"
        />
        <Button tone="primary" type="submit">
          Add to message
        </Button>
      </form>
    </div>
  );
}
