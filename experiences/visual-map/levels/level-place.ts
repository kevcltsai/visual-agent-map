// Where one is in 「閱讀」: the open card as it was left, a tree as it stands on the whole map, and where the map's own camera goes on leaving.
import { CARD_WIDTH, type MapNode } from "../../../map-graph";
import type { LayoutKind } from "../../../map-layout";
import { focusViewport, READABLE_ZOOM } from "../viewport-inset";
import { LEAVING_ZOOM } from "./level-motion";
import type { LevelTree } from "./level-tree";
import type { LevelShow } from "./reading-page";
import type { WholeLayout } from "./whole-layout";

export type Camera = { x: number; y: number; zoom: number };

/** A card open for reading, as the user left it. */
export interface LevelPlace {
  /** The picture whose cards are read; none: the map's own trees. */
  picture?: string;
  id: string;
  show: LevelShow;
  /** What showed before 「相關卡片」 was opened. */
  beside: LevelShow;
  scrolls: ReadonlyMap<string, number>;
  /** The card one was at on it. */
  pointed: string | null;
}
/** A tree as the whole map shows it. */
export interface ShownTree {
  tree: LevelTree;
  /** What the whole map shows of it. */
  map?: LevelTree;
  direction: LayoutKind;
  layout?: WholeLayout;
  at: { x: number; y: number };
  /** The middle of its cards on the map itself. */
  home: { x: number; y: number };
}

/** The map's own camera; where it does not show the card just read at a size one can read, it goes to that card. */
export function leavingAt(kept: Camera, node: MapNode | undefined, viewport: HTMLElement | undefined | null): Camera {
  if (!node || !viewport?.clientWidth) return kept;
  const size = { width: viewport.clientWidth, height: viewport.clientHeight };
  const middle = { x: node.x + (node.width ?? CARD_WIDTH) / 2, y: node.y + 80 };
  const x = middle.x * kept.zoom + kept.x,
    y = middle.y * kept.zoom + kept.y;
  if (kept.zoom >= READABLE_ZOOM && x > 0 && y > 0 && x < size.width && y < size.height) return kept;
  const zoom = kept.zoom >= READABLE_ZOOM ? kept.zoom : LEAVING_ZOOM;
  return focusViewport({ ...kept, zoom }, middle, size, { top: 0, right: 0, bottom: 0, left: 0 });
}

/** 「閱讀」 stands over the map: that of its trees, or of a picture (which leaves the cards of the map as they are, so the viewport has no mark). */
export const coversMap = (viewport: HTMLElement | null | undefined): boolean =>
  !!viewport?.classList?.contains("has-levels") || !!viewport?.parentElement?.classList?.contains("is-levels-shown");

/** Nothing is read on this canvas any more; true when something was. A map without a tree of its own may have shown a picture's page. */
export function endReading(viewport: HTMLElement): boolean {
  const canvas = viewport.parentElement;
  viewport.closest(".vam-view")?.removeClass("is-reading-card");
  if (!canvas?.classList?.contains("is-level-reading")) return false;
  canvas.removeClass("is-level-reading", "is-level-text");
  return true;
}
