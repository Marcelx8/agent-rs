import { useEffect, useState } from "react";
import { ExternalLink, Eye, Monitor, Smartphone, Tablet, X } from "lucide-react";
import { api } from "../api";
import { showPreview, type Preview } from "../state";
import { parseChart } from "../chartSpec";
import { Chart } from "./Chart";
import { Diagram, Md } from "./Rich";
import { Button, IconButton } from "./ui";

const WIDTHS = [
  { key: "full", label: "Fit the window", icon: <Monitor />, w: "100%" },
  { key: "tablet", label: "Tablet width", icon: <Tablet />, w: "820px" },
  { key: "phone", label: "Phone width", icon: <Smartphone />, w: "390px" },
] as const;

/** Mocks, diagrams, charts and tables, opened large over the app. */
export function PreviewModal({ preview }: { preview: Preview }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState<(typeof WIDTHS)[number]["key"]>("full");
  const page = !!(preview.html || preview.path);

  useEffect(() => {
    // Mocks are served to the frame from their own walled-off address, so
    // their scripts, CDN styles and fonts, and files beside them all load.
    if (!page) return;
    let live = true;
    setUrl(null);
    setError(null);
    api
      .previewUrl(preview.path ? { taskId: preview.taskId, path: preview.path } : { taskId: preview.taskId, html: preview.html })
      .then(
        (u) => live && setUrl(u),
        (e) => live && setError(String(e)),
      );
    return () => {
      live = false;
    };
  }, [preview, page]);

  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && showPreview(null);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  const openOutside = async () => {
    setError(null);
    try {
      await api.openPreview(preview.path ? { taskId: preview.taskId, path: preview.path } : { html: preview.html ?? "" });
    } catch (e) {
      setError(String(e));
    }
  };

  const chart = preview.chart ? parseChart(preview.chart) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 p-5 grid" onMouseDown={(e) => e.target === e.currentTarget && showPreview(null)}>
      <div role="dialog" aria-label={preview.title} className="rise min-h-0 flex flex-col rounded-2xl border border-line bg-panel overflow-hidden" style={{ boxShadow: "var(--c-shadow)" }}>
        <header className="flex items-center gap-2 px-4 h-12 border-b border-line">
          <Eye className="size-4 text-muted" />
          <h2 className="font-semibold text-[15px] truncate">{preview.title}</h2>
          {preview.path && <span className="text-[12px] text-muted truncate font-mono">{preview.path}</span>}
          <span className="flex-1" />
          {page && (
            <div className="flex items-center rounded-lg border border-line p-0.5 mr-1" role="group" aria-label="Preview width">
              {WIDTHS.map((w) => (
                <IconButton key={w.key} label={w.label} onClick={() => setWidth(w.key)} className={width === w.key ? "!bg-raised !text-text" : ""}>
                  {w.icon}
                </IconButton>
              ))}
            </div>
          )}
          {page && (
            <Button small tone="plain" onClick={openOutside}>
              <ExternalLink />
              Open in browser
            </Button>
          )}
          <IconButton label="Close (Esc)" onClick={() => showPreview(null)}>
            <X />
          </IconButton>
        </header>
        {error && <p className="px-4 py-2 text-[13px] text-err border-b border-line">{error}</p>}
        <div className="flex-1 min-h-0 overflow-auto bg-base">
          {page ? (
            url == null ? (
              !error && <p className="p-6 text-muted">Loading the preview</p>
            ) : (
              <div className="h-full flex flex-col items-center p-4">
                <iframe
                  key={url}
                  title={preview.title}
                  src={url}
                  // Scripts and forms run, but with no same-origin the page
                  // can't reach the app, its storage or its commands, can't
                  // open windows and can't move the app to another page.
                  sandbox="allow-scripts allow-forms allow-modals"
                  referrerPolicy="no-referrer"
                  className="flex-1 w-full rounded-xl border border-line bg-white transition-[max-width] duration-200"
                  style={{ maxWidth: WIDTHS.find((w) => w.key === width)!.w }}
                />
              </div>
            )
          ) : preview.mermaid ? (
            <div className="p-6">
              <Diagram code={preview.mermaid} fit={false} />
            </div>
          ) : chart ? (
            <div className="p-6 max-w-[1100px] mx-auto">{typeof chart === "string" ? <p className="text-err">{chart}</p> : <Chart spec={chart} tall />}</div>
          ) : preview.markdown ? (
            <div className="p-6">
              <Md text={preview.markdown} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
