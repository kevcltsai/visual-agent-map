import { Modal, Setting, TFile, type App, type Vault } from "obsidian";
import { t } from "../../i18n";

/** The hash a text the user wrote or changed carries: it never matches the text, so the card shows 「你改過」 and no run replaces it. */
export const PLAIN_USER_HASH = "v1:user";

export interface PlainEditField {
  label: string;
  value: string;
  rows: number;
}

/** A small dialog with one or two text boxes; resolves with their texts, or null when it is cancelled. */
export class PlainEditModal extends Modal {
  private settled = false;
  private readonly values: string[];
  constructor(
    app: App,
    private readonly title: string,
    private readonly fields: readonly PlainEditField[],
    private readonly resolve: (values: string[] | null) => void
  ) {
    super(app);
    this.values = fields.map(field => field.value);
  }
  onOpen(): void {
    this.modalEl.addClass("vam-plain-edit-modal");
    this.titleEl.setText(this.title);
    this.fields.forEach((field, index) => {
      this.contentEl.createEl("label", { text: field.label, cls: "vam-plain-edit-label" });
      const box = this.contentEl.createEl("textarea", { cls: "vam-plain-edit-text" });
      box.rows = field.rows;
      box.value = field.value;
      box.addEventListener("input", () => (this.values[index] = box.value));
    });
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText(t("ui.cancel")).onClick(() => this.finish(null)))
      .addButton(button =>
        button
          .setButtonText(t("ui.save"))
          .setCta()
          .onClick(() => this.finish(this.values))
      );
  }
  private finish(values: string[] | null): void {
    this.settled = true;
    this.close();
    this.resolve(values);
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) this.resolve(null);
  }
}

export const askPlainEdit = (app: App, title: string, fields: readonly PlainEditField[]): Promise<string[] | null> =>
  new Promise(resolve => new PlainEditModal(app, title, fields, resolve).open());

/**
 * Replaces a note's text with `build(raw)` after the note is backed up, only while it is still what was read.
 * False when nothing changed, the backup failed or the note changed meanwhile.
 */
export async function editNote(
  vault: Vault,
  path: string,
  build: (raw: string) => string,
  backup: (path: string, raw: string) => Promise<boolean>
): Promise<boolean> {
  const file = vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return false;
  const raw = await vault.read(file);
  const next = build(raw);
  if (next === raw || !(await backup(path, raw))) return false;
  let wrote = false;
  await vault.process(file, current => {
    if (current !== raw) return current;
    wrote = true;
    return next;
  });
  return wrote;
}
