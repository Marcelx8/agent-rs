import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, decodeBase64, on } from "./api";

function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { background: v("--c-base"), foreground: v("--c-text"), cursor: v("--c-run"), selectionBackground: v("--c-line") };
}

/**
 * An xterm bound to one pseudo-terminal key. Output arrives as `pty-data`
 * events; keystrokes and size go back to the Rust side. Links open in the
 * system browser, which is how sign-in pages reach you.
 */
export function useXterm(key: string, themeKey: string) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);

  useEffect(() => {
    const t = new Terminal({
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 5000,
      theme: themeColors(),
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.loadAddon(
      new WebLinksAddon((_e, uri) => {
        if (/^https?:\/\//i.test(uri)) openUrl(uri).catch(() => {});
      }),
    );
    t.open(host.current!);
    fit.fit();
    term.current = t;
    const sub = t.onData((d) => api.ptyWrite(key, d).catch(() => {}));
    const subBin = t.onBinary((d) => api.ptyWrite(key, d).catch(() => {}));
    const un = on<{ taskId: string; data: string }>("pty-data", (p) => {
      if (p.taskId === key) t.write(decodeBase64(p.data));
    });
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        api.ptyResize(key, t.cols, t.rows).catch(() => {});
      } catch {
        /* hidden */
      }
    });
    ro.observe(host.current!);
    return () => {
      sub.dispose();
      subBin.dispose();
      un.then((u) => u());
      ro.disconnect();
      t.dispose();
      term.current = null;
    };
  }, [key]);

  useEffect(() => {
    if (term.current) term.current.options.theme = themeColors();
  }, [themeKey]);

  /** Write what the Rust side kept, when re-attaching to a running terminal. */
  const replay = (r: { attached: boolean; replay: string }) => {
    const t = term.current;
    if (!t) return;
    if (r.attached && r.replay) {
      t.reset();
      t.write(decodeBase64(r.replay));
    }
    t.focus();
  };

  return { host, term, replay };
}
