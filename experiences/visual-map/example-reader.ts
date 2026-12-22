import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { ExampleMap } from "./example-map";
import type { OnboardingExample } from "./onboarding-example";

/**
 * Shows a finished example, view only: the sentence that was typed and the map it made. It draws from the example's own data and
 * holds no map session, repository or AI port, so opening it creates no file in the vault, makes no AI call, and nothing in it can
 * be changed. "Use my topic" only hands the sentence back (`useMine`): filling the field is the caller's job and nothing is sent.
 */
export class ExampleReaderModal extends Modal {
  private map: ExampleMap | null = null;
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
    const head = contentEl.createDiv({ cls: "vam-example-head" });
    const said = head.createDiv({ cls: "vam-example-said" });
    said.createDiv({ cls: "vam-example-who", text: t("ui.guide_example_you") });
    said.createDiv({ text: this.example.firstSentence });
    if (this.example.testData) head.createDiv({ cls: "vam-example-badge", text: t("ui.guide_example_test_badge") });
    this.map = new ExampleMap(contentEl, this.example);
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
  onClose(): void {
    this.map?.dispose();
    this.map = null;
    this.contentEl.empty();
  }
}
