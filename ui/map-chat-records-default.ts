import { TFolder, type App } from "obsidian";
import { RECORDS_SUBPATH } from "../core/map-chat-records";
import type { Settings } from "../core/repository-settings";
import { t } from "../i18n";
import { backgroundResultNotice } from "./background-run";
import { type MapChatRecordsSwitch } from "./modals/map-chat-records-off-modal";
import { reportSettingsSave } from "./settings-save";

/** Whether a map folder has, or once had, saved conversations: their folder stays when they are deleted. */
const savedOnce = (app: App): boolean =>
  app.vault.getAllLoadedFiles().some(item => item instanceof TFolder && item.path.endsWith(`/${RECORDS_SUBPATH}`));

export interface MapChatRecordsHost {
  app: App;
  settings: Settings;
  saveSettings(): Promise<void>;
  setMapChatRecords(on: boolean): Promise<void>;
}

/** The user's own switch, saved; false when it was so already. */
export async function switchMapChatRecords(
  host: Parameters<typeof reportSettingsSave>[0] & Pick<MapChatRecordsHost, "settings" | "saveSettings">,
  on: boolean,
  writers: Iterable<MapChatRecordsSwitch>
): Promise<boolean> {
  if (host.settings.mapChatRecords === on) return false;
  host.settings.mapChatRecords = on;
  host.settings.mapChatRecordsChosen = true;
  // Before the save: one that fails must not leave an open map recording while the switch shows off.
  for (const writer of writers) writer.setEnabled(on);
  await reportSettingsSave(host, host.saveSettings());
  return true;
}

/**
 * Conversations are saved unless the user says no (owner 2026-12-23). An older version saved its own default, off, the same way as a
 * user's off, so the Vault decides: a `Chats/records` folder is only there when the switch was on once, so off was the user's
 * choice and stays. Without one it was never touched: it goes on, and the user is told where the conversations are and can refuse there.
 */
export async function adoptMapChatRecords(host: MapChatRecordsHost): Promise<void> {
  const { settings } = host;
  if (settings.mapChatRecords || settings.mapChatRecordsChosen) return;
  if (savedOnce(host.app)) {
    settings.mapChatRecordsChosen = true;
    return host.saveSettings();
  }
  await host.setMapChatRecords(true);
  // Turned on by VAM, not by the user.
  delete settings.mapChatRecordsChosen;
  await host.saveSettings();
  backgroundResultNotice(
    t("ui.map_chat_records_now_on"),
    { label: t("ui.map_chat_records_refuse"), open: () => void host.setMapChatRecords(false) },
    0
  );
}
