import type { App } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { backgroundResultNotice } from "../../ui/background-run";

/** Obsidian's own Sync, as far as it is read here; not part of the plugin interface, so nothing of it is taken for granted. */
interface SyncPlugin {
  /** False until it has read which vault it is connected to, shortly after the start. */
  initialized?: boolean;
  getRemoteVaultId?: () => unknown;
}
const LOOK_AGAIN_MS = 250;
const LOOKS = 40;

/** Whether Obsidian Sync is connected in this vault. When that cannot be told, yes: the question costs a click, a wrong no costs files on other devices. */
export async function obsidianSyncs(app: App, stopped: () => boolean): Promise<boolean> {
  const plugins = (app as { internalPlugins?: { getEnabledPluginById?: (id: string) => SyncPlugin | null } })
    .internalPlugins;
  const sync = plugins?.getEnabledPluginById?.("sync");
  if (!sync) return false;
  for (let looks = 0; sync.initialized === false && looks < LOOKS && !stopped(); looks++)
    await new Promise(resolve => window.setTimeout(resolve, LOOK_AGAIN_MS));
  return sync.initialized === false || !sync.getRemoteVaultId || Boolean(sync.getRemoteVaultId());
}

/**
 * Obsidian Sync leaves folders with a dot out, so moving the earlier versions takes them off the user's other devices: that is for the
 * user to say. Closed without an answer, it asks at the next start.
 */
export function askToMoveBackups(plugin: VisualAgentMapPlugin, move: () => void): void {
  const notice = backgroundResultNotice(
    t("ui.old_versions_sync_ask"),
    [
      { label: t("ui.old_versions_sync_move"), open: move },
      {
        label: t("ui.old_versions_sync_stay"),
        open: () => {
          plugin.settings.oldVersionsStay = true;
          void plugin.saveSettings();
        }
      }
    ],
    0
  );
  plugin.register(() => notice.hide?.());
}
