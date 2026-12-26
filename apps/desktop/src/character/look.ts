// Several sides of a character or a scene in one picture. A session that made
// one reads it to see its own work, and you can mark it up and send it.
import * as THREE from "three";
import { buildScene, placeLight } from "../scene/build.ts";
import { colourOf, readScene, type Light } from "../scene/scene.ts";
import { Shapes } from "./ask.ts";
import { assemble } from "./build.ts";
import { paintOf, readCharacter } from "./character.ts";
import type { Shape } from "./shape.ts";

const TALL = 640;
interface Tile { name: string; wide: number; turn: number; up: number; face?: boolean }
const BODY: Tile[] = [
  { name: "front", wide: 260, turn: 0, up: 3 },
  { name: "side", wide: 240, turn: 90, up: 3 },
  { name: "back", wide: 260, turn: 180, up: 3 },
  { name: "face", wide: 460, turn: 18, up: 2, face: true },
];
const THING: Tile[] = [
  { name: "front, turned", wide: 420, turn: 35, up: 22 },
  { name: "side", wide: 390, turn: 90, up: 5 },
  { name: "back, turned", wide: 390, turn: 215, up: 22 },
];

interface What { text: string; /** Leave it out to have it made here. */ shape?: Shape | null }

export async function views({ text, shape }: What): Promise<Blob> {
  let root: THREE.Object3D;
  let clips: THREE.AnimationClip[] = [];
  let light: Light;
  let ground: string | null;
  let problems: string[];
  let face: { at: THREE.Vector3; head: number } | null = null;
  if (/"character"\s*:/.test(text.slice(0, 400)) || shape) {
    const { character: c, problems: p } = readCharacter(text);
    problems = p;
    let s = shape;
    if (!s) {
      const shapes = new Shapes();
      s = await shapes.ask(c).finally(() => shapes.stop());
    }
    if (!s) throw new Error("The character couldn't be made.");
    ({ root, clips } = assemble(c, s));
    face = { at: new THREE.Vector3(s.chin[0], s.chin[1] + s.head * 0.45, s.chin[2]), head: s.head };
    [light, ground] = [c.light, c.ground && paintOf(c, c.ground)];
  } else {
    const { scene: s, problems: p } = readScene(text);
    problems = p;
    if (!s.parts.length) throw new Error("There's nothing in it yet.");
    ({ root } = buildScene(s));
    [light, ground] = [s.light, s.ground && colourOf(s, s.ground)];
  }
  // Standing at ease, not with its arms out.
  const idle = clips.find((c) => c.name === "Idle");
  if (idle) {
    const m = new THREE.AnimationMixer(root);
    m.clipAction(idle).play();
    m.setTime(0.4);
  }
  root.updateMatrixWorld(true);
  const box = (root.userData.box as THREE.Box3 | undefined) ?? new THREE.Box3().setFromObject(root, true);
  const mid = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(1e-6, size.length() / 2);

  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  try {
    r.toneMapping = THREE.NeutralToneMapping;
    r.shadowMap.enabled = true;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#d5dae1");
    const key = new THREE.DirectionalLight();
    placeLight(key, light, mid, radius);
    key.castShadow = true;
    const c = key.shadow.camera;
    const q = radius * 1.5;
    [c.left, c.right, c.top, c.bottom, c.near, c.far] = [-q, q, q, -q, radius, radius * 9];
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.normalBias = radius * 0.012;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(radius * 6, 64), ground ? new THREE.MeshStandardMaterial({ color: ground, roughness: 1 }) : new THREE.ShadowMaterial({ opacity: 0.25 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(mid.x, box.min.y, mid.z);
    floor.receiveShadow = true;
    scene.add(root, key, key.target, new THREE.HemisphereLight(0xffffff, 0x8a8f98, 2.2 * light.fill), floor);

    const tiles = face ? BODY : THING;
    const sheet = document.createElement("canvas");
    const told = problems.slice(0, 8);
    [sheet.width, sheet.height] = [tiles.reduce((n, t) => n + t.wide, 0), TALL + (told.length && told.length * 22 + 44)];
    const g = sheet.getContext("2d")!;
    g.font = "600 15px sans-serif";
    let x = 0;
    for (const t of tiles) {
      r.setSize(t.wide, TALL, false);
      const cam = new THREE.PerspectiveCamera(22, t.wide / TALL, radius / 100, radius * 60);
      const [turn, up] = [THREE.MathUtils.degToRad(t.turn), THREE.MathUtils.degToRad(t.up)];
      const half = Math.tan(THREE.MathUtils.degToRad(11));
      const at = t.face ? face!.at : mid;
      // Far enough for how high it is, and for how wide it is from here. A character's own arms are down.
      const across = face ? size.y * (t.turn === 90 ? 0.18 : 0.2) : Math.hypot(size.x, size.z) / 2;
      const far = t.face ? (face!.head * 0.95) / half : Math.max(((size.y / 2) * 1.12 + (face ? 0 : Math.hypot(size.x, size.z) * 0.25)) / half, (across * 1.1) / (half * cam.aspect));
      cam.position.set(at.x + Math.sin(turn) * Math.cos(up) * far, at.y + Math.sin(up) * far, at.z + Math.cos(turn) * Math.cos(up) * far);
      cam.lookAt(at);
      r.render(scene, cam);
      g.drawImage(r.domElement, x, 0);
      g.fillStyle = "#2b303a";
      g.fillText(t.name, x + 12, 24);
      if (x) g.fillRect(x, 0, 1, TALL);
      x += t.wide;
    }
    // What the file got wrong is on the picture too, where whoever made it looks.
    if (told.length) {
      g.fillStyle = "#ffffff";
      g.fillRect(0, TALL, x, sheet.height - TALL);
      g.fillStyle = "#9b1c1c";
      ["Mistakes in the file:", ...told].forEach((p, i) => g.fillText(p, 12, TALL + 26 + i * 22, x - 24));
    }
    return await new Promise<Blob>((ok, no) => sheet.toBlob((b) => (b ? ok(b) : no(new Error("The picture didn't come out."))), "image/png"));
  } finally {
    root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    r.dispose();
    r.forceContextLoss();
  }
}
