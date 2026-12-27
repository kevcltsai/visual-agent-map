import { offerDiagramRepair } from "./diagram-repair";
import type VisualAgentMapPlugin from "../main";
import { Notice } from "obsidian";
import { t, type TranslationKey } from "../i18n";
import { errorNotice } from "../experiences/visual-map/note-style-picker";
import { ChoiceModal } from "./modals/choice-modal";
import { DebugLogModal } from "./modals/debug-log-modal";
import { openUnusedPictures } from "./modals/unused-pictures-modal";
import { reportSettingsSave } from "./settings-save";

interface MaintenanceEntry {
  name: TranslationKey;
  desc: TranslationKey;
  run(plugin: VisualAgentMapPlugin): void;
}

/** What "Maintenance and diagnostics" lists: upkeep first, then the logs. Those that move files or change formulas or diagrams ask first; the other repairs run at once, as their lines say. */
export const MAINTENANCE: readonly MaintenanceEntry[] = [
  {
    name: "ui.command_refresh_data",
    desc: "ui.command_refresh_data_desc",
    run: plugin => plugin.runMutation(() => plugin.fullRebuild())
  },
  {
    name: "ui.command_sync_filenames",
    desc: "ui.command_sync_filenames_desc",
    run: plugin =>
      plugin.runMutation(async () => {
        const { renamed, failed } = await plugin.repo.normalizeGeneratedNoteFilenames();
        new Notice(
          failed
            ? t("ui.synced_0_topic_filenames_failed_1", renamed, failed)
            : renamed
              ? t("ui.synced_0_topic_filenames", renamed)
              : t("ui.topic_filenames_are_up_to_date")
        );
      })
  },
  {
    name: "ui.command_repair_note_display",
    desc: "ui.command_repair_note_display_desc",
    run: plugin =>
      plugin.runMutation(async () => {
        await plugin.repo.ensureNodePresentation();
        new Notice(t("ui.topic_note_display_repaired"));
      })
  },
  {
    name: "ui.command_fix_math",
    desc: "ui.command_fix_math_desc",
    run: plugin => void plugin.offerFixMathFormulas().catch(error => errorNotice(error))
  },
  {
    name: "ui.command_fix_diagrams",
    desc: "ui.command_fix_diagrams_desc",
    run: plugin => void offerDiagramRepair(plugin).catch(error => errorNotice(error))
  },
  {
    name: "ui.command_organize_folders",
    desc: "ui.command_organize_folders_desc",
    run: plugin => void plugin.offerOrganizeWorkspaceFolders().catch(error => errorNotice(error))
  },
  {
    name: "ui.command_unused_pictures",
    desc: "ui.command_unused_pictures_desc",
    run: plugin => void openUnusedPictures(plugin).catch(error => errorNotice(error))
  },
  {
    name: "ui.command_repair_workspace",
    desc: "ui.command_repair_workspace_desc",
    run: plugin => plugin.runMutation(() => plugin.repairWorkspace())
  },
  {
    name: "ui.command_reconnect_workspace",
    desc: "ui.command_reconnect_workspace_desc",
    run: plugin => void plugin.offerWorkspaceReconnect()
  },
  {
    name: "ui.command_prompt_monitor",
    desc: "ui.command_prompt_monitor_desc",
    run: plugin =>
      new DebugLogModal(
        plugin.app,
        plugin.logs,
        plugin.exchanges,
        () => plugin.settings.aiExchangeLoggingEnabled,
        async enabled => {
          plugin.settings.aiExchangeLoggingEnabled = enabled;
          await reportSettingsSave(plugin, plugin.saveSettings());
        }
      ).open()
  },
  {
    name: "ui.command_debug_log",
    desc: "ui.command_debug_log_desc",
    run: plugin =>
      new DebugLogModal(
        plugin.app,
        plugin.logs,
        plugin.exchanges,
        () => plugin.settings.aiExchangeLoggingEnabled
      ).open()
  }
];

/** The one palette command for upkeep and logs: a list of what each does; a press closes the list and runs it. */
export function openMaintenance(plugin: VisualAgentMapPlugin): void {
  new ChoiceModal(
    plugin.app,
    t("ui.maintenance_title"),
    t("ui.maintenance_intro"),
    MAINTENANCE.map(entry => ({
      label: t(entry.name),
      description: t(entry.desc),
      buttonLabel: t("ui.maintenance_run"),
      action: () => {
        plugin.feedback?.record.add("press", entry.name);
        entry.run(plugin);
      }
    }))
  ).open();
}
