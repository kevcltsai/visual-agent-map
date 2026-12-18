import { Notice, TFile, type Vault } from "obsidian";
import { t } from "../../i18n";
import type { MapNode } from "../../map-model";
import { isPlaceholder } from "../../repository";
import { plainSourceHash, plainTextHash, readPlain, type PlainStored } from "../../core/plain-language/note-store";
import {
  PLAIN_TABS_MAX,
  defaultPlainTab,
  hasPlainTabs,
  newPlainTabId,
  readPlainTabs,
  withPlainTabs,
  type PlainTab
} from "../../core/plain-language/tabs";
import { computeTidy, mapSignature } from "./layout-preview";
import type { MapCanvas } from "./map-canvas";
import type { CardActionHost } from "./card-actions";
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
  /** 白話版 of one tab of a tree (every card again when `redo`), with its confirmation of the use. */
  startRun(
    rootId: string,
    tabId: string,
    redo: boolean,
    draft?: PlainTabDraft,
    cards?: readonly string[]
  ): Promise<void>;
  /** The original summary and preview of a card's note as they are now; `usable` is false for a note locked against the AI. Null: unreadable. */
  originalOf(path: string): Promise<{ summary: string; preview: string; usable: boolean } | null>;
  /** Opens the enlarged view of one card's 白話 Detail in a tab (it may write it, for this card only). */
  openDetail(rootId: string, tab: { id: string; name: string }, cardId: string): void;
  /** Opens the dialog that edits this card's plain summary and preview in a tab. */
  editText(rootId: string, tab: { id: string; name: string }, cardId: string): void;
  /** Shows a card on screen: unfolds the cards above it (this view only) and moves the camera to it. */
  focus(node: MapNode): void;
  /** Why the last run left this card without a plain version (after its one retry), if it did. */
  failureOf(id: string): string | undefined;
  render(): void;
  closed(): boolean;
}

/** What the tab dialog gives back for a tab. */
export interface PlainTabDraft {
  name: string;
  instruction: string;
  preview: boolean;
  options: Record<string, string>;
}

/** What a card's plain version is: written for today's original, written for an earlier one, the user's own, or missing. */
export type PlainState = "fresh" | "older" | "edited" | "none";

interface Cached {
  tab: string;
  state: PlainState;
  /** Why a card without a plain version has none: the key of the sentence the card shows (nothing to write, locked, or the last failure). */
  why?: string;
  /** What the file looked like when it was read (modification time and size); "" when the file cannot say. */
  stamp: string;
  plain?: PlainStored;
}

/**
 * The tab a knowledge tree shows, in memory only: "the tree" (the original) or one of its 白話 tabs. Showing a tab changes only
 * the picture: cards show that tab's summary and preview, the tree is laid out again on a copy of the map for the longer texts
 * (positions and sizes of the map are never written), and nothing is held after the view closes.
 */
export class PlainView {
  private active = new Map<string, string>();
  /** Card id → root id, of every card of a tree that shows a tab. */
  private held = new Map<string, string>();
  private cache = new Map<string, Cached>();
  private positions = new Map<string, { x: number; y: number }>();
  private placedFor = "";
  /** Cards folded or unfolded while a tab shows: this view only, Map.md is not written (node id → folded). */
  private folds = new Map<string, boolean>();
  private mapId = "";
  private token = 0;
  constructor(private readonly host: PlainViewHost) {}
  /** What the card actions of a card of a shown tab run (card-actions.ts): its content, its text, writing it, and when each applies. */
  readonly cardActions: Pick<CardActionHost, "plainDetail" | "plainEdit" | "plainMake" | "plainHeld" | "plainMissing"> =
    {
      plainDetail: card => this.openDetail(card.id),
      plainEdit: card => this.editText(card.id),
      plainMake: card => void this.regenerate(card.id),
      plainHeld: id => this.holds(id),
      plainMissing: id => this.stateOf(id) === "none" && !["empty", "locked"].includes(this.whyOf(id) ?? "")
    };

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
  activeTab(rootId: string): string | undefined {
    return this.active.get(rootId);
  }

  /** The tabs of a tree: its stored ones, or the default tab until the tree has stored tabs of its own. */
  tabsOf(rootId: string): PlainTab[] {
    const map = this.map;
    if (!map) return [];
    if (hasPlainTabs(map.plainTabs, rootId)) return readPlainTabs(map.plainTabs, rootId);
    return [defaultPlainTab(t("ui.plain_default_tab_name"), t("ui.plain_default_instruction"))];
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

  /** A tab belongs to the map it was chosen on: another map starts with none. */
  private followMap(id: string): void {
    if (id === this.mapId) return;
    this.mapId = id;
    this.active.clear();
    this.cache.clear();
    this.folds.clear();
  }

  /** The cards to draw: those of a tree that shows a tab are free in height and stand where the tab's layout puts them. */
  display(nodes: MapNode[]): MapNode[] {
    const map = this.map;
    if (!map) return nodes;
    this.followMap(map.id);
    // A tab that is gone (deleted, or taken back by an undo) is no longer shown.
    for (const [root, tab] of [...this.active])
      if (!this.tabsOf(root).some(item => item.id === tab)) this.active.delete(root);
    this.held.clear();
    if (!this.active.size) {
      this.folds.clear();
      this.positions.clear();
      this.placedFor = "";
      return nodes;
    }
    for (const [id, root] of this.rootsOf(map.nodes)) if (this.active.has(root)) this.held.set(id, root);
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
    this.host.render();
    return true;
  }
  private entry(id: string): Cached | undefined {
    const root = this.held.get(id);
    const tab = root ? this.active.get(root) : undefined;
    const cached = this.cache.get(id);
    return cached && cached.tab === tab ? cached : undefined;
  }
  /** The summary this card shows in its tab; undefined when the card has no plain version (it shows the original). */
  summaryOf(id: string): string | undefined {
    return this.entry(id)?.plain?.summary;
  }
  /** The preview of this card in its tab; undefined when it has none (the original preview is shown, marked). */
  previewOf(id: string): string | undefined {
    return this.entry(id)?.plain?.preview || undefined;
  }
  /** The note as the hover preview shows it in a tab: the plain summary and preview; a card without a plain preview shows the original, marked. */
  previewNote<T extends { summary: string; preview: string }>(id: string, note: T): T {
    if (!this.held.has(id)) return note;
    const plain = this.entry(id)?.plain;
    if (!plain) return { ...note, preview: `*${t("ui.plain_mark_original")}*\n\n${note.preview}` };
    return {
      ...note,
      summary: plain.summary,
      preview: plain.preview || `*${t("ui.plain_mark_original")}*\n\n${note.preview}`
    };
  }
  /** Reads the plain version of every card of a tree for a tab. True when something differs from what was held. */
  private async load(rootId: string, tab: string): Promise<boolean> {
    const map = this.map;
    if (!map) return false;
    const vault = this.host.vault();
    const roots = this.rootsOf(map.nodes);
    let changed = false;
    for (const node of map.nodes) {
      if (roots.get(node.id) !== rootId) continue;
      const file = vault.getAbstractFileByPath(node.path);
      const old = this.cache.get(node.id);
      if (!(file instanceof TFile)) {
        if (old?.plain) changed = true;
        this.cache.set(node.id, { tab, stamp: "", state: "none" });
        continue;
      }
      const stamp = file.stat ? `${file.stat.mtime}:${file.stat.size}` : "";
      if (old && old.tab === tab && stamp && old.stamp === stamp) continue;
      const plain = readPlain(await vault.read(file), tab);
      const state = await this.stateFor(node.path, plain);
      const why = plain ? undefined : await this.whyNone(node.id, node.path);
      if (
        !old ||
        old.tab !== tab ||
        old.state !== state ||
        old.why !== why ||
        old.plain?.summary !== plain?.summary ||
        old.plain?.preview !== plain?.preview
      )
        changed = true;
      this.cache.set(node.id, { tab, stamp, state, ...(why ? { why } : {}), ...(plain ? { plain } : {}) });
    }
    return changed;
  }
  private async whyNone(id: string, path: string): Promise<string | undefined> {
    const original = await this.host.originalOf(path);
    if (original && !original.usable) return "locked";
    if (original && (!original.summary.trim() || isPlaceholder(original.summary))) return "empty";
    return this.host.failureOf(id);
  }
  /** Why this card of a tab has no plain version: "empty" (nothing to rewrite), "locked", or the failure of the last run; undefined when it just has not been written. */
  whyOf(id: string): string | undefined {
    return this.held.has(id) ? this.entry(id)?.why : undefined;
  }
  /** Q5: the user's own text is theirs (its hash is no longer the one written); otherwise it is older when the original changed since. */
  private async stateFor(path: string, plain: PlainStored | undefined): Promise<PlainState> {
    if (!plain) return "none";
    if (plain.hash && plain.hash !== plainTextHash(plain)) return "edited";
    const original = await this.host.originalOf(path);
    if (!original || !plain.source) return "fresh";
    return plain.source === plainSourceHash(original.summary, original.preview) ? "fresh" : "older";
  }
  /** How this card's plain version stands in the tab it shows; undefined when its tree shows no tab. */
  stateOf(id: string): PlainState | undefined {
    return this.held.has(id) ? (this.entry(id)?.state ?? "none") : undefined;
  }
  /** Writes (or writes again) the plain version of this one card after its confirmation; the old one is backed up and the run is one undo step. */
  async regenerate(id: string): Promise<void> {
    const root = this.held.get(id);
    const tab = root ? this.active.get(root) : undefined;
    if (!root || !tab || this.host.closed()) return;
    await this.host.startRun(root, tab, false, undefined, [id]);
    if (this.host.closed()) return;
    this.cache.delete(id);
    this.placedFor = "";
    this.host.render();
  }
  /** Opens the dialog that edits this card's plain summary and preview in the tab its tree shows. */
  editText(id: string): void {
    const root = this.held.get(id);
    const tabId = root ? this.active.get(root) : undefined;
    const tab = root && tabId ? this.tabsOf(root).find(item => item.id === tabId) : undefined;
    if (root && tab && !this.host.closed()) this.host.editText(root, tab, id);
  }
  /** The card's plain version was written outside a run: read it again and show it. */
  changed(id: string): void {
    this.cache.delete(id);
    this.placedFor = "";
    if (!this.host.closed()) this.host.render();
  }
  /** Opens the 白話 Detail of this card in the tab its tree shows. */
  openDetail(id: string): void {
    const root = this.held.get(id);
    const tabId = root ? this.active.get(root) : undefined;
    const tab = root && tabId ? this.tabsOf(root).find(item => item.id === tabId) : undefined;
    if (root && tab && !this.host.closed()) this.host.openDetail(root, tab, id);
  }
  /** The cards of this tree whose original changed after the shown tab's plain version was written (the tab says how many; the user decides). */
  differing(rootId: string): Array<{ id: string; title: string }> {
    const tab = this.active.get(rootId);
    if (!tab) return [];
    const roots = this.map ? this.rootsOf(this.map.nodes) : new Map<string, string>();
    const result: Array<{ id: string; title: string }> = [];
    for (const [id, cached] of this.cache)
      if (roots.get(id) === rootId && cached.tab === tab && cached.state === "older")
        result.push({ id, title: this.host.session().notes.get(id)?.title ?? id });
    return result;
  }
  private differKey = "";
  /** The cards of this tree the shown tab has no version for (the card says why, or offers to make it). */
  missing(rootId: string): Array<{ id: string; title: string }> {
    const tab = this.active.get(rootId);
    if (!tab) return [];
    const roots = this.map ? this.rootsOf(this.map.nodes) : new Map<string, string>();
    const result: Array<{ id: string; title: string }> = [];
    for (const [id, cached] of this.cache)
      if (roots.get(id) === rootId && cached.tab === tab && cached.state === "none")
        result.push({ id, title: this.host.session().notes.get(id)?.title ?? id });
    return result;
  }
  /** Unfolds the cards above this one (this view only) and brings it on screen, so its reason and its retry button can be seen. */
  reveal(id: string): void {
    const nodes = this.map?.nodes ?? [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    const target = byId.get(id);
    if (!target || !this.held.has(id)) return;
    for (
      let up = byId.get(target.parentId ?? ""), guard = 0;
      up && guard < 10000;
      up = byId.get(up.parentId ?? ""), guard++
    )
      if (this.folds.get(up.id) ?? up.collapsed) this.folds.set(up.id, false);
    this.placedFor = "";
    this.host.render();
    window.setTimeout(() => {
      const node = this.map?.nodes.find(item => item.id === id);
      if (node && !this.host.closed()) this.host.focus(this.display([node])[0] ?? node);
    }, 300);
  }
  /** Writes the plain version again for the cards that are old or have none (the ones the user edited stay). */
  async update(rootId: string, tabId: string, cards?: readonly string[]): Promise<void> {
    if (this.host.closed()) return;
    await this.host.startRun(rootId, tabId, false, undefined, cards);
    if (this.host.closed()) return;
    this.cache.clear();
    this.placedFor = "";
    this.host.render();
  }
  private hasText(rootId: string): boolean {
    const roots = this.map ? this.rootsOf(this.map.nodes) : new Map<string, string>();
    for (const [id, cached] of this.cache) if (roots.get(id) === rootId && cached.plain) return true;
    return false;
  }

  /** After a paint: reads what changed in the notes and places the cards for the tab's texts; paints again when either changed. */
  async afterPaint(): Promise<void> {
    if (!this.any() || this.host.closed()) return;
    const token = ++this.token;
    let changed = false;
    for (const [root, tab] of this.active) changed = (await this.load(root, tab)) || changed;
    if (token !== this.token || this.host.closed()) return;
    const differ = [...this.active.keys()]
      .map(root => `${this.differing(root).length}/${this.missing(root).length}`)
      .join(",");
    const differs = differ !== this.differKey;
    this.differKey = differ;
    if (changed) {
      this.placedFor = "";
      this.host.render();
      return;
    }
    if (this.place() || differs) this.host.render();
  }

  /**
   * Works out on a copy of the map where the cards stand when the tab's longer texts are drawn: only what a taller card
   * covers is pushed, as when a card grows. True when the places changed (a paint is needed).
   */
  private place(): boolean {
    const map = this.map;
    if (!map || !this.held.size || this.host.mapCanvas().zoomTier !== "normal") return false;
    const cards = this.host.mapCanvas().cardEls;
    const heights = [...this.held.keys()].map(id => cards.get(id)?.offsetHeight ?? 0).join(",");
    const key = `${mapSignature(map)}|${[...this.active].join(",")}|${[...this.folds].join(",")}|${heights}`;
    if (key === this.placedFor) return false;
    this.placedFor = key;
    if (!heights.split(",").some(value => Number(value) > 0)) return false;
    const grew = new Set(this.held.keys());
    const layout = this.host.mapLayout();
    const { positions } = computeTidy(map, copy => {
      for (const node of copy.nodes) {
        if (grew.has(node.id)) delete node.height;
        const fold = this.folds.get(node.id);
        if (fold !== undefined) node.collapsed = fold;
      }
      layout.tidyAfterResize(copy, grew);
    });
    const same =
      positions.size === this.positions.size &&
      [...positions].every(([id, at]) => this.positions.get(id)?.x === at.x && this.positions.get(id)?.y === at.y);
    this.positions = positions;
    return !same;
  }

  /** Shows a tab of a tree, or the tree itself (`tabId` null). A tab with no text yet is written first, after its confirmation (`discardEmpty`: a new tab that still has none is removed again). */
  async select(rootId: string, tabId: string | null, discardEmpty = false): Promise<void> {
    if (this.host.closed()) return;
    if (this.map) this.followMap(this.map.id);
    if (tabId === null) {
      if (!this.active.delete(rootId)) return;
      for (const [id, root] of this.rootsOf(this.map?.nodes ?? [])) if (root === rootId) this.folds.delete(id);
      this.positions.clear();
      this.placedFor = "";
      this.host.render();
      return;
    }
    if (this.active.get(rootId) === tabId || !this.tabsOf(rootId).some(tab => tab.id === tabId)) return;
    await this.load(rootId, tabId);
    if (!this.hasText(rootId)) {
      await this.host.startRun(rootId, tabId, false);
      if (this.host.closed()) return;
      this.cache.clear();
      await this.load(rootId, tabId);
      if (!this.hasText(rootId)) {
        // A tab just added and not confirmed (or that wrote nothing) is not left behind as an empty tab.
        if (discardEmpty) {
          await this.saveTabs(
            rootId,
            this.tabsOf(rootId).filter(item => item.id !== tabId)
          );
          return void this.host.render();
        }
        return void new Notice(t("ui.plain_tab_no_text"));
      }
    }
    this.active.set(rootId, tabId);
    this.positions.clear();
    this.placedFor = "";
    this.host.render();
  }

  private async saveTabs(rootId: string, tabs: PlainTab[]): Promise<void> {
    await this.host.mapWrite().mapChange(map => {
      map.plainTabs = withPlainTabs(map.plainTabs, rootId, tabs, true);
    }, false);
  }

  /** A new tab (at most {@link PLAIN_TABS_MAX} per tree), shown once its texts are written. */
  async addTab(rootId: string, draft: PlainTabDraft): Promise<void> {
    const tabs = this.tabsOf(rootId);
    if (tabs.length >= PLAIN_TABS_MAX) return void new Notice(t("ui.plain_tab_limit"));
    const tab: PlainTab = { id: newPlainTabId(tabs.map(item => item.id)), ...draft };
    await this.saveTabs(rootId, [...tabs, tab]);
    await this.select(rootId, tab.id, true);
  }

  /** Saves a tab's name and settings; `rewrite` writes every card again (the old versions are backed up by that run). */
  async editTab(rootId: string, tabId: string, draft: PlainTabDraft, rewrite: boolean): Promise<void> {
    const tabs = this.tabsOf(rootId);
    if (!tabs.some(item => item.id === tabId)) return;
    const before = tabs.find(item => item.id === tabId)!;
    // Saving and writing again is one action: the settings are saved with the run, after its confirmation.
    if (rewrite) {
      await this.host.startRun(rootId, tabId, true, draft);
      if (this.host.closed()) return;
      this.cache.clear();
      return void this.host.render();
    }
    await this.saveTabs(
      rootId,
      tabs.map(item => (item.id === tabId ? { id: tabId, ...draft } : item))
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

  async deleteTab(rootId: string, tabId: string): Promise<void> {
    const tabs = this.tabsOf(rootId);
    const at = tabs.findIndex(item => item.id === tabId);
    if (at < 0) return;
    const gone = tabs[at];
    await this.saveTabs(
      rootId,
      tabs.filter(item => item.id !== tabId)
    );
    this.offerUndo(t("ui.plain_tab_deleted_0", gone.name), async () => {
      const now = this.tabsOf(rootId);
      if (now.some(item => item.id === gone.id) || now.length >= PLAIN_TABS_MAX) return;
      await this.saveTabs(rootId, [...now.slice(0, at), gone, ...now.slice(at)]);
      this.host.render();
    });
  }

  /**
   * A notice with an Undo button that stays for a while. The map's undo history is cleared by any outside change to Map.md, so the
   * way back for a tab's deletion or new settings does not depend on it.
   */
  private offerUndo(message: string, undo: () => Promise<void>): void {
    offerPlainUndo(message, undo);
  }
}

/** A notice with an Undo button that stays for a while (see {@link PlainView.offerUndo}); the plain Detail run uses it too. */
export const offerPlainUndo = (message: string, undo: () => Promise<void>): void =>
  offerPlainAction(message, t("ui.undo"), undo);

/** A notice with one button that stays for a while. */
export function offerPlainAction(message: string, label: string, undo: () => Promise<void>): void {
  const notice = new Notice(message, PLAIN_UNDO_MS);
  const button = (notice as { messageEl?: HTMLElement }).messageEl?.createEl("button", {
    cls: "vam-plain-notice-undo",
    text: label,
    attr: { type: "button" }
  });
  button?.addEventListener("click", () => {
    button.disabled = true;
    void undo().finally(() => notice.hide?.());
  });
}
