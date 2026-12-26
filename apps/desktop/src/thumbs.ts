// Small stills of what sessions made, for the Files tab. One is made only when
// its tile is on screen, a few at a time, and kept on disk until the file
// changes. A picture, a video, a model, a scene and a beat each show the real
// thing; a sound shows its waveform; a page shows how it looked the last time you opened it.

import { api } from "./api";
import { idOf, type Found } from "./files";
import { extOf, type Kind } from "./studio";

export const SIDE = 400;
const KEEP = 2500;
/** Past this a still costs more than it's worth: the tile shows its kind. */
const MOST: Partial<Record<Kind, number>> = { image: 80e6, video: 2e9, model: 60e6, scene: 2e6, character: 2e6, beat: 1e6, audio: 40e6 };
export const hasStill = (c: Found) => !c.gone && (c.kind === "page" || c.size <= (MOST[c.kind] ?? 0));

const markOf = (c: Found) => `1 ${c.modified} ${c.size}`;
type Row = { id: string; mark: string; type: string; bytes: ArrayBuffer; used: number };

let opening: Promise<IDBDatabase | null> | null = null;
const db = () =>
  (opening ??= new Promise((ok) => {
    const r = indexedDB.open("agentrs-stills", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("stills", { keyPath: "id" }).createIndex("used", "used");
    r.onsuccess = () => ok(r.result);
    r.onerror = r.onblocked = () => ok(null); // Without it they're made again next time.
  }));
const asked = <T>(r: IDBRequest<T>) => new Promise<T | null>((ok) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => ok(null))));

async function kept(c: Found): Promise<Blob | null> {
  const d = await db();
  if (!d) return null;
  const store = d.transaction("stills", "readwrite").objectStore("stills");
  const row = (await asked(store.get(idOf(c)))) as Row | null | undefined;
  // A page is only pictured when it's open, so its last look stands until then.
  if (!row || (row.mark !== markOf(c) && c.kind !== "page")) return null;
  // Not on every look: once a day says enough about what's still used.
  if (Date.now() - row.used > 864e5) store.put({ ...row, used: Date.now() });
  return new Blob([row.bytes], { type: row.type });
}
let puts = 0;
async function keep(c: Found, blob: Blob) {
  const row: Row = { id: idOf(c), mark: markOf(c), type: blob.type, bytes: await blob.arrayBuffer(), used: Date.now() };
  const d = await db();
  if (!d) return;
  d.transaction("stills", "readwrite").objectStore("stills").put(row);
  if (puts++ % 100) return;
  const store = d.transaction("stills", "readwrite").objectStore("stills");
  let over = ((await asked(store.count())) ?? 0) - KEEP;
  if (over <= 0) return;
  const walk = store.index("used").openCursor();
  walk.onsuccess = () => {
    if (!walk.result || over-- <= 0) return;
    walk.result.delete();
    walk.result.continue();
  };
}

// ---- Making one ----

function canvasFor(w: number, h: number) {
  const by = Math.min(1, SIDE / Math.max(w, h, 1));
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, Math.round(w * by)), Math.max(1, Math.round(h * by))];
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  return [c, g] as const;
}
const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/webp", 0.86));
const within = <T>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("too slow")), ms))]);

async function ofPicture(url: string) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  const [w, h] = [img.naturalWidth || SIDE, img.naturalHeight || SIDE];
  const [c, g] = canvasFor(w, h);
  g.drawImage(img, 0, 0, c.width, c.height);
  img.src = "";
  return toBlob(c);
}

async function ofVideo(url: string) {
  const v = document.createElement("video");
  Object.assign(v, { crossOrigin: "anonymous", muted: true, preload: "auto", src: url });
  try {
    const on = (e: string) => new Promise<void>((ok, no) => (v.addEventListener(e, () => ok(), { once: true }), v.addEventListener("error", () => no(new Error("no video")), { once: true })));
    await on("loadeddata");
    // The first frame is often black.
    const seeked = on("seeked");
    v.currentTime = Math.min(2, (v.duration || 0) * 0.15);
    await seeked;
    const [c, g] = canvasFor(v.videoWidth, v.videoHeight);
    g.drawImage(v, 0, 0, c.width, c.height);
    return await toBlob(c);
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}

const text = async (url: string) => (await fetch(url)).text();

async function ofBeat(url: string) {
  const { readBeat, stepsOf } = await import("./beat/beat");
  const { beat } = readBeat(await text(url));
  if (!beat) return null;
  const part = beat.parts.reduce((a, b) => (Object.values(b.lines).flat().length > Object.values(a.lines).flat().length ? b : a));
  const [c, g] = canvasFor(SIDE, SIDE * 0.75);
  const steps = Math.min(32, stepsOf(part));
  const rows = beat.tracks.slice(0, 10);
  const [w, h] = [(c.width - 32) / steps, Math.min(30, (c.height - 32) / Math.max(1, rows.length))];
  const top = (c.height - h * rows.length) / 2;
  rows.forEach((t, y) => {
    const hue = 250 - (y / Math.max(1, rows.length - 1)) * 210;
    for (let x = 0; x < steps; x++) {
      const n = part.lines[t.name]?.find((k) => k.at <= x && x < k.at + k.long);
      g.fillStyle = n ? `hsl(${hue} 62% 58% / ${n.at === x ? 1 : 0.55})` : `rgb(128 132 144 / ${x % 8 < 4 ? 0.2 : 0.12})`;
      g.beginPath();
      g.roundRect(16 + x * w + 0.75, top + y * h + 1.5, w - 1.5, h - 3, 2.5);
      g.fill();
    }
  });
  return toBlob(c);
}

/** The whole sound, quiet and loud, as bars from left to right. */
async function ofSound(c: Found, url: string) {
  // Unpacked, a long mp3 takes over ten times its size in memory.
  if (c.size > 8e6 && !["wav", "flac"].includes(extOf(c.path))) return null;
  // Eight thousand samples a second show the shape as well as 48 thousand do.
  const heard = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await (await fetch(url)).arrayBuffer());
  const [pic, g] = canvasFor(SIDE, SIDE * 0.75);
  const samples = heard.getChannelData(0);
  const bars = 40;
  const loud = Array.from({ length: bars }, (_, i) => {
    const part = samples.subarray(Math.floor((i * samples.length) / bars), Math.floor(((i + 1) * samples.length) / bars));
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / Math.max(1, part.length));
  });
  const most = Math.max(...loud, 0.001);
  const w = (pic.width - 32) / bars;
  g.fillStyle = "hsl(250 62% 58%)";
  loud.forEach((v, i) => {
    const h = Math.max(4, (v / most) * (pic.height - 48));
    g.beginPath();
    g.roundRect(16 + i * w + w * 0.18, (pic.height - h) / 2, w * 0.64, h, w * 0.32);
    g.fill();
  });
  return toBlob(pic);
}

// One stage for every model and scene in a row, let go a moment after the last.
type Stage = import("./components/studio/stage").Stage;
let shared: { stage: Stage; host: HTMLElement; lit: boolean } | null = null;
let letGo = 0;
function drop() {
  shared?.stage.dispose();
  shared?.host.remove();
  shared = null;
}
async function ofShape(c: Found, url: string) {
  clearTimeout(letGo);
  const { Stage } = await import("./components/studio/stage");
  const lit = c.kind === "scene" || c.kind === "character";
  // A scene's own light stays on the stage, so a model gets a fresh one.
  if (shared && shared.lit !== lit) drop();
  if (!shared) {
    const host = document.createElement("div");
    const size = SIDE / Math.min(2, devicePixelRatio);
    host.style.cssText = `position:fixed;left:-9999px;top:0;width:${size}px;height:${size}px;visibility:hidden`;
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
    shared = { host, lit, stage: new Stage(host, { wire: false, grid: false, spin: false, light: 1 }, { line: "#888888", accent: "#888888" }) };
  }
  const { stage } = shared;
  try {
    if (c.kind === "character") {
      const [{ readCharacter }, { assemble }, { Shapes }] = await Promise.all([import("./character/character"), import("./character/build"), import("./character/ask")]);
      const { character } = readCharacter(await text(url));
      const shapes = new Shapes();
      const shape = await shapes.ask(character, true).finally(() => shapes.stop());
      const { root, clips } = assemble(character, shape!);
      stage.show(root, clips, null);
      stage.light(character.light);
      stage.play(0);
      stage.seek(0.4);
      stage.pause(true);
    } else if (lit) {
      const [{ readScene }, { buildScene }] = await Promise.all([import("./scene/scene"), import("./scene/build")]);
      const { scene } = readScene(await text(url));
      const { root, clips } = buildScene(scene);
      stage.show(root, clips, null);
      stage.light(scene.light);
    } else {
      await stage.open(url, extOf(c.path));
      stage.seek(0);
      stage.pause(true);
    }
    stage.fit();
    return await stage.picture(null);
  } catch (e) {
    drop();
    throw e;
  } finally {
    letGo = window.setTimeout(drop, 4000);
  }
}

async function make(c: Found): Promise<Blob | null> {
  if (c.kind === "page") return null; // Only from being opened.
  const { url } = await api.studioOpen(c.taskId, c.path);
  try {
    if (c.kind === "image") return await within(20000, ofPicture(url));
    if (c.kind === "video") return await within(15000, ofVideo(url));
    if (c.kind === "beat") return await ofBeat(url);
    if (c.kind === "audio") return await within(20000, ofSound(c, url));
    return await within(30000, ofShape(c, url));
  } finally {
    void api.studioDone(url);
  }
}

// ---- Who's waiting for one ----

const ready = new Map<string, { mark: string; url: string | null }>();
type Job = { c: Found; tell: Set<(url: string | null) => void>; busy: boolean };
const jobs = new Map<string, Job>();
const lane = (k: Kind) => (k === "model" || k === "scene" || k === "character" ? "shape" : "flat");
const ROOM = { flat: 3, shape: 1 };

function remember(c: Found, blob: Blob | null): string | null {
  const id = idOf(c);
  const was = ready.get(id);
  const url = blob && URL.createObjectURL(blob);
  ready.delete(id);
  ready.set(id, { mark: markOf(c), url });
  // What's on screen has been read already, so an old address can go.
  if (was?.url) setTimeout(() => URL.revokeObjectURL(was.url!), 1000);
  if (ready.size > 400) {
    const [old, v] = ready.entries().next().value!;
    if (v.url) URL.revokeObjectURL(v.url);
    ready.delete(old);
  }
  return url;
}

function next() {
  for (const l of ["flat", "shape"] as const) {
    const mine = [...jobs.values()].filter((j) => lane(j.c.kind) === l);
    let room = ROOM[l] - mine.filter((j) => j.busy).length;
    // The last asked for is the one you just scrolled to.
    for (const j of mine.filter((x) => !x.busy).reverse()) if (room-- > 0) void work(j);
  }
}
async function work(j: Job) {
  j.busy = true;
  let blob: Blob | null = null;
  try {
    blob = await kept(j.c);
    if (!blob) {
      blob = await make(j.c);
      if (blob) void keep(j.c, blob).catch(() => {});
    }
  } catch {
    // A file that can't be drawn keeps its icon.
  }
  const url = remember(j.c, blob);
  // Off the list first: whoever waited may ask again at once, and that has to be a new job.
  jobs.delete(idOf(j.c));
  for (const t of [...j.tell]) t(url);
  next();
}

export const readyStill = (c: Found) => {
  const r = ready.get(idOf(c));
  return r && r.mark === markOf(c) ? r.url : undefined;
};
/** Asks for a still. Gives the way to stop waiting, which also takes it off the list if it isn't begun. */
export function wantStill(c: Found, tell: (url: string | null) => void): () => void {
  const now = readyStill(c);
  if (now !== undefined) return tell(now), () => {};
  const id = idOf(c);
  let j = jobs.get(id);
  if (j?.busy && markOf(j.c) !== markOf(c)) {
    // It changed while the old one was being drawn: ask again after that.
    let stop: () => void = () => void (stop = () => {});
    let over = false;
    j.tell.add(() => void (over || (stop = wantStill(c, tell))));
    return () => ((over = true), stop());
  }
  if (!j || (!j.busy && markOf(j.c) !== markOf(c))) jobs.set(id, (j = { c, tell: j?.tell ?? new Set(), busy: false }));
  j.tell.add(tell);
  next();
  return () => {
    j.tell.delete(tell);
    if (!j.tell.size && !j.busy) jobs.delete(id);
  };
}
/** How something looked when it was open, for the next time it's in a list. */
export async function keepStill(c: Found, picture: Blob) {
  const url = URL.createObjectURL(picture);
  try {
    const small = await ofPicture(url);
    remember(c, small);
    await keep(c, small);
  } finally {
    URL.revokeObjectURL(url);
  }
}
