import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BellRing, Check, History, Network, Play, Square } from "lucide-react";
import { clearFeed, markFeedSeen, selectTask, useApp, type FeedItem, type FeedKind } from "../state";
import { ago } from "../format";
import { scVar } from "../session";
import { IconButton } from "./ui";

const ICON: Record<FeedKind, typeof Check> = {
  started: Play,
  finished: Check,
  needs_you: BellRing,
  error: AlertTriangle,
  ended: Square,
  new: Network,
};

/** Kinds worth a dot on the button: things you'd want to look at. */
const NOTABLE: FeedKind[] = ["finished", "needs_you", "error"];

/** Everything that happened across sessions, newest first, from one button. */
export function ActivityButton() {
  const [open, setOpen] = useState(false);
  const feed = useApp((s) => s.feed);
  const seen = useApp((s) => s.feedSeen);
  const unseen = useMemo(() => feed.filter((f) => f.ts > seen && NOTABLE.includes(f.kind)).length, [feed, seen]);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    markFeedSeen();
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <IconButton
        label={unseen ? `Activity, ${unseen} new` : "Activity across sessions"}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="relative">
          <History />
          {unseen > 0 && <span className="absolute -right-0.5 -top-0.5 size-[7px] rounded-full ring-2 ring-panel bg-accent" />}
        </span>
      </IconButton>
      {open && <ActivityPanel onClose={() => setOpen(false)} />}
    </div>
  );
}

function ActivityPanel({ onClose }: { onClose: () => void }) {
  const feed = useApp((s) => s.feed);
  const tasks = useApp((s) => s.tasks);
  const items = useMemo(() => [...feed].reverse().filter((f) => tasks[f.taskId]), [feed, tasks]);
  return (
    <div
      role="dialog"
      aria-label="Activity"
      className="absolute left-0 top-9 z-40 w-[360px] rounded-xl border border-line bg-panel shadow-[var(--c-shadow)] rise text-[13px]"
    >
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-2">
        <p className="flex-1 font-medium">Activity</p>
        {items.length > 0 && (
          <button type="button" className="text-[12px] text-muted hover:text-text" onClick={clearFeed}>
            Clear
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-3.5 pb-3.5 text-muted">
          When a session starts, finishes, needs you or stops, it shows here, with the time. Click a line to open that session.
        </p>
      ) : (
        <ul className="max-h-[60vh] overflow-y-auto px-1.5 pb-1.5">
          {items.map((f, i) => (
            <Row
              key={`${f.ts}-${f.taskId}-${i}`}
              f={f}
              onOpen={() => {
                void selectTask(f.taskId);
                onClose();
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ f, onOpen }: { f: FeedItem; onOpen: () => void }) {
  const task = useApp((s) => s.tasks[f.taskId]);
  const main = task?.role === "main";
  const Icon = ICON[f.kind];
  const tone = f.kind === "needs_you" ? "text-wait" : f.kind === "error" ? "text-err-ink" : "text-muted";
  return (
    <li style={main ? { ["--sc" as string]: "var(--c-accent)" } : scVar(task)}>
      <button type="button" onClick={onOpen} className="w-full flex items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-raised text-left">
        <span className="swatch w-[3px] self-stretch rounded-full shrink-0" />
        <Icon className={`size-3.5 mt-[3px] shrink-0 ${tone}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate font-medium">{main ? "Main session" : task?.name}</span>
            <span className="ml-auto shrink-0 text-[11.5px] text-muted" title={new Date(f.ts).toLocaleString()}>
              {ago(f.ts)}
            </span>
          </span>
          <span className={`text-[12px] line-clamp-2 ${f.kind === "needs_you" || f.kind === "error" ? tone : "text-muted"}`}>{f.text}</span>
        </span>
      </button>
    </li>
  );
}
