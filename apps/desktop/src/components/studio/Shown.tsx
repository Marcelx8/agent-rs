import { Columns3, Globe } from "lucide-react";
import { openShown, openStudio } from "../../state";
import { comparable, folderOf, kindOf, KIND_NAMES, nameOf, shownAt, type Shown } from "../../studio";
import { Button } from "../ui";
import { KindIcon } from "./parts";

/** What a reply made, one press away: each opens in the Studio. */
export function ShownCards({ taskId, lines }: { taskId: string; lines: string[] }) {
  const all = lines.map(shownAt).filter((x): x is Shown => !!x);
  const files = all.flatMap((x) => ("path" in x && comparable(x.path) ? [{ taskId, path: x.path, name: nameOf(x.path) }] : []));
  if (!all.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-stretch gap-1.5">
      {all.map((x) => {
        const site = "site" in x;
        const at = site ? x.site : x.path;
        const kind = site ? "page" : kindOf(x.path);
        return (
          <button
            key={at}
            type="button"
            title={at}
            onClick={() => openShown(taskId, x)}
            className="flex items-center gap-2.5 max-w-[320px] rounded-lg border border-line bg-panel pl-2.5 pr-3.5 py-1.5 text-left hover:border-[var(--sc)] focus-visible:border-[var(--sc)]"
          >
            {site ? <Globe className="size-4 text-muted shrink-0" /> : <KindIcon kind={kind} className="size-4 text-muted shrink-0" />}
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium leading-tight">{site ? at.replace(/^https?:\/\/|\/$/g, "") : nameOf(x.path)}</span>
              <span className="block truncate text-[12px] text-muted leading-tight mt-0.5">{site ? "Dev server" : [KIND_NAMES[kind][0], folderOf(x.path)].filter(Boolean).join(" in ")}</span>
            </span>
          </button>
        );
      })}
      {files.length > 1 && (
        <Button small tone="quiet" className="self-center" onClick={() => openStudio({ tab: "files", takes: { title: "Side by side", files } }, { taskId, full: true })}>
          <Columns3 />
          Compare
        </Button>
      )}
    </div>
  );
}
