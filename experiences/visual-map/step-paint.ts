import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { BIG_MAP_CARDS } from "./card-fit";
import { type CardCoverLayer } from "./card-cover-layer";
import { type CardPaintPass } from "./card-paint-pass";
import { type MapCanvas } from "./map-canvas";
import { type MapSession } from "./session/map-session";

/** What following a run's steps needs from the map view. */
export interface StepPaintHost {
  session(): MapSession;
  closed(): boolean;
  mapCanvas(): MapCanvas;
  cardPaintPass(): CardPaintPass;
  cardCoverLayer(): CardCoverLayer;
  canvasNodes(): MapNode[];
  renderNode(node: MapNode, cut: ReadonlySet<string>): void;
  /** False while something is open or going on that only a full redraw puts back in place. */
  calm(): boolean;
  /** What the map shows besides its cards, its pictures and texts, and the header: another value asks for a full redraw. */
  frame(): string;
  /** The header and the bars above the map are drawn again. */
  header(): void;
  /** The pictures, texts, brackets and frames are drawn again (on the stage as it is now). */
  items(): void;
  /** Cards moved, came or went: what hangs on them outside the item layer follows. */
  moved(): void;
  /** Cards come or go now: the selection and the reading view follow. */
  members(nodes: readonly MapNode[]): void;
  /** They did, with their lines: the reading view is drawn again. */
  membersDrawn(): void;
  /** The keyboard goes to the card a change asked for. */
  focusAsked(): void;
  /** The card whose name is being typed in a field on it; `live`: the field stands there. */
  naming(): { id: string; live: boolean } | null;
  /** The name field was drawn: the keyboard goes there. */
  focusName(): void;
  /** Some new cards stand on the map; more may follow. */
  placed(): void;
  /** The box of each card in selection mode. */
  checks(): Map<string, HTMLInputElement>;
  /** The map stands behind another tab: it is drawn when it is shown. */
  behind(): void;
  /** Every card is in place: the lines and what lists the cards follow. */
  finish(): void;
}

/** A card as it was built: what it was built from, where it stood, and its HTML before it was measured. */
interface Built {
  node: MapNode;
  note: Note | undefined;
  html: string;
  left: string;
  top: string;
}
interface Sweep {
  /** The header is still to be drawn, and what moved to be put in its place. */
  begin: boolean;
  /** The cards still to compare. */
  left: MapNode[];
  /** Those that came out different, by id. */
  changed: string[];
  /** Some were replaced: a frame or a bracket measured from them follows. */
  replaced: boolean;
  worked: number;
}
/** One slice of comparing cards: short enough that a key press or a wheel turn does not wait for it. */
const SLICE_MS = 8;
/** Between two slices the window draws and answers. */
const BREAK_MS = 16;
/** So many new cards are put on the map at a time: what a step changes goes in at once, a start that marks every card in parts. */
const PLACED_AT_ONCE = 40;
/** A change that brings more new cards than this (a branch opened, a book) is drawn as a whole. */
const NEW_AT_ONCE = 40;
/** Where a card stands that the user dragged: no place of the map. */
const DRAGGED = "dragged";
/** While the user presses or types, the step looks again after this. */
const LOOK_AGAIN_MS = 50;

/**
 * A card's HTML without what differs each time it is built (its label's running number, how far its cover picture has loaded) and
 * without its place and whether it is picked, which are compared on their own.
 */
export const builtHtml = (html: string): string =>
  html
    .replace(/^<div [^>]*>/, tag => tag.replace(" is-selected", "").replace(/ (?:aria-selected|tabindex)="[^"]*"/g, ""))
    .replace(/^(<div [^>]*?style=")left: [^;"]*; top: [^;"]*;/, "$1")
    .replace(/vam-card-(label|cut)-\d+/g, "vam-card-$1")
    .replace(/<div class="vam-card-cover[^>]*>/g, "<div cover>")
    .replace(/<img (?<!<img [^>]*?<img )[^>]*?data-src="([^"]*)"[^>]*>/g, '<img src="$1">');

/** Picking another card changes this on the cards where they stand (SelectionState.paintCards): what a card says now counts. */
const pickedAs = (card: HTMLElement | undefined, box: HTMLInputElement | undefined): string =>
  card
    ? [
        card.hasClass("is-selected"),
        card.getAttribute("aria-selected"),
        card.getAttribute("tabindex"),
        box?.checked
      ].join()
    : "";

const sameNote = (a: Note | undefined, b: Note | undefined): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

/**
 * A step of an AI run changes one card or a few. Redrawing a map of several hundred cards for it stops the window for a second or
 * more, at every step. So on a map that is slow to draw, a step builds each card anew beside the map, a few at a time, and puts
 * only those in place that came out different: whatever a card shows, its HTML tells. The rest of the map is not touched, and
 * what the user does still redraws as before.
 */
export class StepPaint {
  private map: MapDocument | null = null;
  private stage: HTMLElement | null = null;
  private frame = "";
  private itemsDrawn = "";
  private built: Map<string, Built> | null = null;
  private last: Built | null = null;
  /** The header and the bars, and the item layer, when they stand in an element of their own (see slot). */
  private topEl: HTMLElement | null = null;
  private itemsEl: HTMLElement | null = null;
  /** Where cards go that came after the map was drawn. */
  private lateEl: HTMLElement | null = null;
  /** What waits until the step is shown. */
  private waiting: Array<() => void> = [];
  private timer: number | null = null;
  /** Null while no step is being followed. */
  private sweep: Sweep | null = null;
  /** The card the keyboard is to go to. */
  private focus: string | null = null;
  /** A step came while one was being followed. */
  private again = false;

  constructor(private readonly host: StepPaintHost) {}

  /**
   * The whole map is drawn now. When that is slow, how each card is built is kept for the steps to come. A map of many cards is
   * slow whatever the last paint took: its first change after opening is followed like the next ones. `open`: the view is not closed.
   */
  begins(open: boolean): void {
    this.stop();
    const canvas = this.host.mapCanvas();
    canvas.byHand = false;
    const slow = canvas.pace.slow || (this.host.session().map?.nodes.length ?? 0) > BIG_MAP_CARDS;
    this.built = open && slow ? new Map() : null;
    this.topEl = this.itemsEl = this.lateEl = null;
  }
  /**
   * An element of its own, which takes no room, for each card, for the item layer and for the header. Obsidian's own stylesheet has a rule for "whatever follows"
   * (`p:empty:first-child + *`). For it Chromium styles every element under a parent again when something is put in front of
   * another child there: one new card would cost as much as all of them. With a parent of its own only that card is styled.
   */
  private slot(parent: HTMLElement, cls = "vam-step-slot"): HTMLElement {
    return parent.createDiv({ cls, attr: { role: "none" } });
  }
  private onStage(el: HTMLElement, draw: () => void): void {
    const canvas = this.host.mapCanvas();
    const stage = canvas.stageEl;
    canvas.stageEl = el;
    try {
      draw();
    } finally {
      canvas.stageEl = stage;
    }
  }
  /** Draws one card of a full paint. */
  drawCard(draw: () => void): void {
    const { stageEl } = this.host.mapCanvas();
    if (this.built && stageEl) this.onStage(this.slot(stageEl), draw);
    else draw();
  }
  /** Draws the item layer of a full paint. */
  drawItems(draw: () => void): void {
    const { stageEl } = this.host.mapCanvas();
    if (this.built && stageEl && this.host.calm()) {
      this.lateEl = this.slot(stageEl);
      this.onStage((this.itemsEl = this.slot(stageEl)), draw);
    } else draw();
  }
  /** Where the header and the bars above the map are drawn. */
  mountTop(content: HTMLElement): HTMLElement {
    this.topEl = this.built ? this.slot(content, "vam-step-top") : null;
    return this.topEl ?? content;
  }
  /** The whole map was drawn. */
  ended(): void {
    this.remember();
    this.release();
  }
  /** Runs `work` once the map shows the step that is being followed; at once when none is. */
  whenShown(work: () => void): void {
    if (this.sweep) this.waiting.push(work);
    else work();
  }
  private release(): void {
    for (const work of this.waiting.splice(0)) work();
  }
  private remember(): void {
    const { stageEl } = this.host.mapCanvas();
    // A paint that waits for a drag to end drew nothing.
    if (!this.built || stageEl === this.stage) return;
    this.map = this.host.session().map;
    this.stage = stageEl;
    this.frame = this.host.frame();
    this.itemsDrawn = this.itemsNow();
  }
  /** A card was built (at the end of renderNode, before it is measured). */
  cardBuilt(node: MapNode, note: Note | undefined, card: HTMLElement): void {
    if (!this.built) return;
    const { left, top } = card.style;
    this.last = { node, note, html: builtHtml(card.outerHTML), left, top };
    if (!this.sweep) this.built.set(node.id, this.last);
  }
  /** A card was changed where it stands: the next step puts a new one there. */
  touched(id: string): void {
    const built = this.built?.get(id);
    if (built) built.html = "";
  }
  /**
   * The user drags these cards where they stand: wherever they are let go, the next step puts them where the map has them. False
   * when that is not known for each of them: then only a redraw of the whole map does. So it is for pictures that go along, and
   * what hangs on them.
   */
  dragged(ids: Iterable<string>): boolean {
    const held = [...ids].map(id => this.built?.get(id));
    for (const built of held) if (built) built.left = DRAGGED;
    return held.every(Boolean);
  }
  /** Follows a step of a run. False when only a redraw of the whole map can show it. */
  follow(): boolean {
    if (this.behind()) return true;
    const shown = this.shown();
    if (!shown) return false;
    this.focus = this.host.mapCanvas().focusNodeId ?? this.focus;
    if (this.sweep) {
      const now = new Map(shown.map(node => [node.id, node]));
      this.sweep.left = this.sweep.left.flatMap(node => now.get(node.id) ?? []);
      this.again = this.sweep.begin = true;
    } else {
      this.sweep = { begin: true, left: shown, changed: [], replaced: false, worked: 0 };
      this.next(0);
    }
    if (!this.busy()) this.guarded(() => this.begin(shown));
    return true;
  }
  /** Behind another tab nobody sees the cards, and the map is drawn anew when it is shown: only what lists the cards elsewhere follows. */
  private behind(): boolean {
    const { host, built, map } = this;
    // A closed map is hidden too, but lists its cards nowhere any more.
    if (host.closed() || !host.mapCanvas().hiddenTab() || !built || !map || map !== host.session().map) return false;
    if (host.frame() !== this.frame) return false;
    host.behind();
    return true;
  }
  /** A press or a word being typed goes first: what is replaced under it would lose it. */
  private busy(): boolean {
    const canvas = this.host.mapCanvas();
    return canvas.pointerHeld || canvas.typingNow();
  }
  private begin(shown: MapNode[]): void {
    if (!this.sweep) return;
    this.sweep.begin = false;
    const came = this.members(shown);
    this.shift(shown, came);
    if (came.length) this.host.membersDrawn();
    this.header();
    // Who asked for it may have stopped waiting while a press or a word went first.
    this.host.mapCanvas().focusNodeId ??= this.focus;
    this.focus = null;
    this.host.focusAsked();
    // What the user is doing is looked at first.
    const first = new Set([this.host.naming()?.id, this.host.mapCanvas().describeCard(), ...came]);
    this.sweep.left.sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)));
  }
  /** Takes away the cards that are gone and draws the new ones. Returns the ids of both. */
  private members(shown: MapNode[]): string[] {
    const { host, built, lateEl } = this;
    const { cardEls, viewportEl } = host.mapCanvas();
    const now = new Set(shown.map(node => node.id));
    const gone = [...cardEls].filter(([id]) => !now.has(id));
    const fresh = shown.filter(node => !cardEls.has(node.id));
    if (!lateEl || !built || (!gone.length && !fresh.length)) return [];
    this.keepingFocus([viewportEl ?? undefined], () => {
      host.members(shown);
      for (const [id, card] of gone) {
        card.remove();
        host.cardCoverLayer().releaseCardCover(card);
        cardEls.delete(id);
        host.checks().delete(id);
        built.delete(id);
      }
      this.placing(() =>
        host.cardPaintPass().drawCards(cut => {
          for (const node of fresh) this.onStage(this.slot(lateEl), () => host.renderNode(node, cut));
        })
      );
      host.placed();
    });
    if (fresh.some(node => node.id === host.naming()?.id)) host.focusName();
    return [...gone.map(([id]) => id), ...fresh.map(node => node.id)];
  }
  /** What is built now is what stands on the map. */
  private placing(draw: () => void): void {
    const { sweep } = this;
    this.sweep = null;
    try {
      draw();
    } finally {
      this.sweep = sweep;
    }
  }
  /** Something that fails half way leaves cards nobody follows any more: the whole map is drawn instead, and the error is told. */
  private guarded(work: () => void): void {
    try {
      work();
    } catch (error) {
      this.redraw();
      throw error;
    }
  }
  /** The cards to compare; null when a redraw of the whole map is needed. */
  private shown(): MapNode[] | null {
    const { host } = this;
    const map = host.session().map;
    const canvas = host.mapCanvas();
    if (!this.built || !map || map !== this.map || canvas.stageEl !== this.stage || !this.stage?.isConnected)
      return null;
    if (canvas.byHand || !this.topEl || !this.itemsEl || !host.calm() || host.frame() !== this.frame) return null;
    const nodes = host.canvasNodes();
    const naming = host.naming();
    if (!nodes.length || !canvas.cardEls.size || (naming && !nodes.some(node => node.id === naming.id))) return null;
    return nodes.filter(node => !canvas.cardEls.has(node.id)).length > NEW_AT_ONCE ? null : nodes;
  }
  private stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.sweep = null;
    this.focus = null;
    this.again = false;
  }
  private next(wait: number): void {
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this.host.closed()) this.stop();
      else this.guarded(() => this.step());
    }, wait);
  }
  private step(): void {
    const { sweep, host } = this;
    if (!sweep) return;
    const canvas = host.mapCanvas();
    if (this.busy()) return this.next(LOOK_AGAIN_MS);
    const from = performance.now();
    if (sweep.begin) {
      const shown = this.shown();
      if (!shown) return this.redraw();
      this.begin(shown);
    }
    if (sweep.left.length) this.compare(sweep, from + SLICE_MS);
    if (sweep.changed.length >= PLACED_AT_ONCE || (!sweep.left.length && sweep.changed.length)) {
      const shown = this.shown();
      if (!shown) return this.redraw();
      this.replace(shown, sweep.changed.splice(0, PLACED_AT_ONCE));
      sweep.replaced = true;
      host.placed();
    }
    sweep.worked += performance.now() - from;
    if (sweep.left.length || sweep.changed.length) return this.next(BREAK_MS);
    if (!this.shown()) return this.redraw();
    const { again } = this;
    const { worked, replaced } = sweep;
    this.stop();
    if (replaced && this.itemsDrawn !== "[]") this.redrawItems();
    this.header();
    // Also what stands outside the map and lists its cards (the selection bar, the chips of the chat).
    this.keepingFocus([canvas.viewportEl?.ownerDocument.body], () => host.finish());
    canvas.pace.followed(worked + performance.now() - from);
    this.release();
    if (again) canvas.renderForRun();
  }
  /** Something changed on the way that only a redraw of the whole map shows. */
  private redraw(): void {
    this.stop();
    this.host.mapCanvas().renderPreservingFocus();
  }
  /** Builds cards beside the map until `until` and notes those that differ from what stands on it. */
  private compare(sweep: Sweep, until: number): void {
    const { host } = this;
    const canvas = host.mapCanvas();
    const pass = host.cardPaintPass();
    pass.drawCards(cut =>
      this.onStage(createDiv(), () => {
        do {
          const node = sweep.left.shift()!;
          const old = canvas.cardEls.get(node.id);
          // The field a name is typed in stays as it is.
          const naming = host.naming();
          if (!old || (naming?.live && naming.id === node.id)) continue;
          const fits = pass.pendingCardFits ?? [];
          const { length } = fits;
          this.last = null;
          let fresh: HTMLElement | undefined;
          const checks = host.checks();
          const box = checks.get(node.id);
          let freshBox: HTMLInputElement | undefined;
          try {
            host.renderNode(node, cut);
          } finally {
            fresh = canvas.cardEls.get(node.id);
            canvas.cardEls.set(node.id, old);
            freshBox = checks.get(node.id);
            if (box) checks.set(node.id, box);
            fits.length = length;
          }
          if (fresh && fresh !== old) {
            host.cardCoverLayer().releaseCardCover(fresh);
            fresh.remove();
          }
          if (!this.same(node.id, this.last) || pickedAs(fresh, freshBox) !== pickedAs(old, box))
            sweep.changed.push(node.id);
        } while (sweep.left.length && performance.now() < until);
      })
    );
  }
  private same(id: string, now: Built | null): boolean {
    const before = this.built?.get(id);
    if (!before || !now || before.node !== now.node || before.html !== now.html) return false;
    if (before.left !== now.left || before.top !== now.top || !sameNote(before.note, now.note)) return false;
    before.note = now.note;
    return true;
  }
  /** Puts new cards in the place of the changed ones. */
  private replace(shown: MapNode[], changed: string[]): void {
    const { host } = this;
    const canvas = host.mapCanvas();
    const nodes = new Map(shown.map(node => [node.id, node]));
    this.keepingFocus(
      changed.map(id => canvas.cardEls.get(id)),
      () =>
        this.placing(() =>
          host.cardPaintPass().drawCards(cut => {
            for (const id of changed) {
              const node = nodes.get(id);
              const old = canvas.cardEls.get(id);
              const slot = old?.parentElement;
              if (!node || !slot) continue;
              // Out of the page first: its decoded cover picture then moves into the new card instead of loading again.
              old.remove();
              this.onStage(slot, () => host.renderNode(node, cut));
              host.cardCoverLayer().releaseCardCover(old);
            }
          })
        )
    );
    const naming = host.naming();
    if (naming && changed.includes(naming.id)) host.focusName();
  }
  /** Cards that only stand elsewhere now (another one grew) are moved at once, before the rest is compared. */
  private shift(shown: MapNode[], came: readonly string[]): void {
    const { cardEls } = this.host.mapCanvas();
    let moved = came.length > 0;
    for (const node of shown) {
      const card = cardEls.get(node.id);
      const built = this.built?.get(node.id);
      // A picture's title bar stands where its picture says.
      if (!card || !built || card.classList.contains("is-image-root")) continue;
      if (built.left === `${node.x}px` && built.top === `${node.y}px`) continue;
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      // Read back: the browser rounds.
      const { left, top } = card.style;
      if (built.left === left && built.top === top) continue;
      built.left = left;
      built.top = top;
      moved = true;
    }
    const items = this.itemsNow();
    if (items !== this.itemsDrawn || (moved && items !== "[]")) this.redrawItems();
    this.itemsDrawn = items;
    if (moved) this.host.moved();
  }
  private itemsNow(): string {
    return JSON.stringify(this.host.session().map?.canvasItems ?? []);
  }
  private redrawItems(): void {
    const { itemsEl } = this;
    if (!itemsEl) return;
    this.keepingFocus([itemsEl], () => {
      itemsEl.empty();
      this.onStage(itemsEl, () => this.host.items());
    });
  }
  private header(): void {
    const { topEl } = this;
    if (topEl) this.keepingFocus([topEl], () => this.host.header());
  }
  /** Draws parts again; the keyboard is on the same control afterwards. */
  private keepingFocus(parts: ReadonlyArray<HTMLElement | undefined>, draw: () => void): void {
    const canvas = this.host.mapCanvas();
    const active = this.stage?.ownerDocument.activeElement ?? null;
    const held = parts.some(part => part?.contains(active)) ? canvas.describeMapFocus(active) : null;
    draw();
    if (held) canvas.restoreMapFocus(held);
  }
  /** The element the header is drawn in. */
  get top(): HTMLElement | null {
    return this.topEl;
  }
}
