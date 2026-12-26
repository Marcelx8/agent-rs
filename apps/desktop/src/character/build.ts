// Puts a character together: skin, face, hair and clothes on one skeleton,
// drawn either like a cartoon or in plain colours for other programs.
import * as THREE from "three";
import { buildScene } from "../scene/build.ts";
import type { Character } from "./character.ts";
import { colourFor, Shaper, type Picture, type Shape, type Solid } from "./shape.ts";
import { inkOf, plain, toon } from "./toon.ts";

export interface Built { root: THREE.Group; clips: THREE.AnimationClip[]; bones: THREE.Bone[] }

function geometryOf(s: Solid, soft: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(s.p, 3));
  g.setAttribute("normal", new THREE.BufferAttribute((soft && s.soft) || s.n, 3));
  if (s.u) g.setAttribute("uv", new THREE.BufferAttribute(s.u, 2));
  if (s.c) g.setAttribute("color", new THREE.BufferAttribute(s.c, 3));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(s.b, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(s.w, 4));
  g.setIndex(new THREE.BufferAttribute(s.p.length > 65535 * 3 ? s.i : new Uint16Array(s.i), 1));
  return g;
}
function pictureOf(s: Picture, name: string): THREE.DataTexture {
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

export interface How { look?: "toon" | "plain"; lines?: boolean }
/** Everything in one go, where nobody waits for it: a test, a file to export. */
export const buildCharacter = (c: Character, how: How = {}): Built => assemble(c, new Shaper().make(c), how);

/** `look`: "toon" as it's meant to look, "plain" for a file other programs open. `lines`: draw the ink outline. */
export function assemble(c: Character, shape: Shape, { look = "toon", lines = look === "toon" }: How = {}): Built {
  const root = new THREE.Group();
  root.name = c.name;
  const bones = shape.joints.map((j) => {
    const b = new THREE.Bone();
    b.name = j.name;
    const p = j.on < 0 ? [0, 0, 0] : shape.joints[j.on].at;
    b.position.set(j.at[0] - p[0], j.at[1] - p[1], j.at[2] - p[2]);
    return b;
  });
  const maps = Object.fromEntries(Object.entries(shape.pictures).map(([k, p]) => [k, pictureOf(p, k)]));
  shape.joints.forEach((j, i) => (j.on < 0 ? root : bones[j.on]).add(bones[i]));
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const used = new Map<string, number>();
  let eyes: THREE.SkinnedMesh | null = null;
  for (const d of shape.drawn) {
    const n = (used.get(d.name) ?? 0) + 1;
    used.set(d.name, n);
    const name = n > 1 ? `${d.name} ${n}` : d.name;
    const g = geometryOf(d.solid, look === "toon");
    const color = colourFor(c, d.color);
    const map = d.map && maps[d.map];
    const painted = !!d.solid.c;
    if (d.solid.morph) {
      const m = new THREE.BufferAttribute(d.solid.morph, 3);
      m.name = "blink";
      g.morphAttributes.position = [m];
      g.morphTargetsRelative = true;
    }
    const m = new THREE.SkinnedMesh(g, look === "toon" ? toon(d.kind, color, map, painted, c.light.fill) : plain(d.kind, color, map, painted, name));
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
    if (lines && d.line) {
      const o = new THREE.SkinnedMesh(g, inkOf(d.kind, d.map === "face" ? colourFor(c, "skin") : color, painted));
      o.name = `${name} line`;
      o.bind(skeleton, new THREE.Matrix4());
      o.frustumCulled = false;
      root.add(o);
    }
  }
  if (c.extras.length) extras(c, shape, root, bones, look, lines);

  const clips = shape.moves.map((b) => {
    const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack(`${bones[0].uuid}.position`, b.times, b.hips)];
    for (const [i, v] of b.turns) tracks.push(new THREE.QuaternionKeyframeTrack(`${bones[i].uuid}.quaternion`, b.times, v));
    if (eyes && b.blink.times.length > 1) tracks.push(new THREE.NumberKeyframeTrack(`${eyes.uuid}.morphTargetInfluences`, b.blink.times, b.blink.shut));
    return new THREE.AnimationClip(b.name, b.long, tracks);
  });
  return { root, clips, bones };
}

/** Parts of a scene file that sit on a bone: glasses, a sword, a hat. On the head they count from the chin. */
function extras(c: Character, shape: Shape, root: THREE.Group, bones: THREE.Bone[], look: "toon" | "plain", lines: boolean) {
  const mine = new Set(c.extras.map((p) => p.name));
  const made = buildScene({ name: "", colors: c.colors, ground: null, light: c.light, parts: c.extras.map((p) => (mine.has(p.on ?? "") ? p : { ...p, on: undefined })), moves: [] });
  const by = new Map(shape.joints.map((j, i) => [j.name, i]));
  for (const p of c.extras) {
    if (mine.has(p.on ?? "")) continue;
    const which = by.get(p.on ?? "head") ?? 0;
    const bone = bones[which];
    const from = shape.joints[which].name === "head" ? shape.joints[which].at.map((x, k) => shape.chin[k] - x) : [0, 0, 0];
    for (const node of [...made.root.children].filter((o) => o.name === p.name || (o.name.startsWith(`${p.name} `) && !mine.has(o.name)))) {
      node.position.x += from[0];
      node.position.y += from[1];
      node.position.z += from[2];
      bone.add(node);
    }
  }
  if (look !== "toon") return;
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
