// 逐層看: the whole map with three levels, and one card opened for reading with its level beside it. It only looks: the map's own cards
// stay where they are behind it, and nothing here is written to a note, a position or Map.md.
import { Notice } from "obsidian";
import { t } from "../../../i18n";
import { cardSummary, unsaidSummary } from "../../../core/deep-summary";
import { cardDepth } from "../../../core/card-depth";
import { trustLevel } from "../../../core/card-trust";
import type VisualAgentMapPlugin from "../../../main";
import type { MapDocument, MapNode } from "../../../map-model";
import type { LayoutKind } from "../../../map-layout";
import {
  isAnnotatedImage,
  treeTextNodes,
  type AnnotatedImageItem,
  type ImageItem,
  type TextItem
} from "../canvas-items";
import { pressTag, type CardMarks } from "../card-marks";
import type { CardMenu } from "../card-menu";
import type { CardTextEdit } from "../card-text-edit";
import type { CardToolbar } from "../card-toolbar";
import { justDoneOf } from "../just-done";
import type { EdgeLayer } from "../edge-layer";
import type { MapCanvas } from "../map-canvas";
import type { MapLayout } from "../map-layout";
import type { PlainView } from "../plain-view";
import type { MapSession } from "../session/map-session";
import type { SuggestedInView } from "../suggested-cards/in-view";
import { ZONE_PAD, ZONE_TITLE, type Zone } from "../tree-zones";
import { focusViewport, READABLE_ZOOM } from "../viewport-inset";
import { CARD_WIDTH } from "../../../map-graph";
import { drawFace, type LevelCard } from "./level-face";
import { drawLevelLines, wholeLines } from "./level-lines";
import { LevelTree } from "./level-tree";
import { hideOriginals, type RefCards } from "./level-originals";
import { menuLayout } from "./menu-layout";
import { clearPassage, markPassage } from "../related-cards/passage-mark";
import type { RelatedJumps } from "../related-cards/related-jumps";
import { drawCardNames, drawNames, drawReadingFlow, hideEndDots, type Flow, type NextCard } from "./reading-flow";
import { drawReadingPage, type LevelShow, type ReadingActions } from "./reading-page";
import { flowColumns, flowLayout, WIDEST } from "./flow-layout";
import { headingKey, isDull, partsOf, saysMore, shortName } from "./text-outline";
import {
  LEVEL_FOOT,
  LEVEL_TOP,
  saidLayout,
  wholeLayout,
  type Heights,
  type LevelBox,
  type WholeLayout
} from "./whole-layout";

type Camera = { x: number; y: number; zoom: number };

export interface LevelViewHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapCanvas(): MapCanvas;
  edgeLayer(): EdgeLayer;
  mapLayout(): MapLayout;
  canvasNodes(): readonly MapNode[];
  /** The map's own cards are needed now: presenting, one branch alone, a plan's dashed cards, a frame or bracket being named, a click that asks for a card. */
  suspended(): boolean;
  /** The tabs of the trees: a tree in another tone shows that tab's texts. */
  plain(): Pick<PlainView, "previewNote" | "lacksSummary">;
  transform(): void;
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
  relatedJumps(): RelatedJumps;
  suggested(): SuggestedInView;
  cardToolbar(): CardToolbar;
  cardMarks(): CardMarks;
  cardMenu(): CardMenu;
  cardTextEdit(): CardTextEdit;
  /** What a key does on a card of the map: remove it, move it among its siblings, add one, rename it. */
  cardKey(event: KeyboardEvent, el: HTMLElement, node: MapNode): void;
  researchAgain(id: string): void;
}

/** A card open for reading, as the user left it. */
export interface LevelPlace {
  id: string;
  show: LevelShow;
  /** What showed before 「相關卡片」 was opened. */
  beside: LevelShow;
  scrolls: ReadonlyMap<string, number>;
}
interface ShownTree {
  tree: LevelTree;
  direction: LayoutKind;
  layout?: WholeLayout;
  at: { x: number; y: number };
  /** The middle of its cards on the map itself. */
  home: { x: number; y: number };
}

/** Moving from one place to the next, in ms; nothing moves afterwards. */
const MOVE_MS = 150;
/** On a canvas narrower than this the menu shows only the level you are in. */
const THIN = 1000;
/** And narrower than this there is room for the text alone; the path above it leads up. */
const BARE = 520;
/** A second press this soon belongs to the first one: a double-click opens one level, not two. */
const DOUBLE_MS = 500;
/** How a card is opened. */
interface Opening {
  /** At its top, wherever it was left. */
  fresh?: boolean;
  /** Going back: exactly as it was left. */
  back?: boolean;
  /** At this part of its text. */
  part?: string;
}

export class LevelView {
  private trees = new Map<string, ShownTree>();
  private rootOf = new Map<string, string>();
  private active = false;
  /** The card being read; null: the whole map. */
  private at: string | null = null;
  private show: LevelShow = "kids";
  /** What was shown before 「相關卡片」: coming back from another map ends there. */
  private beside: LevelShow = "kids";
  /** The sentence to mark in the open card, until the user clicks somewhere; `seen`: it was brought into view. */
  private passage: { quote: string; seen: boolean } | null = null;
  /** The card read last, framed on the whole map; and where reading goes when its card is gone. */
  private was: string | null = null;
  private trail: string[] = [];
  /** The map's own camera while this view has its own; Map.md keeps this one. */
  private kept: Camera | null = null;
  private map: MapDocument | null = null;
  /** The open card was removed: which one, and what is open instead. */
  private gone: { id: string; now: string | null } | null = null;
  /** The card read last since this view came on: leaving goes to it. */
  private read: string | null = null;
  /** The camera the map was left with instead of its own; its own comes back, and is what is saved, until the user moves the map. */
  private lent: { own: Camera; camera: Camera } | null = null;
  /** The camera as this view set it: still the same means nobody moved the map. */
  private framed: Camera | null = null;
  /** The tree it was last set to. */
  private framedRoot = "";
  private layer: HTMLElement | null = null;
  private page: HTMLElement | null = null;
  private faces = new Map<string, HTMLElement>();
  private drawn = "";
  private hadFocus = false;
  private scrolls = new Map<string, number>();
  /** Parts still too short to stand where they stood, because their texts are not there yet: where they belong and where they are. */
  private cut = new Map<HTMLElement, { top: number; now: number }>();
  /** The tab each card was left on, for as long as this map is open. */
  private shows = new Map<string, LevelShow>();
  /** The card the reading screen was drawn for: while moving, `at` is already the next one. */
  private drawnAt: string | null = null;
  private watch: MutationObserver | null = null;
  private sized: ResizeObserver | null = null;
  private queued = false;
  /** Cards were being picked at the last paint. */
  private picking = false;
  /** Cards ticked, as last shown. */
  private ticked = 0;
  /** Cards of this map opened by a link in a text: back goes to that text first. */
  private links: Array<{ from: string; to: string }> = [];
  /** Pages scrolled to their end: read again, they start at the top. */
  private ended = new Set<string>();
  private openedAt = 0;
  private parts = new Map<string, { text: string; parts: readonly string[] }>();
  /** Another tab stands in front: what was scrolled reads as 0 now. */
  private away = false;
  constructor(private readonly host: LevelViewHost) {}

  /** The camera changed: from some zoom on, a selected card outside this view lists its suggestions. */
  zoomed(): void {
    this.host.suggested().list.sync();
  }
  /** The selection is painted: the suggestions of the selected card and the ticks follow. */
  selected(): void {
    this.host.suggested().list.sync();
    this.paintPicks();
  }
  /** Something is typed among the map's own cards next, so 「摘要全開」 shows until {@link comesBack}. */
  drawsOnMap(): void {
    if (this.active) new Notice(t("ui.level_drawn_in_all"));
  }
  /** The field on the map closed without a repaint: this view comes back once what the press that left it started is over. */
  comesBack(): void {
    if (this.coming) return;
    this.coming = true;
    window.setTimeout(() => {
      this.coming = false;
      if (this.active || !this.wanted() || !this.host.mapCanvas().viewportEl?.isConnected) return;
      if (this.held()) this.comesBack();
      else this.host.render();
    }, 250);
  }
  private coming = false;
  /** A drag, or a small window of the selection bar: a repaint would end it. */
  private held(): boolean {
    const { pointerHeld, viewportEl } = this.host.mapCanvas();
    return pointerHeld || !!viewportEl?.ownerDocument.querySelector(".vam-batch-popover");
  }
  /** True while 逐層看 draws this card (also one it does not show right now). */
  holds(id: string): boolean {
    return this.active && this.rootOf.has(id);
  }
  /** True while this view is what the map shows. */
  get showing(): boolean {
    return this.active;
  }
  /** The cards it can open, folded ones too. */
  ids(): Iterable<string> {
    return this.active ? this.rootOf.keys() : [];
  }
  /** The card being read. */
  get readingId(): string | null {
    return this.active ? this.at : null;
  }
  get reading(): boolean {
    return this.readingId !== null;
  }
  /** The camera Map.md keeps while this view has its own. */
  get keptViewport(): Camera | null {
    return this.kept ?? (this.lent && sameCamera(this.map?.viewport, this.lent.camera) ? this.lent.own : null);
  }
  /** The card behind an element this view drew; the open one for the reading screen itself. */
  cardOf(el: Element | null): string | undefined {
    if (el && el === this.page) return this.at ?? undefined;
    return (el as HTMLElement | null)?.dataset?.levelId;
  }
  /** The card the keyboard is on: the map's own one, or one of this view. */
  focusedCard(active: Element | null = null): MapNode | undefined {
    const own = active && [...this.host.mapCanvas().cardEls].find(([, card]) => card === active)?.[0];
    const id = own ?? this.cardOf(active);
    return this.host.session().map?.nodes.find(item => item.id === id);
  }
  /** Where a window about this card opens while this view draws it: at the card, or at its title when there is no menu beside the text. */
  anchorOf(id: string): HTMLElement | null {
    const face = this.active ? this.faces.get(id) : undefined;
    if (face?.offsetWidth) return face;
    return this.at === id ? (this.page?.querySelector<HTMLElement>(".vam-read-title") ?? null) : null;
  }

  /** The look of 2026-12-24: one page to read from top to bottom. False: the look before it, which the user can go back to. */
  private get flows(): boolean {
    return this.host.plugin().settings?.readingLook !== "tabs";
  }

  /** The user chose the other look in the settings. */
  lookChanged(): void {
    this.scrolls.clear();
    this.ended.clear();
    this.framed = null;
    this.host.render();
  }

  // ---- With each paint of the map ----

  /** Before the map draws: whether this view shows, and which camera counts. */
  settle(): void {
    // The ticked cards were removed or moved: the picking is over, and a press opens a card again.
    if (this.active && this.ticked) {
      const { on, ids } = this.host.picks();
      if (on && !ids.size) this.host.endPicks();
    }
    const map = this.host.session().map;
    const camera = this.map ? { ...this.map.viewport } : null;
    if (map?.id !== this.map?.id) {
      this.kept = this.framed = this.at = this.was = this.read = this.lent = this.gone = null;
      this.trail = [];
      this.scrolls.clear();
      this.shows.clear();
      this.ended.clear();
      this.parts.clear();
      this.links = [];
      this.passage = null;
    } else if (map && map !== this.map && this.kept && camera) {
      // The map was read or written anew. One that carries this view's camera says nothing about the map's own.
      if (!sameCamera(map.viewport, camera)) this.kept = { ...map.viewport };
      map.viewport = camera;
    } else if (map && map !== this.map && this.lent && sameCamera(map.viewport, this.lent.own)) {
      map.viewport = { ...this.lent.camera };
    }
    this.map = map;
    this.keepPlace();
    this.active = this.wanted() && this.readTrees();
    if (this.active && this.lent) {
      if (map && sameCamera(map.viewport, this.lent.camera)) map.viewport = { ...this.lent.own };
      this.lent = null;
    }
    if (!this.active) {
      this.trees.clear();
      this.rootOf.clear();
      if (map && this.kept) {
        map.viewport = this.leaving(map, this.kept);
        if (!sameCamera(map.viewport, this.kept)) this.lent = { own: this.kept, camera: { ...map.viewport } };
      }
      this.kept = this.framed = this.read = null;
    }
    this.drawn = "";
  }
  /** The map's own camera; when it does not show the card just read at a size one can read, it goes there. */
  private leaving(map: MapDocument, kept: Camera): Camera {
    const { viewportEl } = this.host.mapCanvas();
    const shown = new Map(this.host.canvasNodes().map(node => [node.id, node]));
    // Presenting needs cards one can read, also before any was opened.
    const far = kept.zoom < READABLE_ZOOM && this.host.suspended();
    let id = this.at ?? this.read ?? (far ? this.framedRoot : null);
    const seen = new Set<string>();
    while (id && !shown.has(id) && !seen.has(id)) {
      seen.add(id);
      id = map.nodes.find(node => node.id === id)?.parentId ?? null;
    }
    const node = id && shown.get(id);
    if (!node || !viewportEl?.clientWidth) return kept;
    const size = { width: viewportEl.clientWidth, height: viewportEl.clientHeight };
    const middle = { x: node.x + (node.width ?? CARD_WIDTH) / 2, y: node.y + 80 };
    const x = middle.x * kept.zoom + kept.x,
      y = middle.y * kept.zoom + kept.y;
    if (kept.zoom >= READABLE_ZOOM && x > 0 && y > 0 && x < size.width && y < size.height) return kept;
    const zoom = kept.zoom >= READABLE_ZOOM ? kept.zoom : LEAVING_ZOOM;
    return focusViewport({ ...kept, zoom }, middle, size, { top: 0, right: 0, bottom: 0, left: 0 });
  }
  private wanted(): boolean {
    const canvas = this.host.mapCanvas();
    return (
      !!this.map?.nodes.length &&
      !this.map.aim &&
      this.host.plugin().settings?.mapView !== "all" &&
      !canvas.hiddenTab() &&
      !this.host.suspended()
    );
  }
  /** The trees this view shows: every one with cards under its topic, except book trees. */
  private readTrees(): boolean {
    const map = this.map!;
    this.trees.clear();
    this.rootOf.clear();
    const texts = treeTextNodes(
      map.canvasItems ?? [],
      map.nodes.map(node => node.id)
    ).attached.map(({ id, parentId, x, y }) => ({ id, parentId: parentId!, x, y }));
    for (const { rootId, kind } of this.host.edgeLayer().zoneTreesNow()) {
      if (kind === "book") continue;
      const direction = this.host.mapLayout().directionOf(map, rootId) as LayoutKind;
      const tree = new LevelTree(rootId, map.nodes, texts, direction);
      if (!tree.kids(rootId).length) continue;
      this.trees.set(rootId, { tree, direction, at: { x: 0, y: 0 }, home: { x: 0, y: 0 } });
      for (const id of tree.ids()) this.rootOf.set(id, rootId);
    }
    return this.trees.size > 0;
  }

  /** After the map drew its cards and lines. */
  paint(): void {
    this.paintAll();
    this.host.relatedJumps().paintBack();
  }
  private paintAll(): void {
    const { viewportEl, stageEl } = this.host.mapCanvas();
    this.stop();
    this.layer?.remove();
    this.page?.remove();
    this.layer = this.page = null;
    this.faces.clear();
    viewportEl?.toggleClass("has-levels", this.active);
    viewportEl?.parentElement?.toggleClass("is-levels-shown", this.active);
    viewportEl?.parentElement?.toggleClass("is-calm", this.active && this.flows);
    if (!viewportEl || !stageEl || !this.map) return;
    if (!this.active) {
      // stop() ended the watch over the switch that stays in reach.
      this.placeSwitches();
      viewportEl.closest(".vam-view")?.removeClass("is-reading-card");
      return this.watchFor(stageEl, viewportEl);
    }
    // The camera a map opens with is only known now.
    this.kept ??= { ...this.map.viewport };
    const named = this.host.cardTextEdit().namingCard;
    if (named && this.rootOf.has(named)) this.at = named;
    // Undo brought back the card that was open when it was removed, and nothing was opened since.
    if (this.gone && this.rootOf.has(this.gone.id)) {
      if (this.at === this.gone.now) {
        this.at = this.gone.id;
        this.show = this.shows.get(this.at) ?? "kids";
      }
      this.gone = null;
    }
    if (this.at && !this.rootOf.has(this.at)) {
      const id = this.at;
      this.shows.set(id, this.show === "related" ? this.beside : this.show);
      this.at = [...this.trail].reverse().find(up => this.rootOf.has(up)) ?? null;
      this.show = "kids";
      this.gone = { id, now: this.at };
    }
    // Its last card below is gone: its text is what is left to show.
    if (this.at && this.show === "kids" && !this.trees.get(this.rootOf.get(this.at)!)!.tree.kids(this.at).length)
      this.show = "text";
    this.draw();
    if (this.host.cardMenu().cardMenuWhileLoading()) this.framed = null;
    this.watchFor(stageEl, viewportEl);
    this.endPicking();
  }
  /** Picking ended and nothing is selected any more: the card being read is, as before the picking. */
  private endPicking(): void {
    const { on, selected } = this.host.picks();
    const ended = this.picking && !on;
    this.picking = on;
    const node = ended && !selected && this.at ? this.map?.nodes.find(({ id }) => id === this.at) : undefined;
    if (node) this.host.select(node);
  }
  /** Shows which cards are ticked, on every card this view draws. */
  paintPicks(): void {
    if (!this.active) return;
    const { on, ids } = this.host.picks();
    this.ticked = on ? ids.size : 0;
    this.host.mapCanvas().viewportEl?.parentElement?.toggleClass("is-level-picking", on);
    for (const root of [this.layer, this.page])
      for (const el of Array.from(root?.querySelectorAll<HTMLElement>("[data-level-id]") ?? [])) {
        const ticked = ids.has(el.dataset.levelId!);
        el.toggleClass("is-selected", ticked);
        // The tick of the map's own cards; the card itself is what is pressed and what a screen reader reads.
        el.querySelector(":scope > .vam-level-check")?.remove();
        if (ticked) {
          const attr = { type: "checkbox", tabindex: "-1", "aria-hidden": "true" };
          el.createEl("input", { cls: "vam-level-check", attr }).checked = true;
        }
        if (on) el.setAttr("aria-pressed", String(ticked));
        else el.removeAttribute("aria-pressed");
      }
  }
  /** Something the reading screen shows beside the map changed (「相關卡片」). */
  refresh(): void {
    if (this.reading) this.draw();
  }
  /** Draws what is to be seen now; the map behind it is not touched. */
  private draw(move = false): void {
    const { viewportEl, stageEl } = this.host.mapCanvas();
    if (!viewportEl?.clientWidth || !stageEl || !this.map || !this.active) return;
    const before = move ? this.places() : null;
    this.keepPlace();
    if (this.flows) this.countNames();
    if (!this.layer?.isConnected) this.layer = stageEl.createDiv("vam-level-layer");
    this.arrange(viewportEl);
    const drawn = JSON.stringify([
      this.at,
      this.show,
      this.was,
      this.flows,
      viewportEl.clientWidth,
      viewportEl.clientHeight,
      [...this.trees.values()].map(({ at, layout }) => [at, layout?.zoom, layout?.folded, layout?.height]),
      [...this.shownIds()].map(id => {
        const { note, ...said } = this.card(id);
        return [said, trustLevel(note), cardDepth(note), note?.markers];
      }),
      this.map.nodes.length,
      this.at && this.host.suggested().cards.of(this.at),
      this.at && this.host.relatedJumps().stamp(this.at)
    ]);
    // A name being typed: drawing anew would take its field away. The end of the typing paints the map.
    const typing = !!this.page?.querySelector(".vam-card-title-input");
    if (drawn !== this.drawn && !typing) {
      this.drawn = drawn;
      this.faces.clear();
      this.layer.empty();
      this.page?.remove();
      this.page = null;
      for (const [rootId, shown] of this.trees) this.drawWhole(this.layer, rootId, shown);
      const canvas = viewportEl.parentElement;
      if (this.at && canvas) this.drawReading(canvas, this.at);
      canvas?.toggleClass("is-level-reading", this.reading);
      if (this.flows) for (const part of [this.layer, this.page]) if (part) hideEndDots(part);
      this.host.reading(this.reading);
      canvas?.closest(".vam-view")?.toggleClass("is-reading-card", this.reading && this.flows);
      if (move) this.host.relatedJumps().paintBack();
    }
    if (!this.framed) this.frame();
    this.host.edgeLayer().drawTreeZones();
    this.placeSwitches();
    this.paintLive();
    this.paintPicks();
    if (before) this.move(before);
    this.hadFocus = false;
    this.takeKeys();
  }
  /** The keys that turn pages and cards work on the reading screen: it has the keyboard whenever nothing else on this map does. */
  takeKeys(): void {
    if (this.page && this.host.keysAreLoose()) this.page.focus({ preventScroll: true });
  }

  // ---- The whole map ----

  private arrange(viewport: HTMLElement): void {
    const taken = this.others();
    const alone = !taken.length;
    for (const shown of this.trees.values()) {
      const { tree, direction } = shown;
      const nodes = new Map(this.map!.nodes.map(node => [node.id, node]));
      if (this.flows) shown.layout = this.flowWhole(shown, viewport);
      else
        shown.layout = wholeLayout({
          tree,
          direction,
          width: viewport.clientWidth - BESIDE,
          height: viewport.clientHeight,
          rootHeight: width => this.rootHeight(tree.rootId, width, viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT),
          at: id => nodes.get(id) ?? { x: 0, y: 0 },
          // As wide as the title and what stands beside it.
          title: id =>
            [this.titleOf(id), marksOf(this.host.mapCanvas().cardEls.get(id)).tag?.text, this.chipOf(id)?.textContent]
              .filter(Boolean)
              .join("  ")
        });
      const cards = this.host.canvasNodes().filter(node => tree.has(node.id));
      const area = {
        x: Math.min(...cards.map(node => node.x)),
        y: Math.min(...cards.map(node => node.y)),
        w: shown.layout.width,
        h: shown.layout.height
      };
      const xs = cards.map(node => node.x),
        ys = cards.map(node => node.y);
      shown.home = { x: (area.x + Math.max(...xs)) / 2, y: (area.y + Math.max(...ys)) / 2 };
      // It stands where the tree stands; only what is not this tree's can push it down.
      for (let guard = 0; guard < 50; guard++) {
        const hit = taken.find(other => touches(area, other));
        if (!hit) break;
        area.y = hit.y + hit.h + ROOM;
      }
      taken.push(area);
      shown.at = { x: area.x, y: area.y };
    }
    if (alone) closeGaps([...this.trees.values()]);
  }
  /** The whole map with whole conclusions. To the right and to the left the names of what is in a card have room beside it, else under it. */
  private flowWhole({ tree, direction }: ShownTree, viewport: HTMLElement): WholeLayout {
    const width = viewport.clientWidth - BESIDE,
      height = viewport.clientHeight;
    const names = tree.kids(tree.rootId).some(id => tree.kids(id).length || this.card(id).parts.length);
    let columns = flowColumns(width, names);
    if (columns.stacked || direction === "right" || direction === "left") {
      const measured = (): Heights => this.measure(tree, columns.card, columns.topic, columns.names, columns.stacked);
      let heights = measured();
      if (!columns.stacked && heights.card(tree.rootId) > (height - LEVEL_TOP - LEVEL_FOOT) * TALL_TOPIC) {
        columns = flowColumns(width, names, true);
        heights = measured();
      }
      return flowLayout({ tree, direction, height, columns, heights });
    }
    const nodes = new Map(this.map!.nodes.map(node => [node.id, node]));
    return saidLayout({ tree, direction, width, height, at: id => nodes.get(id) ?? { x: 0, y: 0 } }, (card, topic) =>
      this.measure(tree, card, topic, card - 10, true)
    );
  }
  /** How tall the cards of the whole map are at these widths, and the names of what is in them. */
  private measure(tree: LevelTree, card: number, topic: number, names: number, full: boolean): Heights {
    const branches = tree.kids(tree.rootId);
    const known = this.heights;
    const cardKey = (id: string): string => {
      const { title, line, look, tag } = this.card(id);
      const status = id === tree.rootId && !!this.chipOf(id);
      return JSON.stringify([id === tree.rootId ? topic : card, title, line, look, tag?.text, status]);
    };
    const namesKey = (id: string): string => {
      const { below, parts } = this.card(id);
      return JSON.stringify([names, full, below.map(({ title }) => title), parts]);
    };
    // All at once: measuring one by one would lay the page out anew for each.
    const probes: Array<[string, HTMLElement]> = [];
    const probe = (key: string, draw: () => HTMLElement): void => {
      if (known.has(key)) return;
      const el = draw();
      el.addClass("is-measuring");
      el.style.removeProperty("height");
      probes.push([key, el]);
    };
    for (const id of [tree.rootId, ...branches]) {
      const root = id === tree.rootId;
      const look = { face: "full", font: root ? 20 : 15.5, more: 0, topic: root, whole: true } as const;
      const box = { x: 0, y: 0, w: root ? topic : card, h: 0 };
      probe(cardKey(id), () => {
        const face = drawFace(this.layer!, this.card(id), { ...look, box });
        const chip = root && this.chipOf(id);
        if (chip) face.querySelector(".vam-level-title")?.after(statusOf(chip, face.createSpan()));
        return face;
      });
      if (!root) probe(namesKey(id), () => this.drawInside(this.layer!, id, { x: 0, y: 0, w: names, h: 0 }, full));
    }
    for (const [key, el] of probes) known.set(key, el.childElementCount ? el.offsetHeight : 0);
    for (const [, el] of probes) el.remove();
    return { card: id => known.get(cardKey(id))!, names: id => known.get(namesKey(id))! };
  }
  /** The names of what is in a card: the cards below it, or the parts of its text. */
  private drawInside(parent: HTMLElement, id: string, { x, y, w, h }: LevelBox, full: boolean): HTMLElement {
    const el = parent.createDiv("vam-level-inside");
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    const { below, parts } = this.card(id);
    if (below.length) {
      const names = el.createDiv("vam-level-inside-cards");
      drawCardNames(names, below, full ? undefined : shortName);
    } else if (parts.length)
      drawNames(
        el.createDiv("vam-read-inside-parts"),
        parts,
        (event, part) => this.press(event, id, () => this.open(id, true, { part })),
        shortName
      );
    return el;
  }
  /** What stays as it is on the canvas: the trees this view does not show, pictures and loose text. */
  private others(): LevelBox[] {
    const { cardEls, textEls } = this.host.mapCanvas();
    const boxes = this.host.canvasNodes().flatMap(node => {
      const el = cardEls.get(node.id);
      return el && !this.rootOf.has(node.id) ? [{ x: node.x, y: node.y, w: el.offsetWidth, h: el.offsetHeight }] : [];
    });
    for (const item of this.map?.canvasItems ?? []) {
      if (item.kind === "image" || isAnnotatedImage(item)) {
        const { x, y, w, h } = item as ImageItem | AnnotatedImageItem;
        boxes.push({ x, y, w, h });
      }
      const el = item.kind === "text" ? textEls.get((item as TextItem).id) : undefined;
      if (!el?.hasClass("is-free")) continue;
      const { x, y } = item as TextItem;
      boxes.push({ x, y, w: el.offsetWidth, h: el.offsetHeight });
    }
    return boxes;
  }
  private heights = new Map<string, number>();
  /** The topic says its whole conclusion: it is as tall as that needs. */
  private rootHeight(id: string, width: number, room: number): number {
    const card = this.card(id);
    const key = `${Math.round(width)}|${Math.round(room)}|${card.title}|${card.line}`;
    const known = this.heights.get(key);
    if (known) return known;
    const probe = drawFace(this.layer!, card, {
      box: { x: 0, y: 0, w: width, h: 0 },
      face: "full",
      font: 20,
      more: 0,
      topic: true
    });
    probe.addClass("is-measuring");
    probe.style.removeProperty("height");
    // Its whole conclusion, as far as the screen is high; what is longer ends in an ellipsis (level-face.ts).
    const height = Math.min(Math.max(300, room), Math.max(60, probe.offsetHeight));
    probe.remove();
    this.heights.set(key, height);
    return height;
  }
  private drawWhole(layer: HTMLElement, rootId: string, { tree, direction, layout, at }: ShownTree): void {
    if (!layout) return;
    const tier = layer.createDiv("vam-level-tree");
    tier.style.transform = `translate(${at.x}px, ${at.y}px)`;
    drawLevelLines(tier, wholeLines(tree, direction, layout));
    const last = this.was && tree.has(this.was) ? this.lastShown(tree, layout, this.was) : null;
    for (const [id, box] of layout.boxes) {
      const depth = tree.depth(id);
      const below = tree.kids(id).length;
      const face = drawFace(tier, this.card(id), {
        box,
        face: layout.faces.get(id)!,
        font: layout.fonts[depth],
        more: depth === 2 || (depth === 1 && layout.folded) ? below : 0,
        topic: id === rootId,
        whole: !!layout.inside
      });
      if (id === last) face.addClass("is-last");
      this.listen(face, id);
      if (!this.at) this.faces.set(id, face);
      face.tabIndex = id === (last ?? rootId) ? 0 : -1;
    }
    for (const [id, box] of layout.inside ?? []) {
      const names = this.drawInside(tier, id, box, layout.stacked || (direction !== "right" && direction !== "left"));
      for (const name of Array.from(names.querySelectorAll<HTMLElement>(".vam-card-name"))) {
        this.listen(name, name.dataset.levelId!);
        if (!this.at) this.faces.set(name.dataset.levelId!, name);
      }
    }
  }
  /** The card itself, or the nearest one above it that the whole map draws. */
  private lastShown(tree: LevelTree, layout: WholeLayout, id: string): string {
    let shown = id;
    while (!layout.boxes.has(shown)) shown = tree.parent(shown) ?? tree.rootId;
    return shown;
  }

  // ---- One card open ----

  private drawReading(canvas: HTMLElement, id: string): void {
    const shown = this.trees.get(this.rootOf.get(id)!)!;
    const { tree } = shown;
    const thin = canvas.clientWidth < THIN;
    const { boxes, top } = shown.layout!;
    const rowOf = (key: string): number => top! + boxes.get(key)!.y + boxes.get(key)!.h / 2;
    const menu = menuLayout({
      tree,
      at: id,
      direction: shown.direction,
      height: canvas.clientHeight,
      rowOf: top === null ? undefined : rowOf,
      thin
    });
    this.drawnAt = id;
    const page = canvas.createDiv({ cls: "vam-level-read", attr: { tabindex: "-1" } });
    this.page = page;
    const side = page.createDiv("vam-level-menu");
    side.dataset.scroll = "menu";
    side.style.width = `${menu.end + 12}px`;
    // On a very wide screen menu and text stand together in the middle, as the whole map does.
    const aside = this.flows ? Math.max(0, (canvas.clientWidth - WIDEST) / 2) : 0;
    side.style.left = `${aside}px`;
    const inside = side.createDiv("vam-level-menu-in");
    inside.style.height = `${menu.height}px`;
    drawLevelLines(inside, menu.lines);
    const way = new Set([...tree.above(id), id]);
    for (const [key, box] of menu.boxes) {
      const depth = tree.depth(key);
      const card = this.card(key);
      const face = drawFace(inside, card, {
        box,
        face: "name",
        font: 14,
        more: depth >= 2 && !way.has(key) ? tree.kids(key).length : 0
      });
      if (way.has(key)) face.addClass("is-way");
      if (key !== id && way.has(key)) face.addClass("is-above");
      if (key === id) {
        face.addClass("is-here");
        face.setAttr("aria-current", "true");
        if (!card.text) this.drawMore(face, id);
      }
      // The topic is the way back to the whole map, here as in the path above the title.
      this.listen(face, key, key === tree.rootId && key !== id ? () => this.back(true) : undefined);
      this.faces.set(key, face);
    }
    const main = page.createDiv("vam-level-main");
    const bare = canvas.clientWidth < BARE;
    page.toggleClass("is-bare", bare);
    main.style.left = `${aside + (bare ? 20 : menu.end + (thin ? 22 : 46))}px`;
    main.style.right = `${aside + 20}px`;
    const suggested = this.host.suggested().cards.of(id);
    // The last suggestion was dealt with: the cards below show what was added.
    if (this.show === "suggested" && !suggested.length) this.show = this.beside = this.firstShown(tree, id, "kids");
    const texts: Promise<void>[] = [];
    const flow = this.drawPage(main, id, tree, suggested, texts);
    for (const big of Array.from(main.querySelectorAll<HTMLElement>(".vam-read-card")))
      this.faces.set(big.dataset.levelId!, big);
    page.addEventListener("keydown", event => {
      if (event.key !== "Enter" || !this.followLink(event, id)) this.onReadingKey(event, tree);
    });
    page.addEventListener("click", event => void this.followLink(event, id));
    this.trail = [...way];
    this.putBack(texts);
    if (flow) this.arrive(flow, tree, id, texts);
    // Kept as it goes: behind another tab it can no longer be read.
    page.addEventListener("scroll", () => page.clientWidth && !this.away && this.keepScroll(), true);
    if (this.passage) this.markPassage(main, texts);
    this.fadeCut(main, texts);
    const here = this.faces.get(id);
    if (here && menu.height > canvas.clientHeight) here.scrollIntoView?.({ block: "nearest" });
    if (this.hadFocus && !this.host.cardTextEdit().namingCard) page.focus({ preventScroll: true });
  }

  /** The page of a card, in the look the user has. */
  private drawPage(
    main: HTMLElement,
    id: string,
    tree: LevelTree,
    suggested: readonly string[],
    texts: Promise<void>[]
  ): Flow | null {
    const related = this.host.relatedJumps();
    const page = {
      card: this.card(id),
      path: tree.above(id).map(up => this.card(up)),
      kids: tree.kids(id).map(kid => this.card(kid)),
      show: this.show === "related" && !related.offered(id) ? this.beside : this.show,
      beside: this.beside,
      suggested,
      related: related.offered(id)
    };
    const actions = {
      ...this.cardActions(texts),
      suggested: {
        add: (titles: string[]) => this.host.suggested().cards.add([{ id, titles }]),
        dismiss: (titles: string[]) => this.host.suggested().cards.dismiss([{ id, titles }])
      },
      allSuggested: () => this.host.suggested().open(),
      relatedList: (into: HTMLElement, of: string) => related.draw(into, of),
      relatedBack: (into: HTMLElement) => void related.drawBack(into),
      press: (event: MouseEvent | KeyboardEvent, to: string) => this.press(event, to, () => this.open(to)),
      show: (what: LevelShow) => {
        if (this.show !== "related") this.beside = this.show;
        this.show = what;
        if (what === "related") related.show(id);
        this.draw();
      },
      whole: () => this.back(true)
    };
    if (!this.flows) {
      drawReadingPage(main, page, { ...actions, open: to => this.open(to) });
      return null;
    }
    const link = this.linkTo(id);
    return drawReadingFlow(
      main,
      { ...page, next: this.nextOf(tree, id), cameFrom: link && this.titleOf(link.from) },
      {
        ...actions,
        open: (event, to, part) => this.press(event, to, () => this.open(to, true, { part })),
        goOn: to => this.open(to, true, { fresh: true }),
        up: () => this.up(),
        backToText: () => this.back()
      }
    );
  }
  /** Where reading goes from the end of a card: into the cards below, else to the next one, else to the next group. */
  private nextOf(tree: LevelTree, id: string): NextCard | null {
    const [first] = tree.kids(id);
    if (first) return { id: first, title: this.titleOf(first), kind: "below" };
    const next = tree.step(id, 1);
    if (!next) return null;
    return { id: next, title: this.titleOf(next), kind: tree.parent(next) === tree.parent(id) ? "next" : "block" };
  }
  /** What a page is opened for: a part of its text, or, coming up from a card below, that card. */
  private arrive(flow: Flow, tree: LevelTree, id: string, texts: readonly Promise<void>[]): void {
    const { part, from } = this.arriving ?? {};
    this.arriving = null;
    if (from && tree.parent(from) === id && this.show !== "related")
      flow.root
        .querySelector(`.vam-read-card[data-level-id="${CSS.escape(from)}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
    const { page } = this;
    if (part === undefined) return;
    void Promise.allSettled(texts).then(() => {
      if (this.page === page) flow.toPart(part);
    });
  }
  private arriving: { part?: string; from?: string } | null = null;

  /** A link in the text: Obsidian's own handler is not attached to this screen. A card of this map opens here, another note as anywhere. */
  private followLink(event: MouseEvent | KeyboardEvent, id: string): boolean {
    const link = (event.target as Element).closest?.<HTMLElement>("a.internal-link, a[href^='#']");
    if (!link) return false;
    event.preventDefault();
    event.stopPropagation();
    const href = link.dataset.href ?? link.getAttribute("href") ?? "";
    if (!link.hasClass("internal-link")) {
      // A footnote and the arrow back from it: both stand in the same text.
      const note = Array.from(this.page!.querySelectorAll("[id]")).find(
        el => el.id === decodeURIComponent(href.slice(1))
      );
      const folded = note?.closest("details");
      if (folded) folded.open = true;
      note?.scrollIntoView?.({ block: "center" });
      return true;
    }
    const of = link.closest<HTMLElement>(".vam-read-card")?.dataset.levelId ?? id;
    const from = this.map?.nodes.find(node => node.id === of)?.path ?? this.host.session().path;
    const path = this.host.linkTarget(href, from);
    const card = this.map?.nodes.find(node => node.path === path && this.holds(node.id));
    if (card && !event.ctrlKey && !event.metaKey) {
      if (card.id !== this.at) this.links.push({ from: this.at!, to: card.id });
      this.open(card.id);
    } else this.host.openLink(href, from, event);
    return true;
  }
  /** Points longer than their card fade out at the end instead of stopping in the middle of a line; a picture can make them longer later. */
  private fadeCut(main: HTMLElement, texts: readonly Promise<void>[]): void {
    const mark = (): void => {
      for (const points of Array.from(main.querySelectorAll<HTMLElement>(".vam-read-card-points")))
        points.toggleClass("is-cut", points.scrollHeight > points.clientHeight + 1);
    };
    main.addEventListener("load", mark, true);
    void Promise.allSettled(texts).then(mark);
  }
  /** The sentence the user came for, once the text is there; a click anywhere on the screen takes the mark away. */
  private markPassage(main: HTMLElement, texts: readonly Promise<void>[]): void {
    const passage = this.passage!;
    this.page!.addEventListener("pointerdown", () => {
      this.passage = null;
      clearPassage(main);
    });
    void Promise.allSettled(texts).then(() => {
      if (this.passage !== passage || !main.isConnected) return;
      const parts = Array.from(main.querySelectorAll<HTMLElement>(".vam-read-paper, .vam-read-line"));
      let mark: HTMLElement | null = null;
      for (const part of parts.reverse()) mark ??= markPassage(part, passage.quote);
      const folded = mark?.closest("details");
      if (folded) folded.open = true;
      if (mark && !passage.seen) mark.scrollIntoView?.({ block: "center" });
      passage.seen = true;
    });
  }

  /** What the reading screen has of the card itself: its texts, its own row of buttons, its markers and its list. */
  private cardActions(
    texts: Promise<void>[]
  ): Pick<ReadingActions, "markdown" | "tools" | "marks" | "menu" | "more" | "naming" | "again"> {
    const { host } = this;
    const nodeOf = (id: string): MapNode | undefined => this.map?.nodes.find(node => node.id === id);
    return {
      markdown: (text, into, id, then?: () => void) =>
        void texts.push(
          Promise.resolve(host.markdown(text, into, nodeOf(id)?.path ?? host.session().path)).then(() => then?.())
        ),
      tools: (into, id) => {
        const node = nodeOf(id);
        if (node) host.cardToolbar().paintCardToolbar(into, node, true);
      },
      marks: (into, id) => host.cardMarks().paintCardMarkers(into, into, id),
      menu: (event, id) => this.menu(event, id),
      more: (into, id) => this.drawMore(into, id),
      again: id => host.researchAgain(id),
      naming: (into, id) => {
        const node = nodeOf(id);
        const note = host.session().notes.get(id);
        if (host.cardTextEdit().namingCard !== id || !node || !note) return false;
        host.cardTextEdit().paintCardNameEdit(into, node, note);
        return true;
      }
    };
  }
  /** ⋯ on the card being read: there while the pointer or the keyboard is on the card, and opens the list its right button has. */
  private drawMore(into: HTMLElement, id: string): void {
    const more = into.createEl("button", {
      cls: "vam-level-dots",
      text: "⋯",
      attr: { type: "button", "aria-label": t("ui.card_tool_more"), "aria-haspopup": "menu" }
    });
    more.addEventListener("keydown", event => {
      // Its own press; every other key still turns pages and cards.
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    });
    more.addEventListener("click", event => this.menu(event, id, this.faces.get(id) ?? into));
  }
  private menu(event: MouseEvent, id: string, at = event.currentTarget as HTMLElement): void {
    // The card the list is about is the one with the frame.
    for (const face of this.faces.values()) face.toggleClass("is-last", face === at);
    if (!this.reading) this.was = id;
    if (this.map?.nodes.some(node => node.id === id))
      this.host.cardMenu().openCardMenu(event, id, at, () => this.anchorOf(id));
    event.preventDefault();
    event.stopPropagation();
  }

  // ---- Moving about ----

  /** Opens a card for reading; false when this view does not show it. */
  open(id: string, select = true, how: Opening = {}): boolean {
    if (!this.holds(id)) return false;
    // The map centres a card again when its room changes: one that is open already stays as it is.
    if (!select && this.at === id) return true;
    const node = this.map?.nodes.find(item => item.id === id);
    // Also when the map search opened it: the chat and the note beside the map are always about the card being read.
    if (node && this.host.picks().on) this.host.readPicking(id);
    else if (node) this.host.select(node);
    const { tree } = this.trees.get(this.rootOf.get(id)!)!;
    if (this.at) this.shows.set(this.at, this.show === "related" ? this.beside : this.show);
    // A card read before is as it was left; any other starts at its top.
    const before = this.shows.get(id);
    this.show = before && (before !== "kids" || tree.kids(id).length) ? before : this.firstShown(tree, id);
    this.passage = null;
    const key = `${id}|page`;
    this.keepPlace();
    if (how.fresh || (!how.back && this.ended.has(key))) this.scrolls.delete(key);
    this.arriving = { part: how.part, from: this.at ?? undefined };
    this.openedAt = Date.now();
    this.was = this.at;
    this.at = this.read = id;
    // The map search goes on to its next match with the same key: a field that is being typed in keeps the keyboard.
    this.hadFocus = select || !this.layer?.ownerDocument?.activeElement?.closest("input, textarea");
    // Selecting can paint the whole map again, or end this view.
    if (this.active) this.draw(true);
    return true;
  }
  /**
   * What a card opens with: the cards below, or its text when it has none. Cards that are only a title yet (suggested ones just
   * added) say nothing to read: the text comes first until one of them has something.
   */
  private firstShown(tree: LevelTree, id: string, whenBlank: LevelShow = "text"): LevelShow {
    const kids = tree.kids(id);
    if (!kids.length) return "text";
    const says = ({ line, points, body }: LevelCard): boolean => !!(line || points || body);
    const blank = kids.every(kid => !says(this.card(kid)));
    return blank && says(this.card(id)) ? whenBlank : "kids";
  }
  /** The open card and where it is scrolled to, to come back to; null while no card is open. */
  place(): LevelPlace | null {
    if (!this.reading) return null;
    this.keepPlace();
    return { id: this.at!, show: this.show, beside: this.beside, scrolls: new Map(this.scrolls) };
  }
  /** Shows a card, already open, as it was left. */
  restore({ id, show, beside, scrolls }: LevelPlace): void {
    if (this.readingId !== id) return;
    // Drawn from the start, or keeping the place would write over what is put back.
    this.page?.remove();
    this.page = null;
    this.drawn = "";
    this.show = show;
    this.beside = beside;
    for (const [key, top] of scrolls) this.scrolls.set(key, top);
    this.draw();
  }
  /** The user came to this card, already open, for one sentence of it. */
  land(id: string, quote: string): void {
    if (!quote || this.readingId !== id) return;
    this.show = "text";
    this.passage = { quote, seen: false };
    this.drawn = "";
    this.draw();
  }
  /** Esc: one level up. While cards are being picked it ends the picking first, and the open card stays where it is. */
  escape(): boolean {
    return !this.host.picks().on && this.back();
  }
  /** One level up, or to the whole map; false when nothing was open. */
  back(whole = false): boolean {
    if (!this.reading) return false;
    const id = this.at!;
    const link = whole ? null : this.linkTo(id);
    if (link) {
      this.links.pop();
      if (this.open(link.from, true, { back: true })) return true;
    }
    return this.up(whole);
  }
  /** The link that led to this card, while it is the last one followed. */
  private linkTo(id: string): { from: string; to: string } | null {
    const link = this.links.at(-1);
    return link?.to === id && this.rootOf.has(link.from) ? link : null;
  }
  /** To the card above, or to the whole map. */
  private up(whole = false): boolean {
    const id = this.at!;
    const root = this.rootOf.get(id)!;
    const up = whole ? null : this.trees.get(root)!.tree.parent(id);
    if (up && up !== root) return this.open(up, true, { back: true });
    this.links = [];
    this.openedAt = Date.now();
    this.shows.set(id, this.show === "related" ? this.beside : this.show);
    this.was = id;
    this.at = null;
    this.trail = [];
    this.showLast(root);
    this.draw(true);
    this.faces.get(this.lastShown(this.trees.get(root)!.tree, this.trees.get(root)!.layout!, id))?.focus({
      preventScroll: true
    });
    return true;
  }
  private onReadingKey(event: KeyboardEvent, tree: LevelTree): void {
    if (!this.at || event.isComposing) return;
    // Alt and an arrow moves a card among its siblings on the map. Here nothing would show it: back is what it means while reading.
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.startsWith("Arrow")) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "ArrowLeft") this.back();
      return;
    }
    if ((event.target as Element).closest("input, textarea, [contenteditable=true]")) return;
    if (this.passKey(event)) return;
    const { key } = event;
    if (this.turnPage(event)) return;
    if (key === "ArrowLeft") this.back();
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const next = tree.step(this.at, key === "ArrowDown" ? 1 : -1);
      if (next) this.open(next);
    } else if (key === "ArrowRight") {
      const [first] = tree.kids(this.at);
      if (first) this.open(first);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  /** Page Up, Page Down, Home, End and the space bar move through the text or the cards below, as in any page. */
  private turnPage(event: KeyboardEvent): boolean {
    const space = event.key === " " && !(event.target as Element).closest("button, a, [role=button]");
    const part = this.scrollers().find(el => el.dataset.scroll !== "menu");
    if (event.defaultPrevented || !part) return false;
    const down = event.key === "PageDown" || (space && !event.shiftKey);
    if (down || event.key === "PageUp" || space) part.scrollTop += (down ? 0.9 : -0.9) * part.clientHeight;
    else if (event.key === "Home") part.scrollTop = 0;
    else if (event.key === "End") part.scrollTop = part.scrollHeight;
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  /** Keys that change the card are the map's own; true when this view leaves the key alone. */
  private passKey(event: KeyboardEvent): boolean {
    const changes = ["Delete", "Backspace", "F2"].includes(event.key) || (event.key === "Enter" && event.shiftKey);
    if (!changes && !event.ctrlKey && !event.metaKey && !event.altKey) return false;
    // While reading, a key that slips takes nothing off the map: 「從圖上移除」 stands in the card's list. Ticked cards were chosen for it.
    if ((event.key === "Delete" || event.key === "Backspace") && !this.host.picks().on) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    const el = event.target as HTMLElement;
    const node = this.map?.nodes.find(item => item.id === this.cardOf(el));
    if (node && !event.defaultPrevented) this.host.cardKey(event, el, node);
    return true;
  }
  /** A card of the whole map or the menu: a press opens it, the arrows walk, the right button has the card's own list. */
  private listen(face: HTMLElement, id: string, go: () => unknown = () => this.open(id)): void {
    face.addEventListener("click", event => this.press(event, id, go));
    face.addEventListener("contextmenu", event => this.menu(event, id));
    face.addEventListener("keydown", event => {
      if ((this.reading && event.altKey) || this.passKey(event) || event.isComposing) return;
      if (event.key === "Enter" || event.key === " ") this.press(event, id, go);
      else if (this.reading || !this.walk(id, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
    });
  }
  /** A press on a card: ticks it with Ctrl or Cmd, and as on the map's own cards also without while cards are being picked; else `go`. */
  private press(event: MouseEvent | KeyboardEvent, id: string, go: () => unknown): void {
    const ticks = event.ctrlKey || event.metaKey || this.host.picks().on;
    // The second half of a double-click lands on whatever stands there on the next page.
    if (!ticks && (event as MouseEvent).detail > 1 && Date.now() - this.openedAt < DOUBLE_MS) return;
    if (!ticks || !this.map?.nodes.some(node => node.id === id)) return void go();
    this.host.pick(id, this.at);
    // The first tick draws the map anew: the keyboard stays with the card, or Esc would reach nobody.
    if (this.host.keysAreLoose()) (this.page ?? this.faces.get(id))?.focus({ preventScroll: true });
  }
  /** The arrows on the whole map: along the level, to the card above and to the first below. */
  private walk(id: string, key: string): boolean {
    const { tree, direction } = this.trees.get(this.rootOf.get(id)!)!;
    const [out, into] = direction === "left" ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"];
    const to =
      key === "ArrowDown" || key === "ArrowUp"
        ? tree.step(id, key === "ArrowDown" ? 1 : -1)
        : key === out
          ? tree.parent(id)
          : key === into
            ? tree.kids(id)[0]
            : undefined;
    if (to === undefined) return false;
    const face = to && this.faces.get(to);
    if (face) {
      this.faces.get(id)!.tabIndex = -1;
      face.tabIndex = 0;
      face.focus();
    }
    return true;
  }

  // ---- The camera: this view's own, never saved ----

  /** What 「顯示全部」 frames of this view, in map units. */
  boxes(): LevelBox[] {
    return this.active
      ? [...this.trees.values()].flatMap(({ at, layout }) => (layout ? [areaOf(at, layout)] : []))
      : [];
  }
  /** 「顯示全部」: closes the card being read; one tree alone takes the size it was laid out for. */
  frameAll(): boolean {
    if (!this.active) return false;
    if (this.reading) return this.back(true);
    if (this.trees.size > 1 || this.others().length) return false;
    this.frame();
    return true;
  }
  /** The tree shown so far, at the size it was laid out for; a card being read stays open. */
  frameTree(): boolean {
    if (!this.active) return false;
    this.frame(this.trees.has(this.framedRoot) ? this.framedRoot : undefined);
    return true;
  }
  /** Shows the tree the map's own camera looks at, or the one last read in. */
  private frame(rootId = this.nearest()): void {
    const { viewportEl } = this.host.mapCanvas();
    const shown = this.trees.get(rootId);
    if (!viewportEl || !this.map || !shown?.layout) return;
    const { layout, at, tree } = shown;
    const width = viewportEl.clientWidth - BESIDE,
      height = viewportEl.clientHeight;
    const zoom = layout.zoom;
    let left = (width - layout.width * zoom) / 2;
    if (layout.width * zoom > width - 40) {
      // Too wide: it opens at the card read last, else at the topic.
      const box = layout.boxes.get(this.was && tree.has(this.was) ? this.lastShown(tree, layout, this.was) : rootId)!;
      left = Math.min(30, Math.max(width - 30 - layout.width * zoom, width / 2 - (box.x + box.w / 2) * zoom));
    }
    const top = layout.top ?? LEVEL_TOP + Math.max(0, (height - LEVEL_TOP - LEVEL_FOOT - layout.height * zoom) / 2);
    this.map.viewport = { x: left - at.x * zoom, y: top - at.y * zoom, zoom };
    this.framed = { ...this.map.viewport };
    this.framedRoot = rootId;
    this.host.transform();
  }
  private nearest(): string {
    if (this.was && this.rootOf.has(this.was)) return this.rootOf.get(this.was)!;
    const { viewportEl } = this.host.mapCanvas();
    const { x, y, zoom } = this.kept ?? { x: 0, y: 0, zoom: 1 };
    const middle = {
      x: ((viewportEl?.clientWidth ?? 0) / 2 - x) / zoom,
      y: ((viewportEl?.clientHeight ?? 0) / 2 - y) / zoom
    };
    // The map's own camera looks at the places of the map's own cards.
    const far = ({ home }: ShownTree): number => Math.hypot(home.x - middle.x, home.y - middle.y);
    return [...this.trees].sort((a, b) => far(a[1]) - far(b[1]))[0][0];
  }
  /** Back on the whole map, the card just read is on the screen. */
  private showLast(rootId: string): void {
    const { viewportEl } = this.host.mapCanvas();
    const shown = this.trees.get(rootId);
    if (!viewportEl || !this.map || !shown?.layout || !this.was) return;
    const box = shown.layout.boxes.get(this.lastShown(shown.tree, shown.layout, this.was))!;
    const { x, y, zoom } = this.map.viewport;
    const left = (box.x + shown.at.x) * zoom + x,
      top = (box.y + shown.at.y) * zoom + y;
    if (
      left < 0 ||
      top < 0 ||
      left + box.w * zoom > viewportEl.clientWidth ||
      top + box.h * zoom > viewportEl.clientHeight
    )
      this.frame(rootId);
  }

  // ---- What belongs to the map around it ----

  /** The areas behind the trees: this view's trees take less room. */
  zones(zones: readonly Zone[]): readonly Zone[] {
    if (!this.active) return zones;
    return zones.map(zone => {
      const shown = this.trees.get(zone.rootId);
      if (!shown?.layout) return zone;
      const { x, y, w, h } = areaOf(shown.at, shown.layout);
      const pad = ZONE_PAD + 8;
      return { ...zone, rect: { x: x - pad, y: y - pad - ZONE_TITLE, w: w + 2 * pad, h: h + 2 * pad + ZONE_TITLE } };
    });
  }
  /** After the lines and areas were drawn: hides the map's own cards of these trees and puts the switch beside each tree's name. */
  afterLines(areas: { spineEls: ReadonlyMap<string, SVGElement>; refs: RefCards }): void {
    const canvas = this.host.mapCanvas();
    if (this.active) hideOriginals(canvas, this.map?.canvasItems ?? [], id => this.rootOf.has(id), areas);
    this.placeSwitches();
  }
  private readonly switchEls: HTMLElement[] = [];
  private placeSwitches(): void {
    const { stageEl, zoneEls } = this.host.mapCanvas();
    for (const old of this.switchEls.splice(0)) old.remove();
    this.switchSeen?.disconnect();
    if (!stageEl || !this.map || this.map.aim || this.host.suspended()) return;
    const onScreen = new Map<string, HTMLElement>();
    for (const { rootId, kind, ids } of this.host.edgeLayer().zoneTreesNow()) {
      const label = zoneEls.get(rootId)?.label;
      if (kind === "book" || ids.length < 2 || !label) continue;
      const bar = this.drawSwitch(stageEl);
      bar.dataset.rootId = rootId;
      onScreen.set(rootId, bar);
      const width = label.getBBox?.().width ?? 0;
      bar.style.left = `${Number(label.getAttribute("x")) + width}px`;
      bar.style.top = `${Number(label.getAttribute("y"))}px`;
    }
    this.keepSwitch(onScreen);
  }
  private drawSwitch(parent: HTMLElement): HTMLElement {
    const bar = parent.createDiv({ cls: "vam-level-switch vam-level-pick", attr: { role: "group" } });
    this.switchEls.push(bar);
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      bar.addEventListener(type, event => event.stopPropagation());
    for (const [view, text] of [
      ["levels", t("ui.level_view")],
      ["all", t("ui.level_view_all")]
    ] as const) {
      const on = (this.host.plugin().settings?.mapView !== "all") === (view === "levels");
      const button = bar.createEl("button", { text, attr: { type: "button", "aria-pressed": String(on) } });
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (!on) this.choose(view);
      });
    }
    return bar;
  }
  private switchSeen: IntersectionObserver | null = null;
  /** The way to the other view stays in reach: with no tree's name on the screen, the switch stands at the top left of the map. */
  private keepSwitch(bars: ReadonlyMap<string, HTMLElement>): void {
    const { viewportEl } = this.host.mapCanvas();
    const Observer = viewportEl?.ownerDocument.defaultView?.IntersectionObserver;
    if (!viewportEl || !bars.size || !Observer) return;
    const fixed = this.drawSwitch(viewportEl);
    fixed.addClass("is-fixed", "is-away");
    const seen = new Set<Element>();
    this.switchSeen = new Observer(
      entries => {
        for (const entry of entries)
          if (entry.intersectionRatio > 0.95) seen.add(entry.target);
          else seen.delete(entry.target);
        fixed.toggleClass("is-away", seen.size > 0);
        // One switch at a time: one that is cut off by the edge gives way.
        for (const bar of bars.values()) bar.toggleClass("is-cut", seen.size === 0);
        // The tools of the selected card keep off the switch, wherever it stands now.
        viewportEl
          .querySelectorAll<HTMLElement>(".vam-node.is-selected")
          .forEach(card => this.host.cardToolbar().alignCardTools(card));
      },
      { root: viewportEl, threshold: [0, 0.96, 1] }
    );
    for (const bar of bars.values()) this.switchSeen.observe(bar);
  }
  private choose(view: "levels" | "all"): void {
    const plugin = this.host.plugin();
    plugin.settings.mapView = view;
    this.was = this.at ?? this.was;
    this.read = this.at ?? this.read;
    this.at = null;
    void plugin.saveSettings();
    // Where the map then looks away from its trees' names, the switch stands at the top left (keepSwitch()): a second press goes back.
    this.host.render();
  }

  // ---- What a card says ----

  private card(id: string): LevelCard {
    const { notes } = this.host.session();
    const tree = this.trees.get(this.rootOf.get(id)!)!.tree;
    const below = tree.kids(id).map(kid => ({ id: kid, title: this.titleOf(kid) }));
    const text = this.textOf(id);
    if (text !== undefined) {
      const [, ...rest] = text.split("\n");
      const base = { why: "", kind: "", ...UNMARKED, below, parts: [], note: undefined, color: undefined, text: true };
      return { id, title: this.titleOf(id), line: "", points: "", body: rest.join("\n").trim(), ...base };
    }
    const note = notes.get(id);
    const plain = this.host.plain();
    const shown = note && plain.previewNote(id, note);
    const drawn = this.host.mapCanvas().cardEls.get(id);
    const said = shown?.preview.trim() === shown?.summary.trim();
    const summary = shown && !plain.lacksSummary(id, note.summary) ? shown.summary : "";
    return {
      id,
      title: this.titleOf(id),
      line: summary ? cardSummary(summary) : "",
      points: shown && !said ? [unsaidSummary(summary, shown.preview), shown.preview].filter(Boolean).join("\n\n") : "",
      body:
        note && saysMore(note.detail, summary)
          ? [note.detailLead, note.detail && this.host.suggested().cards.textWithout(id, note.detail)]
              .filter(Boolean)
              .join("\n\n")
          : "",
      why: drawn?.dataset.changeWhy ?? "",
      ...marksOf(drawn, note?.status),
      // One quiet mark says it, not the whole card in its colour.
      ...(this.flows ? { change: "" } : {}),
      kind: drawn?.querySelector(".vam-hypothesis-tag")?.textContent ?? "",
      below,
      parts: below.length
        ? []
        : this.partsIn(id, note?.detail ?? "").filter(part => !this.shared.has(headingKey(part))),
      note,
      color: note?.color,
      text: false
    };
  }
  /** What a card without cards below has inside, by the names of its parts; those that say nothing about it are left out. */
  private partsIn(id: string, text: string): readonly string[] {
    const known = this.parts.get(id);
    if (known?.text === text) return known.parts;
    const parts = partsOf(text).filter(part => !isDull(part));
    this.parts.set(id, { text, parts });
    return parts;
  }
  /** How many cards of the map have a part of this name. */
  private countNames(): void {
    const { notes } = this.host.session();
    const count = new Map<string, number>();
    for (const id of this.rootOf.keys())
      for (const key of new Set(this.partsIn(id, notes.get(id)?.detail ?? "").map(headingKey)))
        count.set(key, (count.get(key) ?? 0) + 1);
    this.shared = new Set([...count].filter(([, cards]) => cards >= SHARED_NAME).map(([key]) => key));
  }
  private shared = new Set<string>();
  private titleOf(id: string): string {
    const node = this.map?.nodes.find(item => item.id === id);
    if (node) return this.host.session().notes.get(id)?.title ?? node.path.split("/").pop()!.replace(/\.md$/, "");
    return this.textOf(id)?.split("\n")[0].trim() ?? "";
  }
  private textOf(id: string): string | undefined {
    const item = this.map?.canvasItems?.find(each => each.id === id);
    return item?.kind === "text" ? (item as TextItem).text : undefined;
  }
  private shownIds(): Set<string> {
    const ids = new Set([...this.trees.values()].flatMap(({ layout }) => [...(layout?.boxes.keys() ?? [])]));
    if (!this.at) return ids;
    const { tree } = this.trees.get(this.rootOf.get(this.at)!)!;
    for (const id of [...tree.above(this.at), ...tree.kids(tree.parent(this.at) ?? this.at), ...tree.kids(this.at)])
      ids.add(id);
    return ids.add(this.at);
  }

  private chipOf(id: string): HTMLElement | null | undefined {
    return this.host.mapCanvas().cardEls.get(id)?.querySelector<HTMLElement>(".vam-node-header > .vam-status");
  }

  // ---- What changes while it stands there ----

  /** The light of cards just finished, and what runs on a card now: they come and go without a new drawing. */
  private paintLive(): void {
    const { map, notes } = this.host.session();
    if (map) justDoneOf(this.host.plugin()).paint(map.id, map.nodes, notes, this.faces);
    const chips: Array<[string, HTMLElement]> = [...this.faces].map(([id, face]) => [
      id,
      face.querySelector("h3") ??
        // The topic has it under its title, which keeps the whole width of the card.
        (face.matches(".is-whole.is-root") ? face.querySelector<HTMLElement>(".vam-level-said") : null) ??
        face
    ]);
    const head = this.page?.querySelector<HTMLElement>(".vam-read-head");
    if (head && this.at) chips.push([this.at, head]);
    for (const [id, into] of chips) {
      const from = this.chipOf(id);
      let chip = into.querySelector<HTMLElement>(":scope > .vam-level-status");
      if (!from) {
        chip?.remove();
        continue;
      }
      chip ??= into.createSpan();
      if (into === head) head.querySelector(":scope > .vam-level-dots")?.before(chip);
      into.querySelector(":scope > .vam-level-title")?.after(chip);
      statusOf(from, chip);
    }
  }
  /** The cards behind are refreshed one by one (a research, an edit, a plan's dashed cards): this view follows them. */
  private watchFor(stage: HTMLElement, viewport: HTMLElement): void {
    const view = stage.ownerDocument?.defaultView;
    if (!view?.MutationObserver || !view.ResizeObserver) return;
    const later = (): void => {
      if (this.queued) return;
      this.queued = true;
      view.setTimeout(() => {
        this.queued = false;
        if (!stage.isConnected) return;
        const on = this.wanted();
        if (on && !this.active && this.held()) return this.comesBack();
        if (
          on !== this.active &&
          (this.active ||
            this.host
              .edgeLayer()
              .zoneTreesNow()
              .some(tree => tree.kind !== "book" && tree.ids.length > 1))
        )
          return this.host.render();
        this.draw();
      }, 50);
    };
    this.watch = new view.MutationObserver(records => {
      const mine = (target: Node): boolean =>
        !!(target.nodeType === 1 ? (target as Element) : target.parentElement)?.closest(
          ".vam-level-layer, .vam-level-switch, .vam-plain-tabs, .vam-edges, .vam-tree-zones"
        );
      if (records.some(record => !mine(record.target) && record.target !== stage) || records.some(isGhost)) later();
    });
    this.watch.observe(stage, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "data-topic-style-bold",
        "data-topic-style-border",
        "data-topic-style-size",
        "data-depth",
        "data-trust",
        "data-topic-color",
        "data-status",
        "data-change-why"
      ]
    });
    this.sized = new view.ResizeObserver(() => {
      // Behind another tab nothing has a size, and what was scrolled is back at its start when the tab returns.
      if (!viewport.clientWidth) return void (this.away = true);
      if (this.away) {
        this.away = false;
        this.putBack();
      }
      if (!this.active) return later();
      // Nobody moved the map: it is laid out for the new size and framed again.
      if (sameCamera(this.map?.viewport, this.framed)) this.framed = null;
      later();
    });
    this.sized.observe(viewport);
  }
  /** The view closes or paints anew. */
  stop(): void {
    this.switchSeen?.disconnect();
    this.watch?.disconnect();
    this.sized?.disconnect();
    this.watch = this.sized = null;
  }

  private scrollers(): HTMLElement[] {
    return Array.from(this.page?.querySelectorAll<HTMLElement>("[data-scroll]") ?? []);
  }
  private scrollKey(el: HTMLElement): string {
    const id = this.drawnAt!;
    // The menu is the same one for all cards of a level.
    const of = el.dataset.scroll === "menu" ? this.trees.get(this.rootOf.get(id)!)?.tree.parent(id) : id;
    return `${of ?? id}|${el.dataset.scroll}`;
  }
  /** What a new drawing puts back: the keyboard and how far each part was scrolled. */
  private keepPlace(): void {
    if (!this.page) return;
    const active = this.page.ownerDocument?.activeElement ?? null;
    if (this.page.isConnected) this.hadFocus ||= this.page.contains(active);
    if (!this.away) this.keepScroll();
  }
  private keepScroll(): void {
    for (const el of this.scrollers()) {
      const cut = this.cut.get(el);
      this.scrolls.set(this.scrollKey(el), cut && cut.now === el.scrollTop ? cut.top : el.scrollTop);
      const ended = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      if (ended) this.ended.add(this.scrollKey(el));
      else this.ended.delete(this.scrollKey(el));
    }
  }
  private putBack(texts: readonly Promise<void>[] = []): void {
    const cut = new Map<HTMLElement, { top: number; now: number }>();
    for (const el of this.scrollers()) {
      const top = this.scrolls.get(this.scrollKey(el)) ?? 0;
      el.scrollTop = top;
      if (texts.length && el.scrollTop < top) cut.set(el, { top, now: el.scrollTop });
    }
    this.cut = cut;
    if (!cut.size) return;
    void Promise.allSettled(texts).then(() => {
      for (const [el, { top, now }] of cut) if (el.isConnected && el.scrollTop === now) el.scrollTop = top;
      if (this.cut === cut) this.cut = new Map();
    });
  }
  private places(): Map<string, DOMRect> {
    return new Map([...this.faces].map(([id, face]) => [id, face.getBoundingClientRect()]));
  }
  /** One short move, then everything stands still. Between the map and a card only the card itself moves, unless the map runs to the right. */
  private move(before: ReadonlyMap<string, DOMRect>): void {
    const view = this.layer?.ownerDocument.defaultView;
    const id = this.at ?? this.was;
    if (!id || !view || view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const { tree, direction } = this.trees.get(this.rootOf.get(id)!) ?? {};
    const inside = this.at !== null && this.was !== null && before.has(this.at) && before.has(this.was);
    const zoom = this.at ? 1 : this.map!.viewport.zoom;
    for (const [key, face] of this.faces) {
      const from = before.get(key);
      if (!from || !tree?.has(key) || !face.animate) continue;
      if (!inside && direction !== "right" && key !== id) continue;
      const to = face.getBoundingClientRect();
      const [dx, dy] = [(from.left - to.left) / zoom, (from.top - to.top) / zoom];
      if (Math.abs(dx) + Math.abs(dy) < 1) continue;
      face.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: MOVE_MS,
        easing: "ease-out"
      });
    }
  }
}

/** What runs on a card, said as the map's own card says it. */
function statusOf(from: HTMLElement, chip: HTMLElement): HTMLElement {
  chip.className = `${from.className} vam-level-status`;
  if (chip.textContent !== from.textContent) chip.textContent = from.textContent;
  chip.title = from.textContent ?? "";
  return chip;
}
/** The topic beside its cards takes at most this much of the height of the screen, or it gets a wider column. */
const TALL_TOPIC = 0.5;
/** A part name on this many cards of a map comes from a template: it does not say what one of them is about. */
const SHARED_NAME = 3;
/** The tabs of a tree (plain-tab-bar.ts) stand right of it. */
const BESIDE = 40;
/** Between two trees, or a tree and what stands beside it. */
const ROOM = 96;
const touches = (a: LevelBox, b: LevelBox): boolean =>
  a.x < b.x + b.w + ROOM / 2 && b.x < a.x + a.w + ROOM / 2 && a.y < b.y + b.h + ROOM && b.y < a.y + a.h + ROOM;
/** The trees are smaller here than on the map: one that stands far below another moves up until it stands just below it. */
export function closeGaps(trees: Array<Pick<ShownTree, "at" | "layout">>): void {
  const placed: LevelBox[] = [];
  for (const shown of [...trees].sort((a, b) => a.at.y - b.at.y)) {
    const area = areaOf(shown.at, shown.layout!);
    const above = placed.filter(other => area.x < other.x + other.w + ROOM / 2 && other.x < area.x + area.w + ROOM / 2);
    if (above.length) area.y = Math.min(area.y, Math.max(...above.map(other => other.y + other.h)) + ROOM);
    shown.at = { x: area.x, y: area.y };
    placed.push(area);
  }
}
const areaOf = (at: { x: number; y: number }, layout: WholeLayout): LevelBox => ({
  ...at,
  w: layout.width,
  h: layout.height
});
/** The words of a card can be read on the map from here on. */
const LEAVING_ZOOM = 0.9;
const UNMARKED = { tag: null, change: "", status: "", failed: "", look: {} };
/** What the map's own card says about itself besides its words. */
function marksOf(card?: HTMLElement, status = ""): Pick<LevelCard, "tag" | "change" | "status" | "failed" | "look"> {
  const tag = card?.querySelector<HTMLElement>(":scope > :is(.vam-change-tag, .vam-proof-tag)");
  return {
    tag: tag ? { text: tag.textContent ?? "", look: tag.className, press: pressTag(tag) } : null,
    change: card?.dataset.treeChange ?? "",
    status,
    look: {
      bold: card?.dataset.topicStyleBold,
      border: card?.dataset.topicStyleBorder,
      size: card?.dataset.topicStyleSize
    },
    failed: card?.querySelector(":scope > .vam-card-error")?.getAttribute("title") ?? ""
  };
}
const sameCamera = (a: Camera | null | undefined, b: Camera | null | undefined): boolean =>
  !!a && !!b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.zoom - b.zoom) < 0.0001;
const isGhost = (record: MutationRecord): boolean =>
  [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
    node => node.nodeType === 1 && (node as Element).classList.contains("vam-plan-ghosts")
  );
