import type { App } from "obsidian";
import { upgradeNotice } from "../../ui/background-run";
import { t } from "../../i18n";
import { normalizeReasoningLevel, type Settings } from "../../repository";
import { FALLBACK_MODEL, resolveMediaModel, resolveTaskModel, type ModelChoice } from "../../ai/model-resolution";
import { CLAUDE_MODEL_CHOICES, providerForModel } from "../../ai/providers/provider";
import type { ReasoningLevel } from "../../ai/types";
import { selectionOutputLanguage } from "../../core/content-language";
import { CLAUDE_ONLY_MODEL } from "../../core/book-ai-tools";
import { bookModels } from "../../core/book-pipeline/run-models";
import type { BookRunConfig } from "./book-run-types";
import type { AiRuntimeService } from "../../core/ai-runtime-service";
import type { ModelDiscovery, ModelDiscoveryState } from "../../core/model-discovery";
import {
  hasSplitModelSettings,
  modelMigrationNotice,
  type ModelMigrationNotice,
  type OldModelPair
} from "../../core/model-settings-migration";

/** What the model choices read and tell on the plugin. */
export interface ModelChoicePlugin {
  settings: Settings;
  saveSettings(): Promise<void>;
  rereadAllViews(): void;
  currentModelListeners: Set<() => void>;
  currentModelChoice(): ModelChoice;
  availableModels(): string[];
  modelDiscovery: ModelDiscovery;
  aiRuntime: AiRuntimeService;
}

/** The current model, chosen in the chat box and used everywhere: save it and tell every listener. */
export async function setCurrentModel(plugin: ModelChoicePlugin, model: string): Promise<void> {
  if (typeof model !== "string" || !model.trim()) return;
  plugin.settings.cliModel = model.trim();
  plugin.settings.cliModelChosen = true;
  plugin.settings.cliReasoning = currentModelChoice(plugin).reasoning;
  await plugin.saveSettings();
  plugin.rereadAllViews();
  for (const listener of [...plugin.currentModelListeners]) listener();
}
/**
 * True when the owner picked the model themselves: the choice was saved from the chat box, or the saved model is not the
 * default one (an older install may have chosen before the flag existed).
 */
export function modelChosenExplicitly(settings: { cliModel: string; cliModelChosen?: boolean }): boolean {
  return settings.cliModelChosen === true || settings.cliModel !== FALLBACK_MODEL;
}
/** Only Claude Code is installed and the owner never chose a model: the shared model becomes Claude Sonnet. It is not a choice, so a later one still wins. */
export async function useClaudeSonnet(plugin: ModelChoicePlugin): Promise<void> {
  plugin.settings.cliModel = CLAUDE_ONLY_MODEL;
  await plugin.saveSettings();
  plugin.rereadAllViews();
  for (const listener of [...plugin.currentModelListeners]) listener();
}
const LEVELS: readonly ReasoningLevel[] = ["low", "medium", "high"];
/** The levels a model can run at: what Codex reports for its model, else all. */
export function levelsOf(codex: ModelDiscoveryState, model: string): readonly ReasoningLevel[] {
  const own = LEVELS.filter(level => codex.reasoningEfforts?.[model]?.includes(level));
  return own.length ? own : LEVELS;
}
/** The current model and reasoning level, resolved the one way every entry point shares (ADR-021). */
export function currentModelChoice(plugin: ModelChoicePlugin): ModelChoice {
  const { model, reasoning } = resolveTaskModel({
    current: { model: plugin.settings.cliModel, reasoning: normalizeReasoningLevel(plugin.settings.cliReasoning) }
  });
  // A level the model cannot run at becomes the nearest one it has.
  const levels = levelsOf(plugin.modelDiscovery.state("codex"), model);
  if (levels.includes(reasoning)) return { model, reasoning };
  return { model, reasoning: levels.includes("medium") ? "medium" : levels[0] };
}
/** The current reasoning level, set together with the model in the chat box: save it and tell every listener. */
export async function setCurrentReasoning(plugin: ModelChoicePlugin, reasoning: ReasoningLevel): Promise<void> {
  plugin.settings.cliReasoning = normalizeReasoningLevel(reasoning);
  await plugin.saveSettings();
  plugin.rereadAllViews();
  for (const listener of [...plugin.currentModelListeners]) listener();
}
export function subscribeCurrentModel(plugin: ModelChoicePlugin, listener: () => void): () => void {
  plugin.currentModelListeners.add(listener);
  return () => {
    plugin.currentModelListeners.delete(listener);
  };
}
export async function refreshModelDiscovery(
  plugin: ModelChoicePlugin,
  provider: "codex" | "claude"
): Promise<ModelDiscoveryState> {
  const state = await plugin.modelDiscovery.refresh(provider);
  if (provider === "codex" && state.status === "ready") {
    plugin.settings.models = state.models.join(", ");
    await plugin.saveSettings();
  }
  return state;
}
export function availableModels(plugin: ModelChoicePlugin): string[] {
  const codex = plugin.modelDiscovery.state("codex");
  const models =
    codex.status === "idle" || codex.status === "loading"
      ? plugin.settings.models
          .split(/[\n,]/)
          .map(value => value.trim())
          .filter(Boolean)
      : [...codex.models];
  if (plugin.modelDiscovery.state("claude").status === "ready")
    models.push(...CLAUDE_MODEL_CHOICES.map(choice => choice.id));
  return [...new Set(models)];
}
export function modelLabel(model: string): string {
  return (
    CLAUDE_MODEL_CHOICES.find(choice => choice.id === model)?.label ?? `${t("ui.codex_provider_label")} · ${model}`
  );
}
/** True when running AI with this model first asks the user to confirm the usage notice. */
export function usageNoticePending(plugin: ModelChoicePlugin, model: string): boolean {
  return !usageNoticeSeen(plugin, model);
}
/** What a picture-book run reads of the settings when it starts or resumes. */
export function bookRunConfig(plugin: ModelChoicePlugin): BookRunConfig {
  const { settings } = plugin;
  const { model, reasoning } = plugin.currentModelChoice();
  const models = bookModels(model);
  const { bookPlanModel, bookWriteModel, bookImageModel, bookProofModel } = settings.modelSettingsBackup ?? {};
  const service = (id: string): string => plugin.aiRuntime.runtimeFor(id).capabilities.id;
  return {
    ...models,
    reasoning,
    ...(bookPlanModel && bookWriteModel && bookImageModel && bookProofModel
      ? {
          before: {
            planModel: bookPlanModel,
            authorModel: bookWriteModel,
            imageModel: bookImageModel,
            proofModel: bookProofModel
          }
        }
      : {}),
    language: selectionOutputLanguage(settings.language, ""),
    maxAutoCalls: settings.maxAutoCalls,
    // The old book settings count too: books already ran on those services, so a started one goes on there.
    trusts: id =>
      usageNoticeSeen(plugin, id) ||
      [model, bookPlanModel, bookWriteModel, bookImageModel, bookProofModel].some(
        own => !!own && service(own) === service(id)
      )
  };
}
/** The quick model of the book's provider, for the grey suggestions of the start card. */
export function bookSuggestModel(plugin: ModelChoicePlugin): { model: string; reasoning: ReasoningLevel } {
  const { model, reasoning } = plugin.currentModelChoice();
  return { model: bookModels(model).imageModel, reasoning };
}
function usageNoticeSeen(plugin: ModelChoicePlugin, model: string): boolean {
  return plugin.aiRuntime.runtimeFor(model).capabilities.id === "claude"
    ? plugin.settings.claudeUsageNoticeSeen
    : plugin.settings.codexUsageNoticeSeen;
}
export async function setUsageNoticeSeen(plugin: ModelChoicePlugin, model: string): Promise<void> {
  if (plugin.aiRuntime.runtimeFor(model).capabilities.id === "claude") plugin.settings.claudeUsageNoticeSeen = true;
  else plugin.settings.codexUsageNoticeSeen = true;
  await plugin.saveSettings();
}

/** The model of a web look-up or picture search: automatic, on the provider of the model the run uses (a model chosen by hand also searches its pictures). */
export function mediaModelFor(task: "research" | "image", used: { model: string; chosen?: boolean }): string {
  return resolveMediaModel({
    task,
    model: used.model,
    chosen: used.chosen === true,
    provider: providerForModel(used.model)
  });
}
/** Says once, until it is clicked away, that the separate model settings became one choice in the chat box. */
export function tellModelMigration(plugin: ModelChoicePlugin, told: ModelMigrationNotice | null): void {
  if (!told) return;
  const pair = ({ model, reasoning }: OldModelPair): string =>
    `${model ? modelLabel(model) : t("ui.model_moved_fast")}${t("ui.model_menu_comma")}${t(reasoning ? `ui.${reasoning}` : "ui.auto")}`;
  const { before } = told;
  const { model, reasoning } = currentModelChoice(plugin);
  upgradeNotice(
    [
      t("ui.model_moved_0", pair({ model, reasoning })),
      before ? t("ui.model_moved_before_0_1", pair(before.chat), pair(before.content)) : "",
      told.booksChanged ? t("ui.model_moved_books") : "",
      told.mediaReset ? t("ui.model_moved_media") : ""
    ]
      .filter(Boolean)
      .join(" ")
  );
}

const MODEL_BACKUP_KEY = "vam-model-settings-backup";
/**
 * The saved data with the backup of the old model settings this device keeps: a synced device on an older version drops the
 * backup, or the part it does not know, from the settings file and writes the old keys back with defaults. Without it the old
 * values would be lost and the notice told again, so this device's values win, key by key.
 */
export function withModelBackup(app: App, saved: Partial<Settings> | null): Partial<Settings> | null {
  if (!saved) return saved;
  const kept: unknown = app.loadLocalStorage(MODEL_BACKUP_KEY);
  return kept && typeof kept === "object"
    ? { ...saved, modelSettingsBackup: { ...saved.modelSettingsBackup, ...kept } }
    : saved;
}
/** Removed model settings were migrated while loading: write the data back at once so it runs only once, keep the backup on this device too, and tell the user. */
export async function finishModelMigration(
  plugin: ModelChoicePlugin & { app: App },
  saved: Partial<Settings> | null,
  legacyChatModel: boolean
): Promise<void> {
  if (legacyChatModel || hasSplitModelSettings(saved)) await plugin.saveSettings();
  const { modelSettingsBackup } = plugin.settings;
  if (modelSettingsBackup) plugin.app.saveLocalStorage(MODEL_BACKUP_KEY, modelSettingsBackup);
  tellModelMigration(plugin, modelMigrationNotice(saved));
}
