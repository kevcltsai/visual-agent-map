import { cardSummary } from "../../core/deep-summary";
import { type MapSession } from "./session/map-session";
import { type CardTaskContext } from "./card-task-context";
import { type ResearchAllControl } from "./research-all-control";
import { type HoverCard } from "./hover-card";
import { type ResearchProgress } from "./research-progress";
import { type bookCardView } from "./book-pipeline-ui";
import { type CardMarks } from "./card-marks";
import { type MapLayout } from "./map-layout";
import { type CardPaintPass } from "./card-paint-pass";
import { type CardTextEdit } from "./card-text-edit";
import { type ResearchPaint } from "./research-paint";
import { type RunAvailability } from "./run-availability";
import { type TopicLinks } from "./topic-links";
import { type PlainView } from "./plain-view";
import { type MapNode } from "../../map-model";
import { type Note, isPlaceholder } from "../../repository";
import { t, type TranslationKey } from "../../i18n";
import { hypothesisTagText, renderHypothesisTag } from "./hypothesis-label";
import { TOPIC_KIND_SHAPES } from "./topic-kind-shape";

export interface CardBodyHost {
  session(): MapSession;
  cardMarks(): CardMarks;
  cardContext(): CardTaskContext;
  researchAll(): ResearchAllControl;
  mapLayout(): MapLayout;
  cardPaintPass(): CardPaintPass;
  cardTextEdit(): CardTextEdit;
  hoverPreview(): HoverCard;
  researchPaint(): ResearchPaint;
  runAvailability(): RunAvailability;
  topicLinks(): TopicLinks;
  plainView(): PlainView;
}

/** What one paint of the card already worked out. */
export interface CardBodyPaint {
  kind: ReturnType<CardTaskContext["topicKindOf"]>;
  research: ResearchProgress | undefined;
  loading: boolean;
  bookCard: ReturnType<typeof bookCardView>;
}

/** The kind a card is and the text under its title. */
export class CardBody {
  constructor(private readonly host: CardBodyHost) {}
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get researchAll(): ResearchAllControl {
    return this.host.researchAll();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get cardPaintPass(): CardPaintPass {
    return this.host.cardPaintPass();
  }
  private get cardTextEdit(): CardTextEdit {
    return this.host.cardTextEdit();
  }
  private get hoverPreview(): HoverCard {
    return this.host.hoverPreview();
  }
  private get researchPaint(): ResearchPaint {
    return this.host.researchPaint();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get topicLinks(): TopicLinks {
    return this.host.topicLinks();
  }
  private get plainView(): PlainView {
    return this.host.plainView();
  }
  paintKind(
    card: HTMLElement,
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    kind: CardBodyPaint["kind"],
    analysisRole: unknown
  ): void {
    // A hypothesis: quiet "Hypothesis · strength" tag; every non-ordinary type sets `data-topic-kind` and is named in the card's accessible name.
    if (kind !== "topic") {
      card.dataset.topicKind = kind;
      const strength = this.cardContext.hypothesisStrengthOf(node.id),
        leaning = this.cardContext.hypothesisLeaningOf(node.id);
      const kindText =
        strength && leaning ? hypothesisTagText(leaning, strength, t) : t(TOPIC_KIND_SHAPES[kind].labelKey);
      if (strength && leaning) renderHypothesisTag(header, leaning, strength, kindText);
      // The other typed cards name their type in the same quiet tag, coloured by the type's hue (decision 35); an ordinary topic shows none.
      else header.createSpan({ cls: "vam-hypothesis-tag vam-kind-tag", text: kindText });
      const named = this.cardMarks.cardName(card);
      if (named) this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", named, kindText));
    }
    // The tree's name is written on the area behind it, which assistive technology does not read: the root's accessible name carries it.
    if (!node.parentId && this.researchAll.zonesAllowed() && !this.mapLayout.rootsOf().has(node.id)) {
      const hasChildren = (this.cardPaintPass.paintChildren?.get(node.id)?.length ?? 0) > 0;
      const named = this.cardMarks.cardName(card);
      if (named && (analysisRole || hasChildren))
        this.cardMarks.labelCard(
          card,
          t("ui.topic_card_label_0_1", named, t(analysisRole ? "ui.tree_kind_analysis" : "ui.tree_kind_topdown"))
        );
    }
  }
  /** On a card of a 白話 tab: "older" when its original changed since, "edited" when the plain version is the user's, and the button that writes this one card. */
  private paintPlainState(card: HTMLElement, id: string): void {
    const state = this.plainView.stateOf(id);
    if (!state || state === "fresh" || state === "older") return;
    const row = card.createDiv({ cls: "vam-plain-state" });
    row.setAttr("data-plain-state", state);
    if (state === "edited") {
      row.createSpan({ text: t("ui.plain_card_edited"), attr: { title: t("ui.plain_card_kept") } });
      return;
    }
    const why = this.plainView.whyOf(id);
    if (state === "none" && why)
      row.createSpan({
        cls: "vam-plain-why",
        text: t(`ui.plain_card_why_${why}` as TranslationKey)
      });
    // Nothing to write for an empty or locked card: no button that would only refuse.
    if (why === "empty" || why === "locked") return;
    const button = row.createEl("button", {
      cls: "vam-plain-card-button",
      text: t(why ? "ui.plain_card_retry" : "ui.plain_card_make"),
      attr: { type: "button" }
    });
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      button.addEventListener(type, event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      void this.plainView.regenerate(id);
    });
  }
  /** On a card of a 白話 tab: the button that opens its 白話 Detail (written only when the user asks, for this card). */
  private paintPlainDetail(card: HTMLElement, id: string): void {
    const button = card.createEl("button", {
      cls: "vam-plain-card-button vam-plain-detail-button",
      text: t("ui.plain_detail_open"),
      attr: { type: "button" }
    });
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      button.addEventListener(type, event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.plainView.openDetail(id);
    });
    // The summary and preview of this tab are the user's to change.
    const edit = card.createEl("button", {
      cls: "vam-plain-card-button vam-plain-edit-button",
      text: t("ui.plain_edit_open"),
      attr: { type: "button" }
    });
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      edit.addEventListener(type, event => event.stopPropagation());
    edit.addEventListener("click", event => {
      event.stopPropagation();
      this.plainView.editText(id);
    });
  }
  paintBody(card: HTMLElement, node: MapNode, note: Note | undefined, paint: CardBodyPaint): void {
    const { kind, research, loading, bookCard } = paint;
    // An unresearched topic's placeholder summary repeats its status, so the frontier card stays quiet.
    // While a run streams its answer, the unsaved summary preview takes the place of the stored summary.
    // The summary text (and, for a card with none, the faint "add a summary" line) opens its field on a plain click.
    // A card of a tree that shows a 白話 tab shows that tab's summary; the summary is not edited there.
    const held = this.plainView.holds(node.id);
    const plainSummary = held ? this.plainView.summaryOf(node.id) : undefined;
    const textEditable = !!note && this.cardTextEdit.cardTextEditable() && !held;
    if (textEditable && this.cardTextEdit.inlineSummary?.id === node.id)
      this.cardTextEdit.paintCardSummaryEdit(card, node);
    else if (research?.preview?.summary) {
      this.hoverPreview.fillCardPreview(
        card.createEl("p", { cls: "vam-card-summary" }),
        research.preview.summary,
        false
      );
      this.researchPaint.paintPreviewLabel(card, true);
    } else if (this.researchPaint.cardShowsSources(research, note)) {
      this.hoverPreview.fillCardSources(card.createEl("ul", { cls: "vam-card-sources" }), research);
    } else if (loading) {
      const bars = card.createDiv({ cls: "vam-card-loading-bars" });
      bars.setAttr("aria-hidden", "true");
      bars.createSpan({ cls: "vam-loading-bar" });
      bars.createSpan({ cls: "vam-loading-bar" });
    } else if (note && bookCard.points && this.runAvailability.hasBookPipeline()) {
      // A planned card shows its content headings instead of the summary (the note keeps both).
      const list = card.createEl("ul", { cls: "vam-card-summary vam-book-points" });
      for (const point of bookCard.points) list.createEl("li", { text: point });
    } else if (!note || !isPlaceholder(note.summary)) {
      const summaryText = card.createEl("p", {
        cls: "vam-card-summary",
        text:
          plainSummary ||
          cardSummary(note?.summary ?? "") ||
          t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"),
        attr: {
          title: plainSummary || note?.summary || t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from")
        }
      });
      if (textEditable) summaryText.addClass("is-inline-editable");
      // In a 白話 tab a double click on the text opens its editor, as it opens one in the original.
      else if (held)
        summaryText.addEventListener("dblclick", event => {
          event.stopPropagation();
          this.plainView.editText(node.id);
        });
      // Screen-only prefix ("this chapter will cover" / "what it covers"); the note's summary is not changed.
      if (note && bookCard.summaryPrefix && this.runAvailability.hasBookPipeline())
        summaryText.insertBefore(
          summaryText.createSpan({ cls: "vam-book-summary-prefix", text: bookCard.summaryPrefix }),
          summaryText.firstChild
        );
    }
    if (held) {
      card.addClass("vam-plain-held");
      card.createSpan({
        cls: "vam-plain-mark",
        text: plainSummary ? (this.plainView.nameOf(node.id) ?? "") : t("ui.plain_mark_original")
      });
      this.paintPlainState(card, node.id);
      this.paintPlainDetail(card, node.id);
    }
    if (note && bookCard.issueText && this.runAvailability.hasBookPipeline())
      card.createEl("p", { cls: "vam-card-book-issue", text: bookCard.issueText });
    // Shown (by the stylesheet) only while the card is selected.
    if (
      textEditable &&
      !research?.preview?.summary &&
      this.cardTextEdit.inlineSummary?.id !== node.id &&
      isPlaceholder(note.summary)
    )
      card.createEl("p", { cls: "vam-card-summary-add", text: t("ui.card_summary_add_hint") });
    else if (this.cardTextEdit.inlineSummary?.id === node.id && !textEditable) this.cardTextEdit.inlineSummary = null;
    this.cardMarks.paintCardImageRelations(card, node.id);
    // Built for every card and shown by the stylesheet only in the detail zoom tier, so a zoom change repaints nothing.
    card.createEl("p", {
      cls: "vam-card-detail-line",
      text: t(
        "ui.card_detail_line_0_1_2",
        this.topicLinks.linksOf(node.id).length,
        t(TOPIC_KIND_SHAPES[kind].labelKey),
        this.cardPaintPass.paintChildren?.get(node.id)?.length ?? 0
      )
    });
  }
}
