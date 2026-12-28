// 逐層看: the whole map with three levels, and one card opened for reading with its level beside it. It only looks: the map's own cards
// stay where they are behind it, and nothing here is written to a note, a position or Map.md.
import { t } from "./level-words";
import type { MapDocument, MapNode } from "../../../map-model";
import type { LayoutKind } from "../../../map-layout";
import { treeTextNodes } from "../canvas-items";
import { pictureTopics } from "../image-ring";
import type { Zone } from "../tree-zones";
import { anyBoxOffscreen, READABLE_ZOOM } from "../viewport-inset";
import { cardActions, cardOn, drawDots, followLink, markPassage, paintChips } from "./card-parts";
import { drawFace, type LevelCard } from "./level-face";
import { drawLevelLines, wholeLines } from "./level-lines";
import type { CardSource, LevelViewHost } from "./level-host";
import { WholeMeasure } from "./whole-measure";
import { LevelTree } from "./level-tree";
import { sameCamera, fadeCut, placesOf, slide, turnPage } from "./level-motion";
import { endReading, leavingAt, type Camera, type LevelPlace, type ShownTree } from "./level-place";
import { KeptPictures, pictureStamp } from "./level-picture";
import { LevelSwitch, TwoLevels } from "./level-switch";
import {
  hideOriginalCards,
  hideOriginals,
  keepLines,
  standsBeside,
  touchesCards,
  WATCHED,
  type RefCards
} from "./level-originals";
import { clearanceOf, drawMenu, menuLayout, type MenuLayout } from "./menu-layout";
import { isSplitRef } from "../branch-split/split-ref";
import { isPlanned, PlannedCards, plannedUnder, scrollToPlanned } from "./planned-cards";
import { drawReadingFlow, hideEndDots, type Flow, type NextCard } from "./reading-flow";
import { PagePlace, PartScrolls } from "./reading-place";
import { ReadingWay, type Opening, type ReadingPlace } from "./reading-way";
import { drawReadingPage, ignoresSecondPress, keepsPlaceOnPinch, type LevelShow } from "./reading-page";
import { topicSize, WIDEST } from "./flow-layout";
import {
  areaOf,
  closeGaps,
  fitsScreen,
  framed,
  hold,
  inColumn,
  pushClear,
  putBack,
  smallerZones,
  type Held
} from "./tree-column";
import { BESIDE, LEVEL_FOOT, LEVEL_TOP, lastShown, wholeLayout, type LevelBox } from "./whole-layout";

/** On a canvas narrower than this the menu shows only the level you are in. */
const THIN = 1000;
/** And narrower than this there is room for the text alone; the path above it leads up. */
const BARE = 520;
/** So many topics without cards below them are a list to read; fewer stay as they are on the map. */
const LOOSE_LIST = 3;
/** A second press this soon belongs to the first one: a double-click opens one level, not two. */
const DOUBLE_MS = 500;
/** How far an arrow key moves a text, in px. */
const ARROW_SCROLL = 60;
/** Pictures that change in this time after one was drawn are drawn together. */
const PICTURE_REST_MS = 600;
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
  /** Drawn last with notes to come: framed anew with them, unless the user moved the map. */
  private loading = false;
  private framedRoot = ""; // the tree it was last set to; none: to the whole map
  private refit = false;
  /** The tree the map stands at, when it is only framed again: ticking a second card may not lead to another tree. */
  private stands(): string | undefined {
    return (this.framed || this.refit) && this.trees.has(this.framedRoot) ? this.framedRoot : undefined;
  }
  private layer: HTMLElement | null = null;
  private page: HTMLElement | null = null;
  private faces = new Map<string, HTMLElement>();
  private drawn = "";
  private hadFocus = false;
  private readonly scrolls = new PartScrolls(
    () => this.scrollers(),
    el => this.scrollKey(el)
  );
  /** The tab each card was left on, for as long as this map is open. */
  private shows = new Map<string, LevelShow>();
  /** The card the reading screen was drawn for: while moving, `at` is already the next one. */
  private drawnAt: string | null = null;
  /** And whether that was its text alone. */
  private drawnText = false;
  private watch: MutationObserver | null = null;
  private sized: ResizeObserver | null = null;
  private queued = false;
  /** Cards were being picked at the last paint. */
  private picking = false;
  /** Cards ticked, as last shown. */
  private ticked = 0;
  /** Cards of this map opened by a link in a text: back goes to that text first. */
  private links: Array<{ from: string; to: string; show: LevelShow }> = [];
  /** Which page a press leads to, and what is unfolded. */
  private readonly way: ReadingWay;
  /** The card one is at on the open page: the one pressed or read last. It is selected, so the chat is about it. */
  private pointed: string | null = null;
  private get here(): string | null {
    return this.flows && this.at ? (this.pointed ?? this.at) : this.at;
  }
  private openedAt = 0;
  /** Another tab stands in front: what was scrolled reads as 0 now. */
  private away = false;
  private readonly planned = new PlannedCards();
  private readonly pictures = new KeptPictures();
  private readonly cards: CardSource;
  private readonly measure: WholeMeasure;
  private readonly twoLevels: TwoLevels;
  private readonly switches: LevelSwitch;
  constructor(private readonly host: LevelViewHost) {
    this.way = new ReadingWay(!!host.page);
    this.cards = host.cards(
      host,
      id => this.trees.get(this.rootOf.get(id)!)!.tree,
      () => this.flows,
      this.planned
    );
    this.twoLevels = new TwoLevels(() => host.plugin());
    this.measure = new WholeMeasure(
      this.cards,
      () => this.layer!,
      () => this.two
    );
    this.switches = new LevelSwitch(host, {
      order: () => (this.active ? [...this.trees.keys()] : []),
      flows: () => this.flows,
      readable: () => this.readable(),
      choose: view => this.choose(view),
      levelsShown: () => this.levelsShown(),
      pickedBelow: this.pickedBelow,
      showLevels: levels => this.showLevels(levels)
    });
  }

  /** A chat plan came, changed or is settled: its cards are drawn or go, and the user stays where they are. */
  planChanged(): void {
    if (!this.active || !this.layer?.isConnected) return;
    if (this.readTrees()) this.draw();
    else this.host.render();
  }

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
    if (this.active) this.host.say(t("ui.level_drawn_in_all"));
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
  /** What the exported page opens with (experiences/sharing/share-levels.ts). */
  shownNow(): { shown: boolean; tabs: boolean; two: boolean } {
    return {
      shown: this.host.plugin().settings?.mapView !== "all",
      tabs: !this.flows,
      two: !!this.map && this.twoLevels.on(this.map.id)
    };
  }
  /** Another camera for the map to go back to; false while this view does not show. */
  keepCamera(camera: Camera): boolean {
    if (!this.active) return false;
    this.kept = camera;
    return true;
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
    this.framed = null;
    this.host.render();
  }
  // ---- With each paint of the map ----
  /** Nothing is open and nothing was read yet: another map, or another picture. */
  restart(): void {
    this.kept = this.framed = this.at = this.was = this.read = this.lent = this.gone = null;
    this.trail = [];
    this.scrolls.clear();
    this.shows.clear();
    this.cards.forget();
    this.links = [];
    this.passage = this.pointed = null;
    this.way.clear();
  }
  /** Before the map draws: whether this view shows, and which camera counts. */
  settle(): void {
    // The ticked cards were removed or moved: the picking is over, and a press opens a card again.
    if (this.active && this.ticked) {
      const { on, ids } = this.host.picks();
      if (on && !ids.size) this.host.endPicks();
    }
    const map = this.host.session().map;
    const camera = this.map ? { ...this.map.viewport } : null;
    if (map?.id !== this.map?.id) this.restart();
    else if (map && map !== this.map && this.kept && camera) {
      // The map was read or written anew. One that carries this view's camera says nothing about the map's own.
      if (!sameCamera(map.viewport, camera)) this.kept = { ...map.viewport };
      map.viewport = camera;
    } else if (map && map !== this.map && this.lent && sameCamera(map.viewport, this.lent.own)) {
      map.viewport = { ...this.lent.camera };
    }
    this.map = map;
    this.keepPlace();
    this.active = this.wanted() && this.readTrees();
    this.painting = true;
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
    const shown = new Map(this.host.canvasNodes().map(node => [node.id, node]));
    // Presenting needs cards one can read, also before any was opened.
    const far = kept.zoom < READABLE_ZOOM && this.host.suspended();
    let id = this.here ?? this.read ?? (far ? this.framedRoot : null);
    const seen = new Set<string>();
    while (id && !shown.has(id) && !seen.has(id)) {
      seen.add(id);
      id = map.nodes.find(node => node.id === id)?.parentId ?? null;
    }
    return leavingAt(kept, id ? shown.get(id) : undefined, this.host.mapCanvas().viewportEl);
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
  /** Topics nothing hangs on, which have no area on the map. */
  private looseTopics(): string[] {
    if (!this.flows || !this.map) return [];
    const { map } = this;
    const zones = this.host.edgeLayer().zoneTreesNow();
    const other = pictureTopics(map.canvasItems, map.nodes);
    for (const { rootId } of zones) other.add(rootId);
    return map.nodes.filter(node => !node.parentId && !node.treeKind && !other.has(node.id)).map(({ id }) => id);
  }
  /** There is something to read level by level. One or two topics alone are read as they stand. */
  private readable(): boolean {
    if (this.host.page) return false;
    return (
      this.host
        .edgeLayer()
        .zoneTreesNow()
        .some(tree => tree.kind !== "book" && tree.ids.length > 1) || this.looseTopics().length >= LOOSE_LIST
    );
  }
  /** The trees this view shows: every one with cards under its topic, except book trees; and the topics between them. */
  private readTrees(): boolean {
    const map = this.map!;
    this.trees.clear();
    this.rootOf.clear();
    const { attached } = treeTextNodes(
      map.canvasItems ?? [],
      map.nodes.map(node => node.id)
    );
    const texts = [
      ...attached.map(({ id, parentId, x, y }) => ({ id, parentId: parentId!, x, y })),
      ...this.host.refs().linked.take(map.nodes),
      ...this.planned.take(this.host.plan().cards())
    ];
    if (this.host.page) {
      const tree = this.host.page.tree(texts);
      if (!tree) return false;
      this.trees.set(tree.rootId, { tree, direction: "right", at: { x: 0, y: 0 }, home: { x: 0, y: 0 } });
      for (const id of tree.ids()) this.rootOf.set(id, tree.rootId);
      return true;
    }
    for (const { rootId, kind } of this.host.edgeLayer().zoneTreesNow()) {
      if (kind === "book") continue;
      const direction = this.host.mapLayout().directionOf(map, rootId) as LayoutKind;
      const tree = new LevelTree(rootId, map.nodes, texts, direction);
      if (!tree.kids(rootId).length) continue;
      this.trees.set(rootId, { tree, direction, at: { x: 0, y: 0 }, home: { x: 0, y: 0 } });
      for (const id of tree.ids()) this.rootOf.set(id, rootId);
    }
    const loose = this.looseTopics();
    if (!this.trees.size && loose.length < LOOSE_LIST) return false;
    for (const rootId of loose) {
      this.trees.set(rootId, {
        tree: new LevelTree(rootId, map.nodes, texts, "right"),
        direction: "right",
        at: { x: 0, y: 0 },
        home: { x: 0, y: 0 }
      });
      for (const id of this.trees.get(rootId)!.tree.ids()) this.rootOf.set(id, rootId);
    }
    if (this.flows) {
      // In the order they have on the map, which is the order they are read in.
      const places = new Map(map.nodes.map(node => [node.id, node]));
      const top = ({ tree }: ShownTree): number => Math.min(...tree.ids().map(id => places.get(id)?.y ?? Infinity));
      const order = [...this.trees].map(([id, shown]) => ({ id, shown, y: top(shown), x: places.get(id)!.x }));
      order.sort((a, b) => a.y - b.y || a.x - b.x);
      this.trees = new Map(order.map(({ id, shown }) => [id, shown]));
    }
    return this.trees.size > 0;
  }

  /** A paint runs from settle() to paint(), which puts the switches in place itself. */
  private painting = false;
  /** The view's classes, set on a new viewport while it is empty: set later, they make the browser style every card again. */
  mark(viewport: HTMLElement): HTMLElement {
    if (!this.host.page) viewport.toggleClass("has-levels", this.active);
    // A page that does not show has no say about the canvas it shares with the map's own view.
    else if (!this.active) return viewport;
    viewport.parentElement?.toggleClass("is-levels-shown", this.active);
    viewport.parentElement?.toggleClass("is-calm", this.active && this.flows);
    return viewport;
  }
  /** After the map drew its cards and lines. */
  paint(): void {
    this.paintAll();
    this.host.relatedJumps().paintBack();
  }
  private paintAll(): void {
    const { viewportEl, stageEl } = this.host.mapCanvas();
    this.stop();
    this.pictures.take(this.layer, this.page);
    this.layer?.remove();
    this.page?.remove();
    this.layer = this.page = null;
    this.faces.clear();
    this.painting = false;
    if (viewportEl) this.mark(viewportEl);
    if (!viewportEl || !stageEl || !this.map) return;
    if (!this.active) {
      // stop() ended the watch over the switch that stays in reach.
      this.pictures.give();
      this.switches.place();
      if (!this.host.page && endReading(viewportEl)) this.host.reading(false);
      return this.watchFor(stageEl, viewportEl);
    }
    // The camera a map opens with is only known now.
    if (!this.host.page) this.kept ??= { ...this.map.viewport };
    const named = this.host.cardTextEdit().namingCard;
    if (named && this.rootOf.has(named)) this.showNaming(named);
    // Undo brought back the card that was open when it was removed, and nothing was opened since.
    if (this.gone && this.rootOf.has(this.gone.id)) {
      if (this.at === this.gone.now) {
        this.at = this.gone.id;
        this.show = this.shows.get(this.at) ?? "kids";
        this.pointed = this.at;
      }
      this.gone = null;
    }
    if (this.at && !this.rootOf.has(this.at)) {
      const id = this.at;
      this.shows.set(id, this.show === "related" ? this.beside : this.show);
      const up = [...this.trail].reverse().find(each => this.rootOf.has(each)) ?? null;
      this.at = up && this.flows ? this.way.groupOf(this.treeOf(up), up).page : up;
      this.pointed = up;
      this.show = "kids";
      this.gone = { id, now: this.at };
    }
    // A picture has no whole map behind its first page.
    if (this.host.page && !this.at) [this.show, this.at] = ["kids", [...this.trees.keys()][0]];
    if (this.pointed && !this.rootOf.has(this.pointed)) this.pointed = this.at;
    // Its last card below is gone: its text is what is left to show.
    if (this.at && this.show === "kids" && !this.trees.get(this.rootOf.get(this.at)!)!.tree.kids(this.at).length)
      this.show = "text";
    this.draw();
    this.loading = this.host.cardMenu().cardMenuWhileLoading();
    this.watchFor(stageEl, viewportEl);
    this.endPicking();
  }
  private treeOf(id: string): LevelTree {
    return this.trees.get(this.rootOf.get(id)!)!.tree;
  }
  /** A card is being named: where it stands when it says something already, else on a page of its own. */
  private showNaming(id: string): void {
    if (this.flows && this.at !== id) {
      const tree = this.treeOf(id);
      const { line, own } = this.cards.of(id);
      const blank = !line && !own && !tree.kids(id).length;
      const sees = this.at && this.show === "kids" && this.way.sees(tree, this.at, id);
      const to = blank ? null : this.way.groupOf(tree, id);
      this.pointed = id;
      if (sees && !blank) return;
      to?.unfold.forEach(each => this.way.unfolded.add(each));
      this.show = to ? "kids" : "text";
      this.at = to?.page ?? id;
    } else this.at = id;
  }
  /** What was shown may be gone: the last suggestion dealt with, the text removed, the last card below taken away. */
  private fit(): void {
    if (!this.flows || !this.at) return;
    const id = this.at;
    const tree = this.treeOf(id);
    const some = tree.kids(id).length > 0;
    const dealt = this.show === "suggested" && !this.host.suggested().cards.of(id).length;
    if (dealt) this.show = this.beside = some ? "kids" : "text";
    if (this.show === "kids" && !some) this.show = "text";
    const named = this.host.cardTextEdit().namingCard === id;
    if (some && !named && (dealt || (this.show === "text" && !this.cards.of(id).own))) {
      const { page, unfold } = this.way.groupOf(tree, id);
      unfold.forEach(each => this.way.unfolded.add(each));
      this.at = page;
      this.show = "kids";
    }
  }
  /** Picking ended and nothing is selected any more: the card being read is, as before the picking. */
  private endPicking(): void {
    const { on, selected } = this.host.picks();
    const ended = this.picking && !on;
    this.picking = on;
    const { here } = this;
    const node = ended && !selected && here ? this.map?.nodes.find(({ id }) => id === here) : undefined;
    if (node) this.host.select(node);
  }
  /** Shows which cards are ticked, on every card this view draws. */
  paintPicks(): void {
    if (!this.active) return;
    const { on, ids } = this.host.picks();
    this.ticked = on ? ids.size : 0;
    this.host.mapCanvas().viewportEl?.parentElement?.toggleClass("is-level-picking", on);
    this.switches.mayFold();
    for (const root of [this.layer, this.page])
      for (const el of Array.from(root?.querySelectorAll<HTMLElement>("[data-level-id]") ?? [])) {
        const ticked = ids.has(el.dataset.levelId!);
        el.toggleClass("is-selected", ticked);
        if (ids.size) el.removeClass("is-last"); // Its frame looks like a tick.
        // The tick of the map's own cards; the card itself is what is pressed and what a screen reader reads.
        el.querySelector(":scope > .vam-level-check")?.remove();
        if (ticked) {
          const attr = { type: "checkbox", tabindex: "-1", "aria-hidden": "true" };
          el.createEl("input", { cls: "vam-level-check", attr }).checked = true;
        }
        el.setAttr("aria-pressed", on ? String(ticked) : null);
      }
  }
  /** Something the reading screen shows beside the map changed (「相關卡片」). */
  refresh(): void {
    if (this.reading) this.draw();
  }
  /** What a card says that no note of this map holds was read: the whole map and the menu show it too. */
  redraw(): void {
    this.draw();
  }
  /** A note was read again: its picture is drawn anew only when it is another one. */
  private pictureChanged(path: string): void {
    const node = this.active ? this.map?.nodes.find(item => item.path === path) : undefined;
    if (!node || !this.holds(node.id) || !this.layer?.isConnected) return;
    const known = this.pictured.get(node.id);
    if (known === undefined || known === pictureStamp(this.cards.of(node.id))) return;
    // The first one shows at once. Hundreds of covers can come or go together, and each drawing is of the whole map.
    if (this.pictureRest) this.pictureOwed = true;
    else this.drawPicture();
  }
  private pictureRest = false;
  private pictureOwed = false;
  private drawPicture(): void {
    this.pictureOwed = false;
    this.pictureRest = true;
    this.draw();
    window.setTimeout(() => {
      this.pictureRest = false;
      if (this.pictureOwed && this.layer?.isConnected) this.drawPicture();
    }, PICTURE_REST_MS);
  }
  private stampOf(id: string): string {
    const stamp = this.pictured.get(id) ?? pictureStamp(this.cards.of(id));
    this.pictured.set(id, stamp);
    return stamp;
  }
  private watching = false;
  /** The picture each card had when it was drawn last. */
  private pictured = new Map<string, string>();
  /** Draws what is to be seen now; the map behind it is not touched. */
  private draw(move = false): void {
    this.cards.still(() => this.drawNow(move));
  }
  private drawNow(move: boolean): void {
    const { viewportEl, stageEl } = this.host.mapCanvas();
    if (!viewportEl?.clientWidth || !stageEl || !this.map || !this.active) return;
    const before = move ? placesOf(this.faces) : null;
    this.fit();
    this.keepPlace();
    if (this.flows) this.cards.countNames(this.rootOf.keys());
    const { page } = this.host;
    if (!this.layer?.isConnected) this.layer = page?.layer(viewportEl) ?? stageEl.createDiv("vam-level-layer");
    if (!page) this.arrange(viewportEl);
    if (!this.watching) this.host.watchPictures?.(path => this.pictureChanged(path));
    this.watching = true;
    this.pictured.clear();
    const drawn = JSON.stringify([
      this.at,
      this.show,
      this.was,
      this.at && this.flows && [this.here, ...this.way.unfolded, "", ...this.way.asked],
      this.flows,
      viewportEl.clientWidth,
      viewportEl.clientHeight,
      [...this.trees.values()].map(({ at, layout }) => [at, layout?.zoom, layout?.folded, layout?.height]),
      [...this.shownIds()].map(id => {
        const card = this.cards.of(id);
        const { own, picture, ...said } = card;
        return [said, [id, ...card.below.map(kid => kid.id)].map(each => this.stampOf(each))];
      }),
      this.map.nodes.length,
      this.host.plan().cards(),
      this.at && this.host.suggested().cards.of(this.at),
      this.at && this.host.relatedJumps().stamp(this.at),
      page?.stamp()
    ]);
    // A name being typed: drawing anew would take its field away. The end of the typing paints the map.
    const typing = !!this.page?.querySelector(".vam-card-title-input");
    if (drawn !== this.drawn && !typing) {
      this.drawn = drawn;
      if (this.away || this.drawnAt !== this.at || this.drawnText !== this.readsText) this.pagePlace.clear();
      this.faces.clear();
      this.pictures.take(this.layer, this.page);
      this.layer.empty();
      this.page?.remove();
      this.page = null;
      for (const [rootId, shown] of this.trees) this.drawWhole(this.layer, rootId, shown);
      const canvas = viewportEl.parentElement;
      if (this.at && canvas) this.drawReading(canvas, this.at);
      this.pictures.give(this.layer, this.page);
      canvas?.toggleClass("is-level-reading", this.reading);
      canvas?.toggleClass("is-level-text", this.readsText);
      if (this.flows) for (const part of [this.layer, this.page]) if (part) hideEndDots(part);
      canvas?.closest(".vam-view")?.toggleClass("is-reading-card", this.reading && this.flows);
      this.host.reading(this.reading);
      if (move) this.host.relatedJumps().paintBack();
      this.host.plan().paintGhosts();
    }
    if (!this.framed || ((this.loading || this.refit) && sameCamera(this.map?.viewport, this.framed)))
      if (this.framed && !this.framedRoot && !this.reading) this.host.showAll();
      else this.frame(this.anchor?.card ? this.rootOf.get(this.anchor.card.id) : this.stands());
    this.refit = false;
    this.letGo();
    this.host.edgeLayer().drawTreeZones();
    this.joinLines();
    this.switches.place();
    this.paintLive();
    this.paintPicks();
    if (before) this.move(before);
    page?.drawn();
    this.hadFocus = false;
    this.takeKeys();
  }
  /** The keys that turn pages and cards work on the reading screen: it has the keyboard whenever nothing else on this map does. */
  takeKeys(): void {
    if (this.page && this.host.keysAreLoose()) this.page.focus({ preventScroll: true });
  }

  // ---- The whole map ----

  private arrange(viewport: HTMLElement): void {
    const others = this.others();
    const taken = [...others];
    this.two = this.levelsShown() === 2;
    // Laid out and drawn without the third level; reading walks the whole tree.
    for (const shown of this.trees.values()) shown.map = this.two ? shown.tree.top() : shown.tree;
    const trees = [...this.trees.values()].map(({ map, tree, direction }) => ({ tree: map!, full: tree, direction }));
    const says = trees.flatMap(({ tree }) => (tree.kids(tree.rootId).length ? [this.cards.of(tree.rootId).line] : []));
    const same = this.flows ? this.measure.sameForAll(trees, viewport, topicSize(says)) : null;
    if (same) same.widest = this.measure.widest(trees, viewport, this.map, same);
    for (const shown of this.trees.values()) {
      const { tree, direction } = shown;
      const nodes = new Map(this.map!.nodes.map(node => [node.id, node]));
      if (same) shown.layout = this.measure.flowWhole({ tree: shown.map!, direction }, viewport, this.map, same);
      else
        shown.layout = wholeLayout({
          tree,
          direction,
          width: viewport.clientWidth - BESIDE,
          height: viewport.clientHeight,
          rootHeight: width =>
            this.measure.rootHeight(tree.rootId, width, viewport.clientHeight - LEVEL_TOP - LEVEL_FOOT),
          at: id => nodes.get(id) ?? { x: 0, y: 0 },
          // As wide as the title and what stands beside it.
          title: id =>
            [this.cards.titleOf(id), this.cards.tagOf(id), this.cards.chipOf(id)?.textContent]
              .filter(Boolean)
              .join("  "),
          count: id => t("ui.level_cards_0", tree.there(id).length)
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
      if (!this.flows) pushClear(area, taken);
      taken.push(area);
      shown.at = { x: area.x, y: area.y };
    }
    if (this.flows) inColumn([...this.trees.values()], others);
    else if (!others.length) closeGaps([...this.trees.values()]);
  }
  /** What stays as it is on the canvas: the trees this view does not show, pictures and loose text. */
  private others(): LevelBox[] {
    const nodes = this.host.canvasNodes().filter(node => !this.rootOf.has(node.id));
    return standsBeside(this.host.mapCanvas(), nodes, this.map?.canvasItems ?? []);
  }
  private drawWhole(layer: HTMLElement, rootId: string, { tree, map, direction, layout, at }: ShownTree): void {
    if (!layout) return;
    const tier = layer.createDiv("vam-level-tree");
    tier.style.transform = `translate(${at.x}px, ${at.y}px)`;
    drawLevelLines(tier, wholeLines(map ?? tree, direction, layout));
    const last = this.was && tree.has(this.was) ? lastShown(tree, layout, this.was) : null;
    const drawn = new Map<string, HTMLElement>();
    for (const [id, box] of layout.boxes) {
      const depth = tree.depth(id);
      const below = (isPlanned(id) ? tree.kids(id) : tree.there(id)).length;
      const face = drawFace(tier, this.cards.of(id), {
        box,
        face: layout.faces.get(id)!,
        font: layout.fonts[depth],
        more: depth === 2 || (depth === 1 && layout.folded) ? below : this.measure.hidden(id, tree),
        topic: id === rootId && !layout.loose,
        whole: !!layout.inside,
        countBelow: layout.countBelow && id !== rootId,
        fluid: layout.stacked !== undefined,
        lines: id === rootId && !layout.loose ? layout.topicLines : layout.lines
      });
      if (id === last) face.addClass("is-last");
      if (!isPlanned(id)) this.listen(face, id, () => this.open(id, true, { group: true }));
      drawn.set(id, face);
      if (!this.at) this.faces.set(id, face);
      if (!isPlanned(id)) face.tabIndex = id === (last ?? rootId) ? 0 : -1;
    }
    for (const [id, box] of layout.inside ?? []) {
      const names = this.measure.drawInside(tier, id, box, layout, (event, part) =>
        this.press(event, id, () => this.open(id, true, { part }))
      );
      for (const name of Array.from(names.querySelectorAll<HTMLElement>(".vam-level-card"))) {
        const key = name.dataset.levelId!;
        if (!isPlanned(key)) this.listen(name, key, () => this.open(key, true, { group: true }));
        drawn.set(key, name);
        if (!this.at) this.faces.set(key, name);
      }
    }
    this.planned.markHidden(tree, drawn);
  }

  // ---- One card open ----

  private drawReading(canvas: HTMLElement, id: string): void {
    const shown = this.trees.get(this.rootOf.get(id)!)!;
    const { tree } = shown;
    const thin = canvas.clientWidth < THIN;
    this.drawnAt = id;
    const page = canvas.createDiv({ cls: "vam-level-read", attr: { tabindex: "-1" } });
    this.page = page;
    keepsPlaceOnPinch(page);
    ignoresSecondPress(page, () => Date.now() - this.openedAt < DOUBLE_MS);
    // A text is read with nothing beside it.
    const alone = (this.drawnText = this.readsText);
    page.toggleClass("is-text", alone);
    // On a very wide screen menu and text stand together in the middle, as the whole map does.
    const aside = this.flows ? Math.max(0, (canvas.clientWidth - WIDEST) / 2) : 0;
    const frame = this.host.page;
    const menu = frame ? null : this.drawMenu(page, canvas, shown, id, { thin, aside, alone });
    // Asked before the page is drawn: a phone makes the canvas of an exported page as high as the text.
    const longMenu = !!menu && (this.flows || menu.height > canvas.clientHeight);
    const main = page.createDiv("vam-level-main");
    const bare = canvas.clientWidth < BARE;
    page.toggleClass("is-bare", bare);
    page.toggleClass("is-thin", thin || bare);
    if (menu) {
      main.style.left = `${aside + (bare || alone ? 20 : menu.end + (thin ? 22 : 46))}px`;
      main.style.right = `${aside + 20}px`;
    }
    const suggested = this.host.suggested().cards.of(id);
    // The last suggestion was dealt with: the cards below show what was added.
    if (!this.flows && this.show === "suggested" && !suggested.length)
      this.show = this.beside = this.firstShown(tree, id, "kids");
    // The plan is gone and nothing else is below: back to the text, as it was left.
    if (this.show === "kids" && !tree.kids(id).length) this.show = "text";
    const texts: Promise<void>[] = [];
    const flow = this.drawPage(main, id, tree, suggested, texts);
    frame?.draw(page, main, { tree, thin, aside, alone, here: this.here!, way: this.way });
    for (const big of Array.from(main.querySelectorAll<HTMLElement>(".vam-read-card")))
      this.faces.set(big.dataset.levelId!, big);
    const pointed = this.here !== id ? main.querySelector<HTMLElement>(cardOn(this.here)) : null;
    pointed?.addClass("is-last");
    page.addEventListener("keydown", event => {
      if (event.key !== "Enter" || !this.followLink(event, id)) this.onReadingKey(event, tree);
    });
    page.addEventListener("click", event => void this.followLink(event, id));
    this.trail = [...tree.above(id), id];
    this.host.drawnPage?.(page);
    this.keepSight(main, texts);
    // Its name is being written: where the page was scrolled to, the field could not be seen.
    main.querySelector(".vam-card-title-input")?.scrollIntoView?.({ block: "nearest" });
    const arrived = this.arriving?.from;
    if (flow) this.arrive(flow, texts);
    // Kept as it goes: behind another tab it can no longer be read.
    page.addEventListener(
      "scroll",
      () => {
        if (!page.clientWidth || this.away) return;
        this.scrolls.note();
        if (page === this.page) this.pagePlace.scrolled(page);
      },
      true
    );
    if (this.passage) this.markPassage(main, texts);
    fadeCut(main, texts);
    const here = this.faces.get(id);
    if (here && longMenu) this.pagePlace.showInList(here);
    if (!this.hadFocus || this.host.cardTextEdit().namingCard) return;
    const card = this.flows ? main.querySelector<HTMLElement>(cardOn(arrived ?? this.focusOn)) : null;
    (card ?? page).focus({ preventScroll: true });
  }
  /** Beside the text: the level one is in and the cards above it. */
  private drawMenu(
    page: HTMLElement,
    canvas: HTMLElement,
    { tree, direction, layout }: ShownTree,
    id: string,
    { thin, aside, alone }: { thin: boolean; aside: number; alone: boolean }
  ): MenuLayout {
    const { boxes, top } = layout!;
    const rowOf = (key: string): number => top! + boxes.get(key)!.y + boxes.get(key)!.h / 2;
    const menu = menuLayout({
      tree,
      at: id,
      direction,
      height: canvas.clientHeight,
      rowOf: top === null ? undefined : rowOf,
      thin,
      floor: this.flows ? canvas.clientHeight - 86 - clearanceOf(canvas) : undefined
    });
    const inside = drawMenu(page, menu, aside, this.flows);
    if (!alone) this.drawNames(inside, tree, id, menu, new Set([...tree.above(id), id]));
    return menu;
  }
  private drawNames(inside: HTMLElement, tree: LevelTree, id: string, menu: MenuLayout, way: Set<string>): void {
    drawLevelLines(inside, menu.lines);
    for (const [key, box] of menu.boxes) {
      const above = way.has(key);
      const more = tree.depth(key) >= 2 && !above ? tree.there(key).length : 0;
      const card = this.cards.of(key);
      const face = drawFace(inside, card, { box, face: "name", font: 14, plain: true, more });
      face.toggleClass("is-way", above);
      face.toggleClass("is-above", above && key !== id);
      if (key === id) {
        face.addClass("is-here");
        face.setAttr("aria-current", "true");
        if (!card.text) this.drawMore(face, id);
      }
      // The topic is the way back to the whole map, here as in the path above the title.
      const whole = key === tree.rootId && (this.flows || key !== id);
      this.listen(face, key, whole ? () => this.back(true) : () => this.open(key, true, { group: true }));
      this.faces.set(key, face);
    }
    this.planned.markHidden(tree, this.faces, id);
  }
  /** The card of the group the keyboard was on. */
  private focusOn: string | null = null;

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
      card: this.cards.of(id),
      path: tree.above(id).map(up => this.cards.of(up)),
      kids: tree.kids(id).map(kid => this.cards.of(kid)),
      show: this.show === "related" && !related.offered(id) ? this.beside : this.show,
      beside: this.beside,
      suggested,
      related: related.offered(id),
      planned: plannedUnder(tree, id)
    };
    const actions = {
      ...cardActions(
        this.host,
        this.map,
        { menu: (event, of) => this.menu(event, of), more: (into, of) => this.drawMore(into, of) },
        texts
      ),
      suggestedList: (into: HTMLElement, titles: readonly string[]) => this.host.suggested().draw(into, id, titles),
      relatedList: (into: HTMLElement, of: string) => related.draw(into, of),
      relatedBack: (into: HTMLElement) => void related.drawBack(into),
      show: (what: LevelShow) => {
        if (this.show !== "related") this.beside = this.show;
        this.show = what;
        if (what === "related") related.show(id);
        this.draw();
      },
      planned: () => {
        this.show = "kids";
        this.draw();
        scrollToPlanned(this.page!, tree);
      },
      whole: () => this.back(true)
    };
    if (!this.flows) {
      drawReadingPage(main, page, {
        ...actions,
        press: (event, to) => this.press(event, to, () => this.open(to)),
        open: to => this.open(to)
      });
      return null;
    }
    const link = this.linkTo(id);
    const back = this.way.back(tree, id);
    return drawReadingFlow(
      main,
      {
        ...page,
        parts: this.cards.partsOf(page.card),
        next: this.nextOf(tree, id),
        cameFrom: link && this.cards.titleOf(link.from),
        back: link ? this.cards.titleOf(link.from) : back && this.cards.titleOf(back.page),
        unfolded: this.way.unfolded,
        asked: this.way.asked,
        below: of => tree.kids(of).map(kid => this.cards.of(kid))
      },
      {
        ...actions,
        waitFor: settled => void texts.push(settled),
        open: (event, to) => this.press(event, to, () => this.open(to, true, { group: true })),
        press: (event, to, on = to) => this.press(event, on, () => this.pressed(tree, to)),
        read: (event, to, part) => this.press(event, to, () => this.open(to, true, { text: true, part })),
        goOn: ({ id: to, kind }) => this.open(to, true, { fresh: true, text: kind === "below", group: true }),
        up: () => this.up(),
        toText: part => this.open(id, true, { text: true, part }),
        back: () => this.back(),
        ...this.host.page?.bar
      }
    );
  }
  /** A card of a group: unfolds what is below it, opens its text, or says where it stands that there is none. */
  private pressed(tree: LevelTree, id: string): void {
    const card = this.cards.of(id);
    const folds = tree.kids(id).length > 0;
    if (!folds && (card.own || isSplitRef(id))) return void this.open(id, true, { text: true });
    this.openedAt = Date.now();
    if (this.page) this.pagePlace.hold(this.page, id);
    const on = folds ? this.way.toggle("unfolded", id) : !card.text && this.way.toggle("asked", id);
    this.pointed = this.read = this.focusOn = id;
    this.select(id);
    this.draw();
    // At the foot of the screen a press would seem to do nothing; on a low one the card itself stays in sight before what it unfolded.
    for (const each of on && folds && this.host.page ? [tree.kids(id)[0], id] : [id])
      this.page?.querySelector(cardOn(each))?.scrollIntoView?.({ block: "nearest" });
  }
  private select(id: string): void {
    const node = this.map?.nodes.find(item => item.id === id);
    if (node && !this.host.picks().on) this.host.select(node);
  }
  private looseAfter(id: string): string | null {
    const order = [...this.trees];
    const at = order.findIndex(([rootId]) => rootId === id);
    const next = order[at + 1];
    return at >= 0 && order[at][1].layout?.loose && next?.[1].layout?.loose ? next[0] : null;
  }
  private nextOf(tree: LevelTree, id: string): NextCard[] {
    // A text ends with the way back: what comes next is chosen on the page of its group.
    if (this.readsText && tree.kids(id).length) return [];
    const goesOn = this.way.goesOn(tree, id, each => !!this.cards.of(each).own, this.looseAfter(id));
    return goesOn.map(next => ({ ...next, title: this.cards.titleOf(next.id) }));
  }
  /** What a page is opened for: a part of its text, or, coming back from a text, its card. */
  private arrive(flow: Flow, texts: readonly Promise<void>[]): void {
    const { part, from } = this.arriving ?? {};
    this.arriving = null;
    if (from && this.show !== "related") flow.root.querySelector(cardOn(from))?.scrollIntoView?.({ block: "nearest" });
    const { page } = this;
    if (part === undefined) return;
    void Promise.allSettled(texts).then(() => {
      if (this.page === page) flow.toPart(part);
    });
  }
  private arriving: { part?: string; from?: string } | null = null;

  private followLink(event: MouseEvent | KeyboardEvent, id: string): boolean {
    return followLink(event, id, this.page!, {
      host: this.host,
      map: this.map,
      holds: each => this.holds(each),
      open: to => {
        if (to !== this.at || !this.flows) this.open(to, true, to === this.at ? {} : { link: this.at! });
      }
    });
  }
  /** The sentence the user came for, once the text is there; a click anywhere on the screen takes the mark away. */
  private markPassage(main: HTMLElement, texts: readonly Promise<void>[]): void {
    const passage = this.passage!;
    this.page!.addEventListener("pointerdown", () => {
      this.passage = null;
      this.host.relatedJumps().clearPassage(main);
    });
    void Promise.allSettled(texts).then(() => {
      if (this.passage === passage && main.isConnected) markPassage(main, passage, this.host.relatedJumps());
    });
  }
  private drawMore(into: HTMLElement, id: string): void {
    if (!this.host.readOnly) drawDots(into, event => this.menu(event, id, this.faces.get(id) ?? into));
  }
  private menu(event: MouseEvent, id: string, at = event.currentTarget as HTMLElement): void {
    if (this.host.readOnly) return;
    // The card the list is about is the one with the frame.
    for (const face of this.faces.values()) face.toggleClass("is-last", face === at);
    if (!this.reading) this.was = id;
    if (this.map?.nodes.some(node => node.id === id))
      this.host.cardMenu().openCardMenu(event, id, at, () => this.anchorOf(id));
    else this.host.refs().openRefMenu(event, id);
    event.preventDefault();
    event.stopPropagation();
  }

  // ---- Moving about ----

  /** Opens a card for reading; false when this view does not show it. */
  open(id: string, select = true, how: Opening = {}): boolean {
    if (!this.holds(id) || isPlanned(id)) return false;
    if (this.host.refs().linked.open(id)) return true;
    const { tree } = this.trees.get(this.rootOf.get(id)!)!;
    const { text, group } = how;
    const own = this.flows && !!this.cards.of(id).own;
    const to: ReadingPlace | null = this.flows ? (how.to ?? this.way.to(tree, id, { text, group, own })) : null;
    // The map centres a card again when its room changes: one that is open already stays as it is.
    if (!select && this.at !== null && (this.at === id || this.here === id) && (!text || to?.show === this.show))
      return true;
    const node = this.map?.nodes.find(item => item.id === id);
    // Also when the map search opened it: the chat and the note beside the map are always about the card being read. While
    // cards are being picked, only a click changes the picks.
    if (node && this.host.picks().on) {
      if (select) this.host.readPicking(id);
    } else if (node) this.host.select(node);
    if (this.at) this.shows.set(this.at, this.show === "related" ? this.beside : this.show);
    const at = to?.page ?? id;
    // Pressed in a group, it leads back there; from a search or a link, to its own group. From one of the lists of a text it stays.
    if (to?.show === "text" && !how.back && !(this.at === id && this.readsText))
      this.way.cameFrom(id, text && this.reading && !this.readsText ? this.at : null);
    // A card read before is as it was left; any other starts at its top.
    const before = this.shows.get(id);
    this.keepPlace();
    this.show = to
      ? to.show
      : before && (before !== "kids" || tree.there(id).length)
        ? before
        : this.firstShown(tree, id);
    to?.unfold.forEach(each => this.way.unfolded.add(each));
    if (to?.asks && !this.cards.of(id).text) this.way.asked.add(id);
    this.passage = null;
    const key = `${at}|${to?.show === "text" ? "text" : "page"}`;
    if (how.fresh || (!how.back && this.scrolls.ended.has(key))) this.scrolls.tops.delete(key);
    this.arriving = { part: how.part, from: (at === id ? this.at : id) ?? undefined };
    // The same page again, for another part of it.
    if (how.part !== undefined) this.drawn = "";
    this.openedAt = Date.now();
    this.was = this.at;
    if (how.link) this.links.push({ from: how.link, to: at, show: this.show });
    this.at = at;
    this.read = this.pointed = id;
    // The map search goes on to its next match with the same key: a field that is being typed in keeps the keyboard.
    this.hadFocus = select || !this.layer?.ownerDocument?.activeElement?.closest("input, textarea");
    // Selecting can paint the whole map again, or end this view.
    if (this.active) this.draw(true);
    return true;
  }
  /** The text of a card is open alone, or one of its lists. */
  private get readsText(): boolean {
    const list = this.show === "related" || this.show === "suggested";
    return this.reading && this.flows && (list ? this.beside : this.show) === "text";
  }
  /**
   * What a card opens with: the cards below, or its text when it has none. Cards that are only a title yet (suggested ones just
   * added) say nothing to read: the text comes first until one of them has something.
   */
  private firstShown(tree: LevelTree, id: string, whenBlank: LevelShow = "text"): LevelShow {
    const kids = tree.there(id);
    if (!kids.length) return "text";
    const says = ({ line, points, body }: LevelCard): boolean => !!(line || points || body);
    const blank = kids.every(kid => !says(this.cards.of(kid)));
    return blank && says(this.cards.of(id)) ? whenBlank : "kids";
  }
  /** The open card and where it is scrolled to, to come back to; null while no card is open. */
  place(): LevelPlace | null {
    if (!this.reading) return null;
    this.keepPlace();
    const { show, beside, pointed } = this;
    return { id: this.at!, show, beside, pointed, scrolls: new Map(this.scrolls.tops) };
  }
  /** Shows a card, already open, as it was left. */
  restore({ id, show, beside, pointed, scrolls }: LevelPlace): void {
    if (this.readingId !== id && !(this.flows && this.reading && this.holds(id))) return;
    this.at = id;
    this.pointed = pointed;
    // Drawn from the start, or keeping the place would write over what is put back.
    this.page?.remove();
    this.page = null;
    this.drawn = "";
    this.show = show;
    this.beside = beside;
    for (const [key, top] of scrolls) this.scrolls.tops.set(key, top);
    this.draw();
  }
  /** The user came to this card, already open, for one sentence of it. */
  land(id: string, quote: string): void {
    if (!quote || !this.reading || !this.holds(id)) return;
    if (this.flows) this.open(id, false, { text: true });
    else if (this.at === id) this.show = "text";
    if (this.here !== id) return;
    this.passage = { quote, seen: false };
    this.drawn = "";
    this.draw();
  }
  /** Esc: from a text to where it was opened, else one level up. While cards are being picked it ends the picking first, and the open card stays where it is. */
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
      if (this.open(link.from, true, { back: true, text: true })) return true;
    }
    const to = !whole && this.readsText ? this.way.back(this.treeOf(id), id) : null;
    if (to) return this.open(id, true, { back: true, to });
    return this.up(whole);
  }
  /** The link that led to this card, while it is the last one followed. */
  private linkTo(id: string): { from: string; to: string } | null {
    const link = this.links.at(-1);
    const same = link?.to === id && (!this.flows || (link.show === "text") === this.readsText);
    return same && this.rootOf.has(link.from) ? link : null;
  }
  /** To the card above, or to the whole map. */
  private up(whole = false): boolean {
    const id = this.at!;
    const last = this.here!;
    const root = this.rootOf.get(id)!;
    const up = whole ? null : this.trees.get(root)!.tree.parent(id);
    if (up && up !== root) return this.open(up, true, { back: true });
    this.links = [];
    this.openedAt = Date.now();
    this.shows.set(id, this.show === "related" ? this.beside : this.show);
    if (this.host.page) return this.host.page.leave();
    this.was = last;
    this.at = this.pointed = null;
    this.trail = [];
    this.showLast(root);
    this.draw(true);
    const { tree, layout } = this.trees.get(root)!;
    this.faces.get(layout ? lastShown(tree, layout, last) : root)?.focus({
      preventScroll: true
    });
    return true;
  }
  /** Every page that is read, in the order of the map: the cards of a tree from its topic down, or with groups those, or the texts alone. */
  private pages(): string[] {
    const { flows, readsText } = this;
    return [...this.trees].flatMap(([rootId, { tree }]) => {
      const under = (id: string): string[] => [id, ...tree.reads(id).flatMap(under)];
      if (flows && !readsText) return [rootId, ...tree.reads(rootId)].filter(id => tree.there(id).length);
      return flows ? under(rootId).filter(id => this.cards.of(id).own) : under(rootId);
    });
  }
  /** The page before the one being read, or after it; null at either end. */
  pageBeside(by: 1 | -1): string | null {
    const pages = this.pages();
    const at = this.at === null ? -1 : pages.indexOf(this.at);
    return at < 0 ? null : (pages[at + by] ?? null);
  }
  /** Turns to it: at its top, whatever was read there before. */
  turn(by: 1 | -1): boolean {
    const next = this.pageBeside(by);
    if (!next) return false;
    for (const part of ["page", "text", "kids"]) this.scrolls.tops.delete(`${next}|${part}`);
    return this.open(next, true, { fresh: true, ...(this.readsText ? { text: true } : { group: true }) });
  }
  /** One level up: from a text to its group, from a card to the one above it or the whole map. */
  upward(): void {
    if (!this.reading) return;
    const to = this.readsText ? this.way.back(this.treeOf(this.at!), this.at!) : null;
    if (to) this.open(this.at!, true, { back: true, to });
    else this.up();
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
    const part = this.scrollers().find(el => el.dataset.scroll !== "menu");
    if (part && turnPage(event, part)) return;
    if (key === "ArrowLeft") this.back();
    else if (!["ArrowDown", "ArrowUp", "ArrowRight"].includes(key)) return;
    else if (this.flows && part) this.walkGroup(event, tree, part);
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const next = tree.step(this.at, key === "ArrowDown" ? 1 : -1);
      if (next) this.open(next);
    } else {
      const [first] = tree.there(this.at);
      if (first) this.open(first);
    }
    event.preventDefault();
    event.stopPropagation();
  }
  /** The arrows: a text scrolls; from a group they lead to the group beside it and to its first card. */
  private walkGroup({ key }: KeyboardEvent, tree: LevelTree, part: HTMLElement): void {
    const by = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : null;
    if (this.readsText) part.scrollTop += (by ?? 0) * ARROW_SCROLL;
    else if (by) {
      const next = this.way.nextGroup(tree, this.at!, by);
      if (next) this.open(next, true, { group: true });
    } else this.page?.querySelector<HTMLElement>(".vam-read-card[tabindex]")?.focus();
  }
  /** Keys that change the card are the map's own; true when this view leaves the key alone. */
  private passKey(event: KeyboardEvent): boolean {
    const changes = ["Delete", "Backspace", "F2"].includes(event.key);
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
    const ticks = !this.host.readOnly && (event.ctrlKey || event.metaKey || this.host.picks().on);
    // The second half of a double-click lands on whatever stands there on the next page.
    if (!ticks && (event as MouseEvent).detail > 1 && Date.now() - this.openedAt < DOUBLE_MS) return;
    if (!ticks || !this.map?.nodes.some(node => node.id === id)) return void go();
    this.host.pick(id, this.here);
    // The first tick draws the map anew: the keyboard stays with the card, or Esc would reach nobody.
    if (this.host.keysAreLoose()) (this.page ?? this.faces.get(id))?.focus({ preventScroll: true });
  }
  /** The arrows on the whole map: along the level, to the card above and to the first below. */
  private walk(id: string, key: string): boolean {
    const { tree, direction } = this.trees.get(this.rootOf.get(id)!)!;
    const to = tree.beside(id, key, direction);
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
  /**
   * The whole map, without the card being read; one tree alone at the size it was laid out for. `whole`: 「顯示全部」 was pressed, so only
   * where all of it is in sight then, above what covers the `foot` of the map. False: the caller frames {@link boxes}.
   */
  frameAll(whole = false, foot = 0): boolean {
    if (!this.active) return false;
    if (this.reading && this.back(true) && !whole) return true;
    if (this.trees.size > 1 || this.others().length) return false;
    if (whole && !fitsScreen([...this.trees.values()][0], this.host.mapCanvas().viewportEl, foot)) return false;
    this.frame();
    return true;
  }
  /** 「顯示全部」 went further out than a tree's own size: like that one it is framed anew when the room changes. */
  tookAll(): void {
    if (!this.active || !this.map) return; // in 「編輯」: 「閱讀」 still opens at its own size
    this.framed = { ...this.map.viewport };
    this.framedRoot = "";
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
    const last = this.was && tree.has(this.was) ? this.was : null;
    this.map.viewport = framed({
      one: { layout, at },
      all: this.flows && this.trees.size > 1 ? [...this.trees.values()] : [],
      width: viewportEl.clientWidth - BESIDE,
      height: viewportEl.clientHeight,
      box: layout.boxes.get(lastShown(tree, layout, last ?? rootId))!,
      opens: !last,
      folded: this.two
    });
    this.framed = { ...this.map.viewport };
    this.framedRoot = rootId;
    this.host.transform();
  }
  private nearest(): string {
    if (this.was && this.rootOf.has(this.was)) return this.rootOf.get(this.was)!;
    const { viewportEl } = this.host.mapCanvas();
    const { x, y, zoom } = this.kept ?? { x: 0, y: 0, zoom: 1 };
    // Seen from far away the map's own camera looks at no tree in particular: reading starts at the first one.
    if (this.flows && zoom < READABLE_ZOOM) return [...this.trees.keys()][0];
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
    const box = shown.layout.boxes.get(lastShown(shown.tree, shown.layout, this.was))!;
    const at = { ...box, x: box.x + shown.at.x, y: box.y + shown.at.y };
    const size = { width: viewportEl.clientWidth, height: viewportEl.clientHeight };
    if (anyBoxOffscreen([at], this.map.viewport, size)) this.frame(rootId);
  }
  // ---- What belongs to the map around it ----
  /** The areas behind the trees: this view's trees take less room. */
  zones(zones: readonly Zone[]): readonly Zone[] {
    return this.active ? smallerZones(zones, this.trees) : zones;
  }
  /** The map's own cards of these trees are hidden before they are measured: hidden after it, the browser styles them all again. */
  hideCards(): void {
    if (this.active) hideOriginalCards(this.host.mapCanvas(), id => this.rootOf.has(id));
  }
  /** After the lines and areas were drawn: hides the map's own cards of these trees and puts the switch beside each tree's name. */
  afterLines(areas: { spineEls: ReadonlyMap<string, SVGElement>; refs: RefCards }): void {
    const canvas = this.host.mapCanvas();
    if (this.active) {
      hideOriginals(canvas, this.map?.canvasItems ?? [], id => this.rootOf.has(id), areas);
      this.joinLines();
    }
    if (!this.painting) this.switches.place();
  }
  private joinLines(): void {
    keepLines(this.host.edgeLayer().linesNow(), this.rootOf, this.reading ? null : this.trees);
  }
  /** Two: the third level is folded. Null where no card has anything under a first-level card, or the other look is on. */
  private levelsShown(): 2 | 3 | null {
    if (!this.active || !this.flows || this.host.page) return null;
    const third = [...this.trees.values()].some(({ tree }) => tree.kids(tree.rootId).some(id => tree.kids(id).length));
    return third ? (this.twoLevels.on(this.map!.id) ? 2 : 3) : null;
  }
  /** The same choice in the layout menu; it waits while a card of the third level is ticked. */
  thirdLevel(): { shown: boolean; waits: boolean; toggle(): void } | null {
    const levels = this.levelsShown();
    if (!levels || this.reading) return null;
    const waits = levels === 3 && this.pickedBelow();
    return { shown: levels === 3, waits, toggle: () => this.showLevels(levels === 3 ? 2 : 3) };
  }
  private pickedBelow = (): boolean =>
    [...this.host.picks().ids].some(id => (this.trees.get(this.rootOf.get(id) ?? "")?.tree.depth(id) ?? 0) > 1);
  private showLevels(levels: 2 | 3): void {
    const [first] = this.trees.values();
    const cards = [...this.trees.values()]
      .flatMap(({ tree }) => tree.kids(tree.rootId))
      .flatMap(id => (this.faces.has(id) ? [{ id, y: this.topOf(id)! }] : []));
    this.anchor = hold(first, this.map!.viewport, cards);
    this.twoLevels.set(this.map!.id, levels === 2);
    this.framed = null;
    this.host.render();
  }
  private two = false; // the whole map is drawn with its third level folded
  private anchor: Held | null = null;
  private topOf(id: string): number | undefined {
    const top = this.host.mapCanvas().viewportEl!.getBoundingClientRect().top;
    return this.faces.has(id) ? this.faces.get(id)!.getBoundingClientRect().top - top : undefined;
  }
  private letGo(): void {
    const { anchor } = this;
    const [first] = this.trees.values();
    this.anchor = null;
    if (!anchor || !first || !this.map) return;
    this.map.viewport = putBack(anchor, first, this.map.viewport, id => this.topOf(id));
    this.host.transform();
  }
  choose(view: "levels" | "all"): void {
    const plugin = this.host.plugin();
    plugin.settings.mapView = view;
    this.was = this.here ?? this.was;
    this.read = this.here ?? this.read;
    this.at = this.pointed = null;
    void plugin.saveSettings();
    // Where the map then looks away from its trees' names, the switch stands at the top left (level-switch.ts): a second press goes back.
    this.host.render();
  }

  private shownIds(): Set<string> {
    const ids = new Set([...this.trees.values()].flatMap(({ layout }) => [...(layout?.boxes.keys() ?? [])]));
    if (!this.at) return ids;
    const { tree } = this.trees.get(this.rootOf.get(this.at)!)!;
    for (const id of [...tree.above(this.at), ...tree.kids(tree.parent(this.at) ?? this.at), ...tree.kids(this.at)])
      ids.add(id);
    if (this.flows) for (const id of this.way.drawnIn(tree, this.at)) ids.add(id);
    return ids.add(this.at);
  }

  // ---- What changes while it stands there ----

  /** The light of cards just finished, and what runs on a card now. */
  private paintLive(): void {
    this.host.light(this.host.session(), this.faces);
    if (this.two && !this.at) for (const [id, face] of this.faces) this.cards.markFolded(face, id);
    paintChips(this.cards, this.host, this.faces, { at: this.at, page: this.page });
  }

  /** The cards behind are refreshed one by one (a research, an edit): this view follows them. */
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
        if (on !== this.active && (this.active || this.readable())) return this.host.render();
        this.draw();
      }, 50);
    };
    this.watch = new view.MutationObserver(records => {
      if (touchesCards(records, stage)) later();
    });
    this.watch.observe(stage, WATCHED);
    this.sized = new view.ResizeObserver(() => {
      // Behind another tab nothing has a size, and what was scrolled is back at its start when the tab returns.
      if (!viewport.clientWidth) return void (this.away = true);
      if (this.away) {
        this.away = false;
        this.scrolls.putBack();
      }
      if (!this.active) return later();
      // Nobody moved the map: it is laid out for the new size and framed again, at the tree it stands at. The drawing comes a
      // moment later and asks again: a map moved in between (to a card just made, by hand) stays where it went.
      this.refit = sameCamera(this.map?.viewport, this.framed);
      later();
    });
    this.sized.observe(viewport);
  }
  /** The view closes or paints anew. */
  stop(): void {
    this.switches.stop();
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
    if (el.dataset.scroll === "page" && this.drawnText) return `${id}|text`;
    const of = el.dataset.scroll === "menu" ? this.trees.get(this.rootOf.get(id)!)?.tree.parent(id) : id;
    return `${of ?? id}|${el.dataset.scroll}`;
  }
  /** What a new drawing puts back: the keyboard and how far each part was scrolled. */
  private keepPlace(): void {
    if (!this.page) return;
    this.noteKeys(this.page);
    if (this.away) return;
    this.scrolls.note();
    const same = this.drawnAt === this.at && this.drawnText === this.readsText;
    // Also for a paint of the whole map, which takes the page away before the new one is drawn (a plan is applied).
    if (this.page.isConnected && same) this.pagePlace.note(this.page);
  }
  /** The keyboard is on this page, and on which card. */
  private noteKeys(page: HTMLElement): void {
    const active = page.ownerDocument?.activeElement ?? null;
    if (!page.isConnected || !page.contains(active)) return;
    this.hadFocus = true;
    this.focusOn = active?.closest?.<HTMLElement>(".vam-read-card")?.dataset.levelId ?? null;
  }
  /** The lines being read stay where they are, whatever came or went above them and however wide the page is now. */
  private readonly pagePlace = new PagePlace();
  private keepSight(main: HTMLElement, texts: readonly Promise<void>[]): void {
    const page = main.querySelector<HTMLElement>("[data-scroll=page]");
    const wanted = page && this.pagePlace.wanted(page);
    if (wanted !== null) this.scrolls.tops.set(this.scrollKey(page!), wanted);
    this.scrolls.putBack(texts);
    if (page) this.pagePlace.drawn(page, wanted, texts);
  }
  /** Between the map and a card only the card itself moves, unless the map runs to the right. */
  private move(before: ReadonlyMap<string, DOMRect>): void {
    const id = this.at ?? this.was;
    if (!id) return;
    const { tree, direction } = this.trees.get(this.rootOf.get(id)!) ?? {};
    const inside = this.at !== null && this.was !== null && before.has(this.at) && before.has(this.was);
    const moves = [...this.faces].filter(([key]) => tree?.has(key) && (inside || direction === "right" || key === id));
    slide(moves, before, this.at ? 1 : this.map!.viewport.zoom);
  }
}
