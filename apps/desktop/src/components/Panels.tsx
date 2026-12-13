import { useCallback, useRef, useState } from "react";

/** A panel width that's remembered between runs. */
export function useStoredWidth(key: string, initial: number, min: number, max: number) {
  const [width, setRaw] = useState(() => {
    const v = Number(localStorage.getItem(`agentrs.width.${key}`));
    return Number.isFinite(v) && v >= min && v <= max ? v : initial;
  });
  const set = useCallback(
    (w: number) => {
      const v = Math.round(Math.min(max, Math.max(min, w)));
      localStorage.setItem(`agentrs.width.${key}`, String(v));
      setRaw(v);
    },
    [key, min, max],
  );
  return [width, set, initial] as const;
}

/**
 * The drag handle between two panels. Drag to resize, arrow keys to nudge,
 * double-click to put the default width back.
 */
export function Resizer({
  label,
  width,
  onWidth,
  initial,
  side,
  onCollapse,
}: {
  label: string;
  width: number;
  onWidth: (w: number) => void;
  initial: number;
  /** Which side the panel sits on, so dragging moves the right way. */
  side: "left" | "right";
  /** Dragged well past the minimum: fold the panel away. */
  onCollapse?: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, w: 0 });
  const dir = side === "left" ? 1 : -1;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      tabIndex={0}
      className="resizer"
      data-dragging={dragging}
      title={`${label}. Drag to resize, double-click for the default width.`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        const w = start.current.w + (e.clientX - start.current.x) * dir;
        if (onCollapse && w < 120) {
          setDragging(false);
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          onCollapse();
          return;
        }
        onWidth(w);
      }}
      onPointerUp={() => {
        setDragging(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }}
      onDoubleClick={() => onWidth(initial)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onWidth(width - 16 * dir);
        else if (e.key === "ArrowRight") onWidth(width + 16 * dir);
        else return;
        e.preventDefault();
      }}
    />
  );
}
