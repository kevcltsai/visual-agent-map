import { modelChosenExplicitly, useClaudeSonnet } from "./model-choices";
import { checkBookAi } from "../../core/book-ai-tools";
import type VisualAgentMapPlugin from "../../main";
import { BookAiSetupModal } from "../../ui/settings-tab";

/**
 * The check every book entry makes before it asks anything. Neither tool found: the setup card with both options opens and
 * true comes back (the caller stops, keeping what the user typed). Only Claude Code found and no model chosen by the owner:
 * the shared model becomes Claude Sonnet, and the start card says so (`plugin.bookClaudeAuto`).
 */
export function bookAiBlocked(plugin: VisualAgentMapPlugin): boolean {
  const check = checkBookAi({
    codexInstalled: plugin.codexDiagnostic().installed,
    claudeInstalled: plugin.claudeDiagnostic().installed,
    modelChosen: modelChosenExplicitly(plugin.settings)
  });
  if (check === "none") {
    new BookAiSetupModal(
      plugin.app,
      { codex: plugin.codexDiagnostic().executable, claude: plugin.claudeDiagnostic().executable },
      () => {
        void plugin.refreshModelDiscovery("codex");
        void plugin.refreshModelDiscovery("claude");
      }
    ).open();
    return true;
  }
  if (check === "use-claude") {
    plugin.bookClaudeAuto = true;
    void useClaudeSonnet(plugin);
  }
  return false;
}
