import { useMemo, useState } from "react";
import { BookOpen } from "lucide-react";
import guide from "../../../../docs/GUIDE.md?raw";
import { APP } from "../name";
import { Md } from "./Rich";
import { Dialog } from "./ui";

interface Part {
  title: string;
  body: string;
}

/** Split the guide on its "## " headings so each part gets a page. */
function parts(md: string): { intro: string; parts: Part[] } {
  const chunks = md.split(/^## /m);
  const intro = chunks.shift()!.replace(/^# .*\n/, "").trim();
  return {
    intro,
    parts: chunks.map((c) => {
      const nl = c.indexOf("\n");
      return { title: c.slice(0, nl).trim(), body: c.slice(nl + 1).trim() };
    }),
  };
}

export function GuideDialog({ onClose }: { onClose: () => void }) {
  const doc = useMemo(() => parts(guide.replaceAll("{app}", APP)), []);
  const [at, setAt] = useState(-1);
  const page = at < 0 ? { title: "Start here", body: doc.intro } : doc.parts[at];
  return (
    <Dialog title="Guide" icon={<BookOpen />} onClose={onClose} wide>
      <div className="grid grid-cols-[180px_1fr] gap-5 min-h-[420px]">
        <nav aria-label="Guide sections" className="flex flex-col gap-0.5 text-[13px] border-r border-line pr-3">
          {[{ title: "Start here" }, ...doc.parts].map((p, i) => (
            <button
              key={p.title}
              type="button"
              aria-current={at === i - 1 ? "page" : undefined}
              onClick={() => setAt(i - 1)}
              className="text-left rounded-md px-2 py-1.5 text-muted hover:text-text hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-text aria-[current=page]:font-medium"
            >
              {p.title}
            </button>
          ))}
        </nav>
        <article className="min-w-0">
          <h3 className="text-[17px] font-semibold mb-2">{page.title}</h3>
          <Md text={page.body} />
        </article>
      </div>
    </Dialog>
  );
}
