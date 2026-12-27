import { anchorRef } from "../../visual-map/anchor-hide";
import type { ViewerImage } from "./image-data";
import type { LinkLook } from "../../visual-map/link-lines";
import { arrowPolygons, startArrow } from "./relation-data";
import type { TreeLine } from "../../visual-map/tree-lines";
import type { DrawnLines } from "./levels";
import type { MapLine } from "../../visual-map/levels/level-originals";

/** A relation line as drawn, with the cards at its ends and, for a line to a picture, the picture and its anchor. */
export interface DrawnRelation extends MapLine {
  readonly path: SVGPathElement;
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
const SVG_NS = "http://www.w3.org/2000/svg";
/** Where a line is found again, by the cards it joins; the link of a free text is not looked up. */
function remember(drawn: DrawnLines, { kind, from, to }: TreeLine, path: SVGElement): void {
  if (kind === "tree" || kind === "text") drawn.edges.set(`${from}\0${to}`, path);
  else if (kind === "part") drawn.parts.set(to, path);
  else if (kind === "ref") drawn.refs.set(to, path);
  else if (kind === "spine") drawn.spines.set(from, path);
}
/** The described tree lines as the page's elements (`edge-layer.ts` makes the map's); `drawn` then knows these lines only. */
export function treeLineShapes(doc: Document, lines: readonly TreeLine[], drawn: DrawnLines): SVGElement[] {
  for (const known of [drawn.edges, drawn.parts, drawn.spines, drawn.refs]) known.clear();
  return lines.flatMap(line => {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", line.d);
    path.setAttribute("class", line.classes.join(" "));
    for (const mark of line.marks) path.setAttribute(mark, "");
    remember(drawn, line, path);
    if (!line.startArrow) return [path];
    // A polygon instead of the map's marker: the file may not contain `url(`.
    const head = doc.createElementNS(SVG_NS, "polygon");
    head.setAttribute("points", startArrow(line.d));
    head.setAttribute("class", "vam-analysis-arrow");
    return [head, path];
  });
}
/** A relation line as the page's elements (`relation-lines.ts` makes the map's): the line first, then its inner line, its tip and its name. */
export function linkShapes(
  doc: Document,
  line: LinkLook & { d: string; at: { x: number; y: number } },
  /** The name of the kind; without it the line has none. */
  name: string | undefined
): [SVGPathElement, ...SVGElement[]] {
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", line.d);
  path.setAttribute("class", line.classes.join(" "));
  const rest: SVGElement[] = [];
  if (line.double) {
    const gap = doc.createElementNS(SVG_NS, "path");
    gap.setAttribute("d", line.d);
    gap.setAttribute("class", "vam-relation-gap");
    rest.push(gap);
  }
  if (line.head)
    arrowPolygons(line.d, line.head === "barred").forEach((points, index) => {
      const polygon = doc.createElementNS(SVG_NS, "polygon");
      polygon.setAttribute("points", points);
      polygon.setAttribute("class", index === 0 ? "vam-relation-arrow" : "vam-relation-arrow-bar");
      rest.push(polygon);
    });
  if (name !== undefined) {
    const label = doc.createElementNS(SVG_NS, "text");
    label.setAttribute("class", "vam-relation-label");
    label.setAttribute("x", String(line.at.x));
    label.setAttribute("y", String(line.at.y));
    label.textContent = name;
    rest.push(label);
  }
  return [path, ...rest];
}
/** The links of the file's pictures as `anchorLines` takes them. */
export const pictureLinks = (images: readonly ViewerImage[]) =>
  images.map(({ id, x, y, w, h, anchors, links }) => ({
    id,
    x,
    y,
    w,
    h,
    links: links.flatMap(({ anchor: anchorId, topic: topicId, kind, ring, toAnchor }) => {
      const at = anchors.find(each => each.id === anchorId);
      return at ? [{ anchorId, topicId, x: at.x, y: at.y, fromAnchor: !toAnchor, kind, ring }] : [];
    })
  }));
