/**
 * What 「相關卡片」 does in one map view: which cards offer it, the small window with the list in 「摘要全開」, the jump to a card of
 * another map with its sentence marked, and the way back. The list itself belongs to the plugin (related-cards.ts).
 */
import { clearPassage, markPassage } from "./passage-mark";
import { t } from "../../../i18n";
import type VisualAgentMapPlugin from "../../../main";
import type { MapNode } from "../../../map-model";
import type { LevelPlace } from "../levels/level-place";
import type { LevelView } from "../levels/level-view";
import type { MapCanvas } from "../map-canvas";
import type { MapSession } from "../session/map-session";
import { relatedCardsOf, type RelatedCards, type RelatedFor, type RelatedRow } from "./related-cards";
import { drawRelatedList, type RelatedActions } from "./related-list";

const COUNT_EVERY_MS = 5000;
/** Where the user was when they went to another card. */
interface Stop extends RelatedFor {
  title: string;
  /** The jump came from the list in its small window, which opens again on the way back. */
  list?: true;
  /** What was open there; null when no card was open for reading. */
  place: LevelPlace | null;
}
/** The map view a card was opened in. */
export interface JumpTarget {
  relatedJumps: RelatedJumps;
}
/** A card of another map, found just now. */
export interface JumpGoal {
  card: { mapId: string; mapPath: string; notePath: string };
  nodeId: string;
  title: string;
}
export interface RelatedJumpsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  levels(): LevelView;
  mapCanvas(): MapCanvas;
  contentEl(): HTMLElement;
  render(): void;
  /** The card this map was split off from, when it was: the way back while there is no other. */
  home(): JumpGoal | null;
  /** Opens a card of this or another map; null when it could not (it has said so). */
  openCard(card: { mapId: string; mapPath: string; notePath: string }): Promise<JumpTarget | null>;
}

export class RelatedJumps {
  /** The sentence the user came for, on the screen only (passage-mark.ts). */
  readonly markPassage = markPassage;
  readonly clearPassage = clearPassage;
  /** The cards to go back to, the last one last; they count while the map that was jumped to is shown. */
  private stops: Stop[] = [];
  private arrivedIn: string | null = null;
  private backEl: HTMLElement | null = null;
  private open: { el: HTMLElement; card: RelatedFor; anchor: () => HTMLElement | null } | null = null;
  private counted = 0;
  constructor(private readonly host: RelatedJumpsHost) {}

  private get cards(): RelatedCards {
    return relatedCardsOf(this.host.plugin());
  }
  private cardOf(id: string): RelatedFor | null {
    const { map, path } = this.host.session();
    const node = map?.nodes.find(item => item.id === id);
    return map && node ? { mapId: map.id, mapPath: path, nodeId: id, notePath: node.path } : null;
  }

  /** Whether this card has the list: a card with a note, while there is another map to look in. */
  offered(id: string): boolean {
    // A map made or removed meanwhile counts too.
    if (Date.now() - this.counted > COUNT_EVERY_MS) {
      this.counted = Date.now();
      void this.cards.count();
    }
    return !!this.cards.offered && this.host.session().notes.has(id);
  }
  show(id: string): void {
    const card = this.cardOf(id);
    if (card) this.cards.show(card);
  }
  /** Draws the list of a card as it is now. */
  draw(into: HTMLElement, id: string): void {
    const card = this.cardOf(id);
    if (card) drawRelatedList(into, this.cards.stateOf(card), this.actions(card));
  }
  /** Changes when the list of this card, or the way back, has to be drawn anew. */
  stamp(id: string): unknown {
    const card = this.cardOf(id);
    const state = card && this.cards.stateOf(card);
    return [
      this.offered(id),
      this.backTitle(),
      state?.phase === "found"
        ? [state.old, state.rows.map(({ card, root, why }) => [card.nodeId, card.title, card.mapTitle, root, why])]
        : state
    ];
  }
  private actions(card: RelatedFor): RelatedActions {
    return {
      go: row => void this.go(row),
      again: () => this.cards.again(card),
      stop: () => this.cards.stop(card)
    };
  }
  /** The list changed, or (`offer`) whether there is one: then the buttons of the cards change too. */
  refresh(offer = false): void {
    if (offer) this.host.render();
    this.host.levels().refresh();
    this.paintWindow();
  }

  // ---- There and back ----

  private async go(row: RelatedRow): Promise<void> {
    const place = this.host.levels().place();
    const id = place?.id ?? this.open?.card.nodeId;
    const card = id && this.cardOf(id);
    this.close();
    if (!card) return;
    const stop: Stop = { ...card, title: this.host.session().notes.get(card.nodeId)?.title ?? "", place, list: true };
    await this.travel(row.card, [...this.current(), stop], target =>
      target.host.levels().land(row.card.nodeId, row.quote)
    );
  }
  /** To a card of another map that this map leads to; `from` is the card here to come back to. */
  async follow(goal: JumpGoal, from: string): Promise<void> {
    const place = this.host.levels().place();
    const card = this.cardOf(from);
    this.close();
    const stop: Stop | null = card && { ...card, title: this.host.session().notes.get(from)?.title ?? "", place };
    await this.travel(goal.card, stop ? [...this.current(), stop] : [], () => undefined);
  }
  /** To the card the last jump started from, as it was left: with its list open, to go on with the next row. */
  async back(): Promise<void> {
    const stops = [...this.current()];
    const stop = stops.pop();
    const home = this.host.home();
    if (!stop) return home ? this.travel(home.card, [], () => undefined) : undefined;
    await this.travel(stop, stops, target => {
      if (stop.place) return target.host.levels().restore(stop.place);
      if (!stop.list) return;
      const node = target.host.session().map?.nodes.find(({ id }) => id === stop.nodeId);
      if (node) target.openWindow(node);
    });
  }
  private async travel(
    card: { mapId: string; mapPath: string; notePath: string },
    stops: Stop[],
    arrived: (target: RelatedJumps) => void
  ): Promise<void> {
    const target = (await this.host.openCard(card))?.relatedJumps;
    if (!target) return;
    this.stops = [];
    target.stops = stops;
    target.arrivedIn = target.host.session().map?.id ?? null;
    arrived(target);
    target.host.levels().refresh();
    target.paintBack();
  }
  private current(): readonly Stop[] {
    if (this.arrivedIn !== (this.host.session().map?.id ?? null)) this.stops = [];
    return this.stops;
  }
  backTitle(): string | null {
    return this.current().at(-1)?.title ?? this.host.home()?.title ?? null;
  }
  drawBack(into: HTMLElement): HTMLElement | null {
    const title = this.backTitle();
    if (title === null) return null;
    const text = t("ui.related_back_0", title);
    const button = into.createEl("button", { cls: "vam-related-back", attr: { type: "button", title: text } });
    button.createSpan({ text: "←", attr: { "aria-hidden": "true" } });
    button.createSpan({ cls: "vam-related-back-to", text });
    button.addEventListener("click", () => void this.back());
    return button;
  }
  /** With each paint of the map: while no card is open for reading, the way back stands at the top left of the map. */
  paintBack(): void {
    this.backEl?.remove();
    this.backEl = null;
    const canvas = this.host.mapCanvas().viewportEl?.parentElement;
    if (canvas && !this.host.levels().reading) {
      this.backEl = this.drawBack(canvas);
      this.backEl?.addClass("is-on-map");
    }
    this.paintWindow();
  }

  // ---- The list in 「摘要全開」, where no card is open for reading ----

  openWindow(node: MapNode, opener?: HTMLElement): void {
    const card = this.cardOf(node.id);
    this.close();
    if (!card) return;
    const anchor = (): HTMLElement | null =>
      (opener?.isConnected ? opener : null) ??
      this.host.mapCanvas().cardEls.get(node.id)?.querySelector<HTMLElement>(".vam-card-tool-related") ??
      null;
    const el = this.host
      .contentEl()
      .createDiv({ cls: "vam-related-window", attr: { role: "dialog", "aria-label": t("ui.related_cards") } });
    el.tabIndex = -1;
    el.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      this.close();
      anchor()?.focus();
    });
    el.ownerDocument?.addEventListener("pointerdown", this.outside, true);
    this.open = { el, card, anchor };
    this.show(node.id);
    this.paintWindow();
    el.focus?.({ preventScroll: true });
  }
  private readonly outside = (event: Event): void => {
    const target = event.target as Node | null;
    if (this.open && target && !this.open.el.contains(target) && !this.open.anchor()?.contains(target)) this.close();
  };
  close(): void {
    this.open?.el.ownerDocument?.removeEventListener("pointerdown", this.outside, true);
    this.open?.el.remove();
    this.open = null;
  }
  private paintWindow(): void {
    if (!this.open) return;
    const { el, card, anchor } = this.open;
    if (this.host.session().map?.id !== card.mapId || !this.cardOf(card.nodeId)) return this.close();
    const content = this.host.contentEl();
    if (el.parentElement !== content) content.appendChild(el);
    const focused = el.contains(el.ownerDocument?.activeElement ?? null);
    el.empty();
    drawRelatedList(el, this.cards.stateOf(card), this.actions(card));
    // The pressed button is gone with the old list: Esc still has to close the window.
    if (focused) el.focus?.({ preventScroll: true });
    const box = anchor()?.getBoundingClientRect(),
      area = (el.offsetParent ?? content).getBoundingClientRect();
    // Nothing to say yet: an empty frame would only flash.
    el.toggleClass("is-empty", !el.childElementCount);
    if (!box) return;
    const left = Math.max(8, Math.min(box.left - area.left, area.width - el.offsetWidth - 8));
    const below = box.bottom - area.top + 6;
    const top =
      below + el.offsetHeight > area.height - 8 ? Math.max(8, box.top - area.top - el.offsetHeight - 6) : below;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }
}
