/** The model a user with only Claude Code gets when they never chose one (Sonnet, not Opus). */
export const CLAUDE_ONLY_MODEL = "claude:sonnet";

/** What the book entries find when they check the AI tools before asking anything. */
export type BookAiCheck = "ready" | "none" | "use-claude";

/**
 * The check before a book is asked about: neither tool found is "none" (the setup card comes first); only Claude Code found
 * and no model chosen by the owner (`modelChosen`, told by the model choices) is "use-claude" (the shared model becomes Claude Sonnet); anything else is "ready".
 */
export function checkBookAi(input: {
  codexInstalled: boolean;
  claudeInstalled: boolean;
  modelChosen: boolean;
}): BookAiCheck {
  if (!input.codexInstalled && !input.claudeInstalled) return "none";
  if (!input.codexInstalled && input.claudeInstalled && !input.modelChosen) return "use-claude";
  return "ready";
}
