import {
  closeTipsOnScreen,
  dropQuestion,
  heldQuestion,
  holdQuestion,
  normalizeBeginnerGuide,
  questionWentOut,
  type BeginnerGuideState
} from "../../core/beginner-guide";
import { checkBookAi } from "../../core/book-ai-tools";
import type VisualAgentMapPlugin from "../../main";
import type { MapChatHost } from "./map-chat-types";

/**
 * Beginner tips, step 2: the question the opening screen could not send because no AI tool was found. It is one field of the plugin's
 * settings (`beginnerGuide.pendingQuestion`, the plugin's data.json in the vault's config folder), so it is still there after a restart.
 * This port keeps and forgets it; the user's own key is the only thing that starts a turn.
 */
export function savedQuestionHost(plugin: VisualAgentMapPlugin): NonNullable<MapChatHost["savedQuestion"]> {
  const now = (): BeginnerGuideState => normalizeBeginnerGuide(plugin.settings.beginnerGuide);
  /** Every tip on screen goes with a change, in other panes too; the panel that made it draws its own line again. */
  const change = (next: BeginnerGuideState, before: BeginnerGuideState): void => {
    if (next === before) return;
    plugin.settings.beginnerGuide = next;
    void plugin.saveSettings();
    closeTipsOnScreen();
  };
  const update = (rule: (state: BeginnerGuideState) => BeginnerGuideState): void => {
    const before = now();
    change(rule(before), before);
  };
  return {
    text: () => heldQuestion(now()),
    // The same check a send makes (installed, not signed in); which tool it is does not matter here.
    aiFound: () =>
      checkBookAi({
        codexInstalled: plugin.codexDiagnostic().installed,
        claudeInstalled: plugin.claudeDiagnostic().installed,
        modelChosen: true
      }) !== "none",
    hold: text => update(state => holdQuestion(state, text)),
    drop: () => update(dropQuestion),
    wentOut: () => update(questionWentOut)
  };
}
