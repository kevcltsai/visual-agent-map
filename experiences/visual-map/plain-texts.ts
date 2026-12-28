// What the tone tabs hold for each card, read once from the notes for the exported page.
import { TFile, type Vault } from "obsidian";
import { readPlain, readPlainDetail } from "../../core/plain-language/note-store";
import type { PictureTone } from "../../core/plain-language/picture-tabs";
import { readPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import type { MapDocument } from "../../map-model";
import { zoneTrees } from "./tree-zones";
import { picturesWithParts, pictureTree, type PictureTree } from "./levels/picture-tree";
import { toneOwners, tonesOf, type ToneText } from "./picture-tone-places";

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

/** The pictures explained by cards, as they are read. */
export const readPictures = ({ canvasItems = [], nodes }: Pick<MapDocument, "canvasItems" | "nodes">): PictureTree[] =>
  [...picturesWithParts(canvasItems, nodes)].flatMap(id => pictureTree(canvasItems, nodes, [], id) ?? []);

/** Every tone of every such picture. */
export const picturesInTones = (
  map: MapDocument,
  titleOf: (id: string) => string,
  separator: string
): Array<{ at: PictureTree; tone: PictureTone }> =>
  (map.plainTabs ? readPictures(map) : []).flatMap(at =>
    tonesOf(at, map.plainTabs, titleOf, separator).map(tone => ({ at, tone }))
  );

/** Card -> every tab its texts may stand in. */
function tabsByCard(map: MapDocument): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (card: string, tabs: readonly string[]): void => {
    if (tabs.length) out.set(card, new Set([...(out.get(card) ?? []), ...tabs]));
  };
  for (const { ids, tabs } of tonedTrees(map))
    for (const id of ids)
      add(
        id,
        tabs.map(tab => tab.id)
      );
  for (const {
    at,
    tone: { places }
  } of picturesInTones(map, () => "", "")) {
    for (const { id } of map.nodes.filter(node => at.tree.has(node.id))) {
      const owners = toneOwners(at, id);
      add(
        id,
        places.flatMap(({ owner, tabId }) => (owners.includes(owner) ? tabId : []))
      );
    }
  }
  return out;
}

/** A note that cannot be read has no text in any tab: its card shows its title, as on the map. */
export async function readToneTexts(vault: Vault, map: MapDocument): Promise<MapTones["texts"]> {
  const texts = new Map<string, Record<string, ToneText>>();
  const paths = new Map(map.nodes.map(node => [node.id, node.path]));
  for (const [id, tabs] of tabsByCard(map)) {
    const file = vault.getAbstractFileByPath(paths.get(id) ?? "");
    const raw = file instanceof TFile ? await vault.cachedRead(file).catch(() => "") : "";
    const own: Record<string, ToneText> = {};
    for (const tab of tabs) {
      const plain = readPlain(raw, tab);
      const detail = readPlainDetail(raw, tab)?.text ?? "";
      if (plain || detail) own[tab] = { summary: plain?.summary ?? "", preview: plain?.preview ?? "", detail };
    }
    if (Object.keys(own).length) texts.set(id, own);
  }
  return texts;
}
