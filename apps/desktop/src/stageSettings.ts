import type { Effort, Stage, StageOff } from "./api";
import { levelLabel } from "./format";

export const EFFORTS: { value: Effort; label: string }[] = [
  { value: "low", label: "Low, quick and cheap" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max, slow and thorough" },
];

export const OFF: { value: StageOff; label: string; off: string }[] = [
  { value: "commands", label: "Run commands", off: "no commands" },
  { value: "web", label: "Use the web", off: "no web" },
  { value: "helpers", label: "Start helpers of its own", off: "no helpers" },
];

const filled = (list: string[] | undefined) => (list ?? []).filter((x) => x.trim());

/** What a stage was given of its own, in a few words. */
export function ownSettings(s: Stage): string[] {
  const skills = filled(s.skills);
  const allow = filled(s.allow);
  return [
    s.model ? `model ${s.model}` : "",
    s.effort ? `${EFFORTS.find((e) => e.value === s.effort)?.label.split(",")[0].toLowerCase()} effort` : "",
    s.level ? levelLabel(s.level).toLowerCase() : "",
    ...OFF.filter((o) => s.off?.includes(o.value)).map((o) => o.off),
    skills.length ? `uses ${skills.join(", ")}` : "",
    allow.length ? `may run ${allow.join(", ")}` : "",
  ].filter(Boolean);
}
