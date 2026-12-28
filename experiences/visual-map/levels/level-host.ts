// What 逐層看 needs of the map around it. The map gives its own parts (view.ts, reading-port.ts); the exported HTML, which runs the same view,
// has a small host of its own (experiences/sharing/viewer/levels.ts). Types only, so neither loads the other's program.
import type VisualAgentMapPlugin from "../../../main";
import type { MapNode } from "../../../map-model";
import type { CardMarks } from "../card-marks";
import type { CardMenu } from "../card-menu";
import type { CardTextEdit } from "../card-text-edit";
import type { CardToolbar } from "../card-toolbar";
import type { PlanGhostSpec } from "../chat-plan-preview";
import type { LinkedBranches } from "../branch-split/linked-branches";
import type { EdgeLayer } from "../edge-layer";
import type { KnowledgeRefLayer } from "../knowledge-ref-layer";
import type { MapCanvas } from "../map-canvas";
import type { MapLayout } from "../map-layout";
import type { PlainView } from "../plain-view";
import type { RelatedJumps } from "../related-cards/related-jumps";
import type { MapSession } from "../session/map-session";
import type { SuggestedInView } from "../suggested-cards/in-view";
import type { LevelCards } from "./level-cards";
import type { LevelPicture } from "./level-picture";
import type { LevelTree } from "./level-tree";
import type { PlannedCards } from "./planned-cards";

/** What it needs of the plugin, the map's own drawing and the texts; the exported page has its own of each. */
export type LevelPlugin = Pick<VisualAgentMapPlugin, "saveSettings"> & {
  app?: object;
  settings: Pick<VisualAgentMapPlugin["settings"], "mapView" | "readingLook">;
};
export type LevelCanvas = Pick<
  MapCanvas,
  | "viewportEl"
  | "stageEl"
  | "edgesEl"
  | "cardEls"
  | "textEls"
  | "zoneEls"
  | "edgeEls"
  | "partLineEls"
  | "pointerHeld"
  | "hiddenTab"
>;
export type CardSource = Pick<
  LevelCards,
  "forget" | "still" | "of" | "countNames" | "partsOf" | "titleOf" | "tagOf" | "chipOf" | "markFolded"
>;
export interface LevelViewHost {
  /** The exported page (experiences/sharing/viewer/levels.ts): cards are opened, never ticked or changed. */
  readOnly?: true;
  session(): Pick<MapSession, "map" | "notes" | "path">;
  plugin(): LevelPlugin;
  mapCanvas(): LevelCanvas;
  edgeLayer(): Pick<EdgeLayer, "zoneTreesNow" | "drawTreeZones" | "linesNow">;
  mapLayout(): Pick<MapLayout, "directionOf">;
  /** What each card says. `treeOf`: the tree a card stands in. `flows`: the look read from top to bottom. */
  cards(
    host: LevelViewHost,
    treeOf: (id: string) => LevelTree,
    flows: () => boolean,
    planned: PlannedCards
  ): CardSource;
  /** The cover picture of a card of the map. */
  pictureOf?(node: MapNode): LevelPicture | null;
  /** Calls back with the path of a note whose picture may be another one now. */
  watchPictures?(changed: (path: string) => void): void;
  /** A card was drawn for reading, before it is scrolled to where it was left. */
  drawnPage?(page: HTMLElement): void;
  /** Marks the cards a research just finished. */
  light(session: Pick<MapSession, "map" | "notes">, faces: ReadonlyMap<string, HTMLElement>): void;
  /** Tells the user in a short notice. */
  say(text: string): void;
  canvasNodes(): readonly MapNode[];
  /** A tool the user started needs the map's own cards (map-tools.ts); nothing else shows them while 逐層看 is chosen. */
  suspended(): boolean;
  /** The cards of the chat plan that waits for a yes, and what draws those that belong to no tree of this view. */
  plan(): { cards(): readonly PlanGhostSpec[]; paintGhosts(): void };
  /** The tabs of the trees: a tree in another tone shows that tab's texts. */
  plain(): Pick<PlainView, "previewNote" | "lacksSummary">;
  transform(): void;
  /** 「顯示全部」 once more, for a canvas of another size. */
  showAll(): void;
  render(): void;
  /** Selects the card, so the chat and the reader beside the map follow. */
  select(node: MapNode): void;
  /** The legend steps back while a card is read. */
  reading(on: boolean): void;
  markdown(text: string, into: HTMLElement, path: string): Promise<void> | void;
  /** The note a link in the text of `from` leads to; undefined when there is none. */
  linkTarget(href: string, from: string): string | undefined;
  openLink(href: string, from: string, event: MouseEvent | KeyboardEvent): void;
  /** The cards ticked for one action, and whether a press ticks (topic selection is on). */
  picks(): { on: boolean; ids: ReadonlySet<string>; selected: string | null };
  /** Ctrl or Cmd and a press on a card, or any press while picking: ticks it. `reading`: the open card, which stays the selected one. */
  pick(id: string, reading: string | null): void;
  /** Topic selection ends, without a repaint. */
  endPicks(): void;
  /** Another card is opened while picking: it is the selected one now, the ticks stay. */
  readPicking(id: string): void;
  /** This map is what the user works in, and no field or button has the keyboard. */
  keysAreLoose(): boolean;
  relatedJumps(): Pick<
    RelatedJumps,
    "paintBack" | "offered" | "draw" | "drawBack" | "show" | "stamp" | "markPassage" | "clearPassage"
  >;
  suggested(): Pick<SuggestedInView, "draw"> & {
    cards: Pick<SuggestedInView["cards"], "of" | "textWithout">;
    list: Pick<SuggestedInView["list"], "sync">;
  };
  /** The references of this map to branches that became maps of their own. */
  refs(): Pick<KnowledgeRefLayer, "openRefMenu"> & {
    linked: Pick<LinkedBranches, "take" | "titleOf" | "cardOf" | "open">;
  };
  cardToolbar(): Pick<CardToolbar, "paintCardToolbar" | "alignCardTools">;
  cardMarks(): Pick<CardMarks, "paintCardMarkers">;
  cardMenu(): Pick<CardMenu, "openCardMenu" | "cardMenuWhileLoading">;
  cardTextEdit(): Pick<CardTextEdit, "namingCard" | "paintCardNameEdit">;
  /** What a key does on a card of the map: remove it, move it among its siblings, add one, rename it. */
  cardKey(event: KeyboardEvent, el: HTMLElement, node: MapNode): void;
  researchAgain(id: string): void;
  /** Opens the report window with the failure of this card. Undefined: there is nowhere to send it to. */
  reportFailure(id: string): (() => void) | undefined;
}
