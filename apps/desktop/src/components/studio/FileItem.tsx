import { memo, useEffect, useRef, useState } from "react";
import { FolderMinus, FolderOpen, Library } from "lucide-react";
import { endOf, type Found, type View } from "../../files";
import { isWindows } from "../../platform";
import { extOf, folderOf, isMade, KIND_NAMES, sizeText } from "../../studio";
import { hasStill, readyStill, wantStill } from "../../thumbs";
import { KindIcon, Menu } from "./parts";

/** A long name keeps its end: that's where textures and takes differ. */
function Name({ name, className }: { name: string; className: string }) {
  const cut = name.length > 16 ? endOf(name) : name.length;
  return (
    <span className={`flex min-w-0 font-medium ${className}`}>
      <span className="truncate whitespace-pre">{name.slice(0, cut)}</span>
      {cut < name.length && <span className="shrink-0 whitespace-pre">{name.slice(cut)}</span>}
    </span>
  );
}

/** The still of a file, asked for once its place is on screen. */
export function Still({ c, cover, className }: { c: Found; cover: boolean; className: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(() => readyStill(c) ?? null);
  useEffect(() => {
    if (!hasStill(c)) return setUrl(null);
    const now = readyStill(c);
    if (now !== undefined) return setUrl(now);
    let stop = () => {};
    const eye = new IntersectionObserver(([e]) => (stop(), (stop = e.isIntersecting ? wantStill(c, setUrl) : () => {})), { rootMargin: "240px" });
    eye.observe(box.current!);
    return () => (eye.disconnect(), stop());
  }, [c]);
  return (
    <span ref={box} className={`relative grid place-items-center overflow-hidden bg-base border border-line text-muted shrink-0 ${className}`}>
      {url ? (
        <img src={url} alt="" draggable={false} className={`absolute inset-0 size-full ${cover ? "object-cover object-top" : "object-contain"}`} />
      ) : (
        <KindIcon kind={c.kind} className="size-[38%] max-w-7 max-h-7 min-w-4 min-h-4" />
      )}
    </span>
  );
}

export interface ItemProps {
  c: Found;
  view: View;
  /** "5 min ago". Given, so a row is drawn again when its words change. */
  when: string;
  /** Under a folder's own heading its name isn't said again. */
  grouped: boolean;
  /** The one the Tab key lands on. */
  first: boolean;
  collection: string | null;
  onOpen: (c: Found) => void;
  onPut: (c: Found) => void;
  onTake: (c: Found) => void;
  onShow: (c: Found) => void;
}

export const FileItem = memo(function FileItem({ c, view, when, grouped, first, collection, onOpen, onPut, onTake, onShow }: ItemProps) {
  const thumbs = view === "thumbs";
  const place = c.gone ? "Not there any more" : [c.from, folderOf(c.path)].filter(Boolean).join(", ");
  const facts = [isMade(c.kind) ? KIND_NAMES[c.kind][0] : extOf(c.path).toUpperCase(), c.size ? sizeText(c.size) : ""].filter(Boolean).join(", ");
  const under = grouped || !place ? facts || KIND_NAMES[c.kind][0] : place;
  // A page and a video are as wide as they are; a texture or a drawing is shown whole.
  const cover = c.kind === "page" || c.kind === "video";
  const menu = (
    <span className={`opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 ${thumbs ? "absolute right-1.5 top-1.5 rounded-md bg-panel border border-line" : "shrink-0"}`}>
      <Menu
        label={`More for ${c.name}`}
        items={[
          !!c.taskId && { label: "Put in a collection…", icon: <Library />, run: () => onPut(c) },
          !!collection && { label: `Take out of ${collection}`, icon: <FolderMinus />, run: () => onTake(c) },
          !c.gone && { label: isWindows ? "Show in File Explorer" : "Show in its folder", icon: <FolderOpen />, run: () => onShow(c) },
        ]}
      />
    </span>
  );
  const button = (className: string, children: React.ReactNode) => (
    <button type="button" data-file tabIndex={first ? 0 : -1} disabled={c.gone} title={`${c.path}\n${facts}`} onClick={() => onOpen(c)} className={`text-left min-w-0 disabled:opacity-50 ${className}`}>
      {children}
    </button>
  );
  if (thumbs)
    return (
      <li className="group relative min-w-0">
        {button(
          "block w-full rounded-lg p-1.5 hover:bg-raised",
          <>
            <Still c={c} cover={cover} className="w-full aspect-square rounded-md" />
            <Name name={c.name} className="text-[12px] mt-1.5 px-0.5" />
            <span className="block truncate text-[11.5px] text-muted px-0.5">{under}</span>
          </>,
        )}
        {menu}
      </li>
    );
  const tiles = view === "tiles";
  return (
    <li className={`group flex items-center min-w-0 rounded-lg hover:bg-raised ${tiles ? "border border-line pr-1" : "pr-1.5"}`}>
      {button(
        `flex-1 flex items-center gap-3 rounded-lg ${tiles ? "p-1.5" : "px-2.5 py-1.5"}`,
        <>
          <Still c={c} cover={cover} className={tiles ? "size-14 rounded-md" : "size-9 rounded-md"} />
          <span className="min-w-0 flex-1">
            <Name name={c.name} className="text-[13.5px]" />
            <span className="block truncate text-[12px] text-muted">{under}</span>
            {tiles && <span className="block truncate text-[12px] text-muted">{when}</span>}
          </span>
          {!tiles && <span className="text-[12px] text-muted shrink-0 tabular-nums">{when}</span>}
        </>,
      )}
      {menu}
    </li>
  );
});
