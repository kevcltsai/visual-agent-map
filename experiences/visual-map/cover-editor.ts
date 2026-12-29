import type { SeenText } from "./map-write";
import { cardSummary } from "../../core/deep-summary";
import { type App } from "obsidian";
import { type MapNode } from "../../map-model";
import { isPlaceholder } from "../../repository";
import { type CardCoverLayer } from "./card-cover-layer";
import { type CoverFrame, type CoverLook } from "./card-cover";
import { CoverFrameModal } from "./cover-frame-editor";
import { type MapCanvas } from "./map-canvas";
import { type MapQueue } from "./map-queue";
import { type MapSession } from "./session/map-session";

/** What the "Edit card" dialog leaves out of its copy of a card: the tools, the "+", the size handles and the clip parts. */
/** Map-only states a copied card must not carry into the dialog. */
const CARD_EDITOR_STATES = [
  "is-clipped",
  "has-title-suggestion",
  "is-selected",
  "is-drop-target",
  "is-cut",
  "is-marquee-hit",
  "is-marquee-remove",
  "is-presenting",
  "is-search-current",
  "is-search-match",
  "vam-structure-suggested"
];
const CARD_EDITOR_DROP = [
  ".vam-node-tools",
  ".vam-card-resize",
  ".vam-card-resize-y",
  ".vam-card-fade",
  ".vam-card-more",
  ".vam-card-title-suggestion"
].join(", ");

/** What the "Edit card" dialog needs from the map view. */
export interface CoverEditorHost {
  app(): App;
  session(): MapSession;
  cardCoverLayer(): CardCoverLayer;
  mapCanvas(): MapCanvas;
  mapQueue(): MapQueue;
  markersEditable(node: MapNode): boolean;
  applyCardEdit(
    node: MapNode,
    frame: CoverFrame | null,
    look: Omit<CoverLook, "frame">,
    width: number | undefined,
    text: { title?: string; summary?: string },
    seen?: SeenText
  ): Promise<void>;
}

/** Opens a topic's "Edit card" dialog with a copy of its card as the map draws it. */
export class CoverEditor {
  constructor(private readonly host: CoverEditorHost) {}
  /** Opens the "Edit card" dialog for the topic's card. Only Apply writes (one undo step); Cancel and close do not. */
  openCoverFrameEditor(node: MapNode): CoverFrameModal | null {
    if (!this.host.markersEditable(node)) return null;
    const picture = this.host.cardCoverLayer().coverPictureOf(node);
    if (!picture) return null;
    // What the note said when the dialog opened: words written there while it is open are not covered.
    const opened = this.host.session().notes?.get(node.id);
    const seen = opened && { title: opened.title, summary: isPlaceholder(opened.summary) ? "" : opened.summary };
    const modal = new CoverFrameModal(this.host.app(), {
      src: picture.src,
      initial: picture.frame,
      size: picture.size,
      position: picture.position,
      width: node.width,
      shape: this.host.cardCoverLayer().shapeOf(picture.path) ?? null,
      card: () => this.cardForEditor(node),
      onApply: ({ frame, width, title, summary, ...look }) =>
        new Promise<void>(done =>
          this.host.mapQueue().enqueue(async () => {
            try {
              await this.host.applyCardEdit(node, frame, look, width, { title, summary }, seen);
            } finally {
              done();
            }
          })
        )
    });
    modal.open();
    return modal;
  }
  /**
   * A detached copy of the topic's card for the "Edit card" dialog, so the dialog shows the card exactly as the map does
   * (its width, fonts, wrapping, colour and shape). Copies carry no listeners; the tools, handles and the clip parts are
   * dropped, and the card is shown at its natural height (a set height would hide the cover being edited).
   */
  cardForEditor(node: MapNode): HTMLElement {
    const live = this.host.mapCanvas().cardEls?.get(node.id);
    if (live && typeof live.cloneNode === "function") {
      const card = live.cloneNode(true) as HTMLElement;
      for (const extra of Array.from(card.querySelectorAll(CARD_EDITOR_DROP))) extra.remove();
      for (const name of Array.from(card.getAttributeNames?.() ?? []))
        if (["id", "tabindex", "role", "data-node-id"].includes(name) || name.startsWith("aria-"))
          card.removeAttribute(name);
      card.removeClass(...CARD_EDITOR_STATES);
      // The title and summary are typed in place, so they hold the saved text (not a streaming preview or extras).
      const note = this.host.session().notes?.get(node.id);
      const title = card.querySelector<HTMLElement>(".vam-card-title");
      if (note && title) title.setText(note.title);
      const summary = card.querySelector<HTMLElement>(".vam-card-summary");
      if (note && summary) {
        if (isPlaceholder(note.summary)) summary.remove();
        else {
          summary.removeClass("is-preview");
          summary.setText(cardSummary(note.summary));
          summary.removeAttribute("title");
        }
      }
      card.querySelector(".vam-status-preview")?.remove();
      for (const property of ["left", "top", "height", "transform"]) card.style.removeProperty(property);
      return card;
    }
    const note = this.host.session().notes?.get(node.id);
    const card = createDiv({ cls: "vam-node" });
    if (node.width) card.style.width = `${node.width}px`;
    card.createEl("h3", { cls: "vam-card-title", text: note?.title ?? node.path });
    if (note && !isPlaceholder(note.summary))
      card.createEl("p", { cls: "vam-card-summary", text: cardSummary(note.summary) });
    return card;
  }
}
