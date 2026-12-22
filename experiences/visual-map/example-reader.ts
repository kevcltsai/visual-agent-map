import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { exampleChildren, type ExampleCard, type OnboardingExample } from "./onboarding-example";

/**
 * Reads a finished example, view only. It draws from the example's own data and holds no map session, repository or AI port, so
 * opening it creates no file in the vault, makes no AI call, and nothing in it can be changed; closing it leaves the opening
 * screen as it was. "Do this with my topic" only hands the sentence back (`useMine`): filling the field is the caller's job and
 * nothing is sent.
 */
export class ExampleReaderModal extends Modal {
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
    const root = exampleChildren(this.example, null)[0];
    titleEl.setText(root?.title ?? "");
    if (this.example.testData)
      contentEl.createDiv({ cls: "vam-example-badge", text: t("ui.guide_example_test_badge") });
    const body = contentEl.createDiv({ cls: "vam-example-body" });
    this.drawChat(body.createDiv({ cls: "vam-example-chat", attr: { role: "log" } }));
    this.drawTree(body.createDiv({ cls: "vam-example-tree" }));
    const foot = contentEl.createDiv({ cls: "vam-example-foot" });
    foot.createSpan({ cls: "vam-example-note", text: t("ui.guide_example_note") });
    const use = foot.createEl("button", {
      cls: "mod-cta",
      text: t("ui.guide_example_use_mine"),
      attr: { type: "button" }
    });
    use.addEventListener("click", () => {
      this.close();
      this.useMine();
    });
    const leave = foot.createEl("button", {
      cls: "vam-example-leave",
      text: t("ui.guide_example_leave"),
      attr: { type: "button" }
    });
    leave.addEventListener("click", () => this.close());
  }
  onClose(): void {
    this.contentEl.empty();
  }
  private drawChat(parent: HTMLElement): void {
    for (const turn of this.example.turns) {
      const user = parent.createDiv({ cls: "vam-example-turn is-user" });
      user.createDiv({ cls: "vam-example-who", text: t("ui.guide_example_you") });
      user.createDiv({ text: turn.user });
      const ai = parent.createDiv({ cls: "vam-example-turn is-ai" });
      ai.createDiv({ cls: "vam-example-who", text: t("ui.guide_example_ai") });
      ai.createDiv({ text: turn.assistant });
    }
  }
  private drawTree(parent: HTMLElement): void {
    for (const card of exampleChildren(this.example, null)) this.drawCard(parent, card);
  }
  /** A card is a closed disclosure: its title and summary show, its note opens on a click. Children sit inside it. */
  private drawCard(parent: HTMLElement, card: ExampleCard): void {
    const box = parent.createEl("details", { cls: "vam-example-card" });
    box.open = card.parentId === null;
    const head = box.createEl("summary");
    head.createSpan({ cls: "vam-example-card-title", text: card.title });
    head.createSpan({ cls: "vam-example-card-summary", text: card.summary });
    box.createDiv({ cls: "vam-example-card-note", text: card.note });
    const children = exampleChildren(this.example, card.id);
    if (children.length) {
      const list = box.createDiv({ cls: "vam-example-children" });
      for (const child of children) this.drawCard(list, child);
    }
  }
}
