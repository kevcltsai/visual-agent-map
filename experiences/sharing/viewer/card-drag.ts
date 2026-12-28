// 「全部卡片」 of an exported page: a card is moved for this visit only, with a mouse at once and with a finger after a rest on it.
import { walkDescendants, type MapNode } from "../../../map-graph";
import { imageRootFollowers } from "../../visual-map/image-root";
import type { ViewerImage } from "./image-data";

const DRAG_THRESHOLD = 4;
/** How long a finger rests on a card to take it along, and how far it may slip meanwhile. */
const FINGER_RESTS = 400;
const FINGER_STILL = 8;

export function createCardDrag(port: {
  viewport: HTMLElement;
  images: readonly ViewerImage[];
  byId: ReadonlyMap<string, MapNode>;
  graphChildren: Parameters<typeof walkDescendants>[0];
  zoom: () => number;
  /** The card stands where a tab puts it. */
  held: (id: string) => boolean;
  /** The map lets go of this finger. */
  release: (pointerId: number) => void;
  place: (id: string) => void;
  placeImages: () => void;
  lines: () => void;
  started: () => void;
  /** These cards and pictures stand somewhere else now. */
  moved: (ids: string[], pictures: ViewerImage[]) => void;
}): (event: PointerEvent, node: MapNode, card: HTMLElement) => void {
  const { viewport, images, byId, graphChildren, zoom, held, release, place, placeImages, lines, started, moved } =
    port;
  /** A mouse drags a card at once. A finger moves the map, as on every map; resting on a card first it takes the card. */
  function pressCard(event: PointerEvent, node: MapNode, card: HTMLElement): void {
    if (event.pointerType !== "touch") return dragCard(event, node, card);
    if ((event.target as Element).closest("button") || held(node.id)) return;
    const { clientX: x, clientY: y } = event;
    const off = (): void => {
      window.clearTimeout(rests);
      viewport.removeEventListener("pointermove", slipped, true);
      for (const end of ["pointerup", "pointercancel"]) viewport.removeEventListener(end, off, true);
    };
    const slipped = (e: PointerEvent): void => {
      if (e.pointerId !== event.pointerId || Math.hypot(e.clientX - x, e.clientY - y) > FINGER_STILL) off();
    };
    const rests = window.setTimeout(() => {
      off();
      release(event.pointerId);
      card.classList.add("is-dragging");
      dragCard(event, node, card);
    }, FINGER_RESTS);
    viewport.addEventListener("pointermove", slipped, true);
    for (const end of ["pointerup", "pointercancel"]) viewport.addEventListener(end, off, true);
  }
  /** Moves one card for this visit only; nothing is saved and Auto layout puts it back. */
  function dragCard(event: PointerEvent, node: MapNode, card: HTMLElement): void {
    if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest("button")) return;
    // As on the map: the cards of a tab stand where the tab puts them.
    if (held(node.id)) return;
    const startX = event.clientX,
      startY = event.clientY,
      originX = node.x,
      originY = node.y;
    // The bar of a picture takes the whole picture with it, the parts below the root and every picture whose root is among them, at any depth
    // (the map's rule, imageRootFollowers); any other card moves alone.
    const carried = imageRootFollowers(
      images.map(image => ({
        id: image.id,
        root: image.topic,
        members: image.links.filter(link => link.ring).map(link => link.topic)
      })),
      id => {
        const below = new Set<string>();
        walkDescendants(graphChildren, id, below);
        return below;
      },
      { topics: [node.id] }
    );
    const followers: Array<{ node: MapNode; x: number; y: number }> = [];
    for (const id of carried.topics) {
      const each = id === node.id ? undefined : byId.get(id);
      if (each) followers.push({ node: each, x: each.x, y: each.y });
    }
    const pictures = images
      .filter(image => carried.images.has(image.id))
      .map(image => ({ image, x: image.x, y: image.y }));
    let dragging = false;
    const move = (e: PointerEvent): void => {
      const dx = e.clientX - startX,
        dy = e.clientY - startY;
      if (!dragging) {
        if (Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
        dragging = true;
        started();
        card.classList.add("is-dragging");
        card.setPointerCapture(e.pointerId);
      }
      node.x = originX + dx / zoom();
      node.y = originY + dy / zoom();
      // The pictures first: a root's card is placed from its picture.
      if (pictures.length) {
        for (const picture of pictures) {
          picture.image.x = picture.x + dx / zoom();
          picture.image.y = picture.y + dy / zoom();
        }
        placeImages();
      }
      for (const follower of followers) {
        follower.node.x = follower.x + dx / zoom();
        follower.node.y = follower.y + dy / zoom();
        place(follower.node.id);
      }
      place(node.id);
      lines();
    };
    const up = (): void => {
      card.removeEventListener("pointermove", move);
      card.removeEventListener("pointerup", up);
      card.removeEventListener("pointercancel", up);
      card.classList.remove("is-dragging");
      if (dragging) {
        moved(
          [node.id, ...followers.map(one => one.node.id)],
          pictures.map(one => one.image)
        );
      }
    };
    card.addEventListener("pointermove", move);
    card.addEventListener("pointerup", up);
    card.addEventListener("pointercancel", up);
  }
  return pressCard;
}
