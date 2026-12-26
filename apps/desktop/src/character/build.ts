// Puts a character together: skin, face, hair and clothes on one skeleton,
// drawn either like a cartoon or in plain colours for other programs.
import * as THREE from "three";
import { buildScene } from "../scene/build.ts";
import { frameOf } from "./body.ts";
import { paintOf, type Character } from "./character.ts";
import { bodySkin, dress } from "./clothes.ts";
import { joined, points, unit, type Skin, type V3 } from "./form.ts";
import { buildHair, type Chain } from "./hair.ts";
import { buildHead } from "./head.ts";
import { Mover } from "./moves.ts";
import type { Sheet } from "./paint.ts";
import { inkOf, plain, toon, type Kind } from "./toon.ts";

export interface Built { root: THREE.Group; clips: THREE.AnimationClip[]; bones: THREE.Bone[] }

function geometryOf(s: Skin): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(s.p, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(s.n, 3));
  if (s.u) g.setAttribute("uv", new THREE.Float32BufferAttribute(s.u, 2));
  if (s.c) g.setAttribute("color", new THREE.Float32BufferAttribute(s.c, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(s.b!, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(s.w!, 4));
  g.setIndex(points(s) > 65535 ? new THREE.Uint32BufferAttribute(s.i, 1) : new THREE.Uint16BufferAttribute(s.i, 1));
  return g;
}
function pictureOf(s: Sheet, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(s.data, s.wide, s.tall, THREE.RGBAFormat);
  t.name = name;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** `look`: "toon" as it's meant to look, "plain" for a file other programs open. `lines`: draw the ink outline. */
export function buildCharacter(c: Character, { look = "toon", lines = look === "toon" }: { look?: "toon" | "plain"; lines?: boolean } = {}): Built {
  const f = frameOf(c);
  const own = f.joints.length;
  const chains: Chain[] = [];
  const dressed = dress(f, chains);
  const head = buildHead(f);
  const hair = buildHair(f, head, chains, dressed.outside);
  const body = bodySkin(f, dressed.hides);

  interface Drawn { name: string; skin: Skin; kind: Kind; color: string; map?: THREE.Texture; morph?: number[]; ink?: number }
  const all: Drawn[] = [];
  const add = (d: Drawn) => void (d.skin.i.length && all.push(d));
  const face = pictureOf(head.face, "face");
  add({ name: "Body", skin: body, kind: "skin", color: paintOf(c, "skin") });
  const headSkin = head.ears ? joined([head.head, head.ears]) : head.head;
  if (look === "toon") calm(headSkin, points(head.head), f.chin, f.head);
  add({ name: "Head", skin: headSkin, kind: "skin", color: "#ffffff", map: face });
  add({ name: "Eyes", skin: joined(head.eyes.map((e) => e.skin)), kind: "eyes", color: "#ffffff", map: pictureOf(head.eye, "eye"), morph: head.eyes.flatMap((e) => e.shut), ink: 0 });
  if (hair) {
    add({ name: "Hair", skin: hair.skin, kind: "hair", color: "#ffffff", map: pictureOf(hair.sheet, "hair") });
    if (hair.ties) add({ name: "Hair ties", skin: hair.ties, kind: "cloth", color: paintOf(c, c.colors.tie ? "tie" : "#33303a") });
  }
  for (const p of dressed.pieces) add({ name: p.name, skin: p.skin, kind: "cloth", color: p.color });

  // Soles lift everything off the floor.
  for (const j of f.joints) j.at = [j.at[0], j.at[1] + dressed.lift, j.at[2]];
  for (const ch of chains) ch.points = ch.points.map(([x, y, z]) => [x, y + dressed.lift, z]);
  for (const d of all) for (let v = 1; v < d.skin.p.length; v += 3) d.skin.p[v] += dressed.lift;

  const root = new THREE.Group();
  root.name = c.name;
  const bones = f.joints.map((j) => {
    const b = new THREE.Bone();
    b.name = j.name;
    const p: V3 = j.on < 0 ? [0, 0, 0] : f.joints[j.on].at;
    b.position.set(j.at[0] - p[0], j.at[1] - p[1], j.at[2] - p[2]);
    return b;
  });
  f.joints.forEach((j, i) => (j.on < 0 ? root : bones[j.on]).add(bones[i]));
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const used = new Map<string, number>();
  let eyes: THREE.SkinnedMesh | null = null;
  for (const d of all) {
    const n = (used.get(d.name) ?? 0) + 1;
    used.set(d.name, n);
    const name = n > 1 ? `${d.name} ${n}` : d.name;
    const g = geometryOf(d.skin);
    if (d.morph) {
      const m = new THREE.Float32BufferAttribute(d.morph, 3);
      m.name = "blink";
      g.morphAttributes.position = [m];
      g.morphTargetsRelative = true;
    }
    const m = new THREE.SkinnedMesh(g, look === "toon" ? toon(d.kind, d.color, d.map, !!d.skin.c, c.light.fill) : plain(d.kind, d.color, d.map, !!d.skin.c, name));
    m.name = name;
    m.bind(skeleton, new THREE.Matrix4());
    m.frustumCulled = false;
    m.castShadow = d.kind !== "eyes";
    m.receiveShadow = true;
    if (d.kind === "eyes") {
      m.renderOrder = 2;
      eyes = m;
    }
    root.add(m);
    if (lines && d.ink !== 0 && !/ (lining|inside)$/.test(d.name)) {
      const o = new THREE.SkinnedMesh(g, inkOf(d.kind, d.kind === "hair" ? "#ffffff" : d.map ? paintOf(c, "skin") : d.color, !!d.skin.c));
      o.name = `${name} line`;
      o.bind(skeleton, new THREE.Matrix4());
      o.frustumCulled = false;
      root.add(o);
    }
  }
  if (c.extras.length) extras(c, f.head, root, bones, new Map(f.joints.map((j, i) => [j.name, i])), look, lines);

  const clips = new Mover(f, chains, own).bakeAll().map((b) => {
    const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack(`${bones[0].uuid}.position`, b.times, b.hips)];
    for (const [i, v] of b.turns) tracks.push(new THREE.QuaternionKeyframeTrack(`${bones[i].uuid}.quaternion`, b.times, v));
    if (eyes && b.blink.times.length > 1) tracks.push(new THREE.NumberKeyframeTrack(`${eyes.uuid}.morphTargetInfluences`, b.blink.times, b.blink.shut));
    return new THREE.AnimationClip(b.name, b.long, tracks);
  });
  return { root, clips, bones };
}

/** A drawn face has one soft shape for its shadow, not a shadow for every bump. */
function calm(s: Skin, count: number, chin: V3, H: number) {
  for (let v = 0; v < count; v++) {
    const [x, y, z] = [(s.p[v * 3] - chin[0]) / H, (s.p[v * 3 + 1] - chin[1]) / H, (s.p[v * 3 + 2] - chin[2]) / H];
    const front = Math.min(1, Math.max(0, (z + 0.05) / 0.2)) * (y > 0.02 ? 1 : Math.max(0, y / 0.02));
    const ball = unit([x / 0.34 ** 2, (y - 0.42) / 0.62 ** 2, (z + 0.05) / 0.4 ** 2]);
    const n = unit([0, 1, 2].map((k) => s.n[v * 3 + k] * (1 - 0.85 * front) + ball[k] * 0.85 * front) as V3);
    (s.n[v * 3] = n[0], s.n[v * 3 + 1] = n[1], s.n[v * 3 + 2] = n[2]);
  }
}

/** Parts of a scene file that sit on a bone: glasses, a sword, a hat. On the head they count from the chin. */
function extras(c: Character, H: number, root: THREE.Group, bones: THREE.Bone[], by: Map<string, number>, look: "toon" | "plain", lines: boolean) {
  const mine = new Set(c.extras.map((p) => p.name));
  const made = buildScene({ name: "", colors: c.colors, ground: null, light: c.light, parts: c.extras.map((p) => (mine.has(p.on ?? "") ? p : { ...p, on: undefined })), moves: [] });
  root.updateMatrixWorld(true);
  for (const p of c.extras) {
    if (mine.has(p.on ?? "")) continue;
    const bone = bones[by.get(p.on ?? "head") ?? 0];
    for (const node of [...made.root.children].filter((o) => o.name === p.name || (o.name.startsWith(`${p.name} `) && !mine.has(o.name)))) bone.add(node);
  }
  if (look !== "toon") return;
  void H;
  const seen: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh) seen.push(m);
  });
  for (const m of seen) {
    const was = m.material as THREE.MeshPhysicalMaterial;
    if (was.transparent || was.emissiveIntensity > 1) continue;
    const color = `#${was.color.getHexString()}`;
    m.material = toon(was.metalness > 0.5 ? "metal" : "cloth", color, undefined, was.vertexColors, c.light.fill);
    if (lines) {
      const o = new THREE.Mesh(m.geometry, inkOf("cloth", color, was.vertexColors));
      o.name = `${m.name} line`;
      m.add(o);
    }
  }
}
