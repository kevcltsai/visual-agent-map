import { t, type TranslationKey } from "../../i18n";
import { drawMapChatExampleThumb } from "./map-chat-example-thumbs";

/** One tile of the opening screen: a small picture of its result, a label, and the sentence a click puts in the field. */
export interface ExampleTile {
  book: boolean;
  thumb: Parameters<typeof drawMapChatExampleThumb>[1];
  label: TranslationKey;
  prompt: TranslationKey;
  slot: TranslationKey;
}
/** The opening screen's tiles: each fills the field with a sentence and selects its one blank (`fill`), so typing replaces it. */
export function renderExampleTiles(
  parent: HTMLElement,
  tiles: readonly ExampleTile[],
  fill: (text: string, slot: string, book: boolean) => void
): void {
  parent.empty();
  for (const example of tiles) {
    const button = parent.createEl("button", {
      cls: "vam-map-chat-example",
      attr: { type: "button", title: t(example.prompt) }
    });
    // The picture shows the result the sentence builds; the label sits under it and the sentence it fills is the tooltip.
    const picture = button.createSpan({ cls: "vam-map-chat-example-thumb", attr: { "aria-hidden": "true" } });
    drawMapChatExampleThumb(picture, example.thumb);
    const caption = button.createSpan({ cls: "vam-map-chat-example-caption" });
    caption.createSpan({ cls: "vam-map-chat-example-name", text: t(example.label) });
    // A click only fills the field; sending is the owner's own Enter or send key.
    button.addEventListener("click", () => fill(t(example.prompt), t(example.slot), example.book));
  }
}
