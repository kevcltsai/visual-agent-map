import { closeTipsOnScreen, normalizeBeginnerGuide, showExampleEntry } from "../../core/beginner-guide";
import type VisualAgentMapPlugin from "../../main";
import { ExampleReaderModal } from "./example-reader";
import type { MapChatHost } from "./map-chat-types";
import type { MapChatPanel } from "./map-chat";
import { exampleForLanguage } from "./onboarding-example";
import { savedQuestionHost } from "./saved-question-port";

/**
 * What the opening screen asks of the view: the empty-map button, the kept question (saved-question-port.ts) and the example line (beginner tips, step 1b). What the line remembers is
 * `settings.beginnerGuide.seen.example`: closing the line or the first message sent counts as seen, opening the example does not.
 * Opening shows the view-only reader; "do this with my topic" only fills the message field (the panel's `fillDraft`), or, when the
 * user has already typed something, leaves those words alone and puts the cursor back there. Nothing is sent.
 */
export function openingScreenHost(
  plugin: VisualAgentMapPlugin,
  chat: () => MapChatPanel | null,
  blank: { startBlankMap(): void }
): Pick<MapChatHost, "createEmptyMap" | "exampleEntry" | "savedQuestion"> {
  const example = () => exampleForLanguage(plugin.settings.language);
  const markSeen = (): void => {
    const guide = normalizeBeginnerGuide(plugin.settings.beginnerGuide);
    if (guide.seen.example) return;
    plugin.settings.beginnerGuide = { ...guide, seen: { ...guide.seen, example: true } };
    void plugin.saveSettings();
    // Every line on screen goes, in other panes too: the first-card tip only ever follows a sent message, so the two never show together.
    closeTipsOnScreen();
  };
  const exampleEntry: NonNullable<MapChatHost["exampleEntry"]> = {
    visible: () =>
      showExampleEntry(normalizeBeginnerGuide(plugin.settings.beginnerGuide), {
        hero: !!chat()?.isHero,
        hasExample: !!example()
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
    dismiss: markSeen,
    seen: markSeen
  };
  return { createEmptyMap: () => blank.startBlankMap(), exampleEntry, savedQuestion: savedQuestionHost(plugin) };
}
