import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import App from "./App";
import { CrashGuard } from "./components/Crash";

declare global {
  interface Window {
    /** Set in the companion orb's window before the page loads. */
    __AGENTRS_COMPANION__?: boolean;
  }
}

// The companion window shows only the orb, on nothing.
if (window.__AGENTRS_COMPANION__) document.documentElement.classList.add("companion");
const Orb = lazy(() => import("./components/Orb").then((m) => ({ default: m.Orb })));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {window.__AGENTRS_COMPANION__ ? (
      <Suspense fallback={null}>
        <Orb />
      </Suspense>
    ) : (
      <CrashGuard>
        <App />
      </CrashGuard>
    )}
  </React.StrictMode>,
);
