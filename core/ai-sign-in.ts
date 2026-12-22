import type { AiProviderId } from "../ai/providers/provider";

/** Whether an AI tool is signed in, as the tool itself says. "unknown" (an older tool, a time-out, any other answer) never stops anyone. */
export type AiSignIn = "in" | "out" | "unknown";

/** The tool's own local status command: it reads the stored sign-in and makes no AI call. */
export const SIGN_IN_STATUS_ARGS: Record<AiProviderId, readonly string[]> = {
  codex: ["login", "status"],
  claude: ["auth", "status"]
};
const SIGN_IN_ARGS: Record<AiProviderId, string> = { codex: "login", claude: "auth login" };

/**
 * Reads the answer of the status command. Only a plain "not signed in" counts as "out": an exit code alone may also mean that the
 * tool does not know the command. The output can name the account, so it is only matched here, never kept or logged.
 */
export function readSignIn(provider: AiProviderId, code: number | null, output: string): AiSignIn {
  if (code === 0) return "in";
  const out = provider === "codex" ? /\bnot logged in\b/i : /"loggedIn"\s*:\s*false/;
  return code === 1 && out.test(output) ? "out" : "unknown";
}

/**
 * The official install command (macOS and Linux) followed by the tool's sign-in, as one line. The tool is called by its full path:
 * the terminal that ran the installer does not have it on its PATH yet. CODEX_NON_INTERACTIVE skips the installer's own questions.
 */
const UNIX_INSTALL_COMMAND: Record<AiProviderId, string> = {
  codex:
    "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh && ~/.local/bin/codex " +
    SIGN_IN_ARGS.codex,
  claude: "curl -fsSL https://claude.ai/install.sh | bash && ~/.local/bin/claude " + SIGN_IN_ARGS.claude
};

/**
 * The same for Windows, to paste in PowerShell. The official installer runs in a PowerShell of its own, so an `exit` in it does not
 * close the user's window before the sign-in; the paths are where the installers put the tools.
 */
const WINDOWS_INSTALL_COMMAND: Record<AiProviderId, string> = {
  codex:
    "$env:CODEX_NON_INTERACTIVE='1'; " +
    'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"; ' +
    `& "$env:LOCALAPPDATA\\Programs\\OpenAI\\Codex\\bin\\codex.exe" ${SIGN_IN_ARGS.codex}`,
  claude:
    'powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"; ' +
    `& "$env:USERPROFILE\\.local\\bin\\claude.exe" ${SIGN_IN_ARGS.claude}`
};

export const installCommand = (provider: AiProviderId, windows: boolean): string =>
  (windows ? WINDOWS_INSTALL_COMMAND : UNIX_INSTALL_COMMAND)[provider];

/** The command that signs in to a tool that is installed at `executable`. */
export function signInCommand(provider: AiProviderId, executable: string, windows: boolean): string {
  // PowerShell runs a quoted path only after `&`, and a quote inside single quotes is written twice.
  if (windows) return `& '${executable.replace(/'/g, "''")}' ${SIGN_IN_ARGS[provider]}`;
  const quoted = /^[\w@%+=:,./-]+$/.test(executable) ? executable : `'${executable.replace(/'/g, `'\\''`)}'`;
  return `${quoted} ${SIGN_IN_ARGS[provider]}`;
}

/** One line of the setup card: a tool, and the command to paste for it. */
export interface AiSetupOption {
  provider: AiProviderId;
  command: string;
}
/** What looking for a usable AI tool found: one to use, none installed, or installed ones that are not signed in. */
export type AiSetupLook =
  | { state: "ready" }
  | { state: "missing"; options: AiSetupOption[] }
  | { state: "signed-out"; options: AiSetupOption[] };
