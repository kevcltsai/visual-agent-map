import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { AiProviderId } from "../../ai/providers/provider";
import type { AiSetupLook } from "../../core/ai-sign-in";
import { AiSetupModal } from "../../ui/ai-setup-modal";

/** The setup card for one tool; when the user comes back and the tool is there, `found` checks it and tells the result. */
function openGuide(plugin: VisualAgentMapPlugin, provider: AiProviderId, found: () => Promise<void>): void {
  const missing = { state: "missing", tools: [provider] } as const;
  const look = async (): Promise<AiSetupLook> => {
    const diagnostic = provider === "codex" ? plugin.codexDiagnostic() : plugin.claudeDiagnostic();
    if (!diagnostic.installed) return missing;
    await found();
    return { state: "ready" };
  };
  new AiSetupModal(plugin.app, look, missing).open();
}
export const openCodexSetupGuide = (plugin: VisualAgentMapPlugin): void =>
  openGuide(plugin, "codex", () => recheckCodex(plugin, false));
export const openClaudeSetupGuide = (plugin: VisualAgentMapPlugin): void =>
  openGuide(plugin, "claude", () => recheckClaude(plugin));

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
