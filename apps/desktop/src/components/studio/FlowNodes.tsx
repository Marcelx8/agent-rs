import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ImagePlus, Maximize, X, ZoomIn, ZoomOut } from "lucide-react";
import type { FlowField, FlowLook, FlowRun } from "../../api";
import { brief, layout, linkOf, plainValue, setInput, titleOf, wholeNumber, type Flow } from "../../comfy/flow";
import { Button, IconButton, inputClass, TextInput } from "../ui";
import { Tool } from "./parts";

const WIDE = 176;
const TALL = 46;
/** One step down, and one place to the side. */
const DOWN = TALL + 36;
const SIDE = WIDE + 18;
const PAD = 20;
const LEAST = 0.25;

interface Props {
  flow: Flow;
  look: FlowLook | null;
  run?: FlowRun;
  picked: string | null;
  onPick: (id: string | null) => void;
  change: (next: (f: Flow) => Flow, key?: string) => void;
  onPicture: (node: string, input: string) => void;
}

/** The workflow as ComfyUI sees it: what feeds what, top to bottom, since a long one fits a tall panel best that way. A click shows a node's values. */
export function NodeMap({ flow, look, run, picked, onPick, change, onPicture }: Props) {
  const d = useMemo(() => layout(flow), [flow]);
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const width = d.rows * SIDE - (SIDE - WIDE) + PAD * 2;
  const height = d.cols * DOWN - (DOWN - TALL) + PAD * 2;
  const x = (id: string) => d.spots[id].y * SIDE + PAD;
  const y = (id: string) => d.spots[id].col * DOWN + PAD;
  const lines = [...new Map(d.lines.map((l) => [`${l.from} ${l.to}`, l])).values()];
  const bad = new Set(look?.problems.map((p) => p.node));
  const info = new Map(look?.nodes.map((n) => [n.id, n]));
  const at = picked && flow[picked] ? picked : null;

  const fit = () => {
    const b = box.current;
    if (b) setZoom(Math.max(LEAST, Math.min(1, b.clientWidth / width, b.clientHeight / height)));
  };
  // Readable first; the whole of a long one is a press away.
  useLayoutEffect(() => {
    const b = box.current!;
    setZoom(Math.max(0.8, Math.min(1, b.clientWidth / width)));
  }, []);
  useEffect(() => {
    const b = box.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => Math.max(LEAST, Math.min(1.5, z * Math.exp(-e.deltaY / 400))));
    };
    b.addEventListener("wheel", wheel, { passive: false });
    return () => b.removeEventListener("wheel", wheel);
  }, []);
  // The node that's working stays in sight.
  const working = run?.node && flow[run.node] ? run.node : null;
  const see = (id: string | null) => id && box.current?.querySelector(`[data-node="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  useEffect(() => void see(working), [working]);
  useEffect(() => void see(at), [at]);

  const pan = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const b = box.current!;
    const from = { x: e.clientX + b.scrollLeft, y: e.clientY + b.scrollTop };
    let moved = false;
    const move = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX + b.scrollLeft - from.x, ev.clientY + b.scrollTop - from.y) > 4;
      b.scrollTo(from.x - ev.clientX, from.y - ev.clientY);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!moved) onPick(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <div className="@container flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 flex flex-col @3xl:flex-row">
        <div className="relative flex-1 min-h-0 min-w-0">
          <div ref={box} onPointerDown={pan} className="absolute inset-0 overflow-auto bg-base cursor-grab active:cursor-grabbing">
            <div className="mx-auto overflow-hidden" style={{ width: width * zoom, height: height * zoom }}>
              <div className="relative origin-top-left" style={{ width, height, transform: `scale(${zoom})` }} role="group" aria-label="The nodes">
                <svg className="absolute inset-0 pointer-events-none" width={width} height={height} aria-hidden>
                  {lines.map((l) => {
                    const [x1, y1, x2, y2] = [x(l.from) + WIDE / 2, y(l.from) + TALL, x(l.to) + WIDE / 2, y(l.to)];
                    const on = at === l.from || at === l.to;
                    const bend = Math.min(60, Math.abs(y2 - y1) / 2);
                    return <path key={`${l.from} ${l.to}`} d={`M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`} className={`fill-none ${on ? "stroke-accent" : at ? "stroke-muted/25" : "stroke-muted/55"}`} strokeWidth={on ? 2 : 1.5} />;
                  })}
                </svg>
                {Object.entries(flow).map(([id, n]) => (
                  <button
                    key={id}
                    type="button"
                    data-node={id}
                    aria-pressed={at === id}
                    title={n.class_type}
                    onClick={() => onPick(at === id ? null : id)}
                    style={{ left: x(id), top: y(id), width: WIDE, height: TALL }}
                    className={`absolute rounded-lg border px-2.5 py-1 text-left bg-panel ${at === id ? "border-accent ring-1 ring-accent" : working === id ? "border-run ring-1 ring-run" : bad.has(id) ? "border-wait" : "border-line hover:border-muted"}`}
                  >
                    <span className="block truncate text-[12.5px] font-medium leading-tight">{titleOf(n)}</span>
                    <span className={`block truncate text-[11.5px] leading-tight mt-0.5 ${working === id ? "text-run" : "text-muted"}`}>{working === id ? "Working" : info.get(id)?.paid ? "Online, costs credits" : brief(n) || (titleOf(n) === n.class_type ? "" : n.class_type)}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="absolute right-2 bottom-2 flex rounded-lg border border-line bg-panel p-0.5">
            <Tool label="Smaller" onClick={() => setZoom((z) => Math.max(LEAST, z / 1.25))}>
              <ZoomOut />
            </Tool>
            <Tool label="Show all of it" onClick={fit}>
              <Maximize />
            </Tool>
            <Tool label="Larger" onClick={() => setZoom((z) => Math.min(1.5, z * 1.25))}>
              <ZoomIn />
            </Tool>
          </div>
        </div>
        {at && (
          <section aria-label={titleOf(flow[at])} className="shrink-0 border-t @3xl:border-t-0 @3xl:border-l border-line bg-panel overflow-auto max-h-[46%] @3xl:max-h-none @3xl:w-[320px] px-3 py-2">
            <div className="flex items-start gap-2 mb-1.5">
              <div className="flex-1 min-w-0">
                <h3 className="font-medium text-[13.5px] truncate">{titleOf(flow[at])}</h3>
                {titleOf(flow[at]) !== flow[at].class_type && <p className="text-[12px] text-muted truncate">{flow[at].class_type}</p>}
              </div>
              <IconButton label="Close" onClick={() => onPick(null)}>
                <X />
              </IconButton>
            </div>
            {look?.problems.filter((p) => p.node === at).map((p, i) => (
              <p key={i} className="text-[12.5px] text-wait mb-1.5">{p.text}</p>
            ))}
            {(info.get(at)?.fields ?? []).map((f) => (
              <Value key={`${at} ${f.name}`} field={f} value={flow[at].inputs[f.name]} from={(id) => flow[id] && titleOf(flow[id])} onGo={onPick} onSet={(v, key) => change((all) => setInput(all, at, f.name, v), key ? `${at} ${f.name}` : "")} onPicture={() => onPicture(at, f.name)} />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}

function Value({ field: f, value, from, onGo, onSet, onPicture }: { field: FlowField; value: unknown; from: (id: string) => string | undefined; onGo: (id: string) => void; onSet: (v: unknown, drag?: boolean) => void; onPicture: () => void }) {
  const label = f.name.replace(/_/g, " ");
  const link = linkOf(value);
  const options = f.options ?? [];
  const long = f.kind === "text" && f.multiline && link == null;
  const input = link != null ? (
    <button type="button" className="truncate text-left text-accent hover:underline" onClick={() => onGo(link)}>
      {from(link) ?? "a node that isn't there"}
    </button>
  ) : f.kind === "bool" ? (
    <input type="checkbox" checked={value === true} onChange={(e) => onSet(e.target.checked)} className="size-4" />
  ) : f.kind === "choice" ? (
    <select className={`${inputClass} min-w-0`} value={options.includes(value) ? String(value) : ""} onChange={(e) => onSet(options.find((o) => String(o) === e.target.value))}>
      {!options.includes(value) && <option value="">{`${String(value)} (not there)`}</option>}
      {options.map((o) => (
        <option key={String(o)} value={String(o)}>
          {String(o)}
        </option>
      ))}
    </select>
  ) : f.kind === "picture" ? (
    <Button small className="min-w-0" onClick={onPicture}>
      <ImagePlus />
      <span className="truncate">{String(value || "Choose one")}</span>
    </Button>
  ) : long ? (
    <textarea rows={3} value={String(value ?? "")} onChange={(e) => onSet(e.target.value, true)} className={`${inputClass} !h-auto py-1.5 leading-snug resize-y [field-sizing:content] max-h-[30vh]`} />
  ) : (
    <TextInput
      inputMode={f.kind === "text" ? undefined : "decimal"}
      className={f.kind === "text" ? "" : "tabular-nums"}
      value={String(plainValue(value) ?? "")}
      onCommit={(t) => {
        if (f.kind === "text") return onSet(t);
        if (t.trim() && !Number.isNaN(Number(t))) onSet(f.kind === "int" ? wholeNumber(t) : Number(t));
      }}
    />
  );
  return (
    <label className={`text-[12.5px] min-h-9 ${long ? "block py-1" : "flex items-center gap-3"}`}>
      <span className={`text-muted truncate ${long ? "block mb-1" : "w-[104px] shrink-0"}`} title={label}>
        {label}
      </span>
      <span className={long ? "" : "flex-1 min-w-0 flex"}>{input}</span>
    </label>
  );
}
