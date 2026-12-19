import type { SettingDefinitionGroup } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { t } from "../i18n";
import type { PlainTemplate } from "../core/plain-language/templates";
import { reportSettingsSave } from "./settings-save";
import { renderPlainTemplateList, type PlainTemplateStore } from "./plain-templates-list";

type TemplatesPlugin = Pick<VisualAgentMapPlugin, "settings" | "saveSettings" | "recordFailure">;

/** The 語氣範本 in the plugin settings: saving writes the settings (a failed write is told, as every settings control does). */
export function plainTemplateStore(plugin: TemplatesPlugin): PlainTemplateStore {
  return {
    list: () => plugin.settings.plainTemplates ?? [],
    save: async (next: PlainTemplate[]) => {
      plugin.settings.plainTemplates = next;
      await reportSettingsSave(plugin, plugin.saveSettings());
    }
  };
}

/** The 語氣範本 section of the settings page: an intro sentence, then the same editable list as the tab dialog's. */
export function plainTemplatesGroup(plugin: TemplatesPlugin): SettingDefinitionGroup {
  return {
    type: "group",
    heading: t("ui.settings_group_plain_templates"),
    items: [
      {
        name: t("ui.plain_templates_intro"),
        render: setting => {
          // A grey sentence only, as a sub-page opens (renderSettingsIntro of the settings tab).
          setting.setName("");
          setting.setDesc(t("ui.plain_templates_intro"));
          setting.settingEl.addClass("vam-plain-templates-setting");
          renderPlainTemplateList(setting.settingEl.createDiv(), plainTemplateStore(plugin));
        }
      }
    ]
  };
}
