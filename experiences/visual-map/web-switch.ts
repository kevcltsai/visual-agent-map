import { Notice } from "obsidian";
import { t } from "../../i18n";

/** For the features that cannot work without the web (book writing, argument research): switched off, they say so and do nothing. */
export function refusedWithoutWeb(settings: { webResearch?: boolean }): boolean {
  if (settings.webResearch !== false) return false;
  new Notice(t("ui.research_needs_web"));
  return true;
}

export interface ResearchSwitchItem {
  key: "web" | "images" | "videos" | "charts" | "plan";
  /** The name, with 「需要上網」 when the web switch greys it out. */
  title: string;
  icon: string;
  /** The stored value, kept while the row is greyed out. */
  checked: boolean;
  disabled: boolean;
  toggle: () => void;
}

/** The five research switches for the menu beside 全部研究, a narrow ⋯ and the chat's ⚙: one setting each, shared with the settings page. */
export function researchSwitchItems(
  plugin: {
    settings: {
      webResearch: boolean;
      mapChatFindImages: boolean;
      findVideos: boolean;
      addDiagramsAfterResearch: boolean;
      planThenSearch: boolean;
    };
    saveSettings(): Promise<void>;
  },
  changed?: () => void
): ResearchSwitchItem[] {
  const row = (
    key: ResearchSwitchItem["key"],
    setting: "webResearch" | "mapChatFindImages" | "findVideos" | "addDiagramsAfterResearch" | "planThenSearch",
    title: string,
    icon: string,
    needsWeb = false
  ): ResearchSwitchItem => {
    const disabled = needsWeb && plugin.settings.webResearch === false;
    return {
      key,
      title: disabled ? t("ui.research_switch_needs_web_0", title) : title,
      icon,
      checked: plugin.settings[setting] !== false,
      disabled,
      toggle: () => {
        plugin.settings[setting] = !(plugin.settings[setting] !== false);
        void plugin.saveSettings();
        changed?.();
      }
    };
  };
  return [
    row("web", "webResearch", t("ui.settings_web_research_name"), "globe"),
    row("images", "mapChatFindImages", t("ui.map_chat_find_images_label"), "image", true),
    row("videos", "findVideos", t("ui.settings_find_videos_name"), "video", true),
    row("charts", "addDiagramsAfterResearch", t("ui.add_diagrams_after_research"), "chart-column"),
    row("plan", "planThenSearch", t("ui.plan_then_search"), "list", true)
  ];
}
