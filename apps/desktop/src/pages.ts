// The app's own pages, opened by name from a spoken command.

import type { AppPage } from "./api";
import { openMethods } from "./state";

export const PAGE_NAMES: Record<AppPage, string> = {
  methods: "Methods",
  runs: "your method runs",
  learn: "Learn",
};

export function openPage(page: AppPage) {
  if (page === "methods") openMethods();
  else openMethods({ page });
}
