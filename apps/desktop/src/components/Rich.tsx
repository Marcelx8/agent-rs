import { createContext, memo, useContext, useEffect, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, Eye, Maximize2 } from "lucide-react";
import { getState, showPreview } from "../state";
import { parseChart } from "../chartSpec";
import { Chart } from "./Chart";
import { PieceGuard } from "./Crash";

/** Markdown from a session, with diagrams, charts, previews and roomy tables. */
export const Md = memo(function Md({ text }: { text: string }) {
  return (
    <div className="prose-claude">
      <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
});

/** True for the part of a reply that is still being written. */
export const StillWriting = createContext(false);

/** One block of markdown with no wrapper, for replies split into blocks. */
export const MdPart = memo(function MdPart({ text, writing }: { text: string; writing?: boolean }) {
  return (
    <StillWriting.Provider value={!!writing}>
      <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </Markdown>
    </StillWriting.Provider>
  );
});

function codeOf(children: ReactNode): { lang: string; code: string } {
  const el = (Array.isArray(children) ? children[0] : children) as any;
  const cls: string = el?.props?.className ?? "";
  const lang = /language-([\w-]+)/.exec(cls)?.[1]?.toLowerCase() ?? "";
  const raw = el?.props?.children;
  const code = Array.isArray(raw) ? raw.join("") : String(raw ?? "");
  return { lang, code: code.replace(/\n$/, "") };
}

const COMPONENTS: Components = {
  pre({ children }) {
    const { lang, code } = codeOf(children);
    if (lang === "mermaid" || lang === "chart") return (
        <PieceGuard what="this drawing" resetKey={code}>
          <Drawing lang={lang} code={code} />
        </PieceGuard>
      );
    return <CodeBlock lang={lang} code={code} />;
  },
  table({ children }) {
    return (
      <div className="relative group/table my-2">
        <div className="overflow-x-auto">
          <table>{children}</table>
        </div>
        <ExpandButton onClick={(e) => showPreview({ title: "Table", markdown: tableMarkdown(e.currentTarget) })} />
      </div>
    );
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
};

/** A diagram or chart, drawn once its code is complete. While the reply is still
 * writing it, a placeholder of the same height holds its place so nothing jumps. */
function Drawing({ lang, code }: { lang: string; code: string }) {
  const writing = useContext(StillWriting);
  if (writing)
    return (
      <div className="my-2 h-48 w-full rounded-xl border border-line bg-panel/60 grid place-items-center text-[12.5px] text-muted animate-pulse">
        {lang === "mermaid" ? "Drawing the diagram…" : "Drawing the chart…"}
      </div>
    );
  if (lang === "mermaid") return <Wide title="Diagram" expand={() => showPreview({ title: "Diagram", mermaid: code })}><Diagram code={code} /></Wide>;
  return <ChartBlock code={code} />;
}

/** The table's own markdown is gone by now; rebuild it from the cells. */
function tableMarkdown(btn: HTMLElement): string {
  const table = btn.parentElement?.querySelector("table");
  if (!table) return "";
  const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => (c.textContent ?? "").replace(/\|/g, "\\|").trim()));
  if (!rows.length) return "";
  const head = `| ${rows[0].join(" | ")} |\n| ${rows[0].map(() => "---").join(" | ")} |`;
  return [head, ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

function ExpandButton({ onClick }: { onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open larger"
      aria-label="Open larger"
      className="absolute top-1.5 right-1.5 grid place-items-center size-7 rounded-md bg-panel/90 border border-line text-muted hover:text-text opacity-0 group-hover/table:opacity-100 focus:opacity-100 transition-opacity [&_svg]:size-3.5"
    >
      <Maximize2 />
    </button>
  );
}

function Wide({ title, expand, children }: { title: string; expand: () => void; children: ReactNode }) {
  return (
    <div className="relative group/table my-2 rounded-[10px] border border-line bg-base px-3 py-3" aria-label={title}>
      {children}
      <ExpandButton onClick={expand} />
    </div>
  );
}

function ChartBlock({ code }: { code: string }) {
  const spec = parseChart(code);
  if (typeof spec === "string")
    return (
      <>
        <p className="text-[12.5px] text-err">{spec}</p>
        <CodeBlock lang="json" code={code} />
      </>
    );
  return (
    <Wide title={spec.title ?? "Chart"} expand={() => showPreview({ title: spec.title ?? "Chart", chart: code })}>
      <Chart spec={spec} />
    </Wide>
  );
}

const PREVIEW_LANGS = new Set(["html", "svg", "xml"]);

export function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const previewable = PREVIEW_LANGS.has(lang) && /<(html|body|div|svg|section|main|!doctype)/i.test(code);
  return (
    <div className="relative group/code">
      <pre>
        <code className={lang ? `language-${lang}` : undefined}>{code}</code>
      </pre>
      <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 group-hover/code:opacity-100 focus-within:opacity-100 transition-opacity">
        <button
          type="button"
          aria-label="Copy"
          title="Copy"
          onClick={() => {
            void navigator.clipboard?.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="grid place-items-center size-7 rounded-md bg-panel border border-line text-muted hover:text-text [&_svg]:size-3.5"
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </div>
      {previewable && (
        <button
          type="button"
          onClick={() => showPreview({ title: lang === "svg" ? "SVG preview" : "Mock preview", html: code, taskId: getState().selected ?? undefined })}
          className="mt-[-0.3em] mb-2 inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline [&_svg]:size-3.5"
        >
          <Eye />
          Open the preview
        </button>
      )}
    </div>
  );
}

// ---- Mermaid, loaded the first time a diagram shows up ----

type Mermaid = typeof import("mermaid").default;
let mermaidLoad: Promise<Mermaid> | null = null;
let configuredFor = "";
let seq = 0;
const cache = new Map<string, string>();

function themeVars() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return {
    darkMode: document.documentElement.dataset.theme !== "light",
    background: v("--c-base"),
    primaryColor: v("--c-raised"),
    primaryTextColor: v("--c-text"),
    primaryBorderColor: v("--c-accent"),
    secondaryColor: v("--c-panel"),
    tertiaryColor: v("--c-panel"),
    lineColor: v("--c-muted"),
    textColor: v("--c-text"),
    mainBkg: v("--c-raised"),
    nodeBorder: v("--c-accent"),
    clusterBkg: v("--c-panel"),
    clusterBorder: v("--c-line"),
    noteBkgColor: v("--c-panel"),
    noteTextColor: v("--c-text"),
    edgeLabelBackground: v("--c-panel"),
    fontFamily: "IBM Plex Sans, system-ui, sans-serif",
    fontSize: "14px",
  };
}

/** Light or dark, and which colours: a drawing made for one doesn't fit another. */
function themeNow() {
  const { theme, palette } = document.documentElement.dataset;
  return `${theme ?? "dark"} ${palette ?? ""}`;
}

async function renderMermaid(code: string): Promise<string> {
  const theme = themeNow();
  const key = `${theme}\n${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  mermaidLoad ??= import("mermaid").then((m) => m.default);
  const mermaid = await mermaidLoad;
  if (configuredFor !== theme) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", themeVariables: themeVars() });
    configuredFor = theme;
  }
  const { svg } = await mermaid.render(`mmd-${++seq}`, code);
  if (cache.size > 60) cache.clear();
  cache.set(key, svg);
  return svg;
}

function useTheme() {
  const [theme, setTheme] = useState(themeNow);
  useEffect(() => {
    const o = new MutationObserver(() => setTheme(themeNow()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    return () => o.disconnect();
  }, []);
  return theme;
}

export function Diagram({ code, fit = true }: { code: string; fit?: boolean }) {
  const theme = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    renderMermaid(code)
      .then((s) => live && setSvg(s))
      .catch((e) => live && setError(String(e?.message ?? e).split("\n")[0]));
    return () => {
      live = false;
    };
  }, [code, theme]);
  if (error)
    return (
      <div>
        <p className="text-[12.5px] text-err mb-1">This diagram has a mistake, so here is its source. {error}</p>
        <pre className="!m-0">
          <code>{code}</code>
        </pre>
      </div>
    );
  if (!svg) return <p className="text-[12.5px] text-muted">Drawing the diagram</p>;
  // Mermaid's strict mode strips scripts and event handlers from the SVG.
  return <div className="diagram grid place-items-center overflow-auto" data-fit={fit} dangerouslySetInnerHTML={{ __html: svg }} />;
}
