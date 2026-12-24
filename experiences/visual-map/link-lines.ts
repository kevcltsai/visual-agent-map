// Which relation lines a map shows, between cards and from the points of pictures, in which order and how each looks: one description for the map and for the exported page.
// It touches no DOM and no Obsidian. `relation-lines.ts` turns it into the map's elements, `sharing/viewer/map-lines.ts` into the page's.
import type { TopicRelationKind } from "../../map-model";
import { shownEnds } from "../../core/relation-direction";
import { anchorLineSide, type Rect } from "./image-ring";
import {
  pointToBoxLabelPoint,
  pointToBoxPathData,
  pointToBoxStraightLabelPoint,
  pointToBoxStraightPathData,
  relationAxisFor,
  relationLabelPoint,
  relationPathData,
  type RelationBox
} from "./relation-geometry";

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

/** Where the line from a point of a picture runs. */
export interface AnchorRun {
  /** The point, in the units of the map. */
  point: { x: number; y: number };
  /** Whether the line runs from the point to the card, which puts its tip on the card. */
  fromAnchor: boolean;
  /** The picture when it has a ring of cards: its lines are straight. Absent for a curved line. */
  image?: Rect;
}
/** The line between a point of a picture and a card that stands at `box`, and where its name sits. */
export function anchorLineAt(
  { point, fromAnchor, image }: AnchorRun,
  box: RelationBox
): { d: string; at: { x: number; y: number } } {
  const side = anchorLineSide(image, box);
  return side
    ? {
        d: pointToBoxStraightPathData(point, box, side, fromAnchor),
        at: pointToBoxStraightLabelPoint(point, box, side, fromAnchor)
      }
    : { d: pointToBoxPathData(point, box, fromAnchor), at: pointToBoxLabelPoint(point, box, fromAnchor) };
}

/** A point of a picture tied to a card. */
export interface PictureLink {
  topicId: string;
  /** Where the point is, 0 to 1 of the picture. */
  x: number;
  y: number;
  fromAnchor: boolean;
  /** Absent in a file exported before links had a kind: a plain line without a name. */
  kind: TopicRelationKind | undefined;
  ring: boolean;
}
export interface AnchorLinkLine<L> extends LinkLook, AnchorRun {
  link: L;
  imageId: string;
  kind: TopicRelationKind;
  d: string;
  at: { x: number; y: number };
  /** The plain line of a ring says nothing its name would add: the name is not shown. */
  quiet: boolean;
}
/** A line for every point of a picture whose card is drawn: picture by picture, each in the order of its links. */
export function anchorLines<L extends PictureLink>(
  pictures: readonly (Rect & { id: string; links: readonly L[] })[],
  /** The pictures with a ring of cards. */
  ringed: ReadonlySet<string>,
  boxOf: (topicId: string) => RelationBox | undefined
): AnchorLinkLine<L>[] {
  return pictures.flatMap(({ id, x, y, w, h, links }) =>
    links.flatMap(link => {
      const point = { x: x + link.x * w, y: y + link.y * h };
      const box = Number.isFinite(point.x) && Number.isFinite(point.y) ? boxOf(link.topicId) : undefined;
      if (!box) return [];
      const kind = link.kind ?? "related";
      const run = { point, fromAnchor: link.fromAnchor, ...(ringed.has(id) ? { image: { x, y, w, h } } : {}) };
      const quiet = !link.kind || (link.ring && kind === "related");
      return [{ ...linkLook(kind), ...run, ...anchorLineAt(run, box), link, imageId: id, kind, quiet }];
    })
  );
}
