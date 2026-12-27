// The branches of a map that became maps of their own, as 逐層看 shows them: a card at the old place that says what the branch says and
// leads there. Drawn only; the reference is what the map keeps (knowledge-refs.ts).
import { cardSummary } from "../../../core/deep-summary";
import { t } from "../../../i18n";
import { type KnowledgeRef, type RefResolution } from "../knowledge-refs";
import { isSplitRef } from "./split-ref";
import { pointsOf } from "../levels/card-points";
import { UNRATED, type LevelCard } from "../levels/level-face";
import type { LevelText } from "../levels/level-tree";

/** Where a split-off branch is now. A map that still has the branch's own name says nothing new with it. */
export const splitPlace = ({ title, mapTitle }: { title: string; mapTitle: string }): string =>
  title.trim() === mapTitle.trim() ? t("ui.split_ref") : t("ui.split_ref_0", mapTitle);

export interface LinkedBranchesHost {
  /** The references shown on the open map. */
  refs(): readonly KnowledgeRef[];
  resolved(id: string): RefResolution | undefined;
  follow(id: string): void;
}

export class LinkedBranches {
  constructor(private readonly host: LinkedBranchesHost) {}

  /** Where they hang in the trees. */
  take(nodes: readonly { id: string; x: number; y: number }[]): LevelText[] {
    const refs = this.host.refs().filter(ref => isSplitRef(ref.id));
    if (!refs.length) return [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    return refs.flatMap(({ id, parentId, x, y }) => {
      const parent = byId.get(parentId);
      return parent ? [{ id, parentId, x: parent.x + x, y: parent.y + y }] : [];
    });
  }
  titleOf(id: string): string | undefined {
    if (!isSplitRef(id)) return undefined;
    const found = this.host.resolved(id);
    if (!found) return t("ui.knowledge_ref_loading");
    return found.ok ? found.title : t("ui.knowledge_ref_unavailable");
  }
  cardOf(id: string): LevelCard | undefined {
    const title = this.titleOf(id);
    if (title === undefined) return undefined;
    const found = this.host.resolved(id);
    const none = {
      points: "",
      body: "",
      own: "",
      opens: false,
      why: "",
      kind: "",
      change: "",
      status: "",
      failed: "",
      look: {},
      ...UNRATED
    };
    return {
      ...none,
      id,
      title,
      line: found?.ok ? cardSummary(found.summary ?? "") : "",
      below: [],
      bullets: found?.ok ? pointsOf(found.summary ?? "", "", "").points : [],
      parts: [],
      color: undefined,
      tag: found?.ok ? { text: splitPlace(found), look: "vam-read-split" } : null,
      text: true
    };
  }
  /** Goes to the other map; false when `id` is not one of these. */
  open(id: string): boolean {
    if (!isSplitRef(id)) return false;
    this.host.follow(id);
    return true;
  }
}
