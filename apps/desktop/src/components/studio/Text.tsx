import { useEffect, useMemo, useRef, useState } from "react";
import { WrapText } from "lucide-react";
import type { Opened } from "../../api";
import { count, lineNote, sizeText } from "../../studio";
import { Md } from "../Rich";
import { Segments } from "../ui";
import { Bar, Facts, Gap, Tool, useStudio, whereIs } from "./parts";

const LINE = 20;
/** Past this a line is cut: a packed file can be one line of a million letters. */
const LONG = 2000;

export function TextView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, fail } = useStudio();
  const [text, setText] = useState<string | null>(null);
  const doc = opened.kind === "doc";
  const [source, setSource] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [top, setTop] = useState(0);
  const [tall, setTall] = useState(600);
  const pane = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  const where = whereIs(opened, task);

  useEffect(() => {
    let live = true;
    fetch(opened.url)
      .then((r) => r.text())
      .then((t) => live && setText(t), () => live && fail("That file couldn't be read."));
    return () => {
      live = false;
    };
  }, [opened.url, version]);
  const lines = useMemo(() => {
    let t = text ?? "";
    if (opened.kind === "data" && t.length < 2e6 && !t.trim().includes("\n"))
      try {
        t = JSON.stringify(JSON.parse(t), null, 2);
      } catch {
        // Shown as it is.
      }
    const all = t.replace(/\r\n?/g, "\n").split("\n");
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    return all;
  }, [text, opened.kind]);
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const o = new ResizeObserver(() => setTall(el.clientHeight));
    o.observe(el);
    return () => o.disconnect();
  }, [text == null, source]);

  if (text == null) return <p className="p-4 text-muted text-[13px]">Reading the file…</p>;
  const binary = text.slice(0, 4000).includes("\0");
  const rendered = doc && !source;
  // Wrapped lines have no fixed height, so only a file of a sane length wraps.
  const wraps = wrap && lines.length <= 3000;
  const first = wraps ? 0 : Math.max(0, Math.floor(top / LINE) - 20);
  const last = wraps ? lines.length : Math.min(lines.length, Math.ceil((top + tall) / LINE) + 20);

  const pickLine = (n: number, more: boolean) => {
    const a = more && from.current ? Math.min(from.current, n) : n;
    const b = more && from.current ? Math.max(from.current, n) : n;
    from.current = n;
    tell(lineNote(where, a, b, lines[a - 1]));
  };

  return (
    <>
      <Bar>
        {doc && (
          <Segments
            label="Show"
            value={source ? "source" : "read"}
            onChange={(v) => setSource(v === "source")}
            options={[
              { value: "read", label: "Read" },
              { value: "source", label: "Source" },
            ]}
          />
        )}
        {!rendered && !binary && <span className="text-[12.5px] text-muted px-1">Click a line's number to write about it.</span>}
        <Gap />
        {!rendered && (
          <Tool label={lines.length > 3000 ? "Too long to wrap" : "Wrap long lines"} on={wraps} disabled={lines.length > 3000} onClick={() => setWrap(!wrap)}>
            <WrapText />
          </Tool>
        )}
      </Bar>
      {binary ? (
        <p className="p-6 text-muted text-[13px]">This isn't a text file, so there's nothing to read here. Open it in its own app from the menu above.</p>
      ) : rendered ? (
        <div className="flex-1 min-h-0 overflow-auto px-6 py-5">
          <div className="doc-page max-w-[72ch] mx-auto">
            <Md text={text} />
          </div>
        </div>
      ) : (
        <div ref={pane} className="flex-1 min-h-0 overflow-auto bg-base font-mono text-[12.5px]" onScroll={(e) => !wraps && setTop(e.currentTarget.scrollTop)}>
          <div className={wraps ? "py-2" : "py-2 w-max min-w-full"} style={wraps ? undefined : { paddingTop: 8 + first * LINE, paddingBottom: 8 + (lines.length - last) * LINE }}>
            {lines.slice(first, last).map((l, i) => {
              const n = first + i + 1;
              return (
                <div key={n} className="flex hover:bg-panel" style={{ minHeight: LINE, lineHeight: `${LINE}px` }}>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Write about line ${n}`}
                    title="Write about this line. Shift-click for several."
                    onClick={(e) => pickLine(n, e.shiftKey)}
                    className="w-13 shrink-0 pr-3 text-right text-muted/80 select-none tabular-nums hover:text-accent"
                  >
                    {n}
                  </button>
                  <span className={`pr-4 ${wraps ? "whitespace-pre-wrap [overflow-wrap:anywhere] min-w-0" : "whitespace-pre"}`}>{l.length > LONG ? `${l.slice(0, LONG)}…` : l}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <Bar bottom>
        <Facts items={[rendered ? `${count(text.split(/\s+/).filter(Boolean).length)} words` : `${count(lines.length)} lines`, sizeText(opened.size)]} />
      </Bar>
    </>
  );
}
