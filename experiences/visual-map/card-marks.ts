import { setIcon } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { type MapDocument } from "../../map-model";
import { markerLabelKey, readTopicMarkers, markerSymbol, type TopicMarker } from "../../topic-markers";
import { TOPIC_COLORS, TOPIC_STYLES, colorLabelKey, styleLabelKey, type TopicStyle } from "../../topic-colors";
import { type Note } from "../../repository";
import { anchorRelationsForTopic } from "./canvas-items";
import { type CardTaskContext } from "./card-task-context";
import { sessionFor } from "./clipboard-session";
import { type MapCanvas } from "./map-canvas";
import { type MapSession } from "./session/map-session";
import { PROOF_TAGS, type TreeProofControl } from "./tree-proof-control";
import { type ChangeWhy } from "./tree-changes";
/** Unique ids for the hidden card labels; any view may render a card. */
let cardLabelSequence = 0;
const cardLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The extra accessible-name part of a card that is waiting to be moved by a paste ("cut"). */
const cardCutLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The toolbar's closing cell (link count, model name), made on first use; its place is kept by the caller. */
export const toolsMetaCells = new WeakMap<HTMLElement, HTMLElement>();
export function toolsMeta(tools: HTMLElement): HTMLElement {
  let meta = toolsMetaCells.get(tools);
  if (!meta) {
    meta = tools.createDiv("vam-node-tools-meta");
    toolsMetaCells.set(tools, meta);
  }
  return meta;
}
const cardModelTags = new WeakMap<HTMLElement, HTMLElement>();
/** The marker row drawn in each card header, so a refresh can replace it. */
const cardMarkerRows = new WeakMap<HTMLElement, HTMLElement>();
/** The image-relations mark of a card, kept by reference so a repaint removes it without querying the card's DOM. */
const cardImageRelationMarks = new WeakMap<HTMLElement, HTMLElement>();
/** What the card marks need from the map view. */
export interface CardMarksHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  treeProof(): TreeProofControl;
  mapCanvas(): MapCanvas;
  shownChanges(): { changed: Set<string>; affected: Set<string>; why?: ReadonlyMap<string, ChangeWhy> };
}

/** The marks a card carries beside its title, and the parts they add to its accessible name. */
export class CardMarks {
  constructor(private readonly host: CardMarksHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get treeProof(): TreeProofControl {
    return this.host.treeProof();
  }
  /** The markers to show for a topic: only whitelisted ids, in the fixed order (an AIM card shows them too). */
  markersOf(id: string): TopicMarker[] {
    const raw = this.notes.get(id)?.markers;
    return raw ? readTopicMarkers({ "topic-markers": raw }) : [];
  }
  /** "Markers: Done, Star" in the language of the UI, or "" when the topic has none. */
  private markersText(markers: readonly TopicMarker[]): string {
    return markers.length
      ? t("share.viewer_markers_0", markers.map(id => t(markerLabelKey(id))).join(t("ui.list_separator")))
      : "";
  }
  /** The marks of the paint pass that is running (read once for all its cards), or null outside one. */
  private paintMarks: ReturnType<CardMarksHost["shownChanges"]> | null = null;
  /** Runs a loop that paints cards with the marks read once: each card would otherwise rebuild the basis and the key to read them. */
  withPaintMarks(paint: () => void): void {
    this.paintMarks = this.host.shownChanges();
    try {
      paint();
    } finally {
      this.paintMarks = null;
    }
  }
  /**
   * A quiet tag with the model name on a card whose model is its own (set by hand, or inherited from a manual ancestor).
   * Never for a card that follows the current model, so switching the current model changes no tag. Safe to call again.
   */
  paintModelTag(card: HTMLElement, tools: HTMLElement, note: Note | undefined): void {
    const old = cardModelTags.get(tools);
    cardModelTags.delete(tools);
    const previous = card.dataset.modelText ?? "";
    // The accessible name is the card label (aria-labelledby), so the model part is merged into it and replaced on a redraw.
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    if (note?.modelOverride) {
      const label = this.host.plugin().modelLabel(note.model),
        text = t("ui.card_model_override_0", label),
        tag = toolsMeta(tools).createSpan({ cls: "vam-node-model-tag", text: label });
      // The card name already carries the text, so the tag itself is hidden from screen readers (no second reading).
      tag.setAttr("aria-hidden", "true");
      tag.setAttr("title", text);
      // In place on a redraw; otherwise last in the meta cell, after the link count.
      if (old) old.replaceWith(tag);
      cardModelTags.set(tools, tag);
      card.dataset.modelText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      old?.remove();
      delete card.dataset.modelText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Draws the marker symbols in the card header (aria-hidden: decoration) and adds their names to the card's accessible
   * name. Safe to call again: the old symbols and the old name part are replaced.
   */
  /**
   * "N image relations" at the foot of a topic card: a map-pin icon and muted text, only when an anchor of some annotated
   * image is related to the topic (and never on an AIM map). The text is a count, so it is plain text and nothing else.
   */
  paintCardImageRelations(card: HTMLElement, id: string): void {
    cardImageRelationMarks.get(card)?.remove();
    cardImageRelationMarks.delete(card);
    if (!this.map || !this.host.cardContext().relationsEnabled()) return;
    const count = anchorRelationsForTopic(this.map.canvasItems ?? [], id).length;
    if (!count) return;
    const text = t("ui.card_image_relations_0", count),
      mark = card.createDiv({ cls: "vam-image-relations-mark" });
    cardImageRelationMarks.set(card, mark);
    mark.setAttr("aria-label", text);
    const icon = mark.createSpan({ cls: "vam-image-relations-mark-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "map-pin");
    mark.createSpan({ cls: "vam-image-relations-mark-text", text });
  }
  paintCardMarkers(card: HTMLElement, header: HTMLElement, id: string): void {
    const old = cardMarkerRows.get(card);
    cardMarkerRows.delete(card);
    const markers = this.markersOf(id),
      text = this.markersText(markers),
      previous = card.dataset.markerText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    if (markers.length) {
      // After the type tag on a first draw; a redraw puts the new row where the old one was.
      const kindTag = old ? null : header.querySelector(".vam-hypothesis-tag");
      const row = header.createSpan("vam-card-markers vam-hypothesis-tag");
      if (old) old.replaceWith(row);
      else if (kindTag) kindTag.after(row);
      row.setAttr("aria-hidden", "true");
      cardMarkerRows.set(card, row);
      for (const marker of markers) {
        const mark = row.createSpan({ cls: "vam-marker", text: markerSymbol(marker) });
        mark.dataset.marker = marker;
      }
      card.dataset.markerText = text;
    } else {
      old?.remove();
      delete card.dataset.markerText;
    }
    if (named) this.labelCard(card, text ? t("ui.topic_card_label_0_1", named, text) : named);
  }
  /**
   * 有變動 / 受影響: a pill above the card (aria-hidden) and the same words in the card's accessible name, replaced in place on a
   * redraw. An affected card also gets the yellow look through `data-tree-change`. Nothing shows while a whole-map run goes.
   * Later tags (校對中, 已校對, 答案已改變, 可能過時) are added to `tags` here.
   */
  paintTreeTag(card: HTMLElement, id: string): void {
    card.querySelector(":scope > .vam-change-tag")?.remove();
    card.querySelector(":scope > .vam-change-why")?.remove();
    const previous = card.dataset.treeChangeText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    card.querySelector(":scope > .vam-proof-tag")?.remove();
    const proofMark = this.treeProof.proof?.path === this.path ? this.treeProof.proof.tags.get(id) : undefined;
    if (proofMark)
      card.createSpan({
        cls: `vam-proof-tag is-${proofMark}`,
        text: t(PROOF_TAGS[proofMark])
      });
    // 全部研究大綱: the cards it writes now, and those that have only its sentence so far.
    else if (this.treeProof.levels.isWriting(id))
      card.createSpan({ cls: "vam-proof-tag is-checking", text: t("ui.research_outline_tag_writing") });
    else if (this.notes.get(id)?.researchOutline)
      card.createSpan({ cls: "vam-proof-tag is-outline", text: t("ui.research_outline_tag") });
    const { changed, affected, why } = this.paintMarks ?? this.host.shownChanges();
    const kind = changed.has(id) ? "changed" : affected.has(id) ? "affected" : null;
    if (kind) {
      const label = t(kind === "changed" ? "ui.tree_change_changed" : "ui.tree_change_affected");
      const reason = why?.get(id) ? this.changeReason(why.get(id) as ChangeWhy) : null;
      const text = reason ? `${label}：${reason.why}。${reason.next}` : label;
      card.dataset.treeChange = kind;
      card.dataset.treeChangeText = text;
      card.createSpan({ cls: `vam-change-tag is-${kind}`, text: label }).setAttr("aria-hidden", "true");
      if (reason)
        card
          .createSpan({ cls: `vam-change-why is-${kind}`, text: `${reason.why}\n${reason.next}` })
          .setAttr("aria-hidden", "true");
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.treeChange;
      delete card.dataset.treeChangeText;
      if (named) this.labelCard(card, named);
    }
  }
  /** The title a change reason names a card by; a card with no title is left out. */
  private titleOf(id: string): string {
    return (this.notes.get(id)?.title ?? "").trim();
  }
  /** Why a card is marked and what to do about it, in two short sentences. */
  private changeReason(why: ChangeWhy): { why: string; next: string } {
    const names = (ids: readonly string[]): string[] => ids.map(id => this.titleOf(id)).filter(Boolean);
    const list = (
      ids: readonly string[],
      one: (name: string) => string,
      more: (name: string, count: number) => string
    ): string => {
      const [first] = names(ids);
      return !first ? "" : ids.length > 1 ? more(first, ids.length) : one(first);
    };
    const proof = t("ui.tree_change_next_proof");
    if (why.kind === "changed") {
      const [user] = names(why.unseenBy);
      const reason = why.own
        ? t("ui.tree_change_why_own")
        : list(
            why.unseenBy,
            name => t("ui.tree_change_why_unseen_0", name),
            (name, count) => t("ui.tree_change_why_unseen_0_1", name, count)
          );
      return { why: reason, next: user ? t("ui.tree_change_next_synthesize_0", user) : proof };
    }
    const [below] = names(why.below);
    const reason = list(
      why.below,
      name => t("ui.tree_change_why_below_0", name),
      (name, count) => t("ui.tree_change_why_below_0_1", name, count)
    );
    return {
      why: reason || t("ui.tree_change_why_basis"),
      next: why.viaChanged || !below ? t("ui.tree_change_next_self") : t("ui.tree_change_next_below_0", below)
    };
  }
  /**
   * Sets `data-topic-color` (only a whitelisted id; the value is never copied from the note as it is) and adds "Color: Red"
   * to the card's accessible name, like the marker and model parts: the old part is taken out first, so a redraw replaces
   * it in place and never doubles it. An AIM card has its own look and shows no topic colour. Safe to call again.
   */
  paintCardColor(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.colorText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const id = TOPIC_COLORS.find(color => color === note?.color);
    if (id) {
      const text = t("share.viewer_color_0", t(colorLabelKey(id)));
      card.dataset.topicColor = id;
      card.dataset.colorText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.topicColor;
      delete card.dataset.colorText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Sets the whitelisted `data-topic-style-*` attributes (bold, size small or large, border thick) and adds "Style: Bold, ..."
   * to the card's accessible name, replacing the old part in place so a redraw never doubles it. Only whitelisted tokens
   * are written, never the note's own text. An AIM card shows no topic style. Safe to call again.
   */
  paintCardStyle(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.styleText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const ids = TOPIC_STYLES.filter(id => note?.style?.includes(id));
    const flag = (name: "topicStyleBold" | "topicStyleBorder", value: string | undefined): void => {
      if (value) card.dataset[name] = value;
      else delete card.dataset[name];
    };
    flag("topicStyleBold", ids.includes("bold") ? "true" : undefined);
    flag("topicStyleBorder", ids.includes("border-thick") ? "thick" : undefined);
    const size = ids.includes("text-small") ? "small" : ids.includes("text-large") ? "large" : undefined;
    if (size) card.dataset.topicStyleSize = size;
    else delete card.dataset.topicStyleSize;
    if (ids.length) {
      const text = t("ui.topic_style_aria_0", ids.map(id => t(styleLabelKey(id))).join(", "));
      card.dataset.styleText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.styleText;
      if (named) this.labelCard(card, named);
    }
  }
  /** Names a card for assistive tech without Obsidian showing `aria-label` as a hover tooltip beside the preview. */
  labelCard(card: HTMLElement, text: string): void {
    let label = cardLabels.get(card);
    if (!label) {
      label = card.createSpan({ cls: "vam-card-label" });
      label.id = `vam-card-label-${++cardLabelSequence}`;
      cardLabels.set(card, label);
    }
    label.textContent = text;
    const cut = cardCutLabels.get(card);
    card.setAttr("aria-labelledby", cut ? `${label.id} ${cut.id}` : label.id);
  }
  /** The accessible name a card has now (without the cut part), or undefined before its first label. */
  cardName(card: HTMLElement): string | undefined {
    return cardLabels.get(card)?.textContent ?? undefined;
  }
  /** Marks or unmarks a card as cut: a dashed outline and a hidden "Cut" part of its accessible name. */
  paintCut(card: HTMLElement, id: string, cut = this.cutIds().has(id)): void {
    const existing = cardCutLabels.get(card);
    if (cut && !existing) {
      card.addClass("is-cut");
      const part = card.createSpan({ cls: "vam-card-label", text: t("ui.clipboard_cut_mark") });
      part.id = `vam-card-cut-${++cardLabelSequence}`;
      cardCutLabels.set(card, part);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", `${label.id} ${part.id}`);
    } else if (!cut && existing) {
      card.removeClass("is-cut");
      existing.remove();
      cardCutLabels.delete(card);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", label.id);
    }
  }
  /** The topics of a pending cut that belongs to this map. */
  cutIds(): Set<string> {
    const record = sessionFor(this.host.plugin()).get();
    return record?.mode === "cut" && record.sourceMapPath === this.path ? new Set(record.nodeIds) : new Set();
  }
  paintCutMarks(): void {
    const cut = this.cutIds();
    for (const [id, card] of this.host.mapCanvas().cardEls) this.paintCut(card, id, cut.has(id));
  }
  /** The styles a topic note shows now (whitelisted tokens only). */
  styleOf(id: string): TopicStyle[] {
    return TOPIC_STYLES.filter(style => this.notes.get(id)?.style?.includes(style));
  }
}
