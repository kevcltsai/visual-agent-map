import type { App } from "obsidian";
import type { MapDocument } from "../../map-model";
import type { Repository } from "../../repository";
import { saveLivingConfig } from "./living-node-runtime";

/**
 * The card configuration port of the analysis commit: saves a new note's prompt and AI Card mark through the shared saved-
 * configuration command. A new note has no source links, so none may be added (`allowNewSource` refuses every one).
 */
export function configureAnalysisCard(
  app: App,
  repo: Repository
): (map: MapDocument, id: string, prompt: string) => Promise<void> {
  return async (map, id, prompt) => {
    await saveLivingConfig(
      app,
      repo,
      map,
      id,
      prompt,
      undefined,
      undefined,
      () => true,
      () => false
    );
  };
}
