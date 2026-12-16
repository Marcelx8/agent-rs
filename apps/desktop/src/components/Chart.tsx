import { useMemo, useState } from "react";

/**
 * A small chart a session can draw by replying with a ```chart block:
 *
 *   { "type": "bar" | "line" | "area" | "pie",
 *     "title": "Weekly signups", "unit": "%",
 *     "labels": ["Mon", "Tue"],
 *     "series": [{ "name": "Web", "data": [12, 18] }] }
 *
 * Also accepts `x`/`y` arrays for one series, and `values` for a pie.
 */
export interface ChartSpec {
  type: "bar" | "line" | "area" | "pie";
  title?: string;
  unit?: string;
  labels: string[];
  series: { name: string; data: number[] }[];
}

const MAX_SERIES = 8;

export function parseChart(src: string): ChartSpec | string {
  let raw: any;
  try {
    raw = JSON.parse(src);
  } catch (e) {
    return `The chart block isn't valid JSON: ${(e as Error).message}`;
  }
  const type = ["bar", "line", "area", "pie"].includes(raw?.type) ? raw.type : "bar";
  let labels: unknown[] = raw?.labels ?? raw?.x ?? [];
  let series: { name: string; data: number[] }[] = [];
  if (Array.isArray(raw?.series)) {
    series = raw.series.map((s: any, i: number) => ({ name: String(s?.name ?? `Series ${i + 1}`), data: (s?.data ?? []).map(Number) }));
  } else if (Array.isArray(raw?.y) || Array.isArray(raw?.values) || Array.isArray(raw?.data)) {
    series = [{ name: String(raw?.name ?? raw?.title ?? "Value"), data: (raw.y ?? raw.values ?? raw.data).map(Number) }];
  }
  if (!series.length || !series[0].data.length) return "The chart block has no numbers to draw.";
  if (!labels.length) labels = series[0].data.map((_, i) => String(i + 1));
  // A ninth series is never a new colour: fold the rest into "Other".
  if (series.length > MAX_SERIES) {
    const rest = series.slice(MAX_SERIES - 1);
    series = [
      ...series.slice(0, MAX_SERIES - 1),
      { name: "Other", data: labels.map((_, i) => rest.reduce((a, s) => a + (s.data[i] || 0), 0)) },
    ];
  }
  return { type, title: raw?.title, unit: raw?.unit, labels: labels.map(String), series };
}

const color = (i: number) => `var(--v${(i % MAX_SERIES) + 1})`;

function fmt(n: number, unit?: string) {
  const abs = Math.abs(n);
  const s =
    abs >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : abs >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`;
  if (!unit) return s;
  return unit === "$" || unit === "€" || unit === "£" || unit === "R" ? `${unit}${s}` : `${s}${unit === "%" ? "" : " "}${unit}`;
}

/** Round axis steps: 1, 2, 2.5 or 5 times a power of ten. */
function ticks(min: number, max: number, count = 4) {
  if (min === max) max = min + 1;
  const raw = (max - min) / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}

export function Chart({ spec, tall }: { spec: ChartSpec; tall?: boolean }) {
  const [table, setTable] = useState(false);
  return (
    <figure className="m-0">
      <div className="flex items-baseline gap-3 mb-1.5">
        {spec.title && <figcaption className="font-medium text-[13.5px] flex-1">{spec.title}</figcaption>}
        <button type="button" className="ml-auto text-[12px] text-muted hover:text-text" onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show as table"}
        </button>
      </div>
      {table ? <DataTable spec={spec} /> : spec.type === "pie" ? <Donut spec={spec} /> : <XY spec={spec} tall={tall} />}
      {spec.series.length > 1 && !table && spec.type !== "pie" && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[12px] text-muted">
          {spec.series.map((s, i) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px]" style={{ background: color(i) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

function DataTable({ spec }: { spec: ChartSpec }) {
  return (
    <div className="overflow-x-auto">
      <table className="text-[12.5px] border-collapse">
        <thead>
          <tr>
            <th className="text-left font-medium px-2 py-1 border-b border-line" />
            {spec.series.map((s) => (
              <th key={s.name} className="text-right font-medium px-2 py-1 border-b border-line">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.labels.map((l, i) => (
            <tr key={l + i}>
              <td className="px-2 py-1 border-b border-line">{l}</td>
              {spec.series.map((s) => (
                <td key={s.name} className="text-right tabular-nums px-2 py-1 border-b border-line">
                  {s.data[i] == null || Number.isNaN(s.data[i]) ? "" : fmt(s.data[i], spec.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const W = 640;
const PAD_BASE = { r: 14, t: 10, b: 28 };

function XY({ spec, tall }: { spec: ChartSpec; tall?: boolean }) {
  const H = tall ? 360 : 240;
  const [hover, setHover] = useState<number | null>(null);
  const { lo, hi, axis } = useMemo(() => {
    const all = spec.series.flatMap((s) => s.data.filter((v) => Number.isFinite(v)));
    const axis = ticks(Math.min(0, ...all), Math.max(0, ...all));
    return { lo: axis[0], hi: axis[axis.length - 1], axis };
  }, [spec]);
  // Room on the left for the longest axis label, so "3,000 ms" isn't cut off.
  const PAD = { ...PAD_BASE, l: Math.max(36, Math.max(...axis.map((t) => fmt(t, spec.unit).length)) * 6.6 + 14) };
  const n = spec.labels.length;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
  const band = iw / n;
  const cx = (i: number) => PAD.l + band * i + band / 2;
  const every = Math.ceil(n / 10);

  const bars = spec.type === "bar";
  const k = spec.series.length;
  const barW = Math.min(24, (band * 0.72 - (k - 1) * 2) / k);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={spec.title ?? "Chart"} onMouseLeave={() => setHover(null)}>
        {axis.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--c-line)" strokeWidth={t === 0 ? 1.2 : 0.6} />
            <text x={PAD.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--c-muted)">
              {fmt(t, spec.unit)}
            </text>
          </g>
        ))}
        {spec.labels.map((l, i) =>
          i % every === 0 ? (
            <text key={i} x={cx(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--c-muted)">
              {l.length > 12 ? `${l.slice(0, 11)}…` : l}
            </text>
          ) : null,
        )}
        {hover != null && !bars && <line x1={cx(hover)} x2={cx(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="var(--c-muted)" strokeWidth={1} strokeDasharray="3 3" />}

        {bars
          ? spec.series.map((s, si) =>
              s.data.map((v, i) => {
                if (!Number.isFinite(v)) return null;
                const x = cx(i) - (k * barW + (k - 1) * 2) / 2 + si * (barW + 2);
                const top = y(Math.max(v, 0));
                const h = Math.max(1, Math.abs(y(v) - y(0)));
                const r = Math.min(4, h, barW / 2);
                // Rounded at the data end, square at the baseline.
                const d =
                  v >= 0
                    ? `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${top + h}Z`
                    : `M${x},${top}V${top + h - r}Q${x},${top + h} ${x + r},${top + h}H${x + barW - r}Q${x + barW},${top + h} ${x + barW},${top + h - r}V${top}Z`;
                return <path key={`${si}-${i}`} d={d} fill={color(si)} opacity={hover == null || hover === i ? 1 : 0.45} />;
              }),
            )
          : spec.series.map((s, si) => {
              const pts = s.data.map((v, i) => (Number.isFinite(v) ? `${cx(i)},${y(v)}` : null)).filter(Boolean) as string[];
              return (
                <g key={s.name}>
                  {spec.type === "area" && (
                    <path d={`M${pts[0].split(",")[0]},${y(0)}L${pts.join("L")}L${pts[pts.length - 1].split(",")[0]},${y(0)}Z`} fill={color(si)} opacity={0.16} />
                  )}
                  <polyline points={pts.join(" ")} fill="none" stroke={color(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {hover != null && Number.isFinite(s.data[hover]) && (
                    <circle cx={cx(hover)} cy={y(s.data[hover])} r={4} fill={color(si)} stroke="var(--c-panel)" strokeWidth={2} />
                  )}
                </g>
              );
            })}

        {/* Hit targets: a full-height column per label, wider than any mark. */}
        {spec.labels.map((_, i) => (
          <rect key={i} x={PAD.l + band * i} y={PAD.t} width={band} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover != null && (
        <div
          className="pointer-events-none absolute top-1 rounded-md border border-line bg-panel px-2 py-1.5 text-[12px] shadow-[var(--c-shadow)]"
          style={{ left: `${Math.min(78, (cx(hover) / W) * 100)}%` }}
        >
          <p className="font-medium mb-0.5">{spec.labels[hover]}</p>
          {spec.series.map((s, si) => (
            <p key={s.name} className="flex items-center gap-1.5 tabular-nums">
              <span className="size-2 rounded-[2px]" style={{ background: color(si) }} />
              <span className="text-muted">{s.name}</span>
              <span className="ml-auto pl-3">{Number.isFinite(s.data[hover]) ? fmt(s.data[hover], spec.unit) : "none"}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Donut({ spec }: { spec: ChartSpec }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = spec.series[0].data.map((v, i) => ({ label: spec.labels[i] ?? String(i + 1), v: Math.max(0, v || 0) }));
  // More than eight slices: the rest fold into "Other".
  const shown = data.length > MAX_SERIES ? [...data.slice(0, 7), { label: "Other", v: data.slice(7).reduce((a, d) => a + d.v, 0) }] : data;
  const total = shown.reduce((a, d) => a + d.v, 0) || 1;
  const R = 80;
  const r = 52;
  let a0 = -Math.PI / 2;
  const gap = 0.02;
  const arcs = shown.map((d, i) => {
    const a1 = a0 + (d.v / total) * Math.PI * 2;
    const s = a0 + gap / 2;
    const e = Math.max(s, a1 - gap / 2);
    a0 = a1;
    const large = e - s > Math.PI ? 1 : 0;
    const p = (rad: number, ang: number) => `${100 + rad * Math.cos(ang)},${100 + rad * Math.sin(ang)}`;
    return { d: `M${p(R, s)}A${R},${R} 0 ${large} 1 ${p(R, e)}L${p(r, e)}A${r},${r} 0 ${large} 0 ${p(r, s)}Z`, i };
  });
  const h = hover != null ? shown[hover] : null;
  return (
    <div className="flex items-center gap-6 flex-wrap">
      <svg viewBox="0 0 200 200" className="w-[180px] h-[180px] flex-none" role="img" aria-label={spec.title ?? "Chart"} onMouseLeave={() => setHover(null)}>
        {arcs.map((a) => (
          <path key={a.i} d={a.d} fill={color(a.i)} opacity={hover == null || hover === a.i ? 1 : 0.45} onMouseEnter={() => setHover(a.i)} />
        ))}
        <text x={100} y={96} textAnchor="middle" fontSize={h ? 18 : 15} fontWeight={600} fill="var(--c-text)">
          {h ? `${Math.round((h.v / total) * 100)}%` : fmt(total, spec.unit)}
        </text>
        <text x={100} y={116} textAnchor="middle" fontSize={11} fill="var(--c-muted)">
          {h ? (h.label.length > 16 ? `${h.label.slice(0, 15)}…` : h.label) : "Total"}
        </text>
      </svg>
      <ul className="text-[12.5px] space-y-1">
        {shown.map((d, i) => (
          <li key={d.label + i} className="flex items-center gap-2" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="size-2.5 rounded-[3px]" style={{ background: color(i) }} />
            <span>{d.label}</span>
            <span className="text-muted tabular-nums">
              {fmt(d.v, spec.unit)}, {Math.round((d.v / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
