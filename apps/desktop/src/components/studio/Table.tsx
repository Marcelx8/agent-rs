import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BarChart3, MessageSquareText, Search } from "lucide-react";
import Papa from "papaparse";
import type { Opened } from "../../api";
import { count, describeColumn, group, guessChart, rowsIn, sizeText, sortRows, tableNote, toNumber, type ChartPick, type Column, type Sum } from "../../studio";
import { Chart } from "../Chart";
import { Button } from "../ui";
import { Bar, Facts, Gap, useStudio, whereIs } from "./parts";
import { TextView } from "./Text";

const ROW = 30;
/** More than this is cut, so the app stays quick. The chart and the sums say so. */
const MOST = 200_000;
type Row = Record<string, unknown>;

function read(opened: Opened, text: string): { rows: Row[]; names: string[]; cut: boolean } | null {
  if (opened.kind === "table") {
    const got = Papa.parse<Row>(text, { header: true, skipEmptyLines: "greedy", preview: MOST + 1 });
    const names = (got.meta.fields ?? []).filter((n) => n !== "__parsed_extra");
    return names.length ? { rows: got.data.slice(0, MOST), names, cut: got.data.length > MOST } : null;
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    // One JSON value on each line.
    try {
      v = text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    } catch {
      return null;
    }
  }
  const rows = rowsIn(v);
  if (!rows) return null;
  const names = [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))];
  return { rows: rows.slice(0, MOST), names, cut: rows.length > MOST };
}

const cell = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const short = (n?: number) => (n == null ? "" : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n.toLocaleString("en", { maximumFractionDigits: 2 }));

function Head({ col, sorted, down, onSort }: { col: Column; sorted: boolean; down: boolean; onSort: () => void }) {
  const most = Math.max(1, ...(col.bars ?? []));
  return (
    <button type="button" onClick={onSort} title={`Sort by ${col.name}`} className="w-full h-full px-2.5 py-1.5 text-left flex flex-col gap-1 hover:bg-raised">
      <span className="flex items-center gap-1 font-medium text-[12.5px] min-w-0">
        <span className="truncate">{col.name}</span>
        {sorted && (down ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
      </span>
      {col.bars ? (
        <span className="flex items-end gap-px h-5" aria-hidden>
          {col.bars.map((b, i) => (
            <span key={i} className="flex-1 max-w-2 rounded-[1px]" style={{ height: `${b ? Math.max(8, (b / most) * 100) : 3}%`, background: "var(--v1)" }} />
          ))}
        </span>
      ) : (
        <span className="h-5 text-[11.5px] text-muted truncate font-normal leading-5">{col.kind === "date" ? `${count(col.distinct)} dates` : `${count(col.distinct)} different`}</span>
      )}
      <span className="text-[11.5px] text-muted font-normal truncate tabular-nums">
        {col.kind === "number" ? `${short(col.min)} to ${short(col.max)}` : col.kind === "date" ? (col.first === col.last ? col.first : `${col.first} to ${col.last}`) : col.top?.[0] ? `mostly ${col.top[0][0]}` : "empty"}
      </span>
    </button>
  );
}

export function TableView({ opened, version }: { opened: Opened; version: number }) {
  const { task, tell, fail } = useStudio();
  const [text, setText] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ by: string; down: boolean } | null>(null);
  const [charting, setCharting] = useState(false);
  const [pick, setPick] = useState<ChartPick | null>(null);
  const [top, setTop] = useState(0);
  const [tall, setTall] = useState(600);
  const pane = useRef<HTMLDivElement>(null);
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

  const data = useMemo(() => (text == null ? null : read(opened, text)), [text, opened.kind]);
  const cols = useMemo(() => data?.names.map((n) => describeColumn(n, data.rows.map((r) => r[n]))) ?? [], [data]);
  useEffect(() => setPick((p) => (p && cols.some((c) => c.name === p.by) ? p : guessChart(cols))), [cols]);
  const rows = useMemo(() => {
    if (!data) return [];
    const q = find.trim().toLowerCase();
    const some = q ? data.rows.filter((r) => data.names.some((n) => cell(r[n]).toLowerCase().includes(q))) : data.rows;
    const by = sort && cols.find((c) => c.name === sort.by);
    return by ? sortRows(some, by.name, sort!.down, by.kind) : some;
  }, [data, cols, find, sort]);
  const chart = useMemo(() => {
    if (!charting || !pick) return null;
    const by = cols.find((c) => c.name === pick.by);
    return { ...group(rows, pick, by?.kind === "date"), by };
  }, [charting, pick, rows, cols]);

  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const o = new ResizeObserver(() => setTall(el.clientHeight));
    o.observe(el);
    return () => o.disconnect();
  }, [data]);
  useEffect(() => {
    pane.current?.scrollTo({ top: 0 });
  }, [find, sort]);

  if (text == null) return <p className="p-4 text-muted text-[13px]">Reading the table…</p>;
  // JSON that isn't a list is only text.
  if (!data) return <TextView opened={opened} version={version} />;

  const first = Math.max(0, Math.floor(top / ROW) - 8);
  const last = Math.min(rows.length, Math.ceil((top + tall) / ROW) + 8);
  const wide = cols.map((c) => (c.kind === "number" ? 118 : c.kind === "date" ? 130 : 190));
  const grid = `56px ${wide.map((w) => `minmax(${w}px, 1fr)`).join(" ")}`;
  const least = 56 + wide.reduce((a, b) => a + b, 0);
  const numbers = cols.filter((c) => c.kind === "number");
  const field = "h-7 rounded-md border border-line bg-panel px-1.5 text-[12.5px] max-w-44";

  return (
    <>
      <Bar>
        <label className="relative">
          <Search className="absolute left-2 top-1.5 size-3.5 text-muted" aria-hidden />
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find in the rows" aria-label="Find in the rows" className="h-7 w-44 rounded-md border border-line bg-base pl-7 pr-2 text-[12.5px] outline-none focus:border-accent" />
        </label>
        <Button small tone={charting ? "primary" : "quiet"} aria-pressed={charting} disabled={!pick} onClick={() => setCharting((c) => !c)}>
          <BarChart3 />
          Chart
        </Button>
        <Gap />
        <Button small onClick={() => tell(tableNote(where, data.rows.length, cols))}>
          <MessageSquareText />
          Ask about it
        </Button>
      </Bar>
      {chart && pick && (
        <div className="border-b border-line px-4 pt-3 pb-4 max-h-[55%] overflow-auto shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] mb-2">
            <select aria-label="How to add up" className={field} value={pick.how} onChange={(e) => setPick({ ...pick, how: e.target.value as Sum })}>
              <option value="sum">Total</option>
              <option value="mean">Average</option>
              <option value="count">Number of rows</option>
            </select>
            {pick.how !== "count" &&
              numbers.slice(0, 12).map((c) => {
                const on = pick.of.includes(c.name);
                return (
                  <button
                    key={c.name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPick({ ...pick, of: on ? pick.of.filter((n) => n !== c.name) : [...pick.of, c.name].slice(-4) })}
                    className={`h-7 px-2 rounded-md border max-w-40 truncate ${on ? "border-accent text-accent" : "border-line text-muted hover:text-text"}`}
                  >
                    {c.name}
                  </button>
                );
              })}
            <span className="text-muted">by</span>
            <select aria-label="Group by" className={field} value={pick.by} onChange={(e) => setPick({ ...pick, by: e.target.value })}>
              {cols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {pick.how !== "count" && !pick.of.length ? (
            <p className="text-[13px] text-muted py-6 text-center">Pick a number to draw.</p>
          ) : (
            <Chart spec={{ type: chart.by?.kind === "date" ? "line" : "bar", labels: chart.labels, series: chart.series }} />
          )}
          {chart.left > 0 && <p className="mt-1 text-[12px] text-muted">{chart.by?.kind === "date" ? `The newest ${chart.labels.length}` : `The ${chart.labels.length} largest`}. {count(chart.left)} more aren't drawn.</p>}
        </div>
      )}
      <div ref={pane} className="flex-1 min-h-0 overflow-auto bg-base text-[12.5px]" onScroll={(e) => setTop(e.currentTarget.scrollTop)} role="table" aria-label={opened.name} aria-rowcount={rows.length}>
        <div style={{ minWidth: least }}>
          <div role="row" className="grid sticky top-0 z-10 bg-panel border-b border-line" style={{ gridTemplateColumns: grid }}>
            <span />
            {cols.map((c) => (
              <div key={c.name} role="columnheader" className="min-w-0 border-l border-line">
                <Head col={c} sorted={sort?.by === c.name} down={!!sort?.down} onSort={() => setSort((s) => (s?.by !== c.name ? { by: c.name, down: c.kind === "number" } : s.down === (c.kind === "number") ? { by: c.name, down: !s.down } : null))} />
              </div>
            ))}
          </div>
          <div className="relative" style={{ height: rows.length * ROW }}>
            {rows.slice(first, last).map((r, i) => (
              <div key={first + i} role="row" className="absolute inset-x-0 grid items-center border-b border-line/60 hover:bg-panel" style={{ gridTemplateColumns: grid, height: ROW, top: (first + i) * ROW }}>
                <span className="px-2 text-right text-muted text-[11.5px] tabular-nums">{first + i + 1}</span>
                {cols.map((c) => {
                  const v = cell(r[c.name]);
                  return (
                    <span key={c.name} role="cell" title={v.length > 20 ? v : undefined} className={`px-2.5 truncate ${c.kind === "number" ? "text-right tabular-nums" : ""} ${c.kind === "number" && toNumber(v) < 0 ? "text-err-ink" : ""}`}>
                      {v}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          {!rows.length && <p className="p-6 text-muted text-center">No rows with “{find}”.</p>}
        </div>
      </div>
      <Bar bottom>
        <Facts items={[`${rows.length === data.rows.length ? "" : `${count(rows.length)} of `}${count(data.rows.length)} rows`, `${cols.length} columns`, sizeText(opened.size), data.cut && `Only the first ${count(MOST)} rows are read`]} />
      </Bar>
    </>
  );
}
