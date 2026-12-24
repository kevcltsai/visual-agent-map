import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { CorpusCard } from "./cross-map-corpus";
import { errorNotice } from "./note-style-picker";
import type { VisualAgentMapView } from "./view";

export type LocatedCard = Pick<CorpusCard, "mapId" | "mapPath" | "notePath">;
/** The view asked, and what of it is its own. */
export interface LocateFrom {
  view: VisualAgentMapView;
  plugin: VisualAgentMapPlugin;
  mapId: string | undefined;
  /** Opens a map in this tab; null: this tab keeps its map (and its conversation), another map gets its own. */
  openHere: ((mapPath: string) => Promise<void>) | null;
}

/**
 * Locate: the card of the map of `from`, or of another one, shown with the camera only (no layout, no collapse, no Map.md write).
 * Another map follows switchToMap: a tab that has it open shows it; while this tab has running work it opens in a new tab; else in
 * this tab, or in a new one when `openHere` is null. Returns the view it is shown in; null when it could not (it has said so).
 */
export async function locateCard(from: LocateFrom, card: LocatedCard): Promise<VisualAgentMapView | null> {
  if (!from.mapId || from.view.closed) return null;
  try {
    const shown = card.mapId === from.mapId ? from.view : await viewOf(from, card.mapPath);
    if (shown && (await shown.revealPath(card.notePath))) return shown;
    new Notice(t("ui.map_search_locate_failed"));
  } catch (error) {
    errorNotice(error);
  }
  return null;
}

async function viewOf({ view, plugin, openHere }: LocateFrom, mapPath: string): Promise<VisualAgentMapView | null> {
  const open = plugin.findMapLeaf(mapPath);
  if (open) {
    await plugin.showLeaf(open);
    return open.view instanceof view.constructor ? (open.view as VisualAgentMapView) : null;
  }
  if (!openHere || view.hasRunningWork()) return (await plugin.openMapInNewTab(mapPath)) ?? null;
  await plugin.mutate(() => openHere(mapPath));
  return !view.closed && view.path === mapPath ? view : null;
}
