import { normalizeBeginnerGuide, showExampleEntry } from "../../core/beginner-guide";
import type VisualAgentMapPlugin from "../../main";
import { ExampleReaderModal } from "./example-reader";
import type { MapChatHost } from "./map-chat-types";
import type { MapChatPanel } from "./map-chat";
import { exampleForLanguage } from "./onboarding-example";

/**
 * What the opening screen asks of the view: the empty-map button and the example line (beginner tips, step 1b). What it remembers is `settings.beginnerGuide.seen.example`: opening the
 * example, closing the line, or the first message sent all count as seen. Opening shows the view-only reader; "do this with my topic"
 * only fills the message field (the panel's `fillDraft`), nothing is sent.
 */
export function openingScreenHost(
  plugin: VisualAgentMapPlugin,
  chat: () => MapChatPanel | null,
  blank: { startBlankMap(): void }
): Pick<MapChatHost, "createEmptyMap" | "exampleEntry"> {
  const example = () => exampleForLanguage(plugin.settings.language);
  const markSeen = (): void => {
    const guide = normalizeBeginnerGuide(plugin.settings.beginnerGuide);
    if (guide.seen.example) return;
    plugin.settings.beginnerGuide = { ...guide, seen: { ...guide.seen, example: true } };
    void plugin.saveSettings();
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
      markSeen();
      new ExampleReaderModal(plugin.app, shown, () => chat()?.fillDraft(shown.firstSentence, shown.slot)).open();
    },
    dismiss: markSeen,
    seen: markSeen
  };
  return { createEmptyMap: () => blank.startBlankMap(), exampleEntry };
}
