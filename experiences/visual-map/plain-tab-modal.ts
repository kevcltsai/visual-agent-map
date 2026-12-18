import { Modal, Setting, type App, type ButtonComponent } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import {
  PLAIN_EXTRA_MAX,
  PLAIN_PRESETS,
  PLAIN_PRESET_IDS,
  PLAIN_GROUP_KEYS,
  choiceOptions,
  composeInstruction,
  readChoices,
  type PlainChoices,
  type PlainPreset,
  type PlainWords
} from "../../core/plain-language/style-options";
import { PLAIN_NAME_MAX, type PlainTab } from "../../core/plain-language/tabs";
import type { PlainTabDraft } from "./plain-view";

/** The words of the composed 語氣說明, in the language of the interface. */
export const plainWords = (): PlainWords => ({
  group: group => t(`ui.plain_group_${group}` as TranslationKey),
  value: (group, value) => t(`ui.plain_opt_${group}_${value}` as TranslationKey),
  line: (group, value) => t("ui.plain_instruction_line_0_1", group, value),
  extra: text => t("ui.plain_instruction_extra_0", text),
  facts: t("ui.plain_instruction_facts")
});

export type PlainTabAnswer =
  | { kind: "save"; draft: PlainTabDraft; /** The style changed: every card is written again. */ rewrite: boolean }
  | { kind: "delete" };

/** Adds a tab (a starting point, six choices and one more sentence) or changes one; the text the AI is told is shown as it is composed. */
export class PlainTabModal extends Modal {
  private choices: PlainChoices;
  private extra: string;
  private preview: boolean;
  private name: string;
  private nameTouched: boolean;
  private dirty = false;
  private settled = false;
  private preset: PlainPreset;
  private nameInput: HTMLInputElement | null = null;
  private okButton: ButtonComponent | null = null;
  constructor(
    app: App,
    private readonly tab: PlainTab | undefined,
    private readonly resolve: (answer: PlainTabAnswer | null) => void
  ) {
    super(app);
    const stored = readChoices(tab?.options);
    this.choices = { ...stored.choices };
    this.extra = stored.extra;
    this.preview = tab?.preview ?? true;
    this.name = tab?.name ?? t("ui.plain_preset_plain");
    this.nameTouched = !!tab;
    // The template a stored tab was made from: the one whose choices it still has, else "custom".
    this.preset =
      PLAIN_PRESET_IDS.find(
        id => id !== "custom" && PLAIN_GROUP_KEYS.every(group => PLAIN_PRESETS[id][group] === this.choices[group])
      ) ?? "custom";
  }
  private compose(): string {
    return composeInstruction(this.choices, this.extra, plainWords());
  }
  private finish(answer: PlainTabAnswer | null): void {
    this.settled = true;
    this.close();
    this.resolve(answer);
  }
  /** True when saving writes every card again: the style or the preview choice differs from the stored tab's. */
  private rewrites(): boolean {
    return (
      !!this.tab &&
      this.dirty &&
      (this.draft().instruction !== this.tab.instruction || this.preview !== this.tab.preview)
    );
  }
  private refresh(): void {
    const label = !this.tab
      ? "ui.plain_dialog_add"
      : this.rewrites()
        ? "ui.plain_dialog_save"
        : "ui.plain_dialog_save_name";
    this.okButton?.setButtonText(t(label));
  }
  private applyPreset(id: PlainPreset): void {
    this.choices = { ...PLAIN_PRESETS[id] };
    this.preset = id;
    this.dirty = true;
    if (!this.nameTouched) {
      this.name = t(`ui.plain_preset_${id}` as TranslationKey).slice(0, PLAIN_NAME_MAX);
      if (this.nameInput) this.nameInput.value = this.name;
    }
    this.onOpen();
  }
  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText(t(this.tab ? "ui.plain_dialog_edit_title" : "ui.plain_dialog_add_title"));
    contentEl.createEl("p", { text: t("ui.plain_dialog_start"), cls: "vam-modal-intro" });
    const presets = contentEl.createDiv("vam-plain-presets");
    for (const id of PLAIN_PRESET_IDS) {
      const chip = presets.createEl("button", { cls: `vam-plain-preset${id === this.preset ? " is-active" : ""}` });
      chip.createEl("strong", { text: t(`ui.plain_preset_${id}` as TranslationKey) });
      chip.createSpan({ text: t(`ui.plain_preset_${id}_note` as TranslationKey) });
      chip.addEventListener("click", () => this.applyPreset(id));
    }
    new Setting(contentEl).setName(t("ui.plain_dialog_name")).addText(text => {
      this.nameInput = text.inputEl;
      text
        .setValue(this.name)
        .onChange(value => {
          this.name = value;
          this.nameTouched = true;
          this.dirty = true;
        })
        .inputEl.setAttr("maxlength", String(PLAIN_NAME_MAX));
    });
    new Setting(contentEl).setName(t("ui.plain_dialog_extra")).addText(text => {
      text
        .setPlaceholder(t("ui.plain_dialog_extra_ph"))
        .setValue(this.extra)
        .onChange(value => {
          this.extra = value.slice(0, PLAIN_EXTRA_MAX);
          this.dirty = true;
          this.refresh();
        })
        .inputEl.setAttr("maxlength", String(PLAIN_EXTRA_MAX));
    });
    new Setting(contentEl).setName(t("ui.plain_dialog_preview")).addToggle(toggle =>
      toggle.setValue(this.preview).onChange(value => {
        this.preview = value;
        this.dirty = true;
        this.refresh();
      })
    );
    if (this.tab) contentEl.createEl("p", { text: t("ui.plain_dialog_rewrite_note"), cls: "vam-modal-intro" });
    const buttons = new Setting(contentEl);
    if (this.tab)
      buttons.addButton(button =>
        button
          .setButtonText(t("ui.plain_dialog_delete"))
          .setDestructive()
          .onClick(() => this.finish({ kind: "delete" }))
      );
    buttons.addButton(button => button.setButtonText(t("ui.cancel")).onClick(() => this.finish(null)));
    buttons.addButton(button => {
      this.okButton = button;
      button.setCta().onClick(() => {
        if (!this.draft().name) return;
        this.finish({ kind: "save", draft: this.draft(), rewrite: this.rewrites() });
      });
    });
    this.refresh();
  }
  private draft(): PlainTabDraft {
    // The name is what the field shows now (a value set without a typing event counts too).
    if (this.nameInput && this.nameInput.value !== this.name) {
      this.name = this.nameInput.value;
      this.nameTouched = true;
    }
    return {
      name: this.name.replace(/\s+/g, " ").trim().slice(0, PLAIN_NAME_MAX),
      instruction: this.compose(),
      preview: this.preview,
      options: choiceOptions(this.choices, this.extra)
    };
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) this.resolve(null);
  }
}
