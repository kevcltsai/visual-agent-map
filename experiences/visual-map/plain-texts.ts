// What the tone tabs hold for each card, read once from the notes for the exported page.
import { TFile, type Vault } from "obsidian";
import { readPlain, readPlainDetail } from "../../core/plain-language/note-store";
import { readPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import type { MapDocument } from "../../map-model";
import { zoneTrees } from "./tree-zones";

export interface ToneText {
  summary: string;
  preview: string;
  detail: string;
}
/** The tabs of the map when it is exported: each card's texts by tab id, the tab each tree shows, and what is folded in that tab only. */
export interface MapTones {
  texts: ReadonlyMap<string, Readonly<Record<string, ToneText>>>;
  shown: ReadonlyMap<string, string>;
  folds: ReadonlyMap<string, boolean>;
}

/** The trees that have tabs of their own to choose from: a picture book has none. */
export function tonedTrees(map: MapDocument): Array<{ rootId: string; ids: string[]; tabs: PlainTab[] }> {
  if (!map.plainTabs) return [];
  return zoneTrees(map.nodes).flatMap(({ rootId, kind, ids }) => {
    const tabs = kind === "book" ? [] : readPlainTabs(map.plainTabs, rootId);
    return tabs.length ? [{ rootId, ids, tabs }] : [];
  });
}

/** A note that cannot be read has no text in any tab: its card shows its title, as on the map. */
export async function readToneTexts(vault: Vault, map: MapDocument): Promise<MapTones["texts"]> {
  const texts = new Map<string, Record<string, ToneText>>();
  const paths = new Map(map.nodes.map(node => [node.id, node.path]));
  for (const { ids, tabs } of tonedTrees(map))
    for (const id of ids) {
      const file = vault.getAbstractFileByPath(paths.get(id) ?? "");
      const raw = file instanceof TFile ? await vault.cachedRead(file).catch(() => "") : "";
      const own: Record<string, ToneText> = {};
      for (const tab of tabs) {
        const plain = readPlain(raw, tab.id);
        const detail = readPlainDetail(raw, tab.id)?.text ?? "";
        if (plain || detail) own[tab.id] = { summary: plain?.summary ?? "", preview: plain?.preview ?? "", detail };
      }
      if (Object.keys(own).length) texts.set(id, own);
    }
  return texts;
}
