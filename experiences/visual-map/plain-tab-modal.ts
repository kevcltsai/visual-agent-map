import { Modal, Setting, type App, type TextAreaComponent, type TextComponent } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX, type PlainTab } from "../../core/plain-language/tabs";
import type { PlainTabDraft } from "./plain-view";

const TEMPLATES = ["plain", "kid", "friend"] as const;

/** Adds a tab or changes one: its name and its tone. A template only fills the two fields. */
export class PlainTabModal extends Modal {
  private answer: PlainTabDraft | null = null;
  constructor(
    app: App,
    private readonly tab: PlainTab | undefined,
    private readonly resolve: (answer: PlainTabDraft | null) => void
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t(this.tab ? "ui.plain_dialog_edit_title" : "ui.plain_dialog_add_title"));
    let name!: TextComponent;
    let tone!: TextAreaComponent;
    const templates = new Setting(contentEl).setName(t("ui.plain_dialog_templates"));
    for (const id of TEMPLATES)
      templates.addButton(button =>
        button.setButtonText(t(`ui.plain_template_${id}`)).onClick(() => {
          name.setValue(t(`ui.plain_template_${id}`));
          tone.setValue(t(`ui.plain_template_${id}_tone`));
        })
      );
    new Setting(contentEl).setName(t("ui.plain_dialog_name")).addText(text => {
      name = text.setValue(this.tab?.name ?? "");
      text.inputEl.setAttr("maxlength", String(PLAIN_NAME_MAX));
    });
    new Setting(contentEl)
      .setName(t("ui.plain_dialog_tone"))
      .setClass("vam-plain-tone")
      .addTextArea(text => {
        tone = text.setPlaceholder(t("ui.plain_dialog_tone_ph")).setValue(this.tab?.instruction ?? "");
        text.inputEl.setAttr("maxlength", String(PLAIN_INSTRUCTION_MAX));
        text.inputEl.rows = 4;
      });
    new Setting(contentEl)
      .addButton(button => button.setButtonText(t("ui.cancel")).onClick(() => this.close()))
      .addButton(button =>
        button
          .setButtonText(t(this.tab ? "ui.save" : "ui.plain_dialog_add"))
          .setCta()
          .onClick(() => {
            const draft = { name: name.getValue().replace(/\s+/g, " ").trim(), instruction: tone.getValue().trim() };
            // Both are needed: the empty field is where the cursor goes.
            if (!draft.name) return name.inputEl.focus();
            if (!draft.instruction) return tone.inputEl.focus();
            this.answer = draft;
            this.close();
          })
      );
  }
  onClose(): void {
    this.contentEl.empty();
    this.resolve(this.answer);
  }
}
