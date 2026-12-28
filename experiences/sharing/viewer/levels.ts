// 「閱讀」 on the exported page: the map's own view (experiences/visual-map/levels/level-view.ts) with what it needs of the map around it. The page
// gives its cards, its lines and its camera; what changes the map or asks an AI is not here (level-host.ts `readOnly`).
import type { MapDocument, MapNode } from "../../../map-model";
import type { MapLayout } from "../../../map-layout";
import type { CanvasItem } from "../../visual-map/canvas-items";
import type { LevelPlugin, LevelViewHost } from "../../visual-map/levels/level-host";
import type { MapLine } from "../../visual-map/levels/level-originals";
import { MapLevels } from "../../visual-map/levels/map-levels";
import type { MapViewport } from "../../visual-map/viewport-inset";
import type { Zone, ZoneTree } from "../../visual-map/tree-zones";
import type { SharePayload } from "../share-format";
import { isSplitRef } from "../../visual-map/branch-split/split-ref";
import type { ViewerRef } from "./text-data";
import { createPictureReading } from "./picture-reading";
import { createLevelTexts, type LevelTexts, type LevelTextsHost } from "./level-texts";
import { createViewerElement } from "./dom";
import { addObsidianHelpers } from "./obsidian-dom";
import { createPageScroll } from "./page-scroll";
import { followSwipes } from "./page-swipe";

/** The lines and areas as the page drew them last, by the cards they join. */
export interface DrawnLines {
  /** `parent\0child` -> its line. */
  edges: Map<string, SVGElement>;
  /** A part of a picture -> the dashed line to it. */
  parts: Map<string, SVGElement>;
  /** The head of a fishbone -> its main bone. */
  spines: Map<string, SVGElement>;
  /** A reference -> its line. */
  refs: Map<string, SVGElement>;
  /** The topic of a tree -> its named area. */
  zones: Map<string, SVGElement>;
}
export const noLines = (): DrawnLines => ({
  edges: new Map(),
  parts: new Map(),
  spines: new Map(),
  refs: new Map(),
  zones: new Map()
});

export interface LevelsPort extends LevelTextsHost {
  doc: Document;
  viewport: HTMLElement;
  stage: HTMLElement;
  edges: SVGElement;
  nodes: readonly MapNode[];
  items(): CanvasItem[];
  textEls: ReadonlyMap<string, HTMLElement>;
  imageEls: ReadonlyMap<string, HTMLElement>;
  /** The picture itself; undefined where the file goes without it. */
  srcOf(imageId: string): string | undefined;
  /** The name of the map in the language on screen. */
  title(): string;
  /** The lines between cards and from pictures, as last drawn. */
  relations(): readonly MapLine[];
  refs: readonly ViewerRef[];
  refEls: ReadonlyMap<string, HTMLElement>;
  lines: DrawnLines;
  areas: ZoneTree[];
  layout: MapLayout;
  view: { get(): MapViewport; set(view: MapViewport): void };
  selected(): string | null;
  transform(): void;
  showAll(): void;
  drawZones(): void;
  /** Draws the whole page again: the other view was chosen. */
  render(): void;
  /** The card that is read now, for the outline. */
  select(id: string): void;
  /** A card is being read, or none any more. */
  reading(on: boolean): void;
  /** Another page is on the screen. */
  turned(): void;
  /** Goes to a card this view does not show. */
  goTo(id: string): void;
  /** Nothing else on the page has the keyboard. */
  keysAreLoose(): boolean;
}
export interface Levels extends Pick<
  MapLevels,
  | "settle"
  | "hideCards"
  | "open"
  | "escape"
  | "frameAll"
  | "tookAll"
  | "boxes"
  | "holds"
  | "keepCamera"
  | "thirdLevel"
  | "back"
  | "choose"
  | "place"
  | "restore"
  | "pageBeside"
  | "turn"
  | "upward"
> {
  readonly showing: boolean;
  readonly reading: boolean;
  zones(zones: readonly Zone[]): readonly Zone[];
  /** After the lines were drawn. */
  afterLines(): void;
  /** Draws it over the page's own cards. */
  paint(): void;
}

const none = (): void => {};

/** Null for a file that does not carry what this view needs: such a page is as it was. */
export function createLevels(told: SharePayload["levels"], mapId: string, port: LevelsPort): Levels | null {
  if (!told || typeof told !== "object") return null;
  addObsidianHelpers(port.doc);
  const textsOf = createLevelTexts(port, told);
  let texts: LevelTexts | undefined;
  const map = {
    id: mapId,
    get title() {
      return port.title();
    },
    nodes: port.nodes,
    get canvasItems() {
      return port.items();
    },
    get viewport() {
      return port.view.get();
    },
    set viewport(view: MapViewport) {
      port.view.set(view);
    }
  } as unknown as MapDocument;
  const plugin = {
    settings: { mapView: told.shown ? "levels" : "all", readingLook: told.tabs ? "tabs" : undefined },
    saveSettings: () => Promise.resolve(),
    app: {
      loadLocalStorage: (key: string) => (told.two && key === "vam-two-levels" ? [mapId] : null),
      saveLocalStorage: none
    }
  } as unknown as LevelPlugin;
  const zoneEls = {
    get: (id: string) => partsOfZone(port.lines.zones.get(id)),
    *[Symbol.iterator]() {
      for (const [id, zone] of port.lines.zones) yield [id, partsOfZone(zone)] as const;
    }
  };
  const canvas = {
    viewportEl: port.viewport,
    stageEl: port.stage,
    edgesEl: port.edges,
    cardEls: port.cards,
    canvasImageEls: port.imageEls,
    textEls: port.textEls,
    zoneEls,
    edgeEls: port.lines.edges,
    get partLineEls() {
      return new Map([...port.lines.parts].map(([id, path]) => [id, { path }]));
    },
    pointerHeld: false,
    hiddenTab: () => false
  } as unknown as ReturnType<LevelViewHost["mapCanvas"]>;
  const pictures = createPictureReading(told.pictureTones, port, textsOf);
  const nothing = new Set<string>();
  const scroll = createPageScroll(port.viewport);
  const host: LevelViewHost = {
    readOnly: true,
    session: () => ({ map, notes: new Map(), path: "" }),
    plugin: () => plugin,
    mapCanvas: () => canvas,
    edgeLayer: () => ({
      zoneTreesNow: () => port.areas,
      linesNow: () => port.relations(),
      drawTreeZones: () => port.drawZones()
    }),
    mapLayout: () => ({
      directionOf: () => port.layout.direction
    }),
    cards: (_host, treeOf) => (texts = textsOf(treeOf)),
    pictures: () => pictures,
    light: none,
    say: none,
    canvasNodes: () => port.nodes.filter(({ id }) => port.cards.has(id)),
    suspended: () => false,
    plan: () => ({ cards: () => [], paintGhosts: none }),
    plain: () => ({ previewNote: (_id, note) => note, lacksSummary: () => false }),
    transform: () => port.transform(),
    showAll: () => port.showAll(),
    render: () => port.render(),
    select: ({ id }) => port.select(id),
    drawnPage: page => {
      scroll.drawn(page);
      port.turned();
    },
    reading: on => {
      if (!on) scroll.leave();
      port.reading(on);
    },
    markdown: (text, into, id) => (view.pictureId ? pictures.texts()! : texts!).draw(text, into, id),
    linkTarget: href => (href.startsWith("#vam-node-") ? href.slice("#vam-node-".length) : undefined),
    openLink: href => port.goTo(href.slice("#vam-node-".length)),
    picks: () => ({ on: false, ids: nothing, selected: port.selected() }),
    pick: none,
    endPicks: none,
    readPicking: none,
    keysAreLoose: () => port.keysAreLoose(),
    relatedJumps: () => ({
      paintBack: none,
      offered: () => false,
      draw: none,
      drawBack: () => null,
      show: none,
      stamp: () => "",
      markPassage: () => null,
      clearPassage: none
    }),
    suggested: () => ({
      draw: none,
      cards: { of: () => [], textWithout: (_id: string, text: string) => text },
      list: { sync: none }
    }),
    // A branch that became a map of its own keeps its place; that map is not in this file, so a press leads nowhere.
    refs: () => ({
      openRefMenu: none,
      linked: {
        take: nodes =>
          port.refs.flatMap(({ id, parentId, dx, dy }) => {
            const parent = isSplitRef(id) && nodes.find(node => node.id === parentId);
            return parent ? [{ id, parentId, x: parent.x + dx, y: parent.y + dy }] : [];
          }),
        titleOf: () => undefined,
        cardOf: () => undefined,
        open: isSplitRef
      }
    }),
    cardToolbar: () => ({ paintCardToolbar: none, alignCardTools: none }),
    cardMarks: () => ({
      paintCardMarkers: (_card, into, id) => {
        const row = port.cards.get(id)?.querySelector(".vam-card-markers");
        if (row) into.append(row.cloneNode(true));
      }
    }),
    cardMenu: () => ({ openCardMenu: none, cardMenuWhileLoading: () => false }),
    cardTextEdit: () => ({ namingCard: null, paintCardNameEdit: () => createViewerElement(port.doc, "input") }),
    cardKey: none,
    researchAgain: none,
    reportFailure: () => undefined
  };
  const view = new MapLevels(host);
  // The page is drawn beside the map, in the same box.
  if (port.viewport.parentElement)
    followSwipes(port.viewport.parentElement, {
      // The contents lie over the page: a finger beside them closes them.
      free: () => port.doc.querySelector<HTMLElement>(".vam-outline")?.hidden !== false,
      has: by => !!view.pageBeside(by),
      turn: by => view.turn(by)
    });
  return {
    settle: () => view.settle(),
    hideCards: () => view.hideCards(),
    open: (...of) => view.open(...of),
    escape: () => view.escape(),
    frameAll: whole => view.frameAll(whole),
    tookAll: () => view.tookAll(),
    boxes: () => view.boxes(),
    holds: id => view.holds(id),
    keepCamera: camera => view.keepCamera(camera),
    thirdLevel: () => view.thirdLevel(),
    back: whole => view.back(whole),
    choose: to => view.choose(to),
    place: () => view.place(),
    restore: place => view.restore(place),
    pageBeside: by => view.pageBeside(by),
    turn: by => view.turn(by),
    upward: () => view.upward(),
    get showing() {
      return view.showing;
    },
    get reading() {
      return view.reading;
    },
    zones: zones => view.zones(zones),
    afterLines: () =>
      view.afterLines({
        spineEls: port.lines.spines,
        refs: {
          refCardEls: new Map(
            port.refs
              .filter(({ id }) => port.refEls.has(id))
              .map(({ id, parentId }) => [id, { el: port.refEls.get(id)!, parentId }] as const)
          ),
          refConnectorEls: port.lines.refs
        }
      }),
    paint: () => view.paint()
  };
}

function partsOfZone(zone: SVGElement | undefined) {
  if (!zone) return undefined;
  const [rect, label] = Array.from(zone.children);
  return { rect, label } as { rect: SVGRectElement; label: SVGTextElement };
}
