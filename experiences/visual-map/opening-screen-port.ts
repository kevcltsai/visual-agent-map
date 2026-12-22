import { Notice } from "obsidian";
import {
  dropQuestion,
  holdQuestion,
  normalizeBeginnerGuide,
  showExampleEntry,
  type BeginnerGuideState
} from "../../core/beginner-guide";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { ExampleReaderModal } from "./example-reader";
import type { MapChatHost } from "./map-chat-types";
import type { MapChatPanel } from "./map-chat";
import { exampleForLanguage } from "./onboarding-example";

const PROVIDERS = ["codex", "claude"] as const;

/**
 * What the opening screen asks of the view: the empty-map button, the example line and the question held back while no AI tool is
 * there (`settings.beginnerGuide`, the plugin's data.json). Opening the example shows the view-only reader; "use my topic" only
 * fills an empty message field, or puts the cursor back when the user has typed something. The user's own key is the only thing
 * that starts a turn.
 */
export function openingScreenHost(
  plugin: VisualAgentMapPlugin,
  chat: () => MapChatPanel | null,
  blank: { startBlankMap(): void }
): Pick<MapChatHost, "createEmptyMap" | "exampleEntry" | "savedQuestion" | "bookAiBlocked"> {
  const example = () => exampleForLanguage(plugin.settings.language);
  const now = (): BeginnerGuideState => normalizeBeginnerGuide(plugin.settings.beginnerGuide);
  const update = (rule: (state: BeginnerGuideState) => BeginnerGuideState): void => {
    const before = now();
    const next = rule(before);
    if (next === before) return;
    plugin.settings.beginnerGuide = next;
    void plugin.saveSettings();
  };
  return {
    createEmptyMap: () => blank.startBlankMap(),
    exampleEntry: {
      visible: () =>
        showExampleEntry(now(), {
          hero: !!chat()?.isHero,
          hasExample: !!example(),
          usageAgreed: plugin.settings.codexUsageNoticeSeen || plugin.settings.claudeUsageNoticeSeen,
          // What the last look for the tools found: the model menu looks when the panel is built, a redraw never does.
          aiMissing: PROVIDERS.every(provider => plugin.modelDiscoveryState(provider).status === "missing")
        }),
      open: () => {
        const shown = example();
        if (!shown) return;
        const useMine = (): void => {
          const panel = chat();
          if (panel?.draft.trim()) panel.focusInput();
          else panel?.fillDraft(shown.firstSentence, shown.slot);
        };
        new ExampleReaderModal(plugin.app, shown, useMine).open();
      },
      dismiss: () => update(state => ({ ...state, exampleClosed: true })),
      lookAgain: () => PROVIDERS.forEach(provider => void plugin.refreshModelDiscovery(provider))
    },
    savedQuestion: {
      text: () => now().pendingQuestion.trim(),
      hold: text => update(state => holdQuestion(state, text)),
      drop: () => update(dropQuestion)
    },
    // The setup card alone does not say that the typed words are still there. (An ordinary message has this notice already.)
    bookAiBlocked: () => {
      const blocked = plugin.bookAiBlocked();
      if (blocked) new Notice(t("ui.map_chat_not_sent_draft"));
      return blocked;
    }
  };
}
