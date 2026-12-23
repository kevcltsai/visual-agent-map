import { Menu, setIcon } from "obsidian";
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
import { PROOF_TAGS, type ManualReason, type TreeProofControl } from "./tree-proof-control";
import { type ChangeWhy } from "./tree-changes";
import { closeHints, hintKey, hintsClosed, reopenHint } from "../../core/closed-hints";
import { shownUnsourced, unsourcedHash } from "../../core/research-unsourced";
import { paintCardDepth } from "./card-depth";
import { paintCardTrust } from "./card-trust";
import { justDoneOf } from "./just-done";
/** Why a card the proofread keeps as it is is marked "needs you" (or "locked" for an AI-locked note). */
const MANUAL_WHY = {
  locked: "ui.tree_change_manual_why_locked",
  calc: "ui.tree_change_manual_why_calc",
  source: "ui.tree_change_manual_why_source",
  refused: "ui.tree_change_manual_why_refused",
  own: "ui.tree_change_manual_why_own"
} as const;
/** What to do about a tag 全部校對 leaves on a card. */
const PROOF_NEXT = { answer: "ui.tree_proof_next_answer", outdated: "ui.tree_proof_next_outdated" } as const;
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
/** The marker row drawn in each card header, so a refresh can replace it. */
const cardMarkerRows = new WeakMap<HTMLElement, HTMLElement>();
/** The image-relations mark of a card, kept by reference so a repaint removes it without querying the card's DOM. */
const cardImageRelationMarks = new WeakMap<HTMLElement, HTMLElement>();
const whyUnsourced = (count: number): string =>
  count ? t("ui.proof_unverified_0", count) : t("ui.unsourced_no_sources");
/** What a press on a mark above a card opens, for the views that draw that mark again (逐層看). */
const tagMenus = new WeakMap<Element, (at: HTMLElement) => void>();
export const pressTag = (tag: Element): ((at: HTMLElement) => void) | undefined => tagMenus.get(tag);
/** What the card marks need from the map view. */
export interface CardMarksHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  treeProof(): TreeProofControl;
  mapCanvas(): MapCanvas;
  /** Opens 完整研究 with this card ticked; nothing runs before the user starts it there. */
  researchAgain(id: string): void;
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
    this.paintJustDone();
  }
  /** The glow of the cards a research has just written, on all the cards drawn now. */
  paintJustDone(): void {
    const { map, notes } = this.host.session();
    if (map) justDoneOf(this.host.plugin()).paint(map.id, map.nodes, notes, this.host.mapCanvas().cardEls);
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
   * 受影響 (and why a card is left as it is): a pill above the card (aria-hidden); 有變動 draws nothing. Why, and what to do, is `data-change-why`: the preview beside the card says it. The same words are in the card's accessible name, replaced in place on a
   * redraw. An affected card also gets the yellow look through `data-tree-change`. Nothing shows while a whole-map run goes.
   * Later tags (校對中, 已校對, 答案已改變, 可能過時) are added to `tags` here.
   */
  paintTreeTag(card: HTMLElement, id: string): void {
    // 可信度: kept as `data-trust` for the card's frame; set here because every card paint, first or in place, comes through this call.
    paintCardTrust(card, this.notes.get(id));
    paintCardDepth(card, this.notes.get(id));
    card.querySelector(":scope > .vam-change-tag")?.remove();
    delete card.dataset.changeWhy;
    const previous = card.dataset.treeChangeText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    card.querySelector(":scope > .vam-proof-tag")?.remove();
    const proofMark = this.treeProof.tagOf(id);
    if (proofMark)
      card.createSpan({
        cls: `vam-proof-tag is-${proofMark}`,
        text: t(PROOF_TAGS[proofMark])
      });
    // 全部研究大綱: the cards it writes now.
    else if (this.treeProof.levels.isWriting(id))
      card.createSpan({
        cls: "vam-proof-tag is-checking",
        text: t(this.treeProof.levels.plainRunning ? "ui.plain_tag_writing" : "ui.research_outline_tag_writing")
      });
    else if (this.treeProof.levels.isQueued(id))
      card.createSpan({ cls: "vam-proof-tag", text: t("ui.research_outline_tag_queued") });
    // 查不到來源: a press says why and what to do, or puts the tag away (可信度 stays 低). While the text is what the proofread of its 完整研究 judged.
    const unsourced =
      proofMark || this.treeProof.levels.isWriting(id) || this.treeProof.levels.isQueued(id)
        ? undefined
        : this.unsourcedOf(id);
    const unsourcedWhy = unsourced === undefined ? "" : whyUnsourced(unsourced);
    const unsourcedText = unsourcedWhy && `${t("ui.unsourced_tag")}：${unsourcedWhy}`;
    if (unsourcedWhy) {
      const tag = card.createEl("button", {
        cls: "vam-proof-tag is-unsourced",
        text: t("ui.unsourced_tag"),
        attr: { type: "button", "aria-haspopup": "menu", "aria-label": unsourcedText }
      });
      tag.addEventListener("pointerdown", event => event.stopPropagation());
      tag.addEventListener("click", event => {
        event.stopPropagation();
        this.openUnsourced(card, id, tag, unsourcedWhy);
      });
      tagMenus.set(tag, at => this.openUnsourced(card, id, at, unsourcedWhy));
    }
    // 答案已改變 / 可能過時: the preview says what to do about it, as 有變動 does.
    const proofNext = proofMark === "answer" || proofMark === "outdated" ? t(PROOF_NEXT[proofMark]) : "";
    const { changed, affected, why } = this.paintMarks ?? this.host.shownChanges();
    const kind = changed.has(id) ? "changed" : affected.has(id) ? "affected" : null;
    if (kind) {
      // A card the proofread keeps as it is every time says so instead: nothing it does would clear "changed" or "affected".
      const manual = this.manualReasonOf(id);
      const reason = manual || !why?.get(id) ? null : this.changeReason(why.get(id) as ChangeWhy);
      const label = t(
        manual === "locked"
          ? "ui.tree_change_locked"
          : manual
            ? "ui.tree_change_manual"
            : kind === "changed"
              ? "ui.tree_change_changed"
              : "ui.tree_change_affected"
      );
      const lines = manual
        ? [t(MANUAL_WHY[manual]), t(manual === "locked" ? "ui.tree_change_next_unlock" : "ui.tree_change_next_edit")]
        : reason
          ? [reason.why, reason.next]
          : proofNext
            ? [proofNext]
            : [];
      const text = [lines.length ? `${label}：${lines.join("。")}` : label, unsourcedText]
        .filter(Boolean)
        .join(t("ui.list_separator"));
      card.dataset.treeChange = kind;
      card.dataset.treeChangeText = text;
      // 有變動 alone draws no pill (owner 2026-12-23: too loud): the preview, by mouse or keyboard, says why.
      if (manual || kind === "affected")
        card.createSpan({ cls: `vam-change-tag is-${kind}`, text: label }).setAttr("aria-hidden", "true");
      if (lines.length) card.dataset.changeWhy = lines.join("\n");
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.treeChange;
      const text = proofMark && proofNext ? `${t(PROOF_TAGS[proofMark])}：${proofNext}` : unsourcedText;
      if (proofNext) card.dataset.changeWhy = proofNext;
      if (text) card.dataset.treeChangeText = text;
      else delete card.dataset.treeChangeText;
      if (named) this.labelCard(card, text ? t("ui.topic_card_label_0_1", named, text) : named);
    }
  }
  /** The key of a card's 查不到來源 tag: it comes back when a new text is marked. */
  private unsourcedKey(id: string): string {
    const note = this.notes.get(id);
    return hintKey("unsourced", id, note ? unsourcedHash(note) : "");
  }
  /** How many claims have no source, or undefined: no mark, or its tag was put away. */
  private unsourcedOf(id: string): number | undefined {
    const count = shownUnsourced(this.notes.get(id));
    return count === undefined || hintsClosed(this.host.plugin(), [this.unsourcedKey(id)]) ? undefined : count;
  }
  /** The row of a card's menu that says why its 可信度 is 低 once its tag was put away; a press shows the tag again. */
  addPutAwayTag(menu: Menu, id: string): void {
    const count = shownUnsourced(this.notes.get(id));
    if (count === undefined || this.unsourcedOf(id) !== undefined) return;
    menu.addItem(item =>
      item
        .setTitle(`${t("ui.unsourced_tag")}：${whyUnsourced(count)}`)
        .setIcon("tag")
        .onClick(() => {
          reopenHint(this.host.plugin(), this.unsourcedKey(id));
          const card = this.host.mapCanvas().cardEls.get(id);
          if (card) this.paintTreeTag(card, id);
        })
    );
  }
  private openUnsourced(card: HTMLElement, id: string, at: HTMLElement, why: string): void {
    const menu = new Menu();
    menu.addItem(item => item.setTitle(why).setIsLabel(true));
    menu.addItem(item =>
      item
        .setTitle(t("ui.unsourced_again"))
        .setIcon("search")
        .onClick(() => this.host.researchAgain(id))
    );
    menu.addItem(item =>
      item
        .setTitle(t("ui.unsourced_close"))
        .setIcon("x")
        .onClick(() => {
          closeHints(this.host.plugin(), [this.unsourcedKey(id)]);
          this.paintTreeTag(card, id);
        })
    );
    const box = at.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }
  /** The 深摘要 run: the research paint reads how far it is. */
  get outlineLevels(): Pick<TreeProofControl["levels"], "outlineProgress"> {
    return this.treeProof.levels;
  }
  /** "locked" for an AI-locked note; otherwise the reason the last 全部校對 on this map left the card as it is, or null. */
  private manualReasonOf(id: string): "locked" | ManualReason | null {
    if (this.notes.get(id)?.aiLocked) return "locked";
    return this.treeProof.manualReasonOf(id);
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
