import { Notice } from "obsidian";
import { t } from "../../i18n";
import type { ResearchSettings } from "./ai-mode";

/** For the features that cannot work without the web (book writing, argument research): switched off, they say so and do nothing. */
export function refusedWithoutWeb(settings: { webResearch?: boolean }): boolean {
  if (settings.webResearch !== false) return false;
  new Notice(t("ui.research_needs_web"));
  return true;
}

export interface ResearchSwitchItem {
  key: "web";
  title: string;
  icon: string;
  checked: boolean;
  disabled: boolean;
  toggle: () => void;
}

/**
 * The research switch the map chat's ⚙ shows: 上網研究 alone, the same setting as on the settings page. Pictures, videos and
 * charts follow the research depth, and the plan step is the system's, so they have no switch.
 */
export function researchSwitchItems(
  plugin: {
    settings: Pick<ResearchSettings, "webResearch">;
    saveSettings(): Promise<void>;
  },
  changed?: () => void
): ResearchSwitchItem[] {
  return [
    {
      key: "web",
      title: t("ui.settings_web_research_name"),
      icon: "globe",
      checked: plugin.settings.webResearch !== false,
      disabled: false,
      toggle: () => {
        plugin.settings.webResearch = plugin.settings.webResearch === false;
        void plugin.saveSettings();
        changed?.();
      }
    }
  ];
}
