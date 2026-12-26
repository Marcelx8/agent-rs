import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, ExternalLink, Globe, PenLine, RotateCw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type LocalSite, type Task } from "../../api";
import { isWindows } from "../../platform";
import { openStudio, useApp } from "../../state";
import { pictureNote, siteAddress } from "../../studio";
import { Button } from "../ui";
import { Bar, Empty, Gap, Tool, useStudio } from "./parts";
import { shootFrame, widthOf, WidthTools, type WidthKey } from "./Page";

/**
 * A dev server on this computer, beside the chat. It keeps its own address,
 * so it signs in, stores and reloads as in a browser, and it is another
 * origin than the app, so it can't reach the app's commands.
 */
export function SiteTab({ task }: { task: Task }) {
  const { tell, shoot, fail } = useStudio();
  const url = useApp((s) => s.studio.at[task.id]?.site);
  const [sites, setSites] = useState<LocalSite[] | null>(null);
  const plain = url?.replace(/^http:\/\//, "").replace(/\/$/, "") ?? "";
  const [typed, setTyped] = useState(plain);
  const [wrong, setWrong] = useState(false);
  const [width, setWidth] = useState<WidthKey>("full");
  const [turn, setTurn] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const go = (to: string | undefined) => openStudio({ tab: "site", site: to }, { taskId: task.id });
  const port = url ? Number(new URL(url).port) : 0;
  const here = sites?.find((s) => s.port === port);

  useEffect(() => {
    let live = true;
    const look = () => !document.hidden && api.sites(port || undefined).then((s) => live && setSites(s), (e) => live && fail(e));
    void look();
    const timer = setInterval(look, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [port]);
  useEffect(() => setTyped(plain), [plain]);
  // The server stopped and came back: show the page again.
  const up = useRef(true);
  useEffect(() => {
    if (!sites || !port) return;
    if (here && !up.current) setTurn((t) => t + 1);
    up.current = !!here;
  }, [sites, here, port]);

  const enter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!typed.trim()) return go(undefined);
    const to = siteAddress(typed);
    // The app must never show itself in here.
    if (!to || new URL(to).origin === location.origin) return setWrong(true);
    setWrong(false);
    if (to === url) setTurn((t) => t + 1);
    else go(to);
  };

  return (
    <>
      <Bar>
        {url && (
          <Tool label="Back to the list of servers" onClick={() => go(undefined)}>
            <ArrowLeft />
          </Tool>
        )}
        <form onSubmit={enter} className="flex-1 min-w-36 max-w-80">
          <input
            value={typed}
            onChange={(e) => (setTyped(e.target.value), setWrong(false))}
            aria-label="Address on this computer"
            aria-invalid={wrong}
            placeholder="Port or address, such as 5173"
            spellCheck={false}
            className={`h-7 w-full rounded-md border bg-base px-2.5 text-[12.5px] font-mono outline-none focus:border-accent ${wrong ? "border-err" : "border-line"}`}
          />
        </form>
        {url && (
          <>
            <Tool label="Load the page again" onClick={() => setTurn((t) => t + 1)}>
              <RotateCw />
            </Tool>
            <WidthTools value={width} onChange={setWidth} />
            <Gap />
            {isWindows && (
              <Tool label="Picture of the page, to mark up and send" onClick={() => shootFrame(frame.current).then((blob) => shoot({ blob, name: `site-${port}.png`, note: pictureNote(url, width === "full" ? "" : `at ${width} width`) }), fail)}>
                <Camera />
              </Tool>
            )}
            <Tool label="Open in your browser" onClick={() => void openUrl(url).catch(fail)}>
              <ExternalLink />
            </Tool>
            <Button small onClick={() => tell(`On ${url}${width === "full" ? "" : ` at ${width} width`}: `)}>
              <PenLine />
              Note
            </Button>
          </>
        )}
      </Bar>
      {wrong && <p className="px-3 py-2 text-[13px] text-err-ink border-b border-line">Only a web server on this computer can be shown here, by its port or its localhost address.</p>}
      {!url ? (
        <div className="flex-1 min-h-0 overflow-auto p-2">
          {sites?.map((s) => (
            <button key={s.port} type="button" onClick={() => go(s.url)} className="w-full flex items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-raised">
              <span className="grid place-items-center size-8 rounded-md bg-base border border-line text-muted shrink-0">
                <Globe className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[13.5px]">{s.title || "A page with no title"}</span>
                <span className="block text-[12px] text-muted font-mono">localhost:{s.port}</span>
              </span>
            </button>
          ))}
          {sites && !sites.length && (
            <Empty icon={<Globe />} title="No dev server is running">
              <p>Start one, such as npm run dev, and it shows up here by itself.</p>
              <Button onClick={() => tell("Start this project's dev server in the background and tell me its address.")}>Ask to start it</Button>
            </Empty>
          )}
        </div>
      ) : sites && !here ? (
        <Empty icon={<Globe />} title={`Nothing answers on port ${port}`}>
          <p>The page comes back by itself once the server runs again.</p>
          <Button onClick={() => tell(`The dev server on port ${port} has stopped. Find out why and start it again.`)}>Ask to start it</Button>
        </Empty>
      ) : here?.refuses ? (
        <Empty icon={<Globe />} title="This page doesn't want to be shown inside another">
          <p>Its server says so itself. It opens as usual in your browser.</p>
          <Button onClick={() => void openUrl(url).catch(fail)}>
            <ExternalLink />
            Open in your browser
          </Button>
        </Empty>
      ) : (
        <div className={`flex-1 min-h-0 flex flex-col items-center bg-base ${width === "full" ? "" : "p-3"}`}>
          <iframe
            ref={frame}
            key={`${url} ${turn}`}
            title={here?.title || url}
            src={url}
            sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
            className={`flex-1 w-full bg-white ${width === "full" ? "" : "rounded-lg border border-line"}`}
            style={{ maxWidth: widthOf(width) }}
          />
        </div>
      )}
    </>
  );
}
