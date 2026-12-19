import { t } from "../i18n";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX } from "../core/plain-language/tabs";
import { plainTemplateOf, type PlainTemplate } from "../core/plain-language/templates";

/** Where the 語氣範本 live (the plugin settings): read the list, and save a new one. */
export interface PlainTemplateStore {
  list(): readonly PlainTemplate[];
  save(next: PlainTemplate[]): Promise<void>;
}

/** A drawn list. `closeEditor` closes the open row without saving; false when none is open. */
export interface PlainTemplateList {
  closeEditor(): boolean;
}

/** How much of a tone a closed row shows. */
const TONE_PREVIEW = 24;

/**
 * The editable 語氣範本 list, drawn into `container`: one row per template (its name, the start of its tone and 刪除),
 * then 「＋ 新增範本」. A click on a row opens it in place as the two fields with 取消 and 儲存; one row is open at a
 * time, and Escape closes it without saving. Used in the tab dialog and on the settings page.
 */
export function renderPlainTemplateList(container: HTMLElement, store: PlainTemplateStore): PlainTemplateList {
  let editing: number | "new" | null = null;
  const draw = (): void => {
    container.empty();
    container.addClass("vam-plain-template-list");
    store.list().forEach((template, at) => {
      if (editing === at) editor(template, answer => store.list().map((item, index) => (index === at ? answer : item)));
      else row(template, at);
    });
    if (editing === "new") editor(undefined, answer => [...store.list(), answer]);
    else {
      const add = container.createEl("button", {
        text: `＋ ${t("ui.plain_templates_add")}`,
        cls: "vam-plain-template-add"
      });
      add.addEventListener("click", () => open("new"));
    }
  };
  const open = (next: number | "new" | null): void => {
    editing = next;
    draw();
  };
  const commit = async (next: PlainTemplate[]): Promise<void> => {
    editing = null;
    // The store takes the new list before it writes it, so one draw shows it; none after the write, which could wipe a row opened meanwhile.
    const saved = store.save(next);
    draw();
    await saved;
  };
  const row = (template: PlainTemplate, at: number): void => {
    const item = container.createDiv("vam-plain-template-row");
    item.setAttr("tabindex", "0");
    item.setAttr("role", "button");
    const info = item.createDiv("vam-plain-template-info");
    info.createDiv({ text: template.name, cls: "vam-plain-template-title" });
    const preview = template.tone.length > TONE_PREVIEW ? `${template.tone.slice(0, TONE_PREVIEW)}……` : template.tone;
    info.createDiv({ text: preview, cls: "vam-plain-template-preview" });
    const remove = item.createEl("button", { text: t("ui.plain_templates_delete"), cls: "vam-plain-template-delete" });
    remove.addEventListener("click", (event: Event) => {
      event.stopPropagation();
      void commit(store.list().filter((_, index) => index !== at));
    });
    item.addEventListener("click", () => open(at));
    item.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.target !== item || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      open(at);
    });
  };
  const editor = (template: PlainTemplate | undefined, next: (answer: PlainTemplate) => PlainTemplate[]): void => {
    const box = container.createDiv("vam-plain-template-editor");
    const top = box.createDiv("vam-plain-template-editor-top");
    const name = top.createEl("input", { type: "text", cls: "vam-plain-template-name" });
    name.setAttr("maxlength", String(PLAIN_NAME_MAX));
    name.setAttr("aria-label", t("ui.plain_dialog_name"));
    name.value = template?.name ?? "";
    const cancel = top.createEl("button", { text: t("ui.cancel") });
    const save = top.createEl("button", { text: t("ui.save"), cls: "mod-cta" });
    const tone = box.createEl("textarea", { cls: "vam-plain-template-tone" });
    tone.setAttr("maxlength", String(PLAIN_INSTRUCTION_MAX));
    tone.setAttr("aria-label", t("ui.plain_dialog_tone"));
    tone.setAttr("placeholder", t("ui.plain_dialog_tone_ph"));
    tone.rows = 3;
    tone.value = template?.tone ?? "";
    const submit = (): void => {
      const answer = plainTemplateOf(name.value, tone.value);
      // Both are needed: the empty field is where the cursor goes.
      if (!answer) return (name.value.trim() ? tone : name).focus();
      void commit(next(answer));
    };
    cancel.addEventListener("click", () => open(null));
    save.addEventListener("click", submit);
    box.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Closes the row, not the page around it (a modal gets Escape first: see PlainTabModal.onEscapeKey).
        event.preventDefault();
        event.stopPropagation();
        open(null);
      } else if (event.key === "Enter" && event.target === name) {
        event.preventDefault();
        submit();
      }
    });
    window.setTimeout(() => name.focus(), 0);
  };
  draw();
  return {
    closeEditor: () => {
      if (editing === null) return false;
      open(null);
      return true;
    }
  };
}
