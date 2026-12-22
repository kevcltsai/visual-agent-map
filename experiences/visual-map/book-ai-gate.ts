import { Notice } from "obsidian";
import { t } from "../../i18n";
import { modelChosenExplicitly, useClaudeSonnet } from "./model-choices";
import { checkBookAi } from "../../core/book-ai-tools";
import type VisualAgentMapPlugin from "../../main";
import { BookAiSetupModal } from "../../ui/settings-tab";

/**
 * The check every book entry makes before it asks anything. Used by the book entries and the chat send. Neither tool found: the setup card with both options opens and
 * true comes back (the caller stops, keeping what the user typed). Only Claude Code found and no model chosen by the owner:
 * the shared model becomes Claude Sonnet. `closed` runs when the setup card is gone (the chat puts the cursor back in its field).
 */
export function bookAiBlocked(plugin: VisualAgentMapPlugin, closed?: () => void): boolean {
  const check = checkBookAi({
    codexInstalled: plugin.codexDiagnostic().installed,
    claudeInstalled: plugin.claudeDiagnostic().installed,
    modelChosen: modelChosenExplicitly(plugin.settings)
  });
  if (check === "none") {
    new BookAiSetupModal(plugin.app, () => recheckAiTools(plugin), closed).open();
    return true;
  }
  if (check === "use-claude") void useClaudeSonnet(plugin);
  return false;
}

/**
 * The setup card's "check again": looks for both tools. True when one is found (the card closes; only Claude Code and no model
 * chosen makes Claude Sonnet the shared model); false keeps the card open with its steps. Nothing is sent after a found tool.
 */
export async function recheckAiTools(plugin: VisualAgentMapPlugin): Promise<boolean> {
  await Promise.all([plugin.refreshModelDiscovery("codex"), plugin.refreshModelDiscovery("claude")]);
  const check = checkBookAi({
    codexInstalled: plugin.codexDiagnostic().installed,
    claudeInstalled: plugin.claudeDiagnostic().installed,
    modelChosen: modelChosenExplicitly(plugin.settings)
  });
  if (check === "none") return false;
  if (check === "use-claude") await useClaudeSonnet(plugin);
  // "Found", not "connected": only the install is checked, not the sign-in.
  const claude =
    check === "use-claude" ||
    !plugin.codexDiagnostic().installed ||
    plugin.currentModelChoice().model.startsWith("claude");
  new Notice(t(claude ? "ui.ai_found_claude_code_send_to_start" : "ui.ai_found_codex_send_to_start"));
  return true;
}
