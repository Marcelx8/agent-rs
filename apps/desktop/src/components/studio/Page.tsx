import { useEffect, useRef, useState } from "react";
import { Bug, Camera, Monitor, MousePointerClick, RotateCw, Smartphone, Tablet, WifiOff, X } from "lucide-react";
import { api, type Opened, type Packed } from "../../api";
import { offer } from "../../controls";
import { hearPage, SAYS, type PageOrder } from "../../pageSay";
import { isWindows } from "../../platform";
import { openFile } from "../../state";
import { elementNote, errorsNote, pictureNote, sizeText, type PageError, type PickedElement } from "../../studio";
import { keepStill } from "../../thumbs";
import { Button } from "../ui";
import { Bar, Gap, Tool, useStudio, whereIs } from "./parts";

export const WIDTHS = [
  { key: "full", label: "As wide as the Studio", icon: <Monitor />, w: "100%" },
  { key: "tablet", label: "Tablet, 820 wide", icon: <Tablet />, w: "820px" },
  { key: "phone", label: "Phone, 390 wide", icon: <Smartphone />, w: "390px" },
] as const;
export type WidthKey = (typeof WIDTHS)[number]["key"];
export const widthOf = (k: WidthKey) => WIDTHS.find((w) => w.key === k)!.w;

export function WidthTools({ value, onChange }: { value: WidthKey; onChange: (k: WidthKey) => void }) {
  return (
    <div className="flex items-center" role="group" aria-label="Page width">
      {WIDTHS.map((w) => (
        <Tool key={w.key} label={w.label} on={value === w.key} onClick={() => onChange(w.key)}>
          {w.icon}
        </Tool>
      ))}
    </div>
  );
}

/** A picture of a frame as it is on the screen now. Only on Windows, where the app can picture its own window. */
export async function shootFrame(frame: HTMLElement | null): Promise<Blob> {
  const r = frame!.getBoundingClientRect();
  const b64 = await api.studioShot(r.left, r.top, r.width, r.height);
  return (await fetch(`data:image/png;base64,${b64}`)).blob();
}

/**
 * A page from a session. Its scripts and forms run, but with no same-origin
 * it can't reach the app, its storage or its commands, can't open windows and
 * can't move the app to another page. What it says about itself is only words.
 */
export function PageView({ opened, version, onReload }: { opened: Opened; version: number; onReload: () => void }) {
  const { task, tell, shoot, fail } = useStudio();
  const frame = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState<WidthKey>("full");
  const [pointing, setPointing] = useState(false);
  const [errors, setErrors] = useState<PageError[]>([]);
  const [showErrors, setShowErrors] = useState(false);
  const [packing, setPacking] = useState(false);
  const [packed, setPacked] = useState<Packed | null>(null);
  const scroll = useRef({ x: 0, y: 0 });
  const point = useRef(pointing);
  point.current = pointing;
  const where = whereIs(opened, task);

  const post = (m: object) => frame.current?.contentWindow?.postMessage(m, "*");
  useEffect(() => post({ agentrs: "point", on: pointing }), [pointing]);
  useEffect(() => {
    setErrors([]);
    setShowErrors(false);
  }, [version]);

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || !e.data?.agentrs) return;
      const m = e.data as Record<string, any>;
      const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
      if (m.type === "error") {
        const err = { text: str(m.text, 600), where: str(m.where, 200) };
        setErrors((list) => {
          const at = list.findIndex((x) => x.text === err.text && x.where === err.where);
          if (at >= 0) return list.map((x, i) => (i === at ? { ...x, count: x.count + 1 } : x));
          return list.length < 30 ? [...list, { ...err, count: 1 }] : list;
        });
      } else if (m.type === "ready") {
        if (point.current) post({ agentrs: "point", on: true });
        if (scroll.current.x || scroll.current.y) post({ agentrs: "scroll", ...scroll.current });
      } else if (m.type === "scroll") {
        scroll.current = { x: Number(m.x) || 0, y: Number(m.y) || 0 };
      } else if (m.type === "stopped") {
        setPointing(false);
      } else if (m.type === "picked" && point.current) {
        const p: PickedElement = { selector: str(m.selector, 300), component: str(m.component, 80), text: str(m.text, 160), style: str(m.style, 200) };
        setPointing(false);
        tell(elementNote(where, p));
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [where, tell]);

  // How it looks once it has settled, for its thumbnail in the Files tab.
  useEffect(() => {
    if (!isWindows) return;
    const timer = setTimeout(() => {
      const f = frame.current;
      const r = f?.getBoundingClientRect();
      if (!f || !r || document.hidden) return;
      // It's a picture of the window, so not while something lies over the page.
      const clear = [0.1, 0.5, 0.9].every((x) => [0.1, 0.5, 0.9].every((y) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y) === f));
      if (clear) void shootFrame(f).then((b) => keepStill(opened, b)).catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, [opened.url]);

  const picture = () =>
    shootFrame(frame.current).then(
      (blob) => shoot({ blob, name: `${opened.name}.png`, note: pictureNote(where, width === "full" ? "" : `at ${width} width`) }),
      fail,
    );

  const isPacked = /\.offline( \d+)?\.html?$/i.test(opened.name);
  const pack = () => {
    if (packing || isPacked) return;
    setPacking(true);
    setPacked(null);
    void api
      .studioOffline(opened.taskId, opened.path)
      .then(setPacked, fail)
      .finally(() => setPacking(false));
  };

  const act = (order: PageOrder) => {
    if (order === "offline") pack();
    else if (order === "again") onReload();
    else if (order === "point") setPointing(true);
    else setWidth(order);
  };
  const latest = useRef(act);
  latest.current = act;
  useEffect(
    () =>
      offer({
        what: `${opened.name}, a page`,
        says: SAYS,
        hear: (text) => {
          const h = hearPage(text);
          if (!h) return null;
          if (h.order === "offline" && isPacked) return "This one already works offline";
          latest.current(h.order);
          return h.said;
        },
        owner: { taskId: opened.taskId, path: opened.path },
      }),
    [opened.taskId, opened.path, opened.name, isPacked],
  );

  return (
    <>
      <Bar>
        <WidthTools value={width} onChange={setWidth} />
        <Button small tone={pointing ? "primary" : "quiet"} aria-pressed={pointing} onClick={() => setPointing((p) => !p)} title="Click something on the page to write about it">
          <MousePointerClick />
          {pointing ? "Click an element" : "Point"}
        </Button>
        <Gap />
        {errors.length > 0 && (
          <Button small tone="danger" aria-expanded={showErrors} onClick={() => setShowErrors((s) => !s)}>
            <Bug />
            {errors.length} {errors.length === 1 ? "error" : "errors"}
          </Button>
        )}
        {!isPacked && (
          <Tool label={packing ? "Packing the page…" : "Make it work offline: one file with everything inside"} on={packing} onClick={pack}>
            <WifiOff className={packing ? "motion-safe:animate-pulse" : ""} />
          </Tool>
        )}
        {isWindows && (
          <Tool label="Picture of the page, to mark up and send" onClick={picture}>
            <Camera />
          </Tool>
        )}
        <Tool label="Start the page again" onClick={onReload}>
          <RotateCw />
        </Tool>
      </Bar>
      {(packing || packed) && (
        <div className="border-b border-line px-3 py-2 text-[12.5px] bg-panel flex items-start gap-2" role="status">
          {packed ? (
            <>
              <div className="flex-1 min-w-0">
                <p>
                  <b className="font-medium break-words">{packed.file.name}</b> is saved beside it, {sizeText(packed.file.size)}.{" "}
                  {packed.left.length === 0 ? "It works without the internet." : "Most of it works without the internet."}
                </p>
                {packed.left.length > 0 && (
                  <details className="mt-1 text-muted">
                    <summary className="cursor-pointer">
                      Not inside: {packed.left.length} web {packed.left.length === 1 ? "address" : "addresses"} it may still ask for
                    </summary>
                    <ul className="mt-1 max-h-32 overflow-auto font-mono break-all">
                      {packed.left.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <Button small onClick={() => openFile({ taskId: packed.file.taskId, path: packed.file.path, name: packed.file.name })}>
                Open it
              </Button>
              <Tool label="Close this line" onClick={() => setPacked(null)}>
                <X />
              </Tool>
            </>
          ) : (
            <p className="text-muted">Getting everything the page loads…</p>
          )}
        </div>
      )}
      {showErrors && errors.length > 0 && (
        <div className="border-b border-line px-3 py-2.5 text-[12.5px] bg-panel">
          <ul className="space-y-1 max-h-40 overflow-auto font-mono">
            {errors.map((e, i) => (
              <li key={i} className="break-words">
                <span className="text-err-ink">{e.text}</span>
                {e.where && <span className="text-muted"> {e.where}</span>}
                {e.count > 1 && <span className="text-muted"> ×{e.count}</span>}
              </li>
            ))}
          </ul>
          <Button
            small
            className="mt-2"
            onClick={() => {
              tell(errorsNote(where, errors));
              setShowErrors(false);
            }}
          >
            Ask to fix {errors.length === 1 ? "it" : "them"}
          </Button>
        </div>
      )}
      <div className={`flex-1 min-h-0 flex flex-col items-center bg-base ${width === "full" ? "" : "p-3"}`}>
        <iframe
          ref={frame}
          // Each address is served once, so a new version is a new frame.
          key={opened.url}
          title={opened.name}
          src={opened.url}
          sandbox="allow-scripts allow-forms allow-modals"
          referrerPolicy="no-referrer"
          className={`flex-1 w-full bg-white ${width === "full" ? "" : "rounded-lg border border-line"}`}
          style={{ maxWidth: widthOf(width) }}
        />
      </div>
    </>
  );
}
