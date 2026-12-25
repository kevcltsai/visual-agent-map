// Which tree lines a map shows, in which order and with which marks: one description for the map and for the exported page.
// It touches no DOM and no Obsidian. `edge-layer.ts` turns it into the map's elements, `sharing/viewer/map-lines.ts` into the page's.
import { analysisRoles, childIndex, type MapNode } from "../../map-graph";
import type { LayoutKind } from "../../map-layout";
import { findAnnotatedImage, type AnnotatedImageItem, type CanvasItem } from "./canvas-items";
import { imageRootBar, imageRoots } from "./image-root";
import { anchorLineSide, ringMembers, type Rect } from "./image-ring";
import {
  edgePathData,
  fishboneSpinePathData,
  pointToBoxPathData,
  pointToBoxStraightPathData,
  relationPathData,
  treeEdgePathData,
  type RelationBox
} from "./relation-geometry";
import { branchDirectionResolver, lineKind, treeDepthResolver } from "./tree-edge-rules";

export interface TreeLinesInput {
  /** Every topic of the map, folded ones included: directions and depths come from the whole tree. */
  nodes: MapNode[];
  /** The topics to draw lines for, in drawing order. */
  shown: readonly MapNode[];
  direction: LayoutKind;
  /** The topics a topic gets a line from; its own parent is one of them. */
  parentsOf: (node: MapNode) => readonly string[];
  /** Whether two topics hold a relation that is drawn: that line then stands for the pair (decision 39). */
  related: (a: string, b: string) => boolean;
  items: readonly CanvasItem[];
  /** Whether the lines from the points of a picture are drawn: such a part then has no tree line. */
  anchorLines: boolean;
  /** Ring members and the way they grow. */
  rings: ReadonlyMap<string, string>;
  /** The drawn text blocks in drawing order; `parentId` is null for a free one. */
  texts: readonly { id: string; parentId: string | null; links: readonly string[] }[];
  /** The drawn references in drawing order. */
  refs: readonly { id: string; parentId: string }[];
  /** Whether a topic's note asks for a thick line. */
  thick: (node: MapNode) => boolean;
  /** Whether own parent lines carry the lighter colour of a mind map (decision 35). */
  lightParentLines: boolean;
  /** Where a thing stands on the stage; undefined when it is not drawn. */
  cardBox: (id: string) => RelationBox | undefined;
  textBox: (id: string) => RelationBox | undefined;
  refBox: (id: string) => RelationBox | undefined;
}

export interface TreeLine {
  /**
   * `tree`: to a topic from its parent or the text block it follows; `part`: to a topic from its picture; `text`: to a text
   * block from its topic; `link`: from a free text block to a topic; `ref`: to a reference; `spine`: the main bone of a head.
   */
  kind: "tree" | "part" | "text" | "link" | "ref" | "spine";
  from: string;
  to: string;
  /** For `tree`: the topic it belongs under, which is not `from` when the line starts at a text block. */
  parentId?: string;
  /** For `tree`: whether that topic is its own parent, not a further one it draws together. */
  own?: boolean;
  /** For `part`: the picture as it stands. */
  picture?: AnnotatedImageItem;
  d: string;
  classes: string[];
  /** Attributes without a value. */
  marks: string[];
  /** Evidence of an issue tree points up at what it supports: an arrowhead where the line starts. */
  startArrow?: true;
}

/** Where the line to a part without a point starts: the exact middle of the picture's lower edge (no dot to leave room for). */
export const partLinePoint = (image: Rect): { x: number; y: number } => ({
  x: image.x + image.w / 2,
  y: image.y + image.h
});
export function partLineData(point: { x: number; y: number }, image: Rect | undefined, box: RelationBox): string {
  const side = anchorLineSide(image, box);
  return side ? pointToBoxStraightPathData(point, box, side, true, 0) : pointToBoxPathData(point, box, true);
}

function branchPathData(a: RelationBox, b: RelationBox, direction: string, depth: number): string {
  return direction === "right"
    ? edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2)
    : treeEdgePathData(a, b, direction as LayoutKind, depth);
}

/** Pictures by their root topic, and the parts of those pictures. */
function pictureParts(
  items: readonly CanvasItem[],
  nodes: MapNode[]
): { rooted: Map<string, AnnotatedImageItem>; parts: Map<string, { anchored: boolean }> } {
  const rooted = new Map<string, AnnotatedImageItem>();
  const parts = new Map<string, { anchored: boolean }>();
  for (const [imageId, rootId] of imageRoots(items, nodes)) {
    const image = findAnnotatedImage(items, imageId);
    if (image) rooted.set(rootId, image);
  }
  if (rooted.size) {
    const parentOf = new Map(nodes.map(node => [node.id, node.parentId]));
    for (const member of ringMembers(items, nodes))
      if (rooted.get(parentOf.get(member.topicId) ?? "")?.id === member.imageId)
        parts.set(member.topicId, { anchored: member.anchorId !== undefined });
  }
  return { rooted, parts };
}

/** The lines in the order they are drawn: topics, text blocks, links of free text, references, spines. */
export function treeLines(input: TreeLinesInput): TreeLine[] {
  const { nodes, shown, direction: mapDirection, cardBox, textBox, refBox } = input;
  const lines: TreeLine[] = [];
  const parentMark = input.lightParentLines ? ["data-parent-line"] : [];
  const drawnTexts = new Set(input.texts.map(text => text.id));
  const textParents = new Map<string, string>();
  for (const text of input.texts) if (text.parentId) textParents.set(text.id, text.parentId);
  const directionOf = branchDirectionResolver(nodes, mapDirection, textParents, input.rings);
  const depthOf = treeDepthResolver(nodes);
  const roles = analysisRoles(nodes);
  const { rooted, parts } = pictureParts(input.items, nodes);
  /** A root's lines start and end at the box of its bar and its picture. */
  const withPicture = (box: RelationBox, image: AnnotatedImageItem | undefined): RelationBox => {
    if (!image) return box;
    const bar = imageRootBar(image);
    return { x: image.x, y: bar.y, width: image.w, height: bar.height + image.h };
  };
  for (const node of shown)
    for (const parentId of input.parentsOf(node)) {
      const own = parentId === node.parentId;
      // A topic that follows a drawn text block gets its line from the block; when the block is not drawn, from the topic.
      const afterText = own && node.afterTextId && drawnTexts.has(node.afterTextId) ? node.afterTextId : null;
      const from = afterText ?? parentId;
      const parent = afterText ? textBox(afterText) : cardBox(parentId);
      const child = cardBox(node.id);
      if (!parent || !child || (own && input.related(parentId, node.id))) continue;
      const picture = own && !afterText ? rooted.get(parentId) : undefined;
      const part = picture ? parts.get(node.id) : undefined;
      if (part?.anchored && input.anchorLines) continue;
      if (picture && part && !part.anchored) {
        const d = partLineData(partLinePoint(picture), picture, child);
        const classes = ["vam-edge", "vam-image-part-line"];
        lines.push({ kind: "part", from: parentId, to: node.id, picture, d, classes, marks: [] });
        continue;
      }
      // The line follows its parent's arrangement, which a branch of its own may change.
      const direction = lineKind(nodes, from, node.id, directionOf(parentId), roles);
      const evidence = own && !afterText && roles.get(node.id) === "member";
      lines.push({
        kind: "tree",
        from,
        to: node.id,
        parentId,
        own,
        d: branchPathData(
          withPicture(parent, picture),
          withPicture(child, rooted.get(node.id)),
          direction,
          depthOf(node.id)
        ),
        classes: evidence ? ["vam-edge", "vam-edge-analysis"] : ["vam-edge"],
        marks: [...(input.thick(node) ? ["data-line-thick"] : []), ...(own ? parentMark : [])],
        ...(evidence ? { startArrow: true as const } : {})
      });
    }
  // A text block hangs from its topic by the same kind of line.
  for (const { id, parentId } of input.texts) {
    const parent = parentId ? cardBox(parentId) : undefined;
    const block = parent ? textBox(id) : undefined;
    if (!parentId || !parent || !block) continue;
    const d = branchPathData(parent, block, directionOf(parentId), depthOf(parentId) + 1);
    lines.push({ kind: "text", from: parentId, to: id, d, classes: ["vam-edge", "vam-text-edge"], marks: parentMark });
  }
  // A free text block is joined to the cards it links to by a dashed line: no arrow, no label (canvas-text-node decision #2).
  for (const { id, parentId, links } of input.texts) {
    if (parentId) continue;
    for (const to of links) {
      const card = cardBox(to);
      const block = card ? textBox(id) : undefined;
      if (!card || !block) continue;
      lines.push({
        kind: "link",
        from: id,
        to,
        d: relationPathData(block, card),
        classes: ["vam-text-link"],
        marks: []
      });
    }
  }
  // A reference hangs from its card by a dashed line (F01-x); an orphan reference is not drawn, so it has none.
  for (const { id, parentId } of input.refs) {
    const parent = cardBox(parentId);
    const ref = parent ? refBox(id) : undefined;
    if (!parent || !ref) continue;
    const d = relationPathData(parent, ref);
    lines.push({
      kind: "ref",
      from: parentId,
      to: id,
      d,
      classes: ["vam-edge", "vam-ref-connector"],
      marks: parentMark
    });
  }
  // A fishbone also draws the main bone (spine) of each head that has a first-level topic on screen.
  if (mapDirection === "fishbone") {
    const children = childIndex(shown);
    const drawn = new Set<string>();
    for (const head of shown) {
      const box = head.parentId || drawn.has(head.id) ? undefined : cardBox(head.id);
      if (!box) continue;
      const topics = (children.get(head.id) ?? []).flatMap(node =>
        node.parentId !== head.id || node.afterTextId ? [] : (cardBox(node.id) ?? [])
      );
      const d = fishboneSpinePathData(box, topics);
      if (!d) continue;
      drawn.add(head.id);
      const marks = ["data-spine", ...parentMark];
      lines.push({ kind: "spine", from: head.id, to: head.id, d, classes: ["vam-edge"], marks });
    }
  }
  return lines;
}
