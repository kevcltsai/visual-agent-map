import { Notice } from "obsidian";
import { t } from "../../i18n";
import type { QuickSettings } from "./ai-mode";

/** For the features that cannot work without the web (book writing, argument research): switched off, they say so and do nothing. */
export function refusedWithoutWeb(settings: { webResearch?: boolean }): boolean {
  if (settings.webResearch !== false) return false;
  new Notice(t("ui.research_needs_web"));
  return true;
}

export interface ResearchSwitchItem {
  key: "web" | "images" | "videos" | "proof";
  title: string;
  /** For a quick research only: shown in the group of its own. */
  quick: boolean;
  checked: boolean;
  disabled: boolean;
  toggle: () => void;
}

/**
 * The research switches the map chat's ⚙ shows: 上網研究, the same setting as on the settings page, and what a quick research does
 * besides (Kevin 2026-12-25: each his own choice, off until turned on, remembered). A full research does all three anyway, so its
 * pictures, videos and proofread have no switch.
 */
export function researchSwitchItems(
  plugin: {
    settings: QuickSettings;
    saveSettings(): Promise<void>;
  },
  changed?: () => void
): ResearchSwitchItem[] {
  const { settings } = plugin;
  const web = settings.webResearch !== false;
  const save = (): void => {
    void plugin.saveSettings();
    changed?.();
  };
  const quick = (
    key: ResearchSwitchItem["key"],
    field: "quickFindImages" | "quickFindVideos" | "quickProof",
    title: string
  ): ResearchSwitchItem => ({
    key,
    title,
    quick: true,
    checked: settings[field],
    disabled: !web,
    toggle: () => {
      settings[field] = !settings[field];
      save();
    }
  });
  return [
    {
      key: "web",
      title: t("ui.settings_web_research_name"),
      quick: false,
      checked: web,
      disabled: false,
      toggle: () => {
        settings.webResearch = settings.webResearch === false;
        save();
      }
    },
    quick("images", "quickFindImages", t("ui.quick_switch_images")),
    quick("videos", "quickFindVideos", t("ui.quick_switch_videos")),
    quick("proof", "quickProof", t("ui.quick_switch_proof"))
  ];
}
