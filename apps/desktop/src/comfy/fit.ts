import type { FileLook } from "../api.ts";

export interface FileGroup {
  label: string;
  names: string[];
  broken?: boolean;
}
/** Model files under what each was made for. With a `family`, the ones that
 *  fit it come first, then the ones that might. */
export function groupFiles(names: string[], looks: Record<string, FileLook>, family: string | null): FileGroup[] {
  const by = new Map<string, string[]>();
  const add = (label: string, n: string) => by.set(label, [...(by.get(label) ?? []), n]);
  const broken: string[] = [];
  for (const n of names) {
    const l = looks[n];
    if (l?.broken) broken.push(n);
    else add(l?.family ?? "", n);
  }
  const rank = (f: string) => (f === family ? 0 : f === "" ? (family ? 1 : 3) : 2);
  const out: FileGroup[] = [...by]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([f, list]) => ({ label: f === "" ? "Can't tell what it's for" : !family ? f : f === family ? `Fits this ${f} model` : `For ${f}, not this model`, names: list }));
  if (broken.length) out.push({ label: "Damaged or half downloaded", names: broken, broken: true });
  return out;
}

/** How long a run had the graphics card, short enough for beside a name. */
export function tookWords(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min`;
}

// comfy_kitchen's fast kernels need CUDA 13, and loading models piece by
// piece needs PyTorch 2.8 (read in ComfyUI 0.50.0).
/** What an older PyTorch or CUDA costs this ComfyUI, or null when it's new
    enough. Timed on one 16 GB card, 2.7 with CUDA 11.8 against 2.14 with 13.0:
    SDXL 16.6 s and 16.4 s, FLUX 74.9 s and 69.7 s. */
export function slowCard(pytorch: string): string | null {
  const m = /^(\d+)\.(\d+)[^+]*(?:\+cu(\d+)(\d))?/.exec(pytorch);
  if (!m || !pytorch.includes("+cu")) return null;
  const [major, minor, cuda] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (cuda >= 13 && (major > 2 || minor >= 8)) return null;
  return `This ComfyUI runs on PyTorch ${m[1]}.${m[2]} with CUDA ${m[3]}.${m[4]}, so some of its newer code stays off. SDXL and FLUX pictures are only a little slower for it. A new copy of ComfyUI portable comes with newer ones, and can share your models.`;
}

/** One line in place of a list of missing nodes, when this ComfyUI is older
 *  than the version that brought them. */
export function tooOld(problems: string[], version: string, needs: string, what: string): string | null {
  const n = (v: string) => v.split(".").reduce((a, x) => a * 1000 + (parseInt(x) || 0), 0);
  if (!/^\d+\.\d+\.\d+/.test(version) || n(version) >= n(needs) || !problems.some((p) => p.includes("doesn't have the node"))) return null;
  return `${what} need ComfyUI ${needs} or newer, and this one is ${version}. Update it, or run a newer copy beside it.`;
}
