// Which relation lines a map shows, in which order and how each looks: one description for the map and for the exported page.
// It touches no DOM and no Obsidian. `relation-lines.ts` turns it into the map's elements, `sharing/viewer/map-lines.ts` into the page's.
import type { TopicRelationKind } from "../../map-model";
import { shownEnds } from "../../core/relation-direction";
import { relationAxisFor, relationLabelPoint, relationPathData, type RelationBox } from "./relation-geometry";

/** How a line of this kind looks; the pattern of the stroke is in styles.css, by class. */
export interface LinkLook {
  classes: string[];
  /** The tip at the end of the line; "related" has no direction and so none. */
  head: "plain" | "barred" | null;
  /** Two rails: a second line in the colour of the canvas runs inside it. */
  double: boolean;
}
export const linkLook = (kind: TopicRelationKind): LinkLook => ({
  classes: ["vam-relation", `vam-relation-${kind}`],
  head: kind === "related" ? null : kind === "contradicts" ? "barred" : "plain",
  double: kind === "derives_from"
});

export interface LinkLine<R> extends LinkLook {
  relation: R;
  kind: TopicRelationKind;
  /** The ends in the order the line is drawn and read, which for "derives from" is not the stored one. */
  from: string;
  to: string;
  d: string;
  /** Where the name of the kind sits. */
  at: { x: number; y: number };
}

/** A line for every relation whose two ends are drawn, in the order of the file; `boxOf` knows no box for the others. */
export function relationLines<R extends { kind: TopicRelationKind; from: string; to: string }>(
  relations: readonly R[],
  direction: string,
  boxOf: (id: string) => RelationBox | undefined
): LinkLine<R>[] {
  const axis = relationAxisFor(direction);
  return relations.flatMap(relation => {
    const { kind } = relation;
    const { from, to } = shownEnds(kind, relation.from, relation.to);
    const a = boxOf(from);
    const b = boxOf(to);
    if (!a || !b) return [];
    const d = relationPathData(a, b, axis);
    return [{ ...linkLook(kind), relation, kind, from, to, d, at: relationLabelPoint(a, b, axis) }];
  });
}
