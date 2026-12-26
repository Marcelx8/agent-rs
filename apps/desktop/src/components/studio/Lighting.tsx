// The light on a 3D scene or a character: ready ones, and what each is made of.
import { LIGHTS, type Light } from "../../scene/scene";
import { Chip, Dial, Swatch } from "./pieces";

export function Lighting({ light, lights = LIGHTS, change }: { light: Light; lights?: Record<string, Light>; change: (l: Partial<Light>, key?: string) => void }) {
  const same = (a: Light) => (Object.keys(a) as (keyof Light)[]).every((k) => a[k] === light[k]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(lights).map(([k, l]) => (
          <Chip key={k} on={same(l)} onClick={() => change(l)}>
            {k}
          </Chip>
        ))}
      </div>
      <div className="grid grid-cols-2 @3xl:grid-cols-1 gap-x-5 gap-y-1.5">
        <Dial label="Strength" value={light.strength} min={0} max={6} step={0.05} show={(v) => v.toFixed(1)} onChange={(v) => change({ strength: v }, "strength")} />
        <Dial label="All around" value={light.fill} min={0} max={2} step={0.02} show={(v) => v.toFixed(1)} onChange={(v) => change({ fill: v }, "fill")} />
        <Dial label="From" value={light.from} min={-180} max={180} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => change({ from: v }, "from")} />
        <Dial label="Height" value={light.high} min={0} max={90} step={1} show={(v) => `${Math.round(v)}°`} onChange={(v) => change({ high: v }, "high")} />
        <div className="flex items-center gap-2.5 h-8">
          <Swatch label="Colour of the light" value={light.color} onChange={(v) => change({ color: v }, "light color")} />
          <span className="text-[13px]">Colour of the light</span>
        </div>
      </div>
    </div>
  );
}
