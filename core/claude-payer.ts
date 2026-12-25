import { t } from "../i18n";
import type { ProcessEnvironment } from "./ai-runtime-service";

/** Who pays for the calls to Claude Code: the account it is signed in to (the default), or the user's own Anthropic API key. */
export type ClaudePayer = "account" | "apiKey";

export interface ClaudePayerSettings {
  claudePayer: ClaudePayer;
  /** The key's name in Obsidian's secret storage. The key itself is never in VAM's settings. */
  claudeApiKeySecret: string;
}

/** Obsidian's `App.secretStorage`, the part that is read. */
export interface SecretReader {
  getSecret(id: string): string | null;
}

/** What a header and an environment variable can carry. A key with anything else in it cannot be a real one. */
const USABLE_KEY = /^[\x21-\x7e]+$/;

/** The chosen key on this computer: null when none is chosen, or when the settings came from a computer that has it and this one does not. */
export function storedApiKey(settings: ClaudePayerSettings, secrets: SecretReader): string | null {
  if (!settings.claudeApiKeySecret) return null;
  try {
    return secrets.getSecret(settings.claudeApiKeySecret)?.trim() || null;
  } catch {
    // The saved name is not one Obsidian accepts.
    return null;
  }
}

/** The key the next Claude call pays with; undefined: the signed-in account. Throws instead of falling back to the account. */
export function claudeCallKey(settings: ClaudePayerSettings, secrets: SecretReader): string | undefined {
  if (settings.claudePayer !== "apiKey") return undefined;
  const key = storedApiKey(settings, secrets);
  if (!key) throw new Error(t("error.claude_key_missing"));
  if (!USABLE_KEY.test(key)) throw new Error(t("error.claude_key_invalid"));
  return key;
}

/** Each of these would make Claude Code pay another way, or send the key to another host than Anthropic's. */
const OTHER_WAYS =
  /^(?:ANTHROPIC_(?:API_KEY|AUTH_TOKEN|BASE_URL|CUSTOM_HEADERS)|CLAUDE_CONFIG_DIR|CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD))$/i;

/**
 * Marks of a Claude session that Obsidian was started from (by a script or an agent). With them Claude Code reports VAM's call as that
 * app's own, and the monthly API credits of a Claude plan cover `claude -p` but not Claude Code or its desktop app.
 */
const SESSION_MARKS =
  /^(?:CLAUDECODE|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(?:ENTRYPOINT|CHILD_SESSION|SESSION_ID|SIMPLE))$/i;

/**
 * `configDirectory`: a folder of VAM's own in place of the user's `~/.claude`. An `env` entry in the user's `~/.claude.json` would
 * otherwise replace the key or send it to another host, and `--setting-sources ""` does not stop that file (Claude Code 2.1.358).
 */
export function apiKeyEnvironment(
  environment: ProcessEnvironment,
  key: string,
  configDirectory: string
): ProcessEnvironment {
  const kept = Object.entries(environment).filter(([name]) => !OTHER_WAYS.test(name) && !SESSION_MARKS.test(name));
  return { ...Object.fromEntries(kept), ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: configDirectory };
}

/** "unchecked": Anthropic could not be asked, which says nothing about the key. */
export type ApiKeyCheck = "ok" | "invalid" | "unchecked";

/** Asks Anthropic whether the key is accepted, without sending a prompt. It does not tell whether the key has credit left. */
export async function checkApiKey(
  key: string,
  request: (request: {
    url: string;
    method: "GET";
    headers: Record<string, string>;
    throw: false;
  }) => Promise<{ status: number }>
): Promise<ApiKeyCheck> {
  if (!USABLE_KEY.test(key)) return "invalid";
  try {
    const { status } = await request({
      url: "https://api.anthropic.com/v1/models",
      method: "GET",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      throw: false
    });
    return status === 200 ? "ok" : status === 401 || status === 403 ? "invalid" : "unchecked";
  } catch {
    return "unchecked";
  }
}
