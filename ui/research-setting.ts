import type { Setting, SettingDefinitionGroup } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { t } from "../i18n";
import { DEEP_SUMMARY_MAX_RANGE } from "../core/repository-settings";
import { reportSettingsSave } from "./settings-save";

type ResearchPlugin = Pick<VisualAgentMapPlugin, "settings" | "saveSettings" | "recordFailure">;

/** A typed 詳細摘要字數上限: a whole number in range, or undefined. */
export function summaryMaxFrom(value: string): number | undefined {
  const { min, max } = DEEP_SUMMARY_MAX_RANGE;
  if (!/^\d+$/.test(value.trim())) return undefined;
  const chars = Number(value.trim());
  return chars >= min && chars <= max ? chars : undefined;
}

/**
 * The 研究 section of the settings page, which 「研究設定…」 in the research menus opens: 上網研究 (the one research switch;
 * pictures, videos and charts follow the depth) and 詳細摘要字數上限 (the next 詳細摘要 uses it, nothing is rewritten now).
 */
export function researchGroup(plugin: ResearchPlugin): SettingDefinitionGroup {
  const { min, max } = DEEP_SUMMARY_MAX_RANGE;
  return {
    type: "group",
    heading: t("ui.settings_group_research"),
    items: [
      {
        name: t("ui.settings_web_research_name"),
        render: (setting: Setting) => {
          setting
            .setName(t("ui.settings_web_research_name"))
            .setDesc(t("ui.settings_research_web_desc"))
            .addToggle(toggle =>
              toggle.setValue(plugin.settings.webResearch !== false).onChange(async value => {
                plugin.settings.webResearch = value;
                await reportSettingsSave(plugin, plugin.saveSettings());
              })
            );
        }
      },
      {
        name: t("ui.settings_summary_max_name"),
        render: (setting: Setting) => {
          setting
            .setName(t("ui.settings_summary_max_name"))
            .setDesc(t("ui.settings_summary_max_desc_0_1", min, max))
            .addText(text => {
              text.setValue(String(plugin.settings.deepSummaryMax));
              text.inputEl.setAttr("inputmode", "numeric");
              text.onChange(async value => {
                const chars = summaryMaxFrom(value);
                text.inputEl.toggleClass("is-invalid", chars === undefined);
                if (chars === undefined || chars === plugin.settings.deepSummaryMax) return;
                plugin.settings.deepSummaryMax = chars;
                await reportSettingsSave(plugin, plugin.saveSettings());
              });
            });
        }
      },
      {
        name: t("ui.settings_research_depths"),
        render: (setting: Setting) => void setting.setName("").setDesc(t("ui.settings_research_depths"))
      }
    ]
  };
}
