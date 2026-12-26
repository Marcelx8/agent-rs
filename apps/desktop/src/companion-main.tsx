// The companion window's own entry: only the orb, none of the main app.
// It tells agent-rs that it started, and reports any error, so a release
// build without developer tools still shows why the orb didn't appear
// (companion.log in the app's log folder).

import React, { Component, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import { api } from "./api";
import { Orb } from "./components/Orb";
import { APP } from "./name";

function report(kind: "ready" | "error", text: string) {
  void api.companionReport(kind, text).catch(() => {});
}

window.addEventListener("error", (e) => report("error", `${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener("unhandledrejection", (e) => report("error", String(e.reason)));

/** If the orb itself fails, still show a dot that can be clicked away. */
class Fallback extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(e: unknown) {
    return { error: String(e) };
  }
  componentDidCatch(e: unknown) {
    report("error", e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e));
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <button
        type="button"
        title={`The orb failed: ${this.state.error}. Click to open ${APP}.`}
        onClick={() => void api.companionHide()}
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 size-[68px] rounded-full bg-panel border-2 border-err text-err-ink text-2xl font-semibold"
      >
        !
      </button>
    );
  }
}

try {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <Fallback>
        <Orb />
      </Fallback>
    </React.StrictMode>,
  );
} catch (e) {
  report("error", String(e));
}
