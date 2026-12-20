import { Notice, TFile, type Vault } from "obsidian";
import { t } from "../../i18n";
import { applyCollapseLevel, clone, type MapDocument, type MapNode } from "../../map-model";
import { visibleNodes } from "../../map-graph";
import { visibleDescendants } from "./visible-descendants";
import { isPlaceholder, type Repository } from "../../repository";
import { readPlain, readPlainDetail, type PlainStored } from "../../core/plain-language/note-store";
import {
  PLAIN_TABS_MAX,
  newPlainTabId,
  readPlainTabs,
  withPlainTabs,
  type PlainTab
} from "../../core/plain-language/tabs";
import type { PlainCardState } from "./plain-language-run";
import { computeTidy, mapSignature } from "./layout-preview";
import type { MapCanvas } from "./map-canvas";
import type { MapLayout } from "./map-layout";
import type { MapWrite } from "./map-write";
import type { MapSession } from "./session/map-session";

/** How long the Undo notice of a tab's deletion or new settings stays. */
const PLAIN_UNDO_MS = 15000;

export interface PlainViewHost {
  session(): MapSession;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  mapCanvas(): MapCanvas;
  vault(): Vault;
  render(): void;
  closed(): boolean;
  /** Pans the view (screen pixels); no card moves. */
  moveView(dx: number, dy: number): void;
  /** Takes the texts of a deleted tab out of these cards' notes (see PlainLanguageRun.removeTab). */
  removeTexts(cards: readonly MapNode[], tabId: string): Promise<{ restore?: () => Promise<string[]>; left: string[] }>;
  /** What the tabs still need of this card (see PlainLanguageRun.cardState). */
  cardState(path: string, tabIds: readonly string[]): Promise<PlainCardState>;
  /** A rewrite that was stopped or failed still has this note to write. */
  owes(path: string, tab: PlainTab): boolean;
  /** Draws the bookmarks again: a number on them changed. */
  recount(): void;
  /** Runs the work in the queue of the map's writes; an error is shown to the user. */
  mutate(work: () => Promise<void>): Promise<void>;
  /** Folded cards the map search holds open now. */
  opened(): ReadonlySet<string>;
  /** The tree shows another tab now: an open note beside the map goes to that tab's text. */
  shown(cards: ReadonlySet<string>): void;
}

/** What the tab dialog gives back for a tab. */
export type PlainTabDraft = Omit<PlainTab, "id">;

interface Cached {
  tab: string;
  /** What the file looked like when it was read (modification time and size); "" when the file cannot say. */
  stamp: string;
  plain?: PlainStored;
  /** Everything the tab has for this card, for the map search. */
  text?: string;
}

/**
 * The tab a knowledge tree shows, in memory only: "the tree" (the original) or one of its tabs. Showing a tab changes only
 * the picture: cards show that tab's summary and preview, the tree is laid out again on a copy of the map for the longer texts
 * (positions and sizes of the map are never written), and nothing is held after the view closes.
 */
export class PlainView {
  private active = new Map<string, string>();
  /** Card id → root id, of every card of a tree that shows a tab. */
  private held = new Map<string, string>();
  private cache = new Map<string, Cached>();
  /** Card id → what the tabs of its tree still need of it, as of the file read (see {@link outdated}). */
  private stale = new Map<string, { stamp: string; state: PlainCardState }>();
  private positions = new Map<string, { x: number; y: number }>();
  private placedFor = "";
  /** The height each card was last drawn with in its tab, open or folded: a fold is placed by it before the paint. */
  private heights = new Map<string, number>();
  /** 自動整理 was pressed in a tab: the whole arrangement is made again for the tab's heights, on screen only. */
  private tidied = false;
  /** Cards folded or unfolded while a tab shows: this view only, Map.md is not written (node id → folded). */
  private folds = new Map<string, boolean>();
  private mapId = "";
  private token = 0;
  /** Something read differs from what is drawn. Kept when the look that read it was overtaken: the newer one may find nothing new. */
  private unpainted = false;
  /** Cards and where they stood on screen before the tree changed tab, nearest the middle first. */
  private kept: Array<{ id: string; x: number; y: number }> | null = null;
  /** Counts what was read of the notes: the map search knows by it that its last result is old. */
  private revision = 0;
  /** A card of a tab can change height without a repaint (a late picture, a font, a status chip): it is placed again. */
  private sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => void this.afterPaint());
  private watched = new Set<Element>();
  /** Card id → the height it had on the original, read as its tree left it: what a write to the map is laid out with. */
  private originals = new Map<string, number>();
  private refusal: Notice | null = null;
  constructor(private readonly host: PlainViewHost) {}

  private get map() {
    return this.host.session().map;
  }
  /** True while any tree shows a tab: cards are not moved, resized or settled by their texts. */
  any(): boolean {
    return this.active.size > 0;
  }
  /** True when this card's tree shows a tab (the card is not moved or resized, its summary is not edited). */
  holds(id: string): boolean {
    return this.held.has(id);
  }
  /** True when this card shows the tab of its tree in `tabs` (root id → tab). */
  shows(id: string, tabs: ReadonlyMap<string, PlainTab>): boolean {
    const root = this.held.get(id);
    return !!root && tabs.get(root)?.id === this.active.get(root);
  }
  /** Every card of a tree that shows a tab, now. */
  cards(): ReadonlySet<string> {
    return new Set(this.held.keys());
  }
  activeTab(rootId: string): string | undefined {
    return this.active.get(rootId);
  }

  /** The tab shown by each tree that shows one, by root id. */
  activeTabs(): Map<string, PlainTab> {
    return new Map(
      [...this.active].flatMap(([root, id]): Array<[string, PlainTab]> => {
        const tab = this.tabsOf(root).find(item => item.id === id);
        return tab ? [[root, tab]] : [];
      })
    );
  }
  tabsOf(rootId: string): PlainTab[] {
    return readPlainTabs(this.map?.plainTabs, rootId);
  }

  private rootsOf(nodes: readonly MapNode[]): Map<string, string> {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const result = new Map<string, string>();
    for (const node of nodes) {
      let top = node;
      for (let guard = 0; top.parentId && guard < 10000; guard++) {
        const up = byId.get(top.parentId);
        if (!up) break;
        top = up;
      }
      result.set(node.id, top.id);
    }
    return result;
  }

  private cardsOf(rootId: string): Set<string> {
    return new Set([...this.rootsOf(this.map?.nodes ?? [])].flatMap(([id, root]) => (root === rootId ? [id] : [])));
  }

  /** A tab belongs to the map it was chosen on: another map starts with none. */
  private followMap(id: string): void {
    if (id === this.mapId) return;
    this.mapId = id;
    this.active.clear();
    this.cache.clear();
    this.stale.clear();
    this.folds.clear();
    this.originals.clear();
    this.heights.clear();
  }

  /** Which cards stand on a tab, from the map as it is now: a repaint asks before it draws anything (the toolbar comes first). */
  settle(): void {
    const map = this.map;
    if (!map) return;
    this.followMap(map.id);
    // A tab that is gone (deleted, or taken back by an undo) is no longer shown.
    for (const [root, tab] of [...this.active])
      if (!this.tabsOf(root).some(item => item.id === tab)) this.active.delete(root);
    this.held.clear();
    if (this.active.size)
      for (const [id, root] of this.rootsOf(map.nodes)) if (this.active.has(root)) this.held.set(id, root);
  }
  /** The cards to draw: those of a tree that shows a tab are free in height and stand where the tab's layout puts them. */
  display(nodes: MapNode[]): MapNode[] {
    if (!this.map) return nodes;
    this.settle();
    if (!this.active.size) {
      this.folds.clear();
      this.originals.clear();
      this.positions.clear();
      this.placedFor = "";
      this.tidied = false;
      this.sizes?.disconnect();
      this.watched.clear();
      return nodes;
    }
    return nodes.map(node => {
      if (!this.held.has(node.id)) return node;
      const at = this.positions.get(node.id);
      const { height: _height, ...rest } = node;
      return { ...rest, ...(at ?? {}) };
    });
  }

  /** The stored nodes with this view's folds applied (what is drawn and what is laid out); the nodes themselves are not touched. */
  folded(nodes: MapNode[]): MapNode[] {
    if (!this.folds.size) return nodes;
    return nodes.map(node => (this.folds.has(node.id) ? { ...node, collapsed: !!this.folds.get(node.id) } : node));
  }
  /** Folds or unfolds a card of a tree that shows a tab, in this view only. False when the card's tree shows no tab (the fold is written as usual). */
  toggleFold(id: string): boolean {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node || !this.held.has(id)) return false;
    this.folds.set(id, !(this.folds.get(id) ?? !!node.collapsed));
    this.placedFor = "";
    // Placed before the paint, so one paint is enough; a card never drawn in this tab is placed after it (afterPaint).
    this.place(card => this.heights.get(this.heightKey(card)) ?? this.heights.get(card) ?? 0);
    this.host.render();
    return true;
  }
  /**
   * 收合全部／展開到第 N 層 on `nodes`: a tree that shows a tab is folded in this view only and keeps its stored folds. True when
   * a stored fold changed (of a tree on its original).
   */
  applyLevel(nodes: MapNode[], shownLevels: number | null): boolean {
    const next = clone(nodes);
    applyCollapseLevel(next, shownLevels);
    let changed = false;
    nodes.forEach((node, i) => {
      const to = next[i].collapsed;
      if (to === undefined) return;
      if (this.held.has(node.id)) return void this.folds.set(node.id, to);
      changed ||= !!node.collapsed !== to;
      node.collapsed = to;
    });
    return changed;
  }
  /** Draws again and waits until the cards of the tabs are placed. */
  async repaint(): Promise<void> {
    if (!this.any()) return;
    this.placedFor = "";
    this.host.render();
    await this.afterPaint();
  }
  /** Runs a layout that is written to the map: cards of a tab count with the height they have on the original. */
  asOriginal(layOut: () => void): void {
    const layout = this.host.mapLayout();
    layout.viewHeights = this.originals;
    try {
      layOut();
    } finally {
      layout.viewHeights = null;
    }
  }
  private entry(id: string): Cached | undefined {
    const root = this.held.get(id);
    const tab = root ? this.active.get(root) : undefined;
    const cached = this.cache.get(id);
    return cached && cached.tab === tab ? cached : undefined;
  }
  /** What the map search looks through for this card; undefined when its tree shows the original. */
  searchText(id: string): string | undefined {
    return this.held.has(id) ? (this.entry(id)?.text ?? "") : undefined;
  }
  /** Changes whenever {@link searchText} may say something else. */
  searchVersion(): string {
    return this.any() ? `${this.revision}|${[...this.active].join(",")}` : "";
  }
  /** The summary this card shows in its tab; undefined when the card has no plain version (it shows its title only). */
  summaryOf(id: string): string | undefined {
    return this.entry(id)?.plain?.summary;
  }
  /**
   * The one check before a change of the tree: true when any of these cards stands on a tab, and says so (one notice at a time).
   * Cards of a tree on its original are never refused.
   */
  refuses(ids: Iterable<string>): boolean {
    if (![...ids].some(id => this.holds(id))) return false;
    this.refusal?.hide?.();
    this.refusal = new Notice(t("ui.card_action_off_plain_tab"));
    return true;
  }
  /** True when the card has no summary to show: in a tab, when the tab has none; else when the original is blank or the placeholder. */
  lacksSummary(id: string, original: string): boolean {
    return this.holds(id) ? !this.summaryOf(id) : !original.trim() || isPlaceholder(original);
  }
  /** The note as the hover preview shows it: in a tab, with the summary and preview of the tab. */
  previewNote<T extends { summary: string; preview: string }>(id: string, note: T): T {
    if (!this.held.has(id)) return note;
    const plain = this.entry(id)?.plain;
    return { ...note, summary: plain?.summary ?? "", preview: plain?.preview ?? "" };
  }
  /** The tab this card shows; undefined when its tree shows the original. */
  tabOf(id: string): PlainTab | undefined {
    const root = this.held.get(id);
    return root ? this.tabsOf(root).find(item => item.id === this.active.get(root)) : undefined;
  }

  /** Reads the plain version of every card of a tree for a tab, and marks what differs from what was held as not painted. */
  private async load(rootId: string, tab: string): Promise<void> {
    const map = this.map;
    if (!map) return;
    const vault = this.host.vault();
    const roots = this.rootsOf(map.nodes);
    for (const node of map.nodes) {
      if (roots.get(node.id) !== rootId) continue;
      const file = vault.getAbstractFileByPath(node.path);
      const old = this.cache.get(node.id);
      if (!(file instanceof TFile)) {
        if (old?.plain) this.unpainted = true;
        this.cache.set(node.id, { tab, stamp: "" });
        continue;
      }
      const stamp = file.stat ? `${file.stat.mtime}:${file.stat.size}` : "";
      if (old && old.tab === tab && stamp && old.stamp === stamp) continue;
      const raw = await vault.read(file);
      const plain = readPlain(raw, tab);
      const text = [plain?.summary, plain?.preview, readPlainDetail(raw, tab)?.text].filter(Boolean).join("\n");
      if (old?.tab !== tab || old.text !== text) this.revision++;
      // A card not read for this tab yet is drawn without a text: nothing to paint again when the tab has none.
      const drawn = old?.tab === tab ? old.plain : undefined;
      if (drawn?.summary !== plain?.summary || drawn?.preview !== plain?.preview) this.unpainted = true;
      this.cache.set(node.id, { tab, stamp, text, ...(plain ? { plain } : {}) });
    }
  }
  /**
   * The cards of a tree a rewrite of `tab` would write now, shown or not: what its bookmark counts. `owed`: some are only
   * there because a run left them; `first`: no card has a text of the tab yet.
   */
  outdated(rootId: string, tab: PlainTab): { cards: string[]; owed: boolean; first: boolean } {
    const mine = this.cardsOf(rootId);
    const result = { cards: [] as string[], owed: false, first: true };
    for (const node of this.map?.nodes ?? []) {
      const state = mine.has(node.id) ? this.stale.get(node.id)?.state : undefined;
      if (!state) continue;
      if (state.written.includes(tab.id)) result.first = false;
      if (state.write.includes(tab.id)) result.cards.push(node.id);
      else if (state.redo.includes(tab.id) && this.host.owes(node.path, tab)) {
        result.cards.push(node.id);
        result.owed = true;
      }
    }
    return result;
  }
  /** Reads the notes that changed since the last look, of every tree that has tabs; true when a tab needs something else of one. */
  private async lookForOutdated(): Promise<boolean> {
    const map = this.map;
    if (!map?.plainTabs) return false;
    const vault = this.host.vault();
    const roots = this.rootsOf(map.nodes);
    let differs = false;
    for (const node of map.nodes) {
      const tabs = this.tabsOf(roots.get(node.id) ?? "").map(tab => tab.id);
      if (!tabs.length) continue;
      const file = vault.getAbstractFileByPath(node.path);
      const stat = file instanceof TFile ? file.stat : undefined;
      const stamp = stat ? `${stat.mtime}:${stat.size}:${tabs.join()}` : "";
      const old = this.stale.get(node.id);
      if (stamp && old?.stamp === stamp) continue;
      const state = await this.host.cardState(node.path, tabs);
      differs ||= JSON.stringify(state) !== JSON.stringify(old?.state);
      this.stale.set(node.id, { stamp, state });
    }
    return differs;
  }
  /** Reads the shown tabs' notes again ahead of a paint the caller makes, which then draws what they say. */
  async reread(): Promise<void> {
    for (const [root, tab] of this.active) await this.load(root, tab);
    this.unpainted = false;
    this.placedFor = "";
  }
  /** After a paint: reads what changed in the notes and places the cards for the tab's texts; paints again when either changed. */
  async afterPaint(): Promise<void> {
    if (this.host.closed()) return;
    const token = ++this.token;
    // A number on a bookmark is drawn by the bookmarks alone, also when a newer paint overtakes this one.
    if (await this.lookForOutdated()) this.host.recount();
    for (const [root, tab] of this.active) await this.load(root, tab);
    if (token !== this.token || this.host.closed()) return;
    if (this.unpainted) {
      this.unpainted = false;
      this.placedFor = "";
      this.host.render();
      this.keepPlace();
      return;
    }
    if (this.place()) {
      this.host.render();
      return this.keepPlace();
    }
    this.keepPlace();
    this.kept = null;
    this.watch();
  }

  /** Remembers where the cards of a tree stand on screen: the one being read is the one nearest the middle. */
  private holdPlace(rootId: string): void {
    const view = this.map?.viewport,
      canvas = this.host.mapCanvas().viewportEl;
    this.kept = null;
    if (!view || !canvas) return;
    const cards = this.host.mapCanvas().cardEls;
    const spots = [...this.rootsOf(this.map?.nodes ?? [])].flatMap(([id, root]) => {
      const card = root === rootId ? cards.get(id) : undefined;
      if (!card) return [];
      const x = view.x + card.offsetLeft * view.zoom,
        y = view.y + card.offsetTop * view.zoom;
      const far = Math.hypot(
        Math.max(0, x - canvas.clientWidth / 2, canvas.clientWidth / 2 - x - card.offsetWidth * view.zoom),
        Math.max(0, y - canvas.clientHeight / 2, canvas.clientHeight / 2 - y - card.offsetHeight * view.zoom)
      );
      return [{ id, x, y, far }];
    });
    if (spots.length) this.kept = spots.sort((a, b) => a.far - b.far);
  }
  /** After a repaint: pans so that card (or the nearest one still drawn) is where it was. */
  private keepPlace(): void {
    const view = this.map?.viewport;
    const cards = this.host.mapCanvas().cardEls;
    const spot = this.kept?.find(item => cards.get(item.id));
    if (!view || !spot) return;
    const card = cards.get(spot.id)!;
    const dx = spot.x - (view.x + card.offsetLeft * view.zoom),
      dy = spot.y - (view.y + card.offsetTop * view.zoom);
    if (dx || dy) this.host.moveView(dx, dy);
  }
  /** Watches the cards drawn now; those a repaint replaced are let go. */
  private watch(): void {
    if (!this.sizes) return;
    const cards = this.host.mapCanvas().cardEls;
    const drawn = new Set<Element>([...this.held.keys()].flatMap(id => cards.get(id) ?? []));
    for (const card of this.watched) {
      if (drawn.has(card)) continue;
      this.sizes.unobserve(card);
      this.watched.delete(card);
    }
    for (const card of drawn) {
      if (this.watched.has(card)) continue;
      this.watched.add(card);
      this.sizes.observe(card);
    }
  }

  /**
   * Works out on a copy of the map where the cards stand when the tab's longer texts are drawn: only what a taller card
   * covers is pushed, as when a card grows. True when the places changed (a paint is needed).
   */
  /** A folded card is drawn with another height than an open one. */
  private heightKey(id: string): string {
    return (this.folds.get(id) ?? !!this.map?.nodes.find(node => node.id === id)?.collapsed) ? `${id} folded` : id;
  }
  private place(heightOf = (id: string): number => this.host.mapCanvas().cardEls.get(id)?.offsetHeight ?? 0): boolean {
    const map = this.map;
    if (!map || !this.held.size) return false;
    const drawn = new Map([...this.held.keys()].map(id => [id, heightOf(id)]));
    for (const [id, height] of drawn) if (height) this.heights.set(this.heightKey(id), height);
    const heights = [...drawn.values()].join(",");
    const opened = this.host.opened();
    const key = `${mapSignature(map)}|${[...opened].join(",")}|${[...this.active].join(",")}|${[...this.folds].join(",")}|${heights}`;
    if (key === this.placedFor) return false;
    this.placedFor = key;
    if (![...drawn.values()].some(value => value > 0)) return false;
    const grew = new Set(this.held.keys());
    const layout = this.host.mapLayout();
    let positions: Map<string, { x: number; y: number }>;
    layout.viewHeights = drawn;
    try {
      ({ positions } = computeTidy(map, copy => {
        for (const node of copy.nodes) {
          if (grew.has(node.id)) delete node.height;
          const fold = this.folds.get(node.id);
          if (fold !== undefined) node.collapsed = fold;
          if (opened.has(node.id)) node.collapsed = false;
        }
        if (!this.tidied) layout.tidyAfterResize(copy, grew);
        else if (copy.nodes.every(node => grew.has(node.id))) layout.arrangeAll(copy);
        else this.arrangeTabTrees(copy);
      }));
    } finally {
      layout.viewHeights = null;
    }
    const same =
      positions.size === this.positions.size &&
      [...positions].every(([id, at]) => {
        const was = this.positions.get(id);
        // The same layout worked out twice differs by rounding in the far decimals: not a move.
        return !!was && Math.abs(was.x - at.x) < 0.5 && Math.abs(was.y - at.y) < 0.5;
      });
    this.positions = positions;
    return !same;
  }

  /**
   * 自動整理 while a tab shows: the cards of the tab are arranged again on screen, with Undo; Map.md is not written.
   * False when no tab shows (the map is tidied as usual).
   */
  tidy(): boolean {
    if (!this.any()) return false;
    const map = this.map;
    if (!map) return true;
    const spots = (): string[] =>
      map.nodes
        .filter(node => this.held.has(node.id))
        .map(node => {
          const at = this.positions.get(node.id) ?? node;
          return `${at.x},${at.y}`;
        });
    const was = this.tidied;
    const before = spots();
    this.tidied = true;
    this.placedFor = "";
    this.place();
    const moved = spots().filter((at, i) => at !== before[i]).length;
    if (!moved) {
      new Notice(t("ui.tidy_nothing_to_move"));
      return true;
    }
    this.host.render();
    this.offerUndo(t("ui.tidy_done", moved), async () => {
      this.tidied = was;
      this.placedFor = "";
      if (this.place()) this.host.render();
    });
    return true;
  }

  /**
   * Tidying a map that also has a tree on its original: only the trees on a tab are arranged, around their roots, and one that
   * then covers another tree is moved down past it (the other trees keep their places).
   */
  private arrangeTabTrees(copy: MapDocument): void {
    const layout = this.host.mapLayout();
    const shown = visibleNodes(copy.nodes);
    for (const root of this.active.keys()) {
      // A collapsed card is one card: what it hides keeps no room.
      layout.arrangeBranch(copy, root, visibleDescendants(copy.nodes, root));
      const mine = shown.filter(node => this.held.get(node.id) === root);
      const others = shown.filter(node => this.held.get(node.id) !== root);
      for (let guard = 0; guard <= others.length; guard++) {
        let down = 0;
        for (const card of mine.map(node => layout.topicBox(node, undefined, copy)))
          for (const other of others.map(node => layout.topicBox(node, undefined, copy)))
            if (
              card.x < other.x + other.w &&
              other.x < card.x + card.w &&
              card.y < other.y + other.h &&
              other.y < card.y + card.h
            )
              down = Math.max(down, other.y + other.h - card.y);
        if (!down) break;
        for (const node of copy.nodes) if (this.held.get(node.id) === root) node.y += Math.ceil(down) + 24;
      }
    }
  }

  private keepOriginalHeights(rootId: string): void {
    const cards = this.host.mapCanvas().cardEls;
    for (const [id, root] of this.rootsOf(this.map?.nodes ?? [])) {
      if (root !== rootId) continue;
      const height = cards.get(id)?.offsetHeight;
      if (height) this.originals.set(id, height);
      else this.originals.delete(id);
    }
  }

  /** Shows a tab of a tree, or the tree itself (`tabId` null). */
  async select(rootId: string, tabId: string | null): Promise<void> {
    if (this.host.closed()) return;
    if (this.map) this.followMap(this.map.id);
    if (tabId === null) {
      if (!this.active.has(rootId)) return;
      this.holdPlace(rootId);
      this.active.delete(rootId);
      for (const [id, root] of this.rootsOf(this.map?.nodes ?? [])) if (root === rootId) this.folds.delete(id);
      this.positions.clear();
      this.heights.clear();
      this.placedFor = "";
      this.tidied = false;
      this.host.render();
      this.keepPlace();
      // Another tree on a tab is placed again; this one's cards stand where they are stored.
      this.kept = null;
      this.host.shown(this.cardsOf(rootId));
      return;
    }
    if (this.active.get(rootId) === tabId || !this.tabsOf(rootId).some(tab => tab.id === tabId)) return;
    await this.load(rootId, tabId);
    if (this.host.closed()) return;
    if (!this.active.has(rootId)) this.keepOriginalHeights(rootId);
    this.holdPlace(rootId);
    this.active.set(rootId, tabId);
    this.positions.clear();
    this.heights.clear();
    this.placedFor = "";
    this.tidied = false;
    // This paint draws what was just read.
    this.unpainted = false;
    this.host.render();
    this.keepPlace();
    this.host.shown(this.cardsOf(rootId));
  }
  /** Runs `work` while every tree is drawn as its original (an export takes the picture of the map), then shows the tabs again. */
  async onOriginal<T>(work: () => Promise<T>): Promise<T> {
    if (!this.any()) return work();
    const { mapId, tidied } = this;
    const active = new Map(this.active);
    const held = [this.positions, this.folds, this.originals].map(map => new Map<string, unknown>(map));
    this.active.clear();
    this.host.render();
    try {
      return await work();
    } finally {
      // Another map, or a tab chosen meanwhile, is what the user wants to see.
      if (!this.host.closed() && this.mapId === mapId && this.map?.id === mapId && !this.active.size) {
        this.active = active;
        [this.positions, this.folds, this.originals] = held as [
          typeof this.positions,
          typeof this.folds,
          typeof this.originals
        ];
        this.tidied = tidied;
        this.placedFor = "";
        this.host.render();
      }
    }
  }

  private async saveTabs(rootId: string, tabs: PlainTab[]): Promise<void> {
    await this.host.mapWrite().mapChange(map => {
      map.plainTabs = withPlainTabs(map.plainTabs, rootId, tabs);
    }, false);
  }
  /**
   * Saves the tabs as a step of the map's history, named `label`. Through the write queue: Map.md written outside it is an
   * outside edit, which clears every undo and redo step of the map.
   */
  private saveTabsStep(rootId: string, tabs: () => PlainTab[] | null, label: string): Promise<void> {
    return this.host.mutate(async () => {
      const next = tabs();
      if (!next) return;
      const { history } = this.host.session();
      const top = history.undoEntry;
      await this.saveTabs(rootId, next);
      const own = history.undoEntry;
      if (own && own !== top) own.label = label;
    });
  }

  /** A new tab (at most {@link PLAIN_TABS_MAX} per tree), shown at once: its cards are empty until the user presses 全部改寫. */
  async addTab(rootId: string, draft: PlainTabDraft): Promise<void> {
    if (this.tabsOf(rootId).length >= PLAIN_TABS_MAX) return void new Notice(t("ui.plain_tab_limit"));
    let id: string | undefined;
    await this.saveTabsStep(
      rootId,
      () => {
        const tabs = this.tabsOf(rootId);
        if (tabs.length >= PLAIN_TABS_MAX) return null;
        const tab: PlainTab = { id: newPlainTabId(tabs.map(item => item.id)), ...draft };
        id = tab.id;
        return [...tabs, tab];
      },
      t("ui.plain_menu_add")
    );
    if (id) await this.select(rootId, id);
  }

  /** Saves a tab's name and tone; what is written stays as it is. */
  async editTab(rootId: string, tabId: string, draft: PlainTabDraft): Promise<void> {
    const before = this.tabsOf(rootId).find(item => item.id === tabId);
    if (!before) return;
    await this.saveTabsStep(
      rootId,
      () => {
        const tabs = this.tabsOf(rootId);
        return tabs.some(item => item.id === tabId)
          ? tabs.map(item => (item.id === tabId ? { id: tabId, ...draft } : item))
          : null;
      },
      t("ui.plain_menu_settings")
    );
    this.host.render();
    this.offerUndo(t("ui.plain_tab_saved_0", draft.name), async () => {
      const now = this.tabsOf(rootId);
      if (!now.some(item => item.id === tabId)) return;
      await this.saveTabs(
        rootId,
        now.map(item => (item.id === tabId ? before : item))
      );
      this.host.render();
    });
  }

  /**
   * Deletes a tab with everything it has in the notes (each backed up first; one that cannot be leaves the tab as it was), as one
   * undo step. The Undo of the notice brings back the tab and its texts, the user's own ones too.
   */
  deleteTab(rootId: string, tabId: string): Promise<void> {
    return this.host.mutate(() => this.takeTabOut(rootId, tabId));
  }
  private async takeTabOut(rootId: string, tabId: string): Promise<void> {
    const tabs = this.tabsOf(rootId);
    const at = tabs.findIndex(item => item.id === tabId);
    if (at < 0) return;
    const gone = tabs[at];
    const shown = this.active.get(rootId) === tabId;
    if (shown) this.holdPlace(rootId);
    const inTree = this.cardsOf(rootId);
    const cards = (): MapNode[] => (this.map?.nodes ?? []).filter(node => inTree.has(node.id));
    const { path: opened, history } = this.host.session();
    const file = this.host.vault().getAbstractFileByPath(opened);
    const write = this.host.mapWrite();
    const others = (list: PlainTab[]): PlainTab[] => list.filter(item => item.id !== tabId);
    // Every later change goes to the map it was deleted in: another one may be open by then, or this one renamed.
    const path = (): string => file?.path ?? opened;
    const change = (to: (list: PlainTab[]) => PlainTab[], scope?: Repository): Promise<void> =>
      write.changeStored(
        path(),
        map => {
          map.plainTabs = withPlainTabs(map.plainTabs, rootId, to(readPlainTabs(map.plainTabs, rootId)));
        },
        scope
      );
    const putTab = (scope?: Repository): Promise<void> =>
      change(list => {
        if (list.some(item => item.id === tabId)) return list;
        if (list.length >= PLAIN_TABS_MAX) throw new Error(t("ui.plain_tab_limit"));
        return [...list.slice(0, at), gone, ...list.slice(at)];
      }, scope);
    const notDeleted = (left: string[]): string =>
      left.length ? this.leftOut(left) : t("ui.plain_tab_not_deleted_0", gone.name);

    // First the tab, so that a run that still writes it leaves the notes alone.
    const top = history.undoEntry;
    await this.saveTabs(rootId, others(tabs));
    const own = history.undoEntry;
    if (own && own !== top) history.remove(own);
    let taken = await this.host.removeTexts(cards(), tabId);
    if (!taken.restore) {
      await putTab();
      if (shown) await this.select(rootId, tabId);
      this.host.render();
      return void new Notice(notDeleted(taken.left));
    }
    const erase = async (scope?: Repository): Promise<void> => {
      await change(others, scope);
      const again = await this.host.removeTexts(cards(), tabId);
      if (!again.restore) {
        await putTab(scope);
        throw new Error(notDeleted(again.left));
      }
      taken = again;
    };
    const bring = async (scope?: Repository): Promise<string[]> => {
      await putTab(scope);
      return (await taken.restore?.()) ?? [];
    };
    const step = {
      label: t("ui.plain_menu_delete"),
      skipped: [] as string[],
      undo: async (scope?: Repository) => void (step.skipped = await bring(scope)),
      redo: async (scope?: Repository) => {
        step.skipped = [];
        await erase(scope);
      }
    };
    history.pushSolo(step);
    this.host.render();
    if (shown) {
      this.keepPlace();
      this.kept = null;
    }
    this.offerUndo(t("ui.plain_tab_deleted_0", gone.name), async () => {
      const here = this.host.session().path === path();
      if (here && this.tabsOf(rootId).some(item => item.id === tabId)) return;
      const left = await bring();
      if (left.length) new Notice(this.leftOut(left));
      if (!here) return;
      const back = {
        label: t("ui.undo"),
        skipped: [] as string[],
        undo: step.redo,
        redo: async (scope?: Repository) => void (back.skipped = await bring(scope))
      };
      history.pushSolo(back);
      if (shown) await this.select(rootId, tabId);
      this.host.render();
    });
  }
  private leftOut(names: readonly string[]): string {
    return t("ui.plain_tab_texts_left_0", names.join(t("ui.list_separator")));
  }

  /**
   * A notice with an Undo button that stays for a while. The map's undo history is cleared by any outside change to Map.md, so the
   * way back for what a tab changes (deletion, new settings, tidying its picture) does not depend on it.
   */
  private offerUndo(message: string, undo: () => Promise<void>): void {
    const notice = new Notice(message, PLAIN_UNDO_MS);
    const button = (notice as { messageEl?: HTMLElement }).messageEl?.createEl("button", {
      cls: "vam-plain-notice-undo",
      text: t("ui.undo"),
      attr: { type: "button" }
    });
    button?.addEventListener("click", () => {
      button.disabled = true;
      void this.host
        .mutate(undo)
        .catch(() => {})
        .finally(() => notice.hide?.());
    });
  }
}
