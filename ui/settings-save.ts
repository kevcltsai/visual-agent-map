import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { t } from "../i18n";

/** Waits for a settings write started from a control. When it fails the user is told that the choice ends at the next restart; returns false. */
export async function reportSettingsSave(
  plugin: Pick<VisualAgentMapPlugin, "recordFailure">,
  save: Promise<unknown>
): Promise<boolean> {
  try {
    await save;
    return true;
  } catch (error) {
    const text = t("ui.settings_save_failed");
    plugin.recordFailure(text, error);
    new Notice(text);
    return false;
  }
}
