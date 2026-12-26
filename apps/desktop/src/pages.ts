// The app's own pages, opened by name from a spoken command.

import type { AppPage } from "./api";
import { getState, openMethods, openStudio } from "./state";

export const PAGE_NAMES: Record<AppPage, string> = {
  methods: "Methods",
  skills: "your skills",
  runs: "your method runs",
  learn: "Learn",
  studio: "the Studio",
  creations: "what this session made",
  changes: "the code changes",
  site: "your dev server",
  design: "the design system",
};

const STUDIO: Partial<Record<AppPage, () => void>> = {
  studio: () => openStudio(),
  creations: () => openStudio({ tab: "files", file: null, snippet: null, takes: null }),
  changes: () => openStudio({ tab: "changes" }),
  site: () => openStudio({ tab: "site" }),
  design: () => openStudio({ tab: "design" }),
};

/** False when it needs a session and none is open. */
export function openPage(page: AppPage): boolean {
  const studio = STUDIO[page];
  if (studio) {
    if (!getState().selected) return false;
    studio();
  } else if (page === "methods") openMethods();
  else openMethods({ page: page as "runs" | "learn" | "skills" });
  return true;
}
