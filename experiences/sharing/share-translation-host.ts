import { normalizePath, type FileSystemAdapter } from "obsidian";
import { errorMessage } from "../../core/error-message";
import type VisualAgentMapPlugin from "../../main";
import type { StoreAdapter } from "../../store-adapter";
import type { ShareTranslationHost } from "./share-modal";
import { obsidianTranslateDom } from "./share-translate-dom";
import { ShareTranslationFiles } from "./share-translation-files";

/** The AI side of the share dialog. */
export const shareTranslationHost = (plugin: VisualAgentMapPlugin): ShareTranslationHost => ({
  service: plugin.shareTranslate,
  cache: plugin.shareTranslationCache,
  dom: obsidianTranslateDom(),
  modelLabel: model => plugin.modelLabel(model),
  currentModel: () => plugin.currentModelChoice().model,
  reasoning: () => plugin.currentModelChoice().reasoning,
  confirmAiUsage: (model, run) => plugin.confirmAiUsage(model, run)
});

/** Translations stay when Obsidian is closed: one file per map in the plugin's folder. */
export function openTranslationFiles(plugin: VisualAgentMapPlugin, adapter: StoreAdapter): ShareTranslationFiles {
  const vault = plugin.app.vault.adapter as FileSystemAdapter;
  const files = new ShareTranslationFiles(
    { ...adapter, mkdir: path => vault.mkdir(path), list: path => vault.list(path) },
    normalizePath(`${plugin.manifest.dir}/share-translations`),
    error => plugin.logs.appendLog("error", `share-translations: ${errorMessage(error)}`)
  );
  plugin.shareTranslationCache.useFiles(files);
  return files;
}
