import { CrossMapSearch } from "./cross-map-search";
import { renderCrossMapResults } from "./cross-map-results";
import type { CorpusCard } from "./cross-map-corpus";
import { buildMapSearchBar, searchMap, stepSearch, type MapSearchBar, type MapSearchResult } from "./map-search-bar";
import { collapsedAncestors } from "./map-search";
import type { PlainView } from "./plain-view";
import { t } from "../../i18n";
import { type MapDocument, type MapNode, supersededAimNodeIds } from "../../map-model";
import { layoutOf } from "../../map-layout";
import { type Note } from "../../repository";
import { mapSignature } from "./layout-preview";
import type { MapSession } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";
import { isEditableTarget } from "./editable-target";

/** What the search needs from the map view. */
export interface MapSearchHost {
  contentEl(): HTMLElement;
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  closed(): boolean;
  blocked(): boolean;
  cardEls(): Map<string, HTMLElement>;
  /** The tabs the trees show: their texts and folds are what is searched. */
  plain(): PlainView;
  announcer(): HTMLElement | null;
  enqueue(work: () => Promise<void>): void;
  focusNode(node: MapNode): void;
  /** 逐層看, a match in the text of the open card: shows the word where it stands. */
  showWord(id: string, word: string): void;
  /** The search is over and what it started from is gone: the keyboard goes to the card being read, or to the map. */
  focusMap(): void;
  /** 逐層看 opens this card itself: no folded branch has to be opened on the map for it. */
  opensItself(id: string): boolean;
  revealLayout(map: MapDocument, open: Set<string>): Map<string, { x: number; y: number }>;
  render(): void;
  mapWindowIsActive(): boolean;
  cross: Record<"locate" | "cite" | "toChat", (card: CorpusCard) => void>;
}

/** Map search (Mod+F) and the view-only opening of folded branches it shares with an outline reveal. */
export class MapSearchControl {
  constructor(private readonly host: MapSearchHost) {}
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get cardEls(): Map<string, HTMLElement> {
    return this.host.cardEls();
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get announcer(): HTMLElement | null {
    return this.host.announcer();
  }
  /** Map search (Mod+F): the query, the current match and where Esc returns focus. Null while the search box is closed. */
  mapSearch: {
    query: string;
    currentId: string | null;
    returnNodeId: string | null;
    returnEl: HTMLElement | null;
    cancelAnnouncement: (() => void) | null;
    /** The scope switch and the cross-map snapshot (P4.2); "This map" until the user presses "All maps". */
    cross?: CrossMapSearch;
  } | null = null;
  mapSearchBar: MapSearchBar | null = null;
  /** Mod+F: true leaves the key to Obsidian, false means the map search took it. */
  searchKey(event: KeyboardEvent): boolean {
    if (this.closed || event.isComposing || event.defaultPrevented || !this.map) return true;
    // No search box while presenting; the key is swallowed so Obsidian's own search does not open over the show either.
    if (this.host.blocked()) return false;
    const active = (this.contentEl.ownerDocument?.activeElement ?? null) as HTMLElement | null;
    if (!active) return true;
    // The search field itself: Mod+F selects its text instead of opening Obsidian's search.
    if (this.mapSearchBar && active === this.mapSearchBar.input) {
      this.focusMapSearch();
      return false;
    }
    if (!this.contentEl.contains(active)) return true;
    if (isEditableTarget(active) || active.closest?.(".vam-map-chat")) return true;
    this.openMapSearch(active);
    return false;
  }
  private focusMapSearch(): void {
    const input = this.mapSearchBar?.input;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
  }
  openMapSearch(origin: HTMLElement | null = null): void {
    if (this.closed || !this.map) return;
    if (this.mapSearch) {
      this.focusMapSearch();
      return;
    }
    const from = origin ?? ((this.contentEl.ownerDocument?.activeElement ?? null) as HTMLElement | null);
    const card = from ? [...this.cardEls.entries()].find(([, el]) => el === from || el.contains(from)) : undefined;
    this.mapSearch = {
      query: "",
      currentId: null,
      returnNodeId: card ? card[0] : null,
      returnEl: card ? null : from,
      cancelAnnouncement: null
    };
    this.mountMapSearch();
    this.applySearchMarks();
    this.focusMapSearch();
  }
  /** The scope switch of an open search, made when first needed (it reads nothing until "All maps" is pressed). */
  private crossOf(search: { cross?: CrossMapSearch }): CrossMapSearch {
    const made: CrossMapSearch = (search.cross ??= new CrossMapSearch(
      () => this.plugin.repo.knowledgeRefIO(),
      () => {
        if (!this.closed && this.mapSearch?.cross === made) this.applySearchMarks();
      }
    ));
    return made;
  }
  private mountMapSearch(): void {
    const search = this.mapSearch;
    const overlay = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!search || !overlay || this.closed || !this.map) return;
    const live = (): boolean => !this.closed && this.mapSearch === search && this.mapSearchBar === bar;
    const bar = buildMapSearchBar(overlay, {
      query: search.query,
      label: t("ui.map_search_label"),
      scope: {
        value: this.crossOf(search).scope,
        groupLabel: t("ui.map_search_scope_label"),
        mapLabel: t("ui.map_search_scope_map"),
        allLabel: t("ui.map_search_scope_all")
      },
      onScope: scope => {
        if (!live()) return;
        search.currentId = null;
        this.crossOf(search).setScope(scope);
        this.mapSearchBar?.setScope(scope);
        this.applySearchMarks();
      },
      closeLabel: t("ui.map_search_close"),
      countText: this.mapSearchCountText(),
      onInput: value => {
        if (!live()) return;
        search.query = value;
        search.currentId = null;
        this.applySearchMarks();
        this.announceSearchLater(search);
      },
      onStep: delta => {
        if (!live()) return;
        const query = search.query;
        this.host.enqueue(async () => {
          if (!this.closed && this.mapSearch === search && search.query === query) await this.stepMapSearch(delta);
        });
      },
      onClose: () => {
        if (live()) this.closeMapSearch(true);
      }
    });
    this.mapSearchBar = bar;
    this.contentEl.toggleClass?.("has-map-search", true);
  }
  /** Call before a repaint: the returned function (call it after) rebuilds the box and gives the field its focus, query and caret back. */
  holdMapSearch(): () => void {
    const bar = this.mapSearchBar;
    this.mapSearchBar = null;
    const search = this.mapSearch;
    if (!search) return () => (this.searchOpen || this.searchBadges.length ? this.applySearchMarks() : undefined);
    if (!this.map || this.closed) {
      this.closeMapSearch(false);
      return () => {};
    }
    const focused = !!bar && this.contentEl?.ownerDocument?.activeElement === bar.input;
    const start = focused ? bar.input.selectionStart : null,
      end = focused ? bar.input.selectionEnd : null;
    return () => {
      if (this.closed || this.mapSearch !== search || !this.map || this.mapSearchBar) return;
      this.mountMapSearch();
      this.applySearchMarks();
      // mountMapSearch() sets the bar; the guard above narrowed the field to null, so read it fresh.
      const input = (this.mapSearchBar as MapSearchBar | null)?.input;
      if (!focused || !input || !this.host.mapWindowIsActive()) return;
      input.focus({ preventScroll: true });
      if (start !== null && end !== null) input.setSelectionRange(start, end);
    };
  }
  /** The last result: one keystroke asks for it several times (marks, count, announcement, step) but computes it once. */
  private mapSearchMemo: { query: string; signature: string; notes: Note[]; result: MapSearchResult } | null = null;
  /** Summary and Detail joined once per loaded note, so the same string is folded only once. */
  private searchBodies = new WeakMap<Note, { summary: string; detail: string; body: string }>();
  private searchBodyOf(note: Note | undefined): string {
    if (!note) return "";
    const kept = this.searchBodies.get(note);
    if (kept && kept.summary === note.summary && kept.detail === note.detail) return kept.body;
    const body = `${note.summary}\n${note.detail}`;
    this.searchBodies.set(note, { summary: note.summary, detail: note.detail, body });
    return body;
  }
  private mapSearchResult(): MapSearchResult | null {
    if (!this.map || !this.mapSearch) return null;
    const direction = layoutOf(this.map).direction;
    const query = this.mapSearch.query;
    const plain = this.host.plain();
    const signature = `${direction}|${mapSignature(this.map)}|${plain.searchVersion()}`;
    const notes = this.map.nodes.map(node => this.notes.get(node.id) as Note);
    const memo = this.mapSearchMemo;
    if (
      memo &&
      memo.query === query &&
      memo.signature === signature &&
      memo.notes.length === notes.length &&
      memo.notes.every((note, i) => note === notes[i])
    )
      return memo.result;
    const result = searchMap(
      this.map.nodes,
      supersededAimNodeIds(this.map),
      id => {
        const note = this.notes.get(id);
        return { title: note?.title ?? "", body: plain.searchText(id) ?? this.searchBodyOf(note) };
      },
      query,
      ["down", "up"].includes(direction) ? "x" : "y",
      direction === "balanced"
    );
    this.mapSearchMemo = { query, signature, notes, result };
    return result;
  }
  private mapSearchCountText(): string {
    const search = this.mapSearch;
    if (!search || search.query === "") return "";
    if (this.crossOf(search).scope === "all") {
      if (this.crossOf(search).state !== "ready") return "";
      const total = this.crossOf(search).hits(search.query).total;
      return total ? t("ui.map_search_count_0", total) : t("ui.map_search_none");
    }
    const matches = this.mapSearchResult()?.matches ?? [];
    if (!matches.length) return t("ui.map_search_none");
    const at = search.currentId === null ? -1 : matches.indexOf(search.currentId);
    return at >= 0 ? `${at + 1}/${matches.length}` : t("ui.map_search_count_0", matches.length);
  }
  /** Marks the matching cards (the current one stronger) and refreshes the visible count. Never touches how a card is built. */
  private applySearchMarks(): void {
    const search = this.mapSearch;
    // The canvas marks belong to "This map"; the other scope lists its hits in the box instead.
    const matches = new Set(
      search && this.crossOf(search).scope === "map" ? (this.mapSearchResult()?.matches ?? []) : []
    );
    this.clearSearchBadges();
    for (const [id, card] of this.cardEls) {
      card.toggleClass("is-search-match", matches.has(id));
      card.toggleClass("is-search-current", !!search && id === search.currentId && matches.has(id));
      const temp = !!this.searchOpen?.expanded.has(id); // an outline reveal opens branches the same way, with no search box
      card.toggleClass("is-temp-open", temp);
      if (temp)
        this.searchBadges.push(card.createSpan({ cls: "vam-search-temp-label", text: t("ui.search_temp_open") }));
    }
    this.mapSearchBar?.setCount(this.mapSearchCountText());
    this.renderCrossResults();
  }
  /** The cross-map hits under the search field: the snapshot filtered by the query now. Empty while the scope is this map. */
  private renderCrossResults(): void {
    const search = this.mapSearch;
    const host = this.mapSearchBar?.results;
    if (!search || !host || !this.map) return;
    renderCrossMapResults(
      host,
      {
        state: this.crossOf(search).state,
        query: search.query,
        hits: this.crossOf(search).hits(search.query),
        currentMapId: this.map.id
      },
      {
        loading: t("ui.map_search_all_loading"),
        failed: t("ui.map_search_all_failed"),
        none: t("ui.map_search_none"),
        more: (shown, total) => t("ui.map_search_all_more_0_1", shown, total),
        locate: t("ui.map_search_locate"),
        cite: t("ui.map_search_cite"),
        toChat: t("ui.map_search_to_chat")
      },
      {
        locate: card => this.host.cross.locate(card),
        cite: card => this.host.cross.cite(card),
        toChat: card => this.host.cross.toChat(card)
      }
    );
  }
  /** The small "opened for search" labels; kept outside renderNode and removed whenever the marks are redone or the search ends. */
  private searchBadges: HTMLElement[] = [];
  private clearSearchBadges(): void {
    for (const badge of this.searchBadges) badge.remove();
    this.searchBadges = [];
  }
  /** Typing pauses for 300 ms before the count is spoken, so a screen reader does not read every keystroke. */
  private announceSearchLater(search: {
    query: string;
    cancelAnnouncement: (() => void) | null;
    cross?: CrossMapSearch;
  }): void {
    search.cancelAnnouncement?.();
    const timerWindow = this.contentEl.ownerDocument?.defaultView ?? window;
    const cancel = (): void => {
      if (search.cancelAnnouncement !== cancel) return;
      search.cancelAnnouncement = null;
      timerWindow.clearTimeout(handle);
    };
    const handle = timerWindow.setTimeout(() => {
      if (search.cancelAnnouncement !== cancel) return;
      search.cancelAnnouncement = null;
      if (this.closed || this.mapSearch !== search || search.query === "") return;
      const total =
        this.crossOf(search).scope === "all"
          ? this.crossOf(search).hits(search.query).total
          : (this.mapSearchResult()?.matches.length ?? 0);
      this.announcer?.setText(total ? t("ui.map_search_count_0", total) : t("ui.map_search_none"));
    }, 300);
    search.cancelAnnouncement = cancel;
  }
  /** Enter / Shift+Enter: jump to the next / previous match (cycling). A match inside folded branches opens them in one history step. */
  private async stepMapSearch(delta: 1 | -1): Promise<void> {
    const search = this.mapSearch;
    if (!search || !this.map || this.closed) return;
    search.cancelAnnouncement?.();
    if (this.crossOf(search).scope === "all") return; // the hits of every map are rows with a Locate button, not steps
    const query = search.query;
    const result = this.mapSearchResult();
    const step = result ? stepSearch(result, search.currentId, delta) : null;
    if (!step) {
      this.announcer?.setText(t("ui.map_search_none"));
      return;
    }
    search.currentId = step.id;
    // P1.6: a match in a folded branch opens it only for the search; the map, its history and Map.md stay as they are.
    if (!this.host.opensItself(step.id))
      this.openForSearch(collapsedAncestors(this.host.plain().folded(this.map.nodes), step.id));
    if (this.closed || this.mapSearch !== search || search.query !== query || search.currentId !== step.id) return;
    const target = this.map?.nodes.find(item => item.id === step.id);
    if (!target) return;
    // Keyboard-style move: the camera follows in memory and Map.md's viewport is not written.
    this.host.focusNode(target);
    if (result?.bodyOnly.has(step.id)) this.host.showWord(step.id, query.trim());
    this.applySearchMarks();
    const spoken = t("ui.map_search_position_0_1_2", step.index + 1, step.total, this.notes.get(step.id)?.title ?? "");
    this.announcer?.setText(result?.bodyOnly.has(step.id) ? `${spoken}${t("ui.map_search_body_hit")}` : spoken);
  }
  /** Shows exactly `ancestors` open (the rest of an earlier jump folds back) and works out where the revealed cards stand, on a copy. */
  openForSearch(ancestors: string[]): void {
    const map = this.map;
    if (!map) return;
    const had = this.searchOpen;
    const same = !!had && had.expanded.size === ancestors.length && ancestors.every(id => had.expanded.has(id));
    if (same && had.signature === mapSignature(map)) return;
    if (!had && !ancestors.length) return; // the hit is already on screen: nothing to open, nothing to repaint
    if (!ancestors.length) {
      this.searchOpen = null;
    } else {
      const open = new Set(ancestors);
      const positions = this.host.revealLayout(map, open);
      this.searchOpen = { expanded: open, positions, signature: mapSignature(map) };
    }
    if (!this.closed) this.host.render();
  }
  /** Closes the box and clears the marks. Esc passes `restoreFocus`: focus returns to where the search began, else to the map. */
  closeMapSearch(restoreFocus: boolean): void {
    const search = this.mapSearch;
    if (!search) {
      // An outline reveal can leave a view-only opening with no search box: leaving the map closes it too.
      if (this.searchOpen) {
        this.searchOpen = null;
        if (!this.closed && this.map) this.host.render();
      }
      return;
    }
    search.cancelAnnouncement?.();
    search.cross?.dispose();
    this.mapSearch = null;
    this.mapSearchBar?.root.remove();
    this.contentEl.toggleClass?.("has-map-search", false);
    this.mapSearchBar = null;
    const hadOpen = this.searchOpen !== null;
    this.searchOpen = null;
    if (hadOpen && !this.closed && this.map) this.host.render();
    this.clearSearchBadges();
    for (const card of this.cardEls.values()) {
      card.toggleClass("is-search-match", false);
      card.toggleClass("is-search-current", false);
      card.toggleClass("is-temp-open", false);
    }
    if (!restoreFocus || this.closed) return;
    const card = search.returnNodeId ? this.cardEls.get(search.returnNodeId) : undefined;
    const back =
      card ?? (search.returnEl?.isConnected && this.contentEl.contains(search.returnEl) ? search.returnEl : null);
    if (back) back.focus({ preventScroll: true });
    else this.host.focusMap();
  }
  /** Folded branches the search has opened for itself (memory only; never written) and where the revealed cards are drawn. */
  searchOpen: {
    expanded: Set<string>;
    positions: Map<string, { x: number; y: number }>;
    signature: string;
  } | null = null;
  /** An outline reveal's temporary opening (no search box) folds back when a card off the opened path is clicked. */
  foldRevealUnless(node: MapNode): void {
    const open = this.searchOpen;
    if (this.mapSearch || !open || !this.map) return;
    const byId = new Map(this.map.nodes.map(item => [item.id, item] as const));
    const seen = new Set<string>();
    for (
      let at: MapNode | undefined = node;
      at && !seen.has(at.id);
      at = at.parentId ? byId.get(at.parentId) : undefined
    ) {
      if (open.expanded.has(at.id)) return;
      seen.add(at.id);
    }
    this.closeMapSearch(false);
  }
}
