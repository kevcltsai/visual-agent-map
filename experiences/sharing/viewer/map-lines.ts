import { anchorRef } from "../../visual-map/anchor-hide";
import { startArrow } from "./relation-data";
import { pointToBoxPathData, pointToBoxStraightPathData, type RelationBox } from "../../visual-map/relation-geometry";
import { ringSide } from "../../visual-map/image-ring";
import type { ViewerImage } from "./image-data";

/** A relation line as drawn, with the cards at its ends and, for a line to a picture, the picture and its anchor. */
export interface DrawnRelation {
  path: SVGPathElement;
  ends: string[];
  image?: string;
  anchor?: string;
}

/** The lines of the chosen card stand out and the others step back (relation-lines.ts syncRelationClasses). */
export function lightRelations(
  relations: readonly DrawnRelation[],
  imageEls: ReadonlyMap<string, HTMLElement>,
  selected: string | null,
  hovered: string | null,
  /** The point of a picture under the pointer or holding the focus (`anchorRef`). */
  pointed: string | null,
  imageOf: (topic: string) => string | undefined
): void {
  const aimed = new Set([selected, hovered].filter((id): id is string => id !== null));
  const own = new Set([...aimed].flatMap(id => imageOf(id) ?? []));
  const dots = new Set<string>();
  for (const { path, ends, image, anchor } of relations) {
    const ref = image !== undefined && anchor !== undefined ? anchorRef(image, anchor) : null;
    const on =
      image === undefined
        ? selected !== null && ends.includes(selected)
        : ends.some(id => aimed.has(id)) || (ref !== null && ref === pointed);
    if (on && ref !== null) dots.add(ref);
    const others = image === undefined ? selected !== null : (aimed.size > 0 || pointed !== null) && !own.has(image);
    path.classList.toggle("is-related", on);
    path.classList.toggle("is-dimmed", others && !on);
  }
  for (const [id, el] of imageEls)
    for (const dot of Array.from(el.querySelectorAll<HTMLElement>(".vam-anchor")))
      dot.classList.toggle("is-related", dots.has(anchorRef(id, dot.dataset.anchorId ?? "")));
}
/** The dashed line from a picture to a part of its root that has no anchor: from the exact middle of the picture's lower edge (view.ts partLineData). */
export function partLineData(image: ViewerImage, box: RelationBox): string {
  const point = { x: image.x + image.w / 2, y: image.y + image.h };
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const inside = cx > image.x && cx < image.x + image.w && cy > image.y && cy < image.y + image.h;
  return inside
    ? pointToBoxPathData(point, box, true)
    : pointToBoxStraightPathData(
        point,
        box,
        ringSide(
          { x: image.x, y: image.y, w: image.w, h: image.h },
          { x: box.x, y: box.y, w: box.width, h: box.height }
        ),
        true,
        0
      );
}

/** The arrowhead of an issue tree's line, at the end where the line starts (a polygon: the file may not contain `url(`). */
export function startHead(doc: Document, line: SVGPathElement): SVGPolygonElement {
  const head = doc.createElementNS("http://www.w3.org/2000/svg", "polygon");
  head.setAttribute("points", startArrow(line.getAttribute("d") ?? ""));
  head.setAttribute("class", "vam-analysis-arrow");
  return head;
}
