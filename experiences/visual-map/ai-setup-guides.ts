import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { ClaudeSetupModal, CodexSetupModal, CLAUDE_INSTALL_URL } from "../../ui/settings-tab";

/** Opens the Codex setup card; its recheck button runs {@link recheckCodex} without opening the card again. */
export function openCodexSetupGuide(plugin: VisualAgentMapPlugin): void {
  new CodexSetupModal(plugin.app, plugin.codexDiagnostic().executable, () => {
    void recheckCodex(plugin, false);
  }).open();
}

export async function recheckCodex(plugin: VisualAgentMapPlugin, showGuide = true): Promise<void> {
  const diagnostic = plugin.codexDiagnostic();
  if (!diagnostic.installed) {
    if (showGuide) openCodexSetupGuide(plugin);
    else new Notice(t("ui.codex_cli_was_not_found_0_set_the_codex_cli_path_in_vam_sett", diagnostic.executable));
    return;
  }
  const state = await plugin.refreshModelDiscovery("codex");
  if (state.status === "ready") new Notice(t("ui.codex_app_server_is_ready_0", diagnostic.executable));
  else if (state.status === "error")
    new Notice(
      t(
        "ui.codex_app_server_check_failed_0",
        plugin.recordFailure(t("log.codex_recheck_failed"), state.error ?? "unknown error")
      )
    );
  else new Notice(t("ui.codex_cli_was_not_found_0_set_the_codex_cli_path_in_vam_sett", diagnostic.executable));
}

export function openClaudeSetupGuide(plugin: VisualAgentMapPlugin): void {
  new ClaudeSetupModal(plugin.app, plugin.claudeDiagnostic().executable, CLAUDE_INSTALL_URL, () => {
    void recheckClaude(plugin);
  }).open();
}

export async function recheckClaude(plugin: VisualAgentMapPlugin): Promise<void> {
  const diagnostic = plugin.claudeDiagnostic();
  const state = await plugin.refreshModelDiscovery("claude");
  if (!diagnostic.installed) {
    new Notice(t("ui.claude_cli_was_not_found_follow_the_installation_guide_to_install_it"));
    return;
  }
  new Notice(t("ui.claude_cli_found_0", diagnostic.executable));
  if (state.status !== "ready") plugin.logs.appendLog("warn", `Claude model discovery status: ${state.status}`);
}
