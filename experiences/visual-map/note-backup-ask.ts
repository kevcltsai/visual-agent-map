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

/** Whether Obsidian Sync is connected in this vault. When that cannot be told, yes: a wrong yes leaves files where they are, a wrong no takes files off other devices. */
export async function obsidianSyncs(app: App, stopped: () => boolean): Promise<boolean> {
  const plugins = (app as { internalPlugins?: { getEnabledPluginById?: (id: string) => SyncPlugin | null } })
    .internalPlugins;
  const sync = plugins?.getEnabledPluginById?.("sync");
  if (!sync) return false;
  for (let looks = 0; sync.initialized !== true && looks < LOOKS && !stopped(); looks++)
    await new Promise(resolve => window.setTimeout(resolve, LOOK_AGAIN_MS));
  return sync.initialized !== true || !sync.getRemoteVaultId || Boolean(sync.getRemoteVaultId());
}

/** Deleting cannot be undone, so what piled up before is for the user to say. Closed without an answer, it asks at the next start. */
export function askAboutOldVersions(
  plugin: VisualAgentMapPlugin,
  count: number,
  chosen: (answer: "keep" | "delete") => void
): void {
  const notice = backgroundResultNotice(
    t("ui.old_versions_ask_0", count),
    [
      { label: t("ui.old_versions_delete"), open: () => chosen("delete") },
      { label: t("ui.old_versions_keep"), open: () => chosen("keep") }
    ],
    0
  );
  plugin.register(() => notice.hide?.());
}
