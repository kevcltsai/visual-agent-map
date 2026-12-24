import { Modal, Setting, type App, type TextAreaComponent, type TextComponent } from "obsidian";
import { t } from "../../i18n";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX, type PlainTab } from "../../core/plain-language/tabs";
import {
  renderPlainTemplateList,
  type PlainTemplateList,
  type PlainTemplateStore
} from "../../ui/plain-templates-list";
import type { PlainTabDraft } from "./plain-view";

/**
 * Adds a tab or changes one: its name and its tone. A template (the user's list, kept in the settings) only fills the two
 * fields; 編輯範本 after the chips edits, adds and deletes templates right here.
 */
export class PlainTabModal extends Modal {
  private answer: PlainTabDraft | null = null;
  /** The editable template list while 編輯範本 shows it. */
  private editor: PlainTemplateList | null = null;
  constructor(
    app: App,
    private readonly tab: PlainTab | undefined,
    private readonly templates: PlainTemplateStore,
    private readonly resolve: (answer: PlainTabDraft | null) => void
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t(this.tab ? "ui.plain_dialog_edit_title" : "ui.plain_dialog_add_title"));
    let name!: TextComponent;
    let tone!: TextAreaComponent;
    const templates = new Setting(contentEl)
      .setName(t("ui.plain_dialog_templates"))
      .setClass("vam-plain-templates-row");
    // 編輯範本 swaps the chips for the editable list, in this dialog; 完成 brings back the chips as the list now is.
    const list = contentEl.createDiv("vam-plain-templates-edit");
    list.hidden = true;
    templates.settingEl.after(list);
    const chips = (): void => {
      templates.controlEl.empty();
      for (const template of this.templates.list()) {
        const chip = templates.controlEl.createEl("button", { text: template.name });
        chip.addEventListener("click", () => {
          name.setValue(template.name);
          tone.setValue(template.tone);
        });
      }
      const edit = templates.controlEl.createEl("a", {
        text: t("ui.plain_templates_edit_list"),
        cls: "vam-field-link",
        attr: { href: "#", role: "button" }
      });
      edit.addEventListener("click", (event: Event) => {
        event.preventDefault();
        templates.controlEl.empty();
        list.hidden = false;
        this.editor = renderPlainTemplateList(list.createDiv(), this.templates);
        const done = list.createEl("button", { text: t("ui.plain_templates_done"), cls: "vam-plain-templates-done" });
        done.addEventListener("click", () => {
          this.editor = null;
          list.empty();
          list.hidden = true;
          chips();
        });
      });
    };
    chips();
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
  /**
   * Obsidian's Modal binds Escape to `onEscapeKey` (not in obsidian.d.ts) and runs it before the page sees the key: with a
   * template row open, Escape closes only that row, so the tab's half-typed name and tone stay. Claimed, as Obsidian's own does.
   */
  onEscapeKey(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!this.editor?.closeEditor()) this.close();
  }
  onClose(): void {
    this.contentEl.empty();
    this.resolve(this.answer);
  }
}
