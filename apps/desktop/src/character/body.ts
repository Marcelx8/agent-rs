// Where a character's joints are, and the solid forms its body is made of.
import type { Character } from "./character.ts";
import { form, lump, melted, type Cut, type Field, type Form, type V3 } from "./form.ts";

export interface Joint { name: string; at: V3; on: number }
export interface Frame {
  c: Character;
  /** One head, in metres. */
  head: number;
  /** One metre of the usual body, on this one. */
  unit: number;
  joints: Joint[];
  bone: (name: string) => number;
  at: (name: string) => V3;
  torso: Form[];
  arms: [Form[], Form[]];
  hands: [Form[], Form[]];
  legs: [Form[], Form[]];
  feet: [Form[], Form[]];
  /** The chin's height, and how far the head sits forward. */
  chin: V3;
  /** Heights a garment asks for: 0 at the crotch, 1 at the pit of the neck. */
  up: (part: number) => number;
  skin: Field;
}
export const SOFT = 0.022;
/** Arms hang at this angle from straight down while the character is built. */
export const HANG = (38 * Math.PI) / 180;

export function frameOf(c: Character): Frame {
  const head = c.tall / c.heads;
  const b = c.body;
  const unit = (c.tall - head) / 1.396;
  const k = unit * b.build;
  const leg = b.legs;
  // Longer legs take their length from the middle.
  const y = (h: number) => unit * (h <= 0.8 ? h * leg : 0.8 * leg + ((h - 0.8) * (1.396 - 0.8 * leg)) / 0.596);
  const joints: Joint[] = [];
  const names = new Map<string, number>();
  const put = (name: string, at: V3, on: string | null) => {
    names.set(name, joints.length);
    joints.push({ name, at, on: on ? names.get(on)! : -1 });
  };
  const wide = 0.148 * unit * b.shoulders * (0.6 + 0.4 * b.build);
  put("hips", [0, y(0.86), 0], null);
  put("spine", [0, y(0.97), -0.004 * unit], "hips");
  put("chest", [0, y(1.1), -0.008 * unit], "spine");
  put("neck", [0, y(1.315), -0.014 * unit], "chest");
  const nape = y(1.396) + 0.1 * head;
  put("head", [0, nape, 0.0], "neck");
  const [dx, dy] = [Math.sin(HANG), -Math.cos(HANG)];
  const armLong = [0.262 * unit, 0.232 * unit, 0.082 * unit];
  const reach = (from: V3, s: number, by: number): V3 => [from[0] + s * dx * by, from[1] + dy * by, from[2]];
  const legWide = 0.082 * unit * b.hips * (0.7 + 0.3 * b.build);
  const sides = [1, -1] as const;
  for (const s of sides) {
    const n = s > 0 ? "left" : "right";
    const shoulder: V3 = [s * wide, y(1.278), -0.008 * unit];
    put(`${n} shoulder`, [s * 0.03 * unit, y(1.285), -0.006 * unit], "chest");
    put(`${n} upper arm`, shoulder, `${n} shoulder`);
    const elbow = reach(shoulder, s, armLong[0]);
    put(`${n} lower arm`, elbow, `${n} upper arm`);
    const wrist = reach(elbow, s, armLong[1]);
    put(`${n} hand`, wrist, `${n} lower arm`);
    put(`${n} fingers`, reach(wrist, s, armLong[2]), `${n} hand`);
    put(`${n} thumb`, [wrist[0] + s * dx * 0.022 * unit, wrist[1] + dy * 0.022 * unit, 0.018 * unit], `${n} hand`);
  }
  for (const s of sides) {
    const n = s > 0 ? "left" : "right";
    put(`${n} upper leg`, [s * legWide, y(0.835), 0], "hips");
    put(`${n} lower leg`, [s * legWide * 0.98, y(0.445), 0.004 * unit], `${n} upper leg`);
    put(`${n} foot`, [s * legWide * 0.98, y(0.078), -0.012 * unit], `${n} lower leg`);
    put(`${n} toes`, [s * legWide * 1.05, 0.018 * unit, 0.085 * unit], `${n} foot`);
  }
  const bone = (n: string) => names.get(n) ?? 0;
  const at = (n: string) => joints[bone(n)].at;

  const [low, high] = [y(0.765), y(1.33)];
  const part = (h: number) => (y(h) - low) / (high - low);
  const cut = (h: number, w: number, f: number, d: number, m = 0): Cut => [part(h), w * k, f * k, d * k, m * unit];
  const torso: Form[] = [
    form([0, low, 0], [0, high, -0.012 * unit], [
      cut(0.765, 0.115 * b.hips, 0.075, 0.085),
      cut(0.83, 0.153 * b.hips, 0.086, 0.098, -0.002),
      cut(0.9, 0.144 * b.hips, 0.084, 0.09, -0.002),
      cut(1.0, 0.104 * b.waist, 0.07 * b.waist, 0.066 * b.waist, 0.002),
      cut(1.07, 0.112 * (b.waist + b.chest) * 0.5, 0.078, 0.07, 0.002),
      cut(1.17, 0.132 * b.chest, 0.09 * b.chest, 0.082, -0.004),
      cut(1.25, 0.122 * b.chest * (0.5 + b.shoulders * 0.5), 0.07 * b.chest, 0.074, -0.01),
      cut(1.3, 0.082 * b.shoulders, 0.046, 0.052, -0.014),
      cut(1.33, 0.05, 0.036, 0.04, -0.014),
    ], [[0, bone("hips")], [part(0.98), bone("spine")], [part(1.1), bone("chest")]], [0.04 * k, 0.01 * k]),
    form([0, y(1.27), -0.018 * unit], [0, nape + 0.06 * head, 0.004 * unit], [[0, 0.06 * k, 0.04 * k, 0.045 * k], [0.35, 0.043 * k, 0.04 * k, 0.043 * k], [1, 0.043 * k, 0.041 * k, 0.045 * k]], [[0, bone("chest")], [0.3, bone("neck")], [0.8, bone("head")]]),
  ];
  for (const s of sides) {
    const n = s > 0 ? "left" : "right";
    if (b.bust > 0.02) torso.push(lump([s * 0.062 * k * b.chest, y(1.165), (0.052 + 0.016 * b.bust) * k * b.chest], [0.058 * k * (0.8 + b.bust * 0.35), 0.06 * k * (0.75 + b.bust * 0.35), (0.028 + 0.045 * b.bust) * k], bone("chest")));
    torso.push(lump([s * 0.062 * k * b.hips, y(0.835), -0.036 * k], [0.078 * k * b.hips, 0.082 * k, 0.074 * k * b.hips], bone("hips")));
    // The slope from the neck to the shoulder.
    torso.push(form([s * 0.015 * unit, y(1.325), -0.018 * unit], at(`${n} upper arm`), [[0, 0.03 * k, 0.03 * k, 0.034 * k], [1, 0.036 * k, 0.034 * k, 0.036 * k]], [[0, bone("chest")], [0.35, bone(`${n} shoulder`)]], [0.02 * k, 0.02 * k]));
  }
  const a = b.arms * k;
  const arms = sides.map((s): Form[] => {
    const n = s > 0 ? "left" : "right";
    const total = armLong[0] + armLong[1];
    const e = armLong[0] / total;
    return [form(at(`${n} upper arm`), at(`${n} hand`), [
      [0, 0.044 * a, 0.046 * a, 0.046 * a], [e * 0.3, 0.042 * a, 0.044 * a, 0.043 * a], [e * 0.65, 0.036 * a, 0.038 * a, 0.037 * a], [e, 0.031 * a, 0.032 * a, 0.033 * a],
      [e + 0.14, 0.033 * a, 0.035 * a, 0.033 * a], [0.88, 0.021 * a, 0.024 * a, 0.023 * a], [1, 0.0185 * a, 0.024 * a, 0.023 * a],
    ], [[0, bone(`${n} upper arm`)], [e, bone(`${n} lower arm`)]], [0.044 * a, 0.012 * a])];
  }) as [Form[], Form[]];
  const h = unit * (0.85 + 0.15 * b.build);
  const hands = sides.map((s): Form[] => {
    const n = s > 0 ? "left" : "right";
    const w = at(`${n} hand`);
    const inward: V3 = [s * dy, -dx, 0];
    const go = (along: number, front: number, inn = 0): V3 => [w[0] + s * dx * along * h + inward[0] * inn * h, w[1] + dy * along * h + inward[1] * inn * h, w[2] + front * h];
    const hand = bone(`${n} hand`);
    const fingers = bone(`${n} fingers`);
    const all = [form(go(-0.012, 0), go(0.082, 0.002, 0.002), [[0, 0.0165 * h, 0.021 * h, 0.021 * h], [0.4, 0.0135 * h, 0.031 * h, 0.03 * h], [0.85, 0.0115 * h, 0.036 * h, 0.034 * h], [1, 0.0095 * h, 0.034 * h, 0.032 * h]], [[0, hand]], [0.008 * h, 0.008 * h])];
    const long = [0.066, 0.075, 0.07, 0.054];
    long.forEach((l, i) => {
      const z = 0.0265 - i * 0.0178;
      const spread = z * 0.12;
      all.push(form(go(0.076 - Math.abs(i - 1.2) * 0.003, z), go(0.082 + l * 0.96, z + spread, 0.012), [[0, 0.0088 * h, 0.0088 * h, 0.0088 * h], [0.5, 0.0082 * h, 0.0082 * h, 0.0082 * h], [1, 0.0062 * h, 0.0062 * h, 0.0062 * h]], [[0, fingers]], [0.006 * h, 0.006 * h]));
    });
    all.push(form(go(0.018, 0.02, 0.004), go(0.075, 0.056, 0.014), [[0, 0.0125 * h, 0.0125 * h, 0.0125 * h], [0.5, 0.0105 * h, 0.0105 * h, 0.0105 * h], [1, 0.0072 * h, 0.0072 * h, 0.0072 * h]], [[0, bone(`${n} thumb`)]], [0.008 * h, 0.007 * h]));
    return all;
  }) as [Form[], Form[]];
  const legs = sides.map((s): Form[] => {
    const n = s > 0 ? "left" : "right";
    const hip = at(`${n} upper leg`);
    const foot = at(`${n} foot`);
    const long = hip[1] - foot[1];
    const p = (hh: number) => (hip[1] - y(hh)) / long;
    const l = k * (0.75 + 0.25 * b.hips);
    return [form(hip, foot, [
      [0, 0.077 * l, 0.078 * l, 0.08 * l], [p(0.75), 0.074 * l, 0.077 * l, 0.076 * l], [p(0.6), 0.061 * l, 0.066 * l, 0.063 * l], [p(0.48), 0.047 * l, 0.051 * l, 0.048 * l], [p(0.44), 0.045 * l, 0.049 * l, 0.046 * l],
      [p(0.36), 0.046 * l, 0.043 * l, 0.056 * l], [p(0.29), 0.045 * l, 0.04 * l, 0.056 * l], [p(0.18), 0.032 * l, 0.033 * l, 0.037 * l], [1, 0.0275 * l, 0.031 * l, 0.034 * l],
    ], [[0, bone(`${n} upper leg`)], [p(0.445), bone(`${n} lower leg`)]], [0.05 * l, 0.02 * l])];
  }) as [Form[], Form[]];
  const feet = sides.map((s): Form[] => {
    const n = s > 0 ? "left" : "right";
    const [x, top] = at(`${n} foot`);
    const f = unit * (0.9 + 0.1 * b.build);
    return [
      form([x, 0.034 * f, -0.045 * f], [x + s * 0.01 * f, 0.02 * f, 0.135 * f], [[0, 0.029 * f, 0.034 * f, 0.033 * f], [0.35, 0.031 * f, 0.046 * f, 0.031 * f], [0.7, 0.041 * f, 0.024 * f, 0.021 * f], [1, 0.034 * f, 0.014 * f, 0.018 * f]], [[0, bone(`${n} foot`)], [0.72, bone(`${n} toes`)]], [0.016 * f, 0.034 * f], [0, 1, 0]),
      form([x, top + 0.02 * f, -0.012 * unit], [x, 0.04 * f, 0.006 * f], [[0, 0.028 * f, 0.031 * f, 0.034 * f], [1, 0.029 * f, 0.045 * f, 0.034 * f]], [[0, bone(`${n} foot`)]], [0.01 * f, 0.01 * f]),
    ];
  }) as [Form[], Form[]];
  const skin = melted([...torso, ...arms.flat(), ...legs.flat()], SOFT * unit);
  return { c, head, unit, joints, bone, at, torso, arms, hands, legs, feet, chin: [0, y(1.396), 0.045 * head], up: (p) => y(0.8) + p * (y(1.3) - y(0.8)), skin };
}
