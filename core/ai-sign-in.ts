import type { AiProviderId } from "../ai/providers/provider";

/** Whether an AI tool is signed in, as the tool itself says. "unknown" (an older tool, a time-out, any other answer) never stops anyone. */
export type AiSignIn = "in" | "out" | "unknown";

/** The tool's own local status command: it reads the stored sign-in and makes no AI call. */
export const SIGN_IN_STATUS_ARGS: Record<AiProviderId, readonly string[]> = {
  codex: ["login", "status"],
  claude: ["auth", "status"]
};

/**
 * Reads the answer of the status command. Only a plain "not signed in" counts as "out": an exit code alone may also mean that the
 * tool does not know the command. The output can name the account, so it is only matched here, never kept or logged.
 */
export function readSignIn(provider: AiProviderId, code: number | null, output: string): AiSignIn {
  if (code === 0) return "in";
  const out = provider === "codex" ? /\bnot logged in\b/i : /"loggedIn"\s*:\s*false/;
  return code === 1 && out.test(output) ? "out" : "unknown";
}

/** What looking for a usable AI tool found: one to use, none installed, or installed ones that are not signed in. */
export type AiSetupLook =
  | { state: "ready" }
  | { state: "missing"; tools: readonly AiProviderId[] }
  | { state: "signed-out"; tools: readonly AiProviderId[] };
