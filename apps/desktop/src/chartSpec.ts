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

export const MAX_SERIES = 8;

export function parseChart(src: string): ChartSpec | string {
  let raw: any;
  try {
    raw = JSON.parse(src);
  } catch (e) {
    return `The chart block isn't valid JSON: ${(e as Error).message}`;
  }
  if (!raw || typeof raw !== "object") return "The chart block isn't a chart: it needs a type and some numbers.";
  // Blocks are drawn while the app renders, so nothing in here may throw:
  // text, holes and missing lists become gaps or a plain sentence.
  const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map((n) => (n == null || n === "" ? NaN : Number(n))) : []);
  const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);
  const type = ["bar", "line", "area", "pie"].includes(raw?.type) ? raw.type : "bar";
  let labels: unknown[] = list(raw.labels) ?? list(raw.x) ?? [];
  let series: { name: string; data: number[] }[] = [];
  if (Array.isArray(raw?.series)) {
    series = raw.series.map((s: any, i: number) => ({ name: String(s?.name ?? `Series ${i + 1}`), data: nums(s?.data) }));
  } else if (Array.isArray(raw?.y) || Array.isArray(raw?.values) || Array.isArray(raw?.data)) {
    series = [{ name: String(raw?.name ?? raw?.title ?? "Value"), data: nums(raw.y ?? raw.values ?? raw.data) }];
  }
  series = series.filter((s) => s.data.some(Number.isFinite));
  if (!series.length) return "The chart block has no numbers to draw.";
  // Every point gets a label, so none is drawn outside the chart.
  const longest = Math.max(...series.map((s) => s.data.length));
  labels = [...labels, ...Array.from({ length: Math.max(0, longest - labels.length) }, (_, i) => String(labels.length + i + 1))];
  // A ninth series is never a new colour: fold the rest into "Other".
  if (series.length > MAX_SERIES) {
    const rest = series.slice(MAX_SERIES - 1);
    series = [
      ...series.slice(0, MAX_SERIES - 1),
      { name: "Other", data: labels.map((_, i) => rest.reduce((a, s) => a + (s.data[i] || 0), 0)) },
    ];
  }
  return { type, title: raw.title == null ? undefined : String(raw.title), unit: raw.unit == null ? undefined : String(raw.unit), labels: labels.map(String), series };
}
