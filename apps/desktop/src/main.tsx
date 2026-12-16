import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import App from "./App";
import { CrashGuard } from "./components/Crash";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CrashGuard>
      <App />
    </CrashGuard>
  </React.StrictMode>,
);
