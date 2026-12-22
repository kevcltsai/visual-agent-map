import { tipsOnScreen } from "../../core/beginner-guide";
import { t, type TranslationKey } from "../../i18n";
import { drawMapChatExampleThumb } from "./map-chat-example-thumbs";
import type { MapChatHost } from "./map-chat-types";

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
/** What takes a drawn line away, by the element it is drawn in: one entry per panel in `tipsOnScreen`, replaced at every redraw. */
const lineClosers = new WeakMap<HTMLElement, () => void>();
function clearLine(parent: HTMLElement): void {
  const closer = lineClosers.get(parent);
  if (closer) tipsOnScreen.delete(closer);
  lineClosers.delete(parent);
  parent.empty();
  parent.hidden = true;
  parent.addClass("is-hidden");
}
/**
 * The one beginner tip between the message field and the tiles: a text link that opens the finished example and a key that closes
 * just this line. Nothing in it runs an AI or sends. Opening the example keeps the line; the close key and the first message sent
 * (`entry.seen`) take it away, in every pane that shows it. `entry` is absent (or not visible) when there is nothing to show.
 */
export function renderExampleEntryLine(parent: HTMLElement, entry: MapChatHost["exampleEntry"] | undefined): void {
  clearLine(parent);
  if (!entry?.visible()) return;
  openLine(parent);
  const link = parent.createEl("button", {
    cls: "vam-map-chat-example-link",
    text: t("ui.guide_example_entry"),
    attr: { type: "button" }
  });
  link.addEventListener("click", () => entry.open());
  closeKey(parent, () => entry.dismiss());
}
/**
 * The same line while a question is kept: what happened to it and the next step, connecting an AI or pressing send. The close key
 * forgets the kept question; the words in the message field stay, they are the user's.
 */
export function renderSavedQuestionLine(
  parent: HTMLElement,
  saved: Pick<NonNullable<MapChatHost["savedQuestion"]>, "aiFound" | "drop">
): void {
  clearLine(parent);
  openLine(parent);
  parent.createSpan({
    cls: "vam-map-chat-saved-question",
    text: t(saved.aiFound() ? "ui.guide_ready_to_send" : "ui.guide_saved_question")
  });
  closeKey(parent, () => saved.drop());
}
function openLine(parent: HTMLElement): void {
  parent.hidden = false;
  parent.removeClass("is-hidden");
  const closer = (): void => clearLine(parent);
  lineClosers.set(parent, closer);
  tipsOnScreen.add(closer);
}
function closeKey(parent: HTMLElement, dismiss: () => void): void {
  const close = parent.createEl("button", {
    cls: "vam-map-chat-example-dismiss",
    text: "✕",
    attr: { type: "button", "aria-label": t("ui.guide_dismiss") }
  });
  close.addEventListener("click", () => {
    dismiss();
    clearLine(parent);
  });
}
