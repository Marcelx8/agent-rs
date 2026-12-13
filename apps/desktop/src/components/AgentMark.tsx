import type { Agent } from "../api";
import { AGENT_INFO } from "../agents";

/** The agent's tile: a two-letter symbol in its own colour. */
export function AgentMark({ agent, size = 22, off }: { agent: Agent; size?: number; off?: boolean }) {
  return (
    <span
      className="mark"
      data-agent={agent}
      data-off={off ? "true" : undefined}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}
      title={AGENT_INFO[agent].label}
      aria-label={AGENT_INFO[agent].label}
      role="img"
    >
      {AGENT_INFO[agent].symbol}
    </span>
  );
}
