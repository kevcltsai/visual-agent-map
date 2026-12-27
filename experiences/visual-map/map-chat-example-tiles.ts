import { setIcon } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { drawMapChatExampleThumb } from "./map-chat-example-thumbs";

type Thumb = Parameters<typeof drawMapChatExampleThumb>[1];

/** One tile of the opening screen: a small picture of its result, a label, and the sentence a click puts in the field. */
interface ExampleTile {
  book?: boolean;
  thumb: Thumb;
  label: TranslationKey;
  prompt: TranslationKey;
  /** The blank of the sentence, which the field selects. */
  slot: TranslationKey;
}
/** A way that opens a window VAM already has, so it needs no sentence. */
export type StartWay = "question" | "picture" | "outline" | "file";

/**
 * What a person wants to do, not how the map does it (owner 2026-12-26). In view at once, because someone who opens nothing must
 * still learn that a picture can be the start (owner 2026-12-28). Only ways that have really built a map stand here.
 */
const FIRST: readonly ExampleTile[] = [
  {
    thumb: "learn",
    label: "ui.map_chat_example_learn",
    prompt: "ui.map_chat_example_learn_prompt",
    slot: "ui.map_chat_example_learn_slot"
  },
  {
    thumb: "compare",
    label: "ui.map_chat_example_compare",
    prompt: "ui.map_chat_example_compare_prompt",
    slot: "ui.map_chat_example_compare_slot"
  },
  {
    thumb: "plan",
    label: "ui.map_chat_example_plan",
    prompt: "ui.map_chat_example_plan_prompt",
    slot: "ui.map_chat_example_plan_slot"
  },
  {
    thumb: "image",
    label: "ui.map_chat_example_image",
    prompt: "ui.map_chat_example_image_prompt",
    slot: "ui.map_chat_example_image_slot"
  },
  {
    thumb: "atomic",
    label: "ui.map_chat_example_atomic",
    prompt: "ui.map_chat_example_atomic_prompt",
    slot: "ui.map_chat_example_atomic_slot"
  },
  {
    book: true,
    thumb: "book",
    label: "ui.map_chat_example_book",
    prompt: "ui.map_chat_example_book_prompt",
    slot: "ui.map_chat_example_book_slot"
  }
];
const MORE: readonly { way: StartWay; label: TranslationKey; when: TranslationKey }[] = [
  { way: "question", label: "ui.map_chat_start_question", when: "ui.map_chat_start_question_when" },
  { way: "picture", label: "ui.map_chat_start_picture", when: "ui.map_chat_start_picture_when" },
  { way: "outline", label: "ui.map_chat_start_outline", when: "ui.map_chat_start_outline_when" },
  { way: "file", label: "ui.map_chat_start_file", when: "ui.map_chat_start_file_when" }
];

/**
 * The opening screen's ways to start. A tile fills the field with a sentence and selects its one blank (`fill`), so typing replaces
 * it; asking the AI stays the owner's own key. A row under "More ways to start" opens its window (`open`; absent: no rows, no key).
 */
export class StartWays {
  tilesEl!: HTMLDivElement;
  moreEl!: HTMLDivElement;
  toggleEl!: HTMLButtonElement;
  private opened = false;
  constructor(
    private readonly open: () => ((way: StartWay) => void) | undefined,
    private readonly fill: (text: string, slot: string, book: boolean) => void
  ) {}
  /** Whether `text` is a tile's sentence as it was filled in: VAM's words, so another way may replace them. */
  filled(text: string): boolean {
    return FIRST.some(tile => t(tile.prompt) === text.trim());
  }
  /** `buttons` adds what stands beside the key: the rows open under it, so the key stays where it was pressed and Tab goes on into them. */
  build(parent: HTMLElement, moreId: string, buttons: () => void): void {
    this.tilesEl = parent.createDiv({ cls: "vam-map-chat-examples", attr: { role: "group" } });
    this.toggleEl = parent.createEl("button", {
      cls: "vam-map-chat-more-toggle",
      attr: { type: "button", "aria-controls": moreId }
    });
    this.toggleEl.addEventListener("click", () => {
      this.opened = !this.opened;
      this.showMore();
    });
    buttons();
    this.moreEl = parent.createDiv({ cls: "vam-map-chat-more-ways", attr: { role: "group", id: moreId } });
    this.render();
  }
  /** Draws every text again, in the language of now. */
  render(): void {
    this.tilesEl.setAttr("aria-label", t("ui.map_chat_examples_label"));
    this.moreEl.setAttr("aria-label", t("ui.map_chat_start_more"));
    this.tilesEl.empty();
    this.moreEl.empty();
    for (const tile of FIRST) {
      const button = this.button(this.tilesEl, "vam-map-chat-example", tile.thumb, tile.label);
      button.setAttr("title", t(tile.prompt));
      button.addEventListener("click", () => this.fill(t(tile.prompt), t(tile.slot), tile.book ?? false));
    }
    if (this.open())
      for (const { way, label, when } of MORE) {
        const button = this.button(this.moreEl, "vam-map-chat-way", way, label, when);
        button.addEventListener("click", () => this.open()?.(way));
      }
    this.showMore();
  }
  private showMore(): void {
    const any = !!this.open();
    this.toggleEl.hidden = !any;
    this.moreEl.hidden = !any || !this.opened;
    this.toggleEl.setAttr("aria-expanded", String(this.opened));
    this.toggleEl.empty();
    this.toggleEl.createSpan({ text: t(this.opened ? "ui.map_chat_start_less" : "ui.map_chat_start_more") });
    const icon = this.toggleEl.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(icon, this.opened ? "chevron-up" : "chevron-down");
  }
  /** The picture shows the result, so it has no words; the label is under it, or beside it with one line that says when to use it. */
  private button(
    parent: HTMLElement,
    cls: string,
    thumb: Thumb,
    label: TranslationKey,
    when?: TranslationKey
  ): HTMLButtonElement {
    const button = parent.createEl("button", { cls, attr: { type: "button" } });
    const picture = button.createSpan({ cls: "vam-map-chat-example-thumb", attr: { "aria-hidden": "true" } });
    drawMapChatExampleThumb(picture, thumb);
    const caption = button.createSpan({ cls: "vam-map-chat-example-caption" });
    caption.createSpan({ cls: "vam-map-chat-example-name", text: t(label) });
    if (when) caption.createSpan({ cls: "vam-map-chat-way-when", text: t(when) });
    return button;
  }
}
