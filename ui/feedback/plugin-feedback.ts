import { Platform, apiVersion } from "obsidian";
import { MailDraftDelivery } from "../../core/feedback/delivery";
import type VisualAgentMapPlugin from "../../main";
import { FeedbackControl } from "./feedback-control";

/** True while any AI job runs, also between the calls of one job (a book, a batch, a chat continuation) and while its result is written. */
export function aiWorkRunning(plugin: VisualAgentMapPlugin): boolean {
  const books = plugin.bookPipelineRuns;
  return (
    plugin.expansionCoordinator.anyRunning ||
    books.isRunning(null) ||
    [plugin.running, plugin.chartJobs, plugin.quickExpandPending, books.notesJobs].some(jobs => jobs.size > 0) ||
    plugin.views().some(view => view.aiWorking())
  );
}

/** A dialog or menu is open, or something typed is waiting in a field. */
function userOccupied(): boolean {
  if (activeDocument.querySelector(".modal-container, .menu")) return true;
  const field = activeDocument.activeElement;
  if (!field) return false;
  if (field.closest(".cm-editor, [contenteditable='true']")) return true;
  return (field.instanceOf(HTMLInputElement) || field.instanceOf(HTMLTextAreaElement)) && !!field.value;
}

const systemName = (): string =>
  Platform.isMacOS ? "macOS" : Platform.isWin ? "Windows" : Platform.isLinux ? "Linux" : "other";

/** Feedback on the real plugin. The delivery is chosen here and nowhere else. */
export function createFeedback(plugin: VisualAgentMapPlugin): FeedbackControl {
  const openLink = (url: string): void => {
    window.open(url, "_blank", "noopener,noreferrer");
  };
  return new FeedbackControl({
    app: plugin.app,
    delivery: new MailDraftDelivery(openLink),
    state: () => plugin.settings.feedback ?? {},
    saveState: async state => {
      const before = plugin.settings.feedback;
      plugin.settings.feedback = state;
      try {
        await plugin.saveSettings();
      } catch (error) {
        if (before) plugin.settings.feedback = before;
        else delete plugin.settings.feedback;
        throw error;
      }
    },
    maps: () => plugin.repo.mapSwitcherItems(),
    busy: () => aiWorkRunning(plugin) || userOccupied() || !plugin.views().some(view => view.readyForInvitation()),
    reportContext: () => {
      const claude = plugin.aiRuntime.runtimeFor(plugin.currentModelChoice().model).capabilities.id === "claude";
      return {
        version: plugin.manifest.version,
        obsidianVersion: apiVersion,
        system: systemName(),
        aiTool: claude
          ? { name: "Claude Code", found: plugin.claudeDiagnostic().installed }
          : { name: "Codex", found: plugin.codexDiagnostic().installed }
      };
    },
    lastError: () =>
      plugin.logs
        .getLogs()
        .filter(entry => entry.level === "error")
        .at(-1)?.message,
    copy: text => navigator.clipboard.writeText(text),
    openLink,
    wait: ms => new Promise(resolve => window.setTimeout(resolve, ms)),
    now: () => Date.now(),
    log: line => plugin.logs.appendLog("warn", line)
  });
}
