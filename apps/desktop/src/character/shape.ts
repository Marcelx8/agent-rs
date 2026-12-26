// The slow half of a character: every surface, picture and movement, as plain
// numbers. It draws nothing, so it can run beside the window, and it keeps each
// stage it made: a new colour repaints a face, it doesn't cut a coat again.
import { frameOf, type Frame, type Joint } from "./body.ts";
import { paintOf, type Character, type Wear } from "./character.ts";
import { bodySkin, dress, type Dressed } from "./clothes.ts";
import { joined, points, unit, withGrain, type Skin, type V3 } from "./form.ts";
import { buildHair, type Chain } from "./hair.ts";
import { buildHead, type HeadParts } from "./head.ts";
import { Mover, type Baked } from "./moves.ts";
import type { Kind } from "./toon.ts";

export interface Solid {
  p: Float32Array; n: Float32Array; i: Uint32Array; b: Uint16Array; w: Float32Array;
  u?: Float32Array; c?: Float32Array;
  /** Normals for the cartoon look, where they differ. */
  soft?: Float32Array;
  morph?: Float32Array;
}
export interface Drawn { name: string; solid: Solid; kind: Kind; /** A colour, or whose colour it is. */ color: string; map?: "face" | "eye" | "hair"; line: boolean }
export interface Picture { wide: number; tall: number; data: Uint8Array<ArrayBuffer> }
export interface Shape { drawn: Drawn[]; pictures: Partial<Record<"face" | "eye" | "hair", Picture>>; joints: Joint[]; moves: Baked[]; head: number; chin: V3 }

/** A piece of clothing remembers whose colour it has, so another colour is only another colour. */
const SLOT = /^@(\d+)\.(color|trim|inside)$/;
export function colourFor(c: Character, name: string): string {
  const m = SLOT.exec(name);
  return paintOf(c, m ? String(c.wear[+m[1]]?.[m[2]] ?? "#888888") : name);
}
const slotted = (w: Wear, i: number): Wear => ({ ...w, color: `@${i}.color`, ...(w.trim && { trim: `@${i}.trim` }), ...(w.inside && { inside: `@${i}.inside` }) });

const solidOf = (s: Skin, lift: number): Solid => {
  const p = new Float32Array(s.p);
  if (lift) for (let v = 1; v < p.length; v += 3) p[v] += lift;
  return { p, n: new Float32Array(s.n), i: new Uint32Array(s.i), b: new Uint16Array(s.b!), w: new Float32Array(s.w!), ...(s.u && { u: new Float32Array(s.u) }), ...(s.c && { c: new Float32Array(s.c) }) };
};

/** A drawn face has one soft shape for its shadow, not a shadow for every bump. */
function calm(s: Skin, count: number, chin: V3, H: number): Float32Array {
  const out = new Float32Array(s.n);
  for (let v = 0; v < count; v++) {
    const [x, y, z] = [(s.p[v * 3] - chin[0]) / H, (s.p[v * 3 + 1] - chin[1]) / H, (s.p[v * 3 + 2] - chin[2]) / H];
    const front = Math.min(1, Math.max(0, (z + 0.05) / 0.2)) * (y > 0.02 ? 1 : Math.max(0, y / 0.02));
    const ball = unit([x / 0.34 ** 2, (y - 0.42) / 0.62 ** 2, (z + 0.05) / 0.4 ** 2]);
    out.set(unit([0, 1, 2].map((k) => s.n[v * 3 + k] * (1 - 0.85 * front) + ball[k] * 0.85 * front) as V3), v * 3);
  }
  return out;
}

interface Dress { key: string; f: Frame; bones: number; own: number; chains: Chain[]; dressed: Dressed; body: Skin }
interface Kept<T> { key: string; value: T }

/** Makes shapes one after another and reuses what a change leaves alone. */
export class Shaper {
  private worn: Dress | null = null;
  private head: Kept<HeadParts> | null = null;
  private hair: Kept<{ made: ReturnType<typeof buildHair>; chains: Chain[]; bones: Joint[] }> | null = null;
  private moves: Kept<Baked[]> | null = null;

  /** `rough` is for while a dial moves: the same character from bigger pieces. */
  make(c: Character, rough = false): Shape {
    return withGrain(rough ? 1.75 : 1, () => this.build(c, rough));
  }
  private build(c: Character, rough: boolean): Shape {
    const key = JSON.stringify([rough, c.tall, c.heads, c.body, c.wear.map(slotted)]);
    if (this.worn?.key !== key) {
      const f = frameOf({ ...c, wear: c.wear.map(slotted) });
      const own = f.joints.length;
      const chains: Chain[] = [];
      const dressed = dress(f, chains);
      this.worn = { key, f, own, bones: f.joints.length, chains, dressed, body: bodySkin(f, dressed.hides) };
    }
    const { f, own, bones, dressed, body } = this.worn;
    f.c = c;
    // Hair adds bones of its own after the ones of the clothes.
    f.joints.length = bones;

    const { locks: _, ...hairOf } = c.hair;
    const headKey = JSON.stringify([rough, c.tall, c.heads, c.body, c.face, ["skin", "eye", c.hair.color, ...c.face.marks.map((m) => m.color ?? "skin")].map((n) => paintOf(c, n))]);
    if (this.head?.key !== headKey) this.head = { key: headKey, value: buildHead(f) };
    const head = this.head.value;

    const hairShape = JSON.stringify([key, c.face, c.hair]);
    const hairKey = JSON.stringify([hairShape, [hairOf.color, hairOf.tips, ...c.hair.locks.map((l) => l.color)].map((n) => n && paintOf(c, n))]);
    if (this.hair?.key !== hairKey) {
      const chains = [...this.worn.chains];
      const made = buildHair(f, head, chains, dressed.outside);
      this.hair = { key: hairKey, value: { made, chains, bones: f.joints.slice(bones) } };
    } else f.joints.push(...this.hair.value.bones);
    const { made: hair, chains } = this.hair.value;

    const lift = dressed.lift;
    const movesKey = JSON.stringify([hairShape, c.moves]);
    const raised = f.joints.map((j): Joint => ({ ...j, at: [j.at[0], j.at[1] + lift, j.at[2]] }));
    if (this.moves?.key !== movesKey) {
      const at = f.at;
      const g: Frame = { ...f, joints: raised, at: (n) => { const [x, y, z] = at(n); return [x, y + lift, z]; } };
      this.moves = { key: movesKey, value: new Mover(g, chains.map((ch) => ({ ...ch, points: ch.points.map(([x, y, z]): V3 => [x, y + lift, z]) })), own).bakeAll() };
    }

    const drawn: Drawn[] = [];
    const add = (name: string, s: Skin, kind: Kind, color: string, more: Partial<Drawn> & { soft?: Float32Array; morph?: number[] } = {}) => {
      if (!s.i.length) return;
      const { soft, morph, ...rest } = more;
      drawn.push({ name, kind, color, line: !/ (lining|inside)$/.test(name), solid: { ...solidOf(s, lift), ...(soft && { soft }), ...(morph && { morph: new Float32Array(morph) }) }, ...rest });
    };
    const pictures: Shape["pictures"] = {};
    const picture = (k: keyof Shape["pictures"], s: { wide: number; tall: number; data: Uint8Array }) => (pictures[k] = { wide: s.wide, tall: s.tall, data: new Uint8Array(s.data) });
    add("Body", body, "skin", "skin");
    const headSkin = head.ears ? joined([head.head, head.ears]) : head.head;
    picture("face", head.face);
    add("Head", headSkin, "skin", "#ffffff", { map: "face", soft: calm(headSkin, points(head.head), f.chin, f.head) });
    picture("eye", head.eye);
    add("Eyes", joined(head.eyes.map((e) => e.skin)), "eyes", "#ffffff", { map: "eye", line: false, morph: head.eyes.flatMap((e) => e.shut) });
    if (hair) {
      picture("hair", hair.sheet);
      add("Hair", hair.skin, "hair", "#ffffff", { map: "hair" });
      if (hair.ties) add("Hair ties", hair.ties, "cloth", c.colors.tie ? "tie" : "#33303a");
    }
    for (const p of dressed.pieces) add(p.name, p.skin, "cloth", p.color);
    return { drawn, pictures, joints: raised, moves: this.moves.value, head: f.head, chin: [f.chin[0], f.chin[1] + lift, f.chin[2]] };
  }
}

/** What can be handed over to the window instead of copied. */
export const buffersOf = (s: Shape): ArrayBuffer[] => [...s.drawn.flatMap((d) => Object.values(d.solid).map((a) => (a as Float32Array<ArrayBuffer>).buffer)), ...Object.values(s.pictures).map((p) => p.data.buffer)];
