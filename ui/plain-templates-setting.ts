import type { Setting, SettingDefinition, SettingDefinitionGroup } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { t } from "../i18n";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX } from "../core/plain-language/tabs";
import { plainTemplateOf, type PlainTemplate } from "../core/plain-language/templates";
import { reportSettingsSave } from "./settings-save";

/** The class on every row of the 語氣範本 section: 管理範本… of the tab dialog scrolls to the first. */
export const PLAIN_TEMPLATES_CLASS = "vam-plain-templates";
/** How much of a tone a template row shows. */
const TONE_PREVIEW = 24;

type TemplatesPlugin = Pick<VisualAgentMapPlugin, "settings" | "saveSettings" | "recordFailure">;

/** The row open for editing: a template's index, "new" for the one being added, or none. Kept across redraws of the page. */
type Editing = number | "new" | null;
const editingOf = new WeakMap<object, Editing>();

/** The two fields of a template, in the row itself: name with 取消 and 儲存 beside it, the tone under it. */
function renderEditor(
  setting: Setting,
  template: PlainTemplate | undefined,
  save: (answer: PlainTemplate) => void,
  cancel: () => void
): void {
  setting.setName("");
  setting.setDesc("");
  const row = setting.settingEl;
  row.addClass("vam-plain-template-editing");
  const box = row.createDiv("vam-plain-template-editor");
  const top = box.createDiv("vam-plain-template-editor-top");
  const name = top.createEl("input", { type: "text", cls: "vam-plain-template-name" });
  name.setAttr("maxlength", String(PLAIN_NAME_MAX));
  name.setAttr("aria-label", t("ui.plain_dialog_name"));
  name.value = template?.name ?? "";
  const cancelButton = top.createEl("button", { text: t("ui.cancel") });
  const saveButton = top.createEl("button", { text: t("ui.save"), cls: "mod-cta" });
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
    save(answer);
  };
  cancelButton.addEventListener("click", (event: Event) => {
    event.stopPropagation();
    cancel();
  });
  saveButton.addEventListener("click", (event: Event) => {
    event.stopPropagation();
    submit();
  });
  box.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && event.target === name) {
      event.preventDefault();
      submit();
    }
  });
  window.setTimeout(() => name.focus(), 0);
}

/** A closed row: the name, the start of its tone and 刪除. Clicking the row (or Enter on it) opens it for editing. */
function renderRow(setting: Setting, template: PlainTemplate, open: () => void, remove: () => void): void {
  const preview = template.tone.length > TONE_PREVIEW ? `${template.tone.slice(0, TONE_PREVIEW)}……` : template.tone;
  setting.setName(template.name).setDesc(preview);
  setting.addButton(button =>
    button.setButtonText(t("ui.plain_templates_delete")).onClick((event?: MouseEvent) => {
      event?.stopPropagation();
      remove();
    })
  );
  const row = setting.settingEl;
  row.addClass("vam-plain-template-row");
  row.setAttr("tabindex", "0");
  row.setAttr("role", "button");
  row.addEventListener("click", (event: MouseEvent) => {
    if ((event.target as HTMLElement | null)?.tagName === "BUTTON") return;
    open();
  });
  row.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.target !== row || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    open();
  });
}

/**
 * The 語氣範本 section of the settings page: one row per template (its name and the start of its tone, with 刪除),
 * then 「＋ 新增範本」. A click on a row opens it in place, as the two fields of the tab dialog with 取消 and 儲存;
 * one row is open at a time. The tab dialog offers this list, in this order.
 */
export function plainTemplatesGroup(plugin: TemplatesPlugin, redraw: () => void): SettingDefinitionGroup {
  const list = (): PlainTemplate[] => plugin.settings.plainTemplates ?? [];
  const editing = (): Editing => editingOf.get(plugin) ?? null;
  const setEditing = (next: Editing): void => {
    editingOf.set(plugin, next);
    redraw();
  };
  const store = async (next: PlainTemplate[]): Promise<void> => {
    plugin.settings.plainTemplates = next;
    setEditing(null);
    await reportSettingsSave(plugin, plugin.saveSettings());
  };
  const intro: SettingDefinition = {
    name: t("ui.plain_templates_intro"),
    render: setting => {
      setting.settingEl.addClass(PLAIN_TEMPLATES_CLASS);
      // A grey sentence only, as a sub-page opens (renderSettingsIntro of the settings tab).
      setting.setName("");
      setting.setDesc(t("ui.plain_templates_intro"));
    }
  };
  const rows: SettingDefinition[] = list().map((template, at) => ({
    name: template.name,
    render: setting => {
      setting.settingEl.addClass(PLAIN_TEMPLATES_CLASS);
      if (editing() === at)
        return renderEditor(
          setting,
          template,
          answer => void store(list().map((item, index) => (index === at ? answer : item))),
          () => setEditing(null)
        );
      renderRow(
        setting,
        template,
        () => setEditing(at),
        () => void store(list().filter((_, index) => index !== at))
      );
    }
  }));
  const add: SettingDefinition = {
    name: t("ui.plain_templates_add"),
    render: setting => {
      setting.settingEl.addClass(PLAIN_TEMPLATES_CLASS);
      if (editing() === "new")
        return renderEditor(
          setting,
          undefined,
          answer => void store([...list(), answer]),
          () => setEditing(null)
        );
      setting.setName("");
      setting.setDesc("");
      const link = setting.settingEl.createEl("button", {
        text: `＋ ${t("ui.plain_templates_add")}`,
        cls: "vam-plain-template-add"
      });
      link.addEventListener("click", () => setEditing("new"));
    }
  };
  return { type: "group", heading: t("ui.settings_group_plain_templates"), items: [intro, ...rows, add] };
}

/** Opens this plugin's settings and brings the 語氣範本 section into view (the tab dialog's 管理範本…). */
export function openPlainTemplateSettings(plugin: Pick<VisualAgentMapPlugin, "app" | "openSettingsTab">): void {
  plugin.openSettingsTab();
  const setting = (plugin.app as unknown as { setting?: { activeTab?: { containerEl?: HTMLElement } } }).setting;
  // The page is drawn when the tab opens; the section is looked up once it is there.
  window.setTimeout(() => {
    const row = setting?.activeTab?.containerEl?.querySelector(`.${PLAIN_TEMPLATES_CLASS}`);
    row?.scrollIntoView({ block: "start" });
  }, 50);
}
