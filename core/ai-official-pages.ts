import type { AiProviderId } from "../ai/providers/provider";

/**
 * The makers' own pages for installing a tool and signing in to it. VAM never repeats their steps: those change, and a copy goes stale.
 * The only place these addresses are kept in the code; README and INSTALL link to the same English pages (checked by a test).
 */
const PAGES: Record<AiProviderId, Record<AiOfficialPage, string>> = {
  codex: { install: "https://learn.chatgpt.com/docs/codex/cli", "sign-in": "https://learn.chatgpt.com/docs/auth" },
  claude: {
    install: "https://code.claude.com/docs/en/setup",
    "sign-in": "https://code.claude.com/docs/en/authentication"
  }
};
export type AiOfficialPage = "install" | "sign-in";

/** The page in the interface language where the maker has one (Claude Code does, for every language VAM has), else in English. */
export function aiOfficialPage(provider: AiProviderId, page: AiOfficialPage, language: string): string {
  return PAGES[provider][page].replace("/docs/en/", `/docs/${language}/`);
}
