import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import App from "./App";
import { CrashGuard } from "./components/Crash";

// The message box takes dropped pictures. A file dropped anywhere else must not
// make the webview open it in place of the app.
for (const kind of ["dragover", "drop"] as const) {
  window.addEventListener(kind, (e) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CrashGuard>
      <App />
    </CrashGuard>
  </React.StrictMode>,
);
