import { Download, Loader2, X } from "lucide-react";
import { busy, cancel, download, mb, useDownloads } from "../voiceModels";

/**
 * Shown where a voice feature was used before its model was downloaded: what
 * it needs and a button to fetch it, then progress, then "Ready".
 */
export function ModelOffer({ id, message, onReady }: { id: string; message: string; onReady?: () => void }) {
  const p = useDownloads()[id];
  const going = busy(p);
  const pct = p && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  const size = /(\d+) MB/.exec(message)?.[1];
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-[12.5px]">
      {p?.phase === "ready" ? (
        <>
          <span className="text-run">Downloaded and ready.</span>
          {onReady && (
            <button className="rounded px-2 h-6 bg-raised hover:bg-base" onClick={onReady}>
              Try again
            </button>
          )}
        </>
      ) : going ? (
        <>
          <Loader2 className="size-3.5 animate-spin text-muted" aria-hidden />
          <span className="tabular-nums text-muted" aria-live="polite">
            {p?.phase === "unpacking" ? "Unpacking…" : `Downloading ${pct}%${p?.total ? ` of ${mb(p.total)}` : ""}`}
          </span>
          <span className="h-1 w-24 rounded-full bg-line overflow-hidden" aria-hidden>
            <span className="block h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
          </span>
          <button className="grid place-items-center size-6 rounded text-muted hover:text-text" onClick={() => cancel(id)} title="Stop the download" aria-label="Stop the download">
            <X className="size-3.5" />
          </button>
        </>
      ) : (
        <>
          <span className="text-muted">{p?.phase === "error" ? `The download failed: ${p.error}` : message}</span>
          <button className="inline-flex items-center gap-1 rounded px-2 h-6 bg-raised hover:bg-base text-text" onClick={() => download(id)}>
            <Download className="size-3.5" />
            {p?.phase === "error" ? "Try again" : `Download${size ? ` (${size} MB)` : ""}`}
          </button>
        </>
      )}
    </span>
  );
}
