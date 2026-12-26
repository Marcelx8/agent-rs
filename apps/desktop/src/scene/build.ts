// Turns a scene file into things three.js can draw. The same tree is what the
// .glb export writes, so a part keeps its name in Blender.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { melt, type Lump } from "./clay.ts";
import { colourOf, madeNames, type Finish, type Form, type Light, type PartOf3D, type Scene, type Three } from "./scene.ts";

const rad = Math.PI / 180;
const turned = (t: Three) => new THREE.Quaternion().setFromEuler(new THREE.Euler(t[0] * rad, t[1] * rad, t[2] * rad));

const FINISH: Record<Finish, THREE.MeshPhysicalMaterialParameters> = {
  matte: { roughness: 0.95 },
  satin: { roughness: 0.55 },
  glossy: { roughness: 0.12, clearcoat: 0.7, clearcoatRoughness: 0.08 },
  metal: { roughness: 0.28, metalness: 1 },
  glass: { roughness: 0.04, transparent: true, opacity: 0.35 },
  glow: { roughness: 0.6 },
  cloth: { roughness: 1, sheen: 0.8, sheenRoughness: 0.5 },
};

/** The outline of one form, standing at zero. */
function geometryOf(f: Form): THREE.BufferGeometry {
  const [w, h, d] = f.size;
  const pts = f.points ?? [];
  switch (f.shape) {
    case "ball":
      return new THREE.SphereGeometry(0.5, 40, 28).scale(w, h, d);
    case "box": {
      const r = Math.min(f.round ?? Math.min(w, h, d) * 0.08, Math.min(w, h, d) * 0.499);
      return r > 0 ? new RoundedBoxGeometry(w, h, d, 4, r) : new THREE.BoxGeometry(w, h, d);
    }
    case "can":
      return new THREE.CylinderGeometry(0.5 * (f.top ?? 1), 0.5, 1, 48).scale(w, h, d);
    case "cone":
      return new THREE.ConeGeometry(0.5, 1, 48).scale(w, h, d);
    case "pill": {
      const r = w / 2;
      const top = r * (f.top ?? 1);
      const long = Math.max(0, h - r - top);
      const line: THREE.Vector2[] = [];
      for (let i = 0; i <= 12; i++) line.push(new THREE.Vector2(Math.sin((i / 12) * (Math.PI / 2)) * r, -h / 2 + r - Math.cos((i / 12) * (Math.PI / 2)) * r));
      for (let i = 0; i <= 12; i++) line.push(new THREE.Vector2(Math.cos((i / 12) * (Math.PI / 2)) * top, -h / 2 + r + long + Math.sin((i / 12) * (Math.PI / 2)) * top));
      return new THREE.LatheGeometry(line.map((p) => p.setX(Math.max(0, p.x))), 32).scale(1, 1, d / w);
    }
    case "ring":
      return new THREE.TorusGeometry(0.5, Math.min(0.49, (f.round ?? 0.12) / 2 / Math.max(w, h)), 20, 64).scale(w, h, Math.max(w, h));
    case "tube": {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2] ?? 0)));
      const r = (f.round ?? 0.05) / 2;
      const steps = Math.min(400, pts.length * 12);
      const g = new THREE.TubeGeometry(curve, steps, r, 14);
      const top = f.top ?? 1;
      if (top !== 1) {
        const at = g.attributes.position;
        for (let i = 0; i <= steps; i++) {
          const c = curve.getPointAt(i / steps);
          const by = 1 + (top - 1) * (i / steps);
          for (let j = 0; j <= 14; j++) {
            const k = i * 15 + j;
            at.setXYZ(k, c.x + (at.getX(k) - c.x) * by, c.y + (at.getY(k) - c.y) * by, c.z + (at.getZ(k) - c.z) * by);
          }
        }
      }
      return g.scale(w, h, d);
    }
    case "spin":
      return new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(0, p[0]), p[1])), 48).scale(w, h, d);
    case "flat": {
      const depth = f.round ?? 0.05;
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1]))), { depth, bevelEnabled: true, bevelThickness: depth * 0.18, bevelSize: depth * 0.18, bevelSegments: 3 });
      return g.translate(0, 0, -depth / 2).scale(w, h, d);
    }
  }
}

/** Rounds the ends of a tube, which would otherwise be open. */
function capsOf(f: Form): THREE.BufferGeometry[] {
  if (f.shape !== "tube" || !f.points) return [];
  const r = (f.round ?? 0.05) / 2;
  const ends = [f.points[0], f.points[f.points.length - 1]];
  return ends.map((p, i) => new THREE.SphereGeometry(r * (i ? Math.max(0.02, f.top ?? 1) : 1), 14, 10).translate(p[0], p[1], p[2] ?? 0).scale(...f.size));
}

function clayOf(p: PartOf3D, s: Scene): THREE.BufferGeometry {
  const box = new THREE.Box3();
  const lumps = p.of!.map((f): Lump => {
    const half = f.size.map((n) => n / 2) as Three;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...f.at), turned(f.turn), new THREE.Vector3(1, 1, 1));
    if (!f.cut) box.union(new THREE.Box3(new THREE.Vector3(...half).negate(), new THREE.Vector3(...half)).applyMatrix4(m));
    const c = new THREE.Color(colourOf(s, f.color));
    return { shape: f.shape, half, round: Math.min(f.round ?? Math.min(...half) * 0.15, Math.min(...half)), top: f.top ?? 1, cut: !!f.cut, into: m.invert().elements, color: [c.r, c.g, c.b] };
  });
  const soft = p.soft ?? 0;
  box.expandByScalar(soft * 0.3 + 1e-3);
  const skin = melt(lumps, soft, box.min.toArray(), box.max.toArray());
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(skin.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(skin.normal, 3));
  g.setAttribute("color", new THREE.BufferAttribute(skin.color, 3));
  g.setIndex(new THREE.BufferAttribute(skin.index, 1));
  return g.scale(...p.size);
}

/** Shapes from the last time, by what made them: changing one part leaves the others as they are. */
export type Kept = Map<string, THREE.BufferGeometry[]>;
const keyOf = (p: PartOf3D, s: Scene) =>
  JSON.stringify(p.of ? [p.soft, p.size, p.of.map((f) => [f.shape, f.size, f.at, f.turn, f.round, f.top, f.cut, colourOf(s, f.color)])] : [p.shape, p.size, p.points, p.round, p.top]);

export function buildScene(s: Scene, kept: Kept = new Map()): { root: THREE.Group; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group();
  root.name = s.name;
  const paints = new Map<string, THREE.MeshPhysicalMaterial>();
  const paintOf = (p: PartOf3D) => {
    const key = `${p.of ? "clay" : p.color}|${p.finish}`;
    let m = paints.get(key);
    if (!m) {
      const color = new THREE.Color(p.of ? "#ffffff" : colourOf(s, p.color));
      m = new THREE.MeshPhysicalMaterial({ ...FINISH[p.finish], color, vertexColors: !!p.of, name: p.of ? `clay ${p.finish}` : `${p.color} ${p.finish}` });
      if (p.finish === "glow") (m.emissive.copy(color), (m.emissiveIntensity = 1.6));
      if (p.finish === "cloth") m.sheenColor.copy(color).lerp(new THREE.Color("#ffffff"), 0.4);
      if (p.shape === "flat" || p.shape === "spin") m.side = THREE.DoubleSide;
      paints.set(key, m);
    }
    return m;
  };
  const nodes = new Map<string, THREE.Object3D>();
  const before = new Map(kept);
  kept.clear();
  for (const p of s.parts) {
    const key = keyOf(p, s);
    const geometries = kept.get(key) ?? before.get(key) ?? (p.of ? [clayOf(p, s)] : [geometryOf(p), ...capsOf(p)]);
    kept.set(key, geometries);
    const names = madeNames(p);
    names.forEach((name, i) => {
      // A node to move, and what's drawn inside it: turning a part never bends what sits on it.
      const node = new THREE.Group();
      node.name = name;
      const [hx, hy, hz] = p.hinge ?? [0, 0, 0];
      node.position.set(p.at[0] + hx, p.at[1] + hy, p.at[2] + hz);
      node.quaternion.copy(turned(p.turn));
      for (const [k, g] of geometries.entries()) {
        const mesh = new THREE.Mesh(g, paintOf(p));
        mesh.name = k ? `${name} end ${k}` : `${name} shape`;
        mesh.position.set(-hx, -hy, -hz);
        mesh.castShadow = mesh.receiveShadow = p.finish !== "glass" && p.finish !== "glow";
        node.add(mesh);
      }
      if (p.mirror && i === 1) {
        node.position.x *= -1;
        node.quaternion.set(node.quaternion.x, -node.quaternion.y, -node.quaternion.z, node.quaternion.w);
        // The form itself flips too, or a left ear would bend like a right one.
        for (const m of node.children as THREE.Mesh[]) (m.geometry = flipped(m.geometry)), (m.position.x *= -1);
      }
      if (p.around) {
        const by = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i / p.around) * Math.PI * 2);
        node.position.applyQuaternion(by);
        node.quaternion.premultiply(by);
      }
      node.visible = !p.hide;
      nodes.set(name, node);
    });
  }
  for (const p of s.parts) {
    const names = madeNames(p);
    names.forEach((name, i) => {
      // Two eyes on two arms: the left one goes on the left.
      const side = p.on && names.length > 1 ? nodes.get(`${p.on} ${p.mirror ? ["left", "right"][i] : i + 1}`) : undefined;
      const on = p.on ? (side ?? nodes.get(p.on) ?? nodes.get(`${p.on} left`) ?? nodes.get(`${p.on} 1`)) : undefined;
      const node = nodes.get(name)!;
      // Its shape sits off the joint, so what sits on it has to as well.
      if (on) node.position.add(on.children[0].position);
      (on ?? root).add(node);
    });
  }
  const clips = s.moves.map((m) => {
    const tracks: THREE.KeyframeTrack[] = [];
    for (const [name, keys] of Object.entries(m.parts)) {
      const node = nodes.get(name);
      if (!node) continue;
      // Names with spaces aren't allowed in a track, so it goes by id.
      const of = (what: string) => `${node.uuid}.${what}`;
      const turns = keys.filter((k) => k.turn);
      const ats = keys.filter((k) => k.at);
      const sizes = keys.filter((k) => k.size != null);
      if (turns.length) tracks.push(new THREE.QuaternionKeyframeTrack(of("quaternion"), ...eased(turns.map((k) => k.t), turns.map((k) => node.quaternion.clone().multiply(turned(k.turn!)).toArray()), true)));
      if (ats.length) tracks.push(new THREE.VectorKeyframeTrack(of("position"), ...eased(ats.map((k) => k.t), ats.map((k) => node.position.clone().add(new THREE.Vector3(...k.at!)).toArray()))));
      if (sizes.length) tracks.push(new THREE.VectorKeyframeTrack(of("scale"), ...eased(sizes.map((k) => k.t), sizes.map((k) => [k.size!, k.size!, k.size!]))));
    }
    return new THREE.AnimationClip(m.name, m.long, tracks);
  });
  return { root, clips };
}

/** Slow in and slow out between two keys, written out as more keys so every program plays it the same. */
function eased(times: number[], values: number[][], turns = false): [number[], number[]] {
  const [t, v]: [number[], number[]] = [[], []];
  times.forEach((from, i) => {
    t.push(from);
    v.push(...values[i]);
    if (i === times.length - 1) return;
    for (let k = 1; k < 6; k++) {
      const x = k / 6;
      const y = x * x * (3 - 2 * x);
      t.push(from + (times[i + 1] - from) * x);
      if (turns) v.push(...new THREE.Quaternion(...(values[i] as [number, number, number, number])).slerp(new THREE.Quaternion(...(values[i + 1] as [number, number, number, number])), y).toArray());
      else v.push(...values[i].map((a, j) => a + (values[i + 1][j] - a) * y));
    }
  });
  return [t, v];
}

function flipped(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const f = g.clone().scale(-1, 1, 1);
  const count = f.index ? f.index.count : f.attributes.position.count;
  const index = f.index ? Array.from(f.index.array) : Array.from({ length: count }, (_, i) => i);
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  return f.setIndex(index);
}

/** Where the light stands, for a scene of this size around this point. */
export function placeLight(key: THREE.DirectionalLight, l: Light, mid: THREE.Vector3, radius: number) {
  const [a, b] = [l.from * rad, l.high * rad];
  key.color.set(l.color);
  key.intensity = l.strength;
  key.position.set(mid.x + Math.sin(a) * Math.cos(b) * radius * 4, mid.y + Math.sin(b) * radius * 4, mid.z + Math.cos(a) * Math.cos(b) * radius * 4);
  key.target.position.copy(mid);
}

export async function toGlb(root: THREE.Object3D, clips: THREE.AnimationClip[]): Promise<Uint8Array<ArrayBuffer>> {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  return new Uint8Array((await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true, animations: clips, maxTextureSize: 4096 })) as ArrayBuffer);
}
