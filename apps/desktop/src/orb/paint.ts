// Draws the companion orb: a bead of dark glass with the particles inside.
//
// Plain canvas on purpose. The orb sits on screen all day next to Whisper on
// the graphics card, and a canvas this small costs a fraction of a
// millisecond a frame, with nothing to load.

import { COUNT, beat, type Field } from "./field";

/** The canvas's size and the bead's radius, in CSS pixels. The rest is room for the glow. */
export const SIZE = 132;
export const BEAD = 40;

const C = SIZE / 2;

const rgba = (c: readonly number[], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a.toFixed(3)})`;
const mix = (a: readonly number[], b: readonly number[], p: number) => a.map((v, i) => v + (b[i] - v) * p);
const WHITE = [255, 255, 255];

function disc(g: CanvasRenderingContext2D, r: number, fill: string | CanvasGradient) {
  g.beginPath();
  g.arc(C, C, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
}

export function paint(g: CanvasRenderingContext2D, f: Field) {
  const voice = f.phase === "hearing" || f.phase === "speaking" ? f.level : 0;
  const pulse = f.phase === "asking" && !f.changing ? beat(f.time) * 0.35 : 0;
  const glow = Math.min(1, f.glow * (1 + pulse) + voice * 0.4);
  g.clearRect(0, 0, SIZE, SIZE);

  // Light in the air around it, then a soft shadow so it stands off a white desktop.
  if (glow > 0.01) {
    const halo = g.createRadialGradient(C, C, BEAD * 0.9, C, C, C);
    halo.addColorStop(0, rgba(f.color, 0.5 * glow));
    halo.addColorStop(0.4, rgba(f.color, 0.16 * glow));
    halo.addColorStop(1, rgba(f.color, 0));
    disc(g, C, halo);
  }
  const shade = g.createRadialGradient(C, C + 3, BEAD * 0.85, C, C + 3, BEAD * 1.22);
  shade.addColorStop(0, "rgba(8,11,20,0.42)");
  shade.addColorStop(1, "rgba(8,11,20,0)");
  disc(g, BEAD * 1.35, shade);

  // The glass.
  const body = g.createRadialGradient(C - 12, C - 16, 4, C, C, BEAD);
  body.addColorStop(0, rgba(f.tint.glass[0], 1));
  body.addColorStop(0.55, rgba(f.tint.glass[1], 1));
  body.addColorStop(1, rgba(f.tint.glass[2], 1));
  disc(g, BEAD, body);
  const lit = g.createRadialGradient(C, C, 0, C, C, BEAD);
  lit.addColorStop(0, rgba(f.color, 0.3 * glow));
  lit.addColorStop(0.7, rgba(f.color, 0.07 * glow));
  lit.addColorStop(1, rgba(f.color, 0.3 * glow));
  disc(g, BEAD, lit);

  // The particles, adding up where they cross. Near ones are bigger and whiter.
  g.save();
  g.beginPath();
  g.arc(C, C, BEAD - 1, 0, Math.PI * 2);
  g.clip();
  g.globalCompositeOperation = "lighter";
  g.lineCap = "round";
  const far = rgba(mix(f.color, WHITE, 0.05), 1);
  const near = rgba(mix(f.color, WHITE, 0.5), 1);
  for (let i = 0; i < COUNT; i++) {
    const j = i * 4;
    const depth = (f.now[j + 2] + 1) / 2;
    const a = f.now[j + 3] * (0.3 + 0.7 * depth);
    if (a < 0.02) continue;
    const zoom = BEAD * (0.94 + 0.08 * f.now[j + 2]);
    const x = C + f.now[j] * zoom;
    const y = C + f.now[j + 1] * zoom;
    const r = 0.5 + 0.8 * depth;
    // A faint bloom round the nearest ones.
    if (depth > 0.62) {
      g.globalAlpha = a * 0.16;
      g.fillStyle = far;
      g.beginPath();
      g.arc(x, y, r * 2.8, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = a;
    const color = depth > 0.55 ? near : far;
    const dx = (f.now[j] - f.before[j]) * zoom;
    const dy = (f.now[j + 1] - f.before[j + 1]) * zoom;
    const moved = Math.hypot(dx, dy);
    g.beginPath();
    if (moved > 0.9 && moved < 12) {
      g.strokeStyle = color;
      g.lineWidth = r * 1.7;
      g.moveTo(x - dx * 1.3, y - dy * 1.3);
      g.lineTo(x, y);
      g.stroke();
    } else {
      g.fillStyle = color;
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();

  // Light on the glass: a window high on the left, a rim that catches the state's colour,
  // and a dark and a light hairline so the edge reads on any desktop.
  g.save();
  g.translate(C - 14, C - 21);
  g.rotate(-0.6);
  g.scale(1, 0.55);
  const shine = g.createRadialGradient(0, 0, 0, 0, 0, 17);
  shine.addColorStop(0, "rgba(255,255,255,0.34)");
  shine.addColorStop(0.5, "rgba(255,255,255,0.14)");
  shine.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = shine;
  g.beginPath();
  g.arc(0, 0, 17, 0, Math.PI * 2);
  g.fill();
  g.restore();

  const rim = g.createLinearGradient(C - BEAD, C - BEAD, C + BEAD, C + BEAD);
  rim.addColorStop(0, "rgba(255,255,255,0.55)");
  rim.addColorStop(0.35, "rgba(255,255,255,0.10)");
  rim.addColorStop(0.7, rgba(f.color, 0.12 + 0.3 * glow));
  rim.addColorStop(1, rgba(mix(f.color, WHITE, 0.35), 0.35 + 0.5 * glow));
  g.lineWidth = 1.25;
  g.strokeStyle = rim;
  g.beginPath();
  g.arc(C, C, BEAD - 0.6, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 1;
  g.strokeStyle = "rgba(8,11,20,0.55)";
  g.beginPath();
  g.arc(C, C, BEAD + 0.5, 0, Math.PI * 2);
  g.stroke();
}
