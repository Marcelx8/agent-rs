import { useEffect, useMemo, useState } from "react";
import type { Agent, Backend } from "../api";
import { loadModels, modelsKey, useApp } from "../state";
import { inputClass } from "./ui";

const OTHER = "__other__";

/**
 * Pick a model from the agent's own list, or type any name. An empty value
 * means the agent's default.
 */
export function ModelPicker({
  agent,
  backend,
  value,
  onChange,
  id,
}: {
  agent: Agent;
  backend: Backend;
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const list = useApp((s) => s.models[modelsKey(agent, backend)]);
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    loadModels(agent, backend).catch(() => {});
  }, [agent, backend]);

  const known = useMemo(() => new Set((list ?? []).map((m) => m.id)), [list]);
  const isCustom = custom || (value !== "" && list !== undefined && !known.has(value));
  const hint = list?.find((m) => m.id === value)?.hint;

  return (
    <div className="space-y-1.5">
      <select
        id={id}
        className={inputClass}
        value={isCustom ? OTHER : value}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setCustom(true);
          } else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
      >
        {list === undefined && <option value={value}>{value || "Default"} (loading list)</option>}
        {(list ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
        <option value={OTHER}>Another model...</option>
      </select>
      {isCustom && (
        <input
          autoFocus
          className={inputClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Model name, as the CLI takes it"
        />
      )}
      {!isCustom && hint && <p className="text-[12px] text-muted">{hint}</p>}
    </div>
  );
}
