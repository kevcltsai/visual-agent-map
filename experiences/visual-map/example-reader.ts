import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { ExampleMap } from "./example-map";
import { ExampleNote } from "./example-note";
import type { ExampleCard, OnboardingExample } from "./onboarding-example";

/**
 * Shows a finished example, view only: the sentence that was typed and the map it made. It draws from the example's own data and
 * holds no map session, repository or AI port, so opening it creates no file in the vault, makes no AI call, and nothing in it can
 * be changed. A card with a finished note shows it in the place of the map, one of the two at a time. "Use my topic" only hands the sentence back (`useMine`): filling the field is the caller's job and nothing is sent.
 */
export class ExampleReaderModal extends Modal {
  private map: ExampleMap | null = null;
  private note: ExampleNote | null = null;
  constructor(
    app: App,
    private readonly example: OnboardingExample,
    private readonly useMine: () => void
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl, titleEl } = this;
    this.modalEl.addClass("vam-example-reader");
    contentEl.empty();
    // The title is for screen readers: on screen the sentence below says what this is.
    titleEl.addClass("vam-sr-only");
    titleEl.setText(this.example.cards[0].title);
    if (this.example.testData)
      contentEl.createDiv({ cls: "vam-example-badge", text: t("ui.guide_example_test_badge") });
    const said = contentEl.createDiv({ cls: "vam-example-said" });
    said.createDiv({ cls: "vam-example-who", text: t("ui.guide_example_you") });
    said.createDiv({ text: this.example.firstSentence });
    this.map = new ExampleMap(contentEl, this.example, card => this.read(card));
    const use = this.map.bar.createEl("button", {
      cls: "mod-cta",
      text: t("ui.guide_example_use_mine"),
      attr: { type: "button" }
    });
    use.addEventListener("click", () => {
      this.close();
      this.useMine();
    });
  }
  private read(card: ExampleCard): void {
    if (!this.map || this.note) return;
    this.map.covered = true;
    this.modalEl.addClass("is-reading");
    this.note = new ExampleNote(this.app, this.contentEl, this.map.bar, card, () => this.backToMap());
  }
  private backToMap(): void {
    this.note?.dispose();
    this.note = null;
    this.modalEl.removeClass("is-reading");
    this.map?.uncover();
  }
  /** Obsidian's Modal binds Escape to `onEscapeKey` (not in obsidian.d.ts; see plain-tab-modal.ts): from the note it goes back to the map. */
  onEscapeKey(): void {
    if (this.note) this.backToMap();
    else this.close();
  }
  onClose(): void {
    this.note?.dispose();
    this.note = null;
    this.map?.dispose();
    this.map = null;
    this.contentEl.empty();
  }
}
