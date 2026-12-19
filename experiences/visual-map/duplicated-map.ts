import { clone, type MapDocument } from "../../map-model";
import { duplicatedKnowledgeRefs } from "./knowledge-refs";
import { isRecord } from "../../core/is-record";

/** What a copied map keeps about its cards beside the cards themselves, naming the copies (`ids`: card id to the id of its copy). */
export function duplicatedCardLinks(
  source: MapDocument,
  ids: ReadonlyMap<string, string>
): Partial<Pick<MapDocument, "plainTabs" | "knowledgeRefs" | "topicRelations">> {
  const fresh = (id: string): string => ids.get(id) ?? id;
  // Cross-map references point at other maps and stay as they are; the ones hanging on a copied card hang on its copy.
  const knowledgeRefs = duplicatedKnowledgeRefs(source, new Map(ids));
  return {
    // The tabs of a tree are kept by its root: the copied notes hold their texts already.
    ...(isRecord(source.plainTabs) && {
      plainTabs: Object.fromEntries(Object.entries(source.plainTabs).map(([root, tabs]) => [fresh(root), clone(tabs)]))
    }),
    ...(knowledgeRefs && { knowledgeRefs }),
    ...(source.topicRelations && {
      topicRelations: source.topicRelations.map(link => ({ ...link, from: fresh(link.from), to: fresh(link.to) }))
    })
  };
}
