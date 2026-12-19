import { Modal, Notice, Setting, type App, type TextAreaComponent, type TextComponent } from "obsidian";
import type { SettingDefinition, SettingDefinitionGroup } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { t } from "../i18n";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX } from "../core/plain-language/tabs";
import { plainTemplateOf, restoreBuiltinPlainTemplates, type PlainTemplate } from "../core/plain-language/templates";
import { reportSettingsSave } from "./settings-save";
import { openInWindowOf } from "./modals/open-in-window";

/** The class on every row of the 語氣範本 section: "Manage templates…" of the tab dialog scrolls to the first. */
export const PLAIN_TEMPLATES_CLASS = "vam-plain-templates";
/** How much of a tone a template row shows. */
const TONE_PREVIEW = 40;

type TemplatesPlugin = Pick<VisualAgentMapPlugin, "settings" | "saveSettings" | "recordFailure" | "app">;

/** Adds a template or changes one: the two fields and limits of the tab dialog. */
export class PlainTemplateModal extends Modal {
  private answer: PlainTemplate | null = null;
  constructor(
    app: App,
    private readonly template: PlainTemplate | undefined,
    private readonly resolve: (answer: PlainTemplate | null) => void
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t(this.template ? "ui.plain_templates_edit_title" : "ui.plain_templates_add"));
    let name!: TextComponent;
    let tone!: TextAreaComponent;
    new Setting(contentEl).setName(t("ui.plain_dialog_name")).addText(text => {
      name = text.setValue(this.template?.name ?? "");
      text.inputEl.setAttr("maxlength", String(PLAIN_NAME_MAX));
    });
    new Setting(contentEl)
      .setName(t("ui.plain_dialog_tone"))
      .setClass("vam-plain-tone")
      .addTextArea(text => {
        tone = text.setPlaceholder(t("ui.plain_dialog_tone_ph")).setValue(this.template?.tone ?? "");
        text.inputEl.setAttr("maxlength", String(PLAIN_INSTRUCTION_MAX));
        text.inputEl.rows = 4;
      });
    new Setting(contentEl)
      .addButton(button => button.setButtonText(t("ui.cancel")).onClick(() => this.close()))
      .addButton(button =>
        button
          .setButtonText(t("ui.save"))
          .setCta()
          .onClick(() => {
            const answer = plainTemplateOf(name.getValue(), tone.getValue());
            // Both are needed: the empty field is where the cursor goes.
            if (!answer) return (name.getValue().trim() ? tone : name).inputEl.focus();
            this.answer = answer;
            this.close();
          })
      );
  }
  onClose(): void {
    this.contentEl.empty();
    this.resolve(this.answer);
  }
}

/** Saves `next` as the template list and draws the section again. */
async function saveTemplates(plugin: TemplatesPlugin, next: PlainTemplate[], redraw: () => void): Promise<void> {
  plugin.settings.plainTemplates = next;
  redraw();
  await reportSettingsSave(plugin, plugin.saveSettings());
}

function ask(
  plugin: TemplatesPlugin,
  template: PlainTemplate | undefined,
  anchor: HTMLElement
): Promise<PlainTemplate | null> {
  return new Promise(resolve => openInWindowOf(new PlainTemplateModal(plugin.app, template, resolve), anchor));
}

/**
 * The 語氣範本 section of the settings page: one row per template (name, start of its tone, Edit, Delete), then a row with
 * "New template" and "Restore default templates". Restoring only adds the built-ins that are missing; nothing of the user's
 * is removed, so a deleted built-in is one click away.
 */
export function plainTemplatesGroup(plugin: TemplatesPlugin, redraw: () => void): SettingDefinitionGroup {
  const list = (): PlainTemplate[] => plugin.settings.plainTemplates ?? [];
  const rows: SettingDefinition[] = list().map((template, at) => ({
    name: template.name,
    render: setting => {
      const preview = template.tone.length > TONE_PREVIEW ? `${template.tone.slice(0, TONE_PREVIEW)}…` : template.tone;
      setting.settingEl.addClass(PLAIN_TEMPLATES_CLASS);
      setting
        .setName(template.name)
        .setDesc(preview)
        .addButton(button =>
          button.setButtonText(t("ui.plain_templates_edit")).onClick(async () => {
            const answer = await ask(plugin, template, button.buttonEl);
            if (!answer) return;
            const next = [...list()];
            next[at] = answer;
            await saveTemplates(plugin, next, redraw);
          })
        )
        .addButton(button =>
          button.setButtonText(t("ui.plain_templates_delete")).onClick(
            () =>
              void saveTemplates(
                plugin,
                list().filter((_, index) => index !== at),
                redraw
              )
          )
        );
    }
  }));
  const actions: SettingDefinition = {
    name: t("ui.plain_templates_intro"),
    render: setting => {
      setting.settingEl.addClass(PLAIN_TEMPLATES_CLASS);
      setting
        .setName(t("ui.plain_templates_intro"))
        .setDesc(list().length ? "" : t("ui.plain_templates_empty"))
        .addButton(button =>
          button.setButtonText(t("ui.plain_templates_add")).onClick(async () => {
            const answer = await ask(plugin, undefined, button.buttonEl);
            if (answer) await saveTemplates(plugin, [...list(), answer], redraw);
          })
        )
        .addButton(button =>
          button.setButtonText(t("ui.plain_templates_restore")).onClick(async () => {
            const next = restoreBuiltinPlainTemplates(list(), plugin.settings.language);
            const added = next.length - list().length;
            new Notice(added ? t("ui.plain_templates_restored_0", added) : t("ui.plain_templates_all_there"));
            if (added) await saveTemplates(plugin, next, redraw);
          })
        );
    }
  };
  return { type: "group", heading: t("ui.settings_group_plain_templates"), items: [...rows, actions] };
}

/** Opens this plugin's settings and brings the 語氣範本 section into view (the tab dialog's "Manage templates…"). */
export function openPlainTemplateSettings(plugin: Pick<VisualAgentMapPlugin, "app" | "openSettingsTab">): void {
  plugin.openSettingsTab();
  const setting = (plugin.app as unknown as { setting?: { activeTab?: { containerEl?: HTMLElement } } }).setting;
  // The page is drawn when the tab opens; the section is looked up once it is there.
  window.setTimeout(() => {
    const row = setting?.activeTab?.containerEl?.querySelector(`.${PLAIN_TEMPLATES_CLASS}`);
    row?.scrollIntoView({ block: "start" });
  }, 50);
}
