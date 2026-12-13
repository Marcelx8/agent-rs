import type { Agent, AgentStatus } from "./api";

export const AGENT_INFO: Record<
  Agent,
  { label: string; symbol: string; maker: string; account: string; signIn: string; chat: boolean }
> = {
  claude: {
    label: "Claude Code",
    symbol: "Cl",
    maker: "Anthropic",
    account: "Claude subscription or Console account",
    signIn: "Runs claude auth login. Your browser opens; approve there and come back.",
    chat: true,
  },
  codex: {
    label: "Codex",
    symbol: "Cx",
    maker: "OpenAI",
    account: "ChatGPT plan or OpenAI account",
    signIn: "Runs codex login. Your browser opens; approve there and come back. Use the code option if the browser can't reach this machine, as in WSL.",
    chat: false,
  },
  gemini: {
    label: "Gemini CLI",
    symbol: "Gm",
    maker: "Google",
    account: "Google account or Gemini API key",
    signIn: "Opens Gemini CLI in an empty folder. Trust it if asked, choose Sign in with Google, approve in your browser, then type /quit.",
    chat: false,
  },
  local: {
    label: "llama.cpp",
    symbol: "Lc",
    maker: "Your own model",
    account: "llama-server running on this machine or your network",
    signIn: "Nothing to sign in to. Start llama-server, then check again.",
    chat: true,
  },
};

export function statusLine(s: AgentStatus | undefined, checking: boolean): string {
  if (!s) return checking ? "Checking" : "Not checked yet";
  if (s.agent === "local") return s.state === "signed_in" ? `Running${s.version ? `, ${s.version}` : ""}` : "Not running";
  switch (s.state) {
    case "missing":
      return "Not installed";
    case "signed_out":
      return "Signed out";
    case "signed_in":
      return s.account ? `Signed in, ${s.account}` : "Signed in";
    case "rejected":
      return "Sign in again";
    default:
      return "Installed, sign-in unknown";
  }
}

/** "codex-cli 0.177.4" reads as "0.177.4". */
export const shortVersion = (v: string | null | undefined) => v?.replace(/^(codex-cli|gemini|claude)\s+/i, "") ?? null;
