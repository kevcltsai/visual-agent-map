import { randomUUID } from "node:crypto";
import { Platform, apiVersion, normalizePath, requestUrl } from "obsidian";
import { FEEDBACK_ENDPOINT, ServiceDelivery, type FeedbackDelivery } from "../../core/feedback/delivery";
import { DiagnosticRecord, diagnosticText } from "../../core/feedback/diagnostics";
import type { FeedbackState } from "../../core/feedback/invitation";
import { zipFiles } from "../../core/feedback/zip";
import { DEFAULT_SETTINGS, type Settings } from "../../core/repository-settings";
import type VisualAgentMapPlugin from "../../main";
import type { StoreAdapter } from "../../store-adapter";
import { FeedbackControl } from "./feedback-control";
import { pressName } from "./press-recorder";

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

/** Not `App.loadLocalStorage`: that one is kept per vault, and this is what the vaults on this computer share. */
const SHARED_KEY = "visual-agent-map-survey";
const sharedInvitations = {
  read(): unknown {
    try {
      return JSON.parse(window.localStorage.getItem(SHARED_KEY) ?? "null");
    } catch {
      return null;
    }
  },
  write(state: FeedbackState): void {
    try {
      window.localStorage.setItem(SHARED_KEY, JSON.stringify(state));
    } catch {
      // No room or no access: each vault goes by its own state.
    }
  }
};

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

/** Settings that change how VAM works, by name: only switches, numbers and choices, never a folder, a path or a template. */
const SETTINGS = [
  "claudePayer",
  "aiTaskTimeoutMinutes",
  "maxAutoCalls",
  "autoShortResearch",
  "webResearch",
  "planThenSearch",
  "mapChatFindImages",
  "findVideos",
  "addDiagramsAfterResearch",
  "deepSummaryMax",
  "mapChatOpen",
  "mapChatImageMode",
  "mapChatRecords",
  "parentLinks",
  "autoTidyOnFold",
  "bookPlanModel",
  "bookWriteModel",
  "bookImageModel",
  "bookProofModel",
  "aiExchangeLoggingEnabled",
  "structureVersion"
] as const satisfies readonly (keyof Settings)[];

function environment(plugin: VisualAgentMapPlugin): string {
  const { settings } = plugin;
  const choice = plugin.currentModelChoice();
  return JSON.stringify(
    {
      vam: plugin.manifest.version,
      obsidian: apiVersion,
      system: systemName(),
      language: settings.language,
      aiTools: { codex: plugin.codexDiagnostic().installed, claude: plugin.claudeDiagnostic().installed },
      chosen: { tool: plugin.aiRuntime.runtimeFor(choice.model).capabilities.id, ...choice },
      ownToolPath: {
        codex: settings.codexPath !== DEFAULT_SETTINGS.codexPath,
        claude: settings.claudePath !== DEFAULT_SETTINGS.claudePath
      },
      cardsInOpenMaps: plugin.views().map(view => view.cardCount()),
      settings: Object.fromEntries(SETTINGS.map(key => [key, settings[key]]))
    },
    null,
    2
  );
}

/** The latest AI calls: when, for what, which model, how long and how much; no map, topic or text. */
function aiCalls(plugin: VisualAgentMapPlugin): string {
  const calls = plugin.usage?.recent(undefined, 40);
  if (calls?.status !== "ready") return "(not available)";
  return calls.value
    .map(({ at, action, provider, model, durationMs, inputTokens, outputTokens }) =>
      [at, action, provider, model, `${durationMs ?? "?"} ms`, `${inputTokens} in`, `${outputTokens} out`].join("  ")
    )
    .join("\n");
}

/** Feedback on the real plugin: the record of what happened, and the windows. */
export class PluginFeedback extends FeedbackControl {
  readonly record: DiagnosticRecord;

  constructor(
    private readonly plugin: VisualAgentMapPlugin,
    delivery: FeedbackDelivery | null = FEEDBACK_ENDPOINT
      ? new ServiceDelivery(
          FEEDBACK_ENDPOINT,
          async (url, body) => {
            // Plain text: the service reads the body itself. Obsidian follows its redirect to the answer.
            const { status, text } = await requestUrl({
              url,
              method: "POST",
              contentType: "text/plain",
              body,
              throw: false
            });
            return { status, text };
          },
          randomUUID,
          line => plugin.logs.appendLog("warn", line)
        )
      : null
  ) {
    const record = new DiagnosticRecord();
    super({
      app: plugin.app,
      delivery,
      version: () => plugin.manifest.version,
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
      shared: sharedInvitations,
      maps: () => plugin.repo.mapSwitcherItems(),
      busy: () => aiWorkRunning(plugin) || userOccupied() || !plugin.views().some(view => view.readyForInvitation()),
      attachment: () => {
        const now = new Date();
        const files = [
          { name: "log.txt", text: diagnosticText(record.list()) },
          { name: "ai-calls.txt", text: aiCalls(plugin) },
          { name: "environment.json", text: environment(plugin) }
        ];
        const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
        return { name: `vam-report-${stamp}.zip`, bytes: zipFiles(files, now) };
      },
      recordFailure: raw => record.add("log", raw),
      wait: ms => new Promise(resolve => window.setTimeout(resolve, ms)),
      now: () => Date.now(),
      log: line => plugin.logs.appendLog("warn", line)
    });
    this.record = record;
  }

  /** From load to unload: keeps failures, crashes in VAM's code and the names of pressed buttons, on this device only. */
  startRecord(adapter: StoreAdapter | null): void {
    const { plugin, record } = this;
    for (const entry of plugin.logs.getLogs()) record.log(entry);
    plugin.logs.onEntry = entry => record.log(entry);
    plugin.register(() => (plugin.logs.onEntry = null));
    record.add("start", `VAM ${plugin.manifest.version}`);
    plugin.register(() => void record.flush());
    if (adapter) void record.keepIn(adapter, normalizePath(`${plugin.manifest.dir}/diagnostics.json`));
    const crash = (error: unknown): void => {
      if (error instanceof Error && error.stack?.includes("visual-agent-map"))
        record.add("crash", error.message, error.stack);
    };
    plugin.registerDomEvent(window, "error", event => crash(event.error));
    plugin.registerDomEvent(window, "unhandledrejection", event => crash(event.reason));
    const pressed = (event: Event): void => {
      const target = event.target as Node | null;
      const name = target?.instanceOf(Element) ? pressName(target) : null;
      if (name) record.add("press", name);
    };
    plugin.registerDomEvent(activeDocument, "click", pressed, { capture: true });
  }
}
