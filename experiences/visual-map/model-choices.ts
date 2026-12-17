import { t } from "../../i18n";
import { normalizeReasoningLevel, type Settings } from "../../repository";
import { resolveMediaModel, resolveTaskModel, resolveTreeModel, type ModelChoice } from "../../ai/model-resolution";
import { CLAUDE_MODEL_CHOICES, providerForModel } from "../../ai/providers/provider";
import { selectionOutputLanguage } from "../../core/content-language";
import type { BookRunConfig } from "./book-run-types";
import type { AiRuntimeService } from "../../core/ai-runtime-service";
import type { ModelDiscovery, ModelDiscoveryState } from "../../core/model-discovery";

/** What the model choices read and tell on the plugin. */
export interface ModelChoicePlugin {
  settings: Settings;
  saveSettings(): Promise<void>;
  rereadAllViews(): void;
  currentModelListeners: Set<(model: string) => void>;
  treeModelListeners: Set<(model: string) => void>;
  currentModelChoice(): ModelChoice;
  availableModels(): string[];
  modelDiscovery: ModelDiscovery;
  aiRuntime: AiRuntimeService;
}

/** The current model (settings page and chat menu share it): save it and tell every listener. */
export async function setCurrentModel(plugin: ModelChoicePlugin, model: string): Promise<void> {
  if (typeof model !== "string" || !model.trim()) return;
  plugin.settings.cliModel = model.trim();
  await plugin.saveSettings();
  plugin.rereadAllViews();
  for (const listener of [...plugin.currentModelListeners]) listener(plugin.settings.cliModel);
}
/** The current model and reasoning level, resolved the one way every entry point shares (ADR-021). */
export function currentModelChoice(plugin: ModelChoicePlugin): ModelChoice {
  const { model, reasoning } = resolveTaskModel({
    current: { model: plugin.settings.cliModel, reasoning: normalizeReasoningLevel(plugin.settings.cliReasoning) }
  });
  return { model, reasoning };
}
/**
 * The model and reasoning for drawing the tree and chatting (map chat, topic chat, expanding, AI explore, outlines), resolved the one
 * way every tree entry shares; research and the other content work use {@link currentModelChoice}. Automatic follows the content
 * model's provider; a Codex fast model missing from a ready model list is not used.
 */
export function treeModelChoice(plugin: ModelChoicePlugin): ModelChoice {
  const content = plugin.currentModelChoice();
  return resolveTreeModel({
    content,
    provider: plugin.aiRuntime.runtimeFor(content.model).capabilities.id,
    model: plugin.settings.treeModel,
    reasoning: normalizeReasoningLevel(plugin.settings.treeReasoning),
    fastAvailable: model =>
      plugin.aiRuntime.runtimeFor(model).capabilities.id === "claude" ||
      plugin.modelDiscovery.state("codex").status !== "ready" ||
      plugin.availableModels().includes(model)
  });
}
/** The tree model (settings page and chat menu share it): "" is fast (automatic). Saves it and tells every listener. */
export async function setTreeModel(plugin: ModelChoicePlugin, model: string): Promise<void> {
  if (typeof model !== "string") return;
  plugin.settings.treeModel = model.trim();
  await plugin.saveSettings();
  for (const listener of [...plugin.treeModelListeners]) listener(plugin.settings.treeModel);
}
export function subscribeTreeModel(plugin: ModelChoicePlugin, listener: (model: string) => void): () => void {
  plugin.treeModelListeners.add(listener);
  return () => {
    plugin.treeModelListeners.delete(listener);
  };
}
export function subscribeCurrentModel(plugin: ModelChoicePlugin, listener: (model: string) => void): () => void {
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
  const models = {
    planModel: settings.bookPlanModel,
    authorModel: settings.bookWriteModel,
    imageModel: settings.bookImageModel,
    proofModel: settings.bookProofModel
  };
  const service = (model: string): string => plugin.aiRuntime.runtimeFor(model).capabilities.id;
  const today = new Set(Object.values(models).map(service));
  return {
    ...models,
    reasoning: plugin.currentModelChoice().reasoning,
    language: selectionOutputLanguage(settings.language, ""),
    maxAutoCalls: settings.maxAutoCalls,
    trusts: model => today.has(service(model)) || usageNoticeSeen(plugin, model)
  };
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

/** The model of a web look-up (always its own setting) or picture search (its own setting unless a model was chosen by hand). */
export function mediaModelFor(
  settings: Pick<Settings, "researchModel" | "imageSearchModel">,
  task: "research" | "image",
  used: { model: string; chosen?: boolean }
): string {
  return resolveMediaModel({
    task,
    requested: used.model,
    chosen: used.chosen === true,
    // The model the run started with, not today's setting: a switch during the run moves none of its look-ups.
    content: used.model,
    setting: task === "research" ? settings.researchModel : settings.imageSearchModel,
    provider: providerForModel(used.model),
    providerOf: providerForModel
  });
}

/** The model that goes online for a call asked on `model`: the web look-up's, on the provider `model` runs on. */
export const webModelFor = (settings: Parameters<typeof mediaModelFor>[0], model: string): string =>
  mediaModelFor(settings, "research", { model, chosen: true });
