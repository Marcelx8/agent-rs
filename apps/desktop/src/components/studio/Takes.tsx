import { ArrowLeft, Check, Maximize2 } from "lucide-react";
import { openFile, openStudio, type StudioFile } from "../../state";
import { kindOf } from "../../studio";
import { Button, IconButton } from "../ui";
import { Bar, useFile, useStudio } from "./parts";

function Take({ file, name, onKeep }: { file: StudioFile; name: string; onKeep: () => void }) {
  const { opened, error } = useFile(file);
  return (
    <section className="flex-1 min-w-[300px] flex flex-col rounded-lg border border-line bg-panel overflow-hidden" aria-label={name}>
      <header className="flex items-center gap-1.5 pl-3 pr-1.5 h-10 border-b border-line">
        <p className="font-medium text-[13px] flex-1 truncate">{name}</p>
        <IconButton label="Open this one by itself" onClick={() => openFile(file)}>
          <Maximize2 />
        </IconButton>
        <Button small onClick={onKeep}>
          <Check />
          Go with this
        </Button>
      </header>
      {error ? (
        <p className="p-3 text-[13px] text-err-ink">{error}</p>
      ) : opened && kindOf(file.path) === "page" ? (
        <iframe key={opened.url} title={name} src={opened.url} sandbox="allow-scripts allow-forms allow-modals" referrerPolicy="no-referrer" className="flex-1 w-full bg-white" />
      ) : opened && kindOf(file.path) === "video" ? (
        <video src={opened.url} controls loop playsInline className="m-auto max-w-full max-h-full min-h-0" />
      ) : (
        opened && <img src={opened.url} alt={name} className="m-auto max-w-full max-h-full min-h-0 object-contain p-3" />
      )}
    </section>
  );
}

/** Versions of one thing side by side, so you choose with your eyes. */
export function TakesView({ title, files }: { title: string; files: StudioFile[] }) {
  const { tell } = useStudio();
  const names = files.map((f) => {
    const own = /takes[\\/]([^\\/]+)/i.exec(f.path)?.[1];
    return own ? `Take ${own.replace(/\.\w+$/, "").toUpperCase()}` : files.some((o) => o !== f && o.name === f.name) ? f.path : f.name;
  });
  return (
    <>
      <Bar>
        <IconButton label="Back to the files" onClick={() => openStudio({ tab: "files", takes: null })}>
          <ArrowLeft />
        </IconButton>
        <p className="font-medium text-[13.5px] truncate">{title}</p>
      </Bar>
      <div className="flex-1 min-h-0 overflow-x-auto bg-base p-3 flex gap-3">
        {files.map((f, i) => (
          <Take key={f.path} file={f} name={names[i]} onKeep={() => tell(`I'd go with ${names[i]} (\`${f.path}\`). What I like about it: `)} />
        ))}
      </div>
    </>
  );
}
