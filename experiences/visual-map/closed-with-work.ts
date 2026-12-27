import { errorNotice } from "./note-style-picker";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { backgroundResultNotice } from "../../ui/background-run";

/** Closing a map's tab ends the AI work that lives in it. Said at once, with a button that brings the map back. */
export function tellWorkStopped(plugin: VisualAgentMapPlugin, path: string, title: string): void {
  const open = (): void => void plugin.openMapInNewTab(path).catch(error => errorNotice(error));
  backgroundResultNotice(t("ui.closed_with_work_0", title), { label: t("ui.closed_with_work_reopen"), open }, 15000);
}
