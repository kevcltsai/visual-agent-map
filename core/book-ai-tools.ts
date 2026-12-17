import { FALLBACK_MODEL } from "../ai/model-resolution";

/** The model a user with only Claude Code gets when they never chose one (Sonnet, not Opus). */
export const CLAUDE_ONLY_MODEL = "claude:sonnet";

/** What the book entries find when they check the AI tools before asking anything. */
export type BookAiCheck = "ready" | "none" | "use-claude";

/**
 * True when the owner picked the model themselves: the choice was saved from the chat box, or the saved model is not the
 * default one (an older install may have chosen before the flag existed).
 */
export function modelChosenExplicitly(settings: { cliModel: string; cliModelChosen?: boolean }): boolean {
  return settings.cliModelChosen === true || settings.cliModel !== FALLBACK_MODEL;
}

/**
 * The check before a book is asked about: neither tool found is "none" (the setup card comes first); only Claude Code found
 * and no model chosen by the owner is "use-claude" (the shared model becomes Claude Sonnet); anything else is "ready".
 */
export function checkBookAi(input: {
  codexInstalled: boolean;
  claudeInstalled: boolean;
  settings: { cliModel: string; cliModelChosen?: boolean };
}): BookAiCheck {
  if (!input.codexInstalled && !input.claudeInstalled) return "none";
  if (!input.codexInstalled && input.claudeInstalled && !modelChosenExplicitly(input.settings)) return "use-claude";
  return "ready";
}
