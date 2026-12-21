// Runs the companion orb's drawing: only while something moves, and no faster
// than its state needs. Paused, stopped and broken orbs settle and then cost
// nothing. With reduced motion on, each state is one still picture.

import { useEffect, useRef } from "react";
import { Field, frameRate, type Phase } from "./field";
import { SIZE, paint } from "./paint";

export function OrbCanvas({ phase, level }: { phase: Phase; level: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const loud = useRef(level);
  loud.current = level;
  const go = useRef<(p: Phase) => void>(() => {});

  useEffect(() => {
    const el = canvas.current;
    // Drawn on the processor: the graphics card is busy with Whisper.
    const g = el?.getContext("2d", { willReadFrequently: true });
    if (!el || !g) return;
    const field = new Field("starting");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let since = performance.now();
    let last = since;
    let timer = 0;
    let frame = 0;

    const draw = () => {
      // Sharp at any Windows scaling, and when it's dragged to another screen.
      const px = Math.round(SIZE * window.devicePixelRatio);
      if (el.width !== px) el.width = el.height = px;
      g.setTransform(px / SIZE, 0, 0, px / SIZE, 0, 0);
      paint(g, field);
    };
    const tick = () => {
      frame = 0;
      const now = performance.now();
      field.step((now - last) / 1000, loud.current);
      last = now;
      draw();
      next();
    };
    const next = () => {
      if (timer || frame || document.hidden || calm.matches) return;
      const fps = frameRate(field, performance.now() - since);
      if (!fps) return;
      const wait = Math.max(0, 1000 / fps - (performance.now() - last) - 4);
      timer = window.setTimeout(() => {
        timer = 0;
        frame = requestAnimationFrame(tick);
      }, wait);
    };
    const halt = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      timer = frame = 0;
    };
    go.current = (p) => {
      if (calm.matches) {
        field.still(p);
        draw();
        return;
      }
      if (p === field.phase) return;
      field.become(p);
      since = performance.now();
      // From a still picture there's no frame before this one to measure from.
      if (!timer && !frame) last = since;
      // Don't sit out a slow state's wait before showing the change.
      halt();
      next();
    };
    const wake = () => {
      halt();
      last = performance.now();
      if (calm.matches) field.still(field.phase);
      draw();
      next();
    };
    wake();
    document.addEventListener("visibilitychange", wake);
    calm.addEventListener("change", wake);
    window.addEventListener("resize", wake);
    return () => {
      halt();
      go.current = () => {};
      document.removeEventListener("visibilitychange", wake);
      calm.removeEventListener("change", wake);
      window.removeEventListener("resize", wake);
    };
  }, []);

  useEffect(() => go.current(phase), [phase]);

  return <canvas ref={canvas} aria-hidden style={{ width: SIZE, height: SIZE }} className="block pointer-events-none" />;
}
