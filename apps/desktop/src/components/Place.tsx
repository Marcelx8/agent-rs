import type { Task } from "../api";
import { folderName, shortPath } from "../format";
import { homeOf } from "../methods";
import { useApp } from "../state";

/** Where a session works, in a few words: its folder, or whose copy it's in. */
export function Place({ task }: { task: Task }) {
  const home = useApp((s) => homeOf(task, s.runs));
  return <span className="truncate">{home === task.cwd ? shortPath(home) : `Own copy of ${folderName(home)}`}</span>;
}
