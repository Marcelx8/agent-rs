import { useCallback, useEffect, useState } from "react";
import { FolderOpen, Play, TriangleAlert } from "lucide-react";
import { api, type ComfyInfo } from "../api";
import { slowCard } from "../comfy/fit";
import { pickComfy } from "../comfy/make";
import { APP } from "../name";
import { changeSettings, flushSettings, useApp } from "../state";
import { Button } from "./ui";

const use = async (comfyFolder: string) => {
  changeSettings({ comfyFolder });
  await flushSettings();
};

/** ComfyUI and where it is, asked again when that changes and while it starts. */
function useComfy() {
  const [info, setInfo] = useState<ComfyInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const folder = useApp((s) => s.settings?.comfyFolder);
  const ask = useCallback(() => api.comfyStatus().then(setInfo, (e) => setError(String(e))), []);
  useEffect(() => void ask(), [ask, folder]);
  const starting = !!info?.home?.started && !info.running;
  useEffect(() => {
    if (!starting) return;
    const t = setInterval(() => void ask(), 2500);
    return () => clearInterval(t);
  }, [starting, ask]);
  const act = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(String(e));
    }
    await ask();
  };
  const choose = () =>
    act(async () => {
      const dir = await pickComfy();
      if (dir) await use(dir);
    });
  return { info, error, starting, act, choose };
}

/** What a workflow's page says while ComfyUI is off, and the button that starts it. */
export function ComfyOff({ error: silent }: { error: string | null }) {
  const { info, error, starting, act, choose } = useComfy();
  const home = info?.home;
  const line = starting
    ? "ComfyUI is starting. That can take a minute or two, longer from a portable drive."
    : home?.problem
      ? home.problem
      : home?.ended
        ? "ComfyUI closed again. If its window went too fast to read, start it with the .bat file in its folder."
        : home?.canStart
          ? "ComfyUI isn't running."
          : (silent ?? "ComfyUI isn't answering.");
  return (
    <div className="flex items-start gap-2 px-3 py-2 text-[12.5px] border-b border-line" role="status">
      <TriangleAlert className="size-4 shrink-0 mt-0.5 text-wait" aria-hidden />
      <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
        <p>{line}</p>
        {error && <p className="text-err-ink">{error}</p>}
        <p className="text-muted">{home || !info ? "Change what you like meanwhile. This page notices when it's up." : `Give its folder once, and ${APP} can start it for you.`}</p>
      </div>
      {info && !starting && (
        <span className="flex flex-wrap justify-end gap-1.5 shrink-0">
          {home?.moved && (
            <Button small tone="primary" title={home.moved} onClick={() => void act(() => use(home.moved!))}>
              Use it on {home.moved.slice(0, 2)}
            </Button>
          )}
          {home?.canStart ? (
            <Button small tone="primary" onClick={() => void act(api.comfyStart)}>
              <Play />
              Start ComfyUI
            </Button>
          ) : (
            <Button small onClick={() => void choose()}>
              <FolderOpen />
              Choose its folder
            </Button>
          )}
        </span>
      )}
    </div>
  );
}

/** The same folder in Settings: what's there, another one, or none. */
export function ComfyFolder(ids: { id: string; "aria-describedby"?: string }) {
  const { info, error, starting, act, choose } = useComfy();
  const folder = useApp((s) => s.settings?.comfyFolder ?? "");
  const n = (k: string) => info?.models[k]?.length ?? 0;
  const home = info?.home;
  const found = !folder || !home ? "" : home.problem ?? (info.running ? `Running, ${n("checkpoints")} checkpoints and ${n("loras")} LoRAs` : `${starting ? "Starting" : home.canStart ? "Found, not running" : "Found, but I can't start this one"}, ${n("checkpoints")} checkpoints and ${n("loras")} LoRAs`);
  return (
    <span className="flex flex-col items-end gap-1.5 max-w-[320px]">
      {folder && (
        <span className="text-[12.5px] text-right [overflow-wrap:anywhere]" title={folder}>
          {folder}
        </span>
      )}
      <span className="flex gap-1.5">
        {home?.moved && (
          <Button small onClick={() => void act(() => use(home.moved!))}>
            Use it on {home.moved.slice(0, 2)}
          </Button>
        )}
        {folder && home?.canStart && !info?.running && !starting && (
          <Button small onClick={() => void act(api.comfyStart)}>
            <Play />
            Start
          </Button>
        )}
        {folder && (
          <Button small tone="quiet" onClick={() => void act(() => use(""))}>
            Clear
          </Button>
        )}
        <Button small {...ids} onClick={() => void choose()}>
          <FolderOpen />
          {folder ? "Change" : "Choose"}
        </Button>
      </span>
      {(error || found) && (
        <span role="status" className={`text-[12px] text-right ${error || home?.problem ? "text-err-ink" : "text-muted"}`}>
          {error ?? found}
        </span>
      )}
      {folder && info?.running && slowCard(info.pytorch) && <span className="text-[12px] text-right text-muted">{slowCard(info.pytorch)}</span>}
    </span>
  );
}
