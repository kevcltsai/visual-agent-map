import { cardSummary } from "../../core/deep-summary";
import { openQuestionsFor, questionForUser } from "../../core/open-questions";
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
import { type PlainView } from "./plain-view";
import { type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { t } from "../../i18n";
import { paintCardQuestion } from "./card-question";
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
  plainView(): PlainView;
}

/** What one paint of the card already worked out. */
export interface CardBodyPaint {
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
  private get plainView(): PlainView {
    return this.host.plainView();
  }
  paintKind(
    card: HTMLElement,
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    kind: ReturnType<CardTaskContext["topicKindOf"]>,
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
      if (named && (analysisRole || node.treeKind === "book" || hasChildren))
        this.cardMarks.labelCard(
          card,
          t(
            "ui.topic_card_label_0_1",
            named,
            t(
              analysisRole
                ? "ui.tree_kind_analysis"
                : node.treeKind === "book"
                  ? "ui.tree_kind_book"
                  : "ui.tree_kind_topdown"
            )
          )
        );
    }
  }
  paintBody(card: HTMLElement, node: MapNode, note: Note | undefined, paint: CardBodyPaint): void {
    const { research, loading, bookCard } = paint;
    // An unresearched topic's placeholder summary repeats its status, so the frontier card stays quiet.
    // While a run streams its answer, the unsaved summary preview takes the place of the stored summary.
    // The summary text (and, for a card with none, the faint "add a summary" line) opens its field on a plain click.
    // A card of a tree that shows a tab shows that tab's summary and nothing else in its place; editing it changes the tab's.
    const held = this.plainView.holds(node.id);
    const summary = held ? (this.plainView.summaryOf(node.id) ?? "") : note?.summary;
    const noSummary = !!note && this.plainView.lacksSummary(node.id, note.summary);
    const textEditable = !!note && this.cardTextEdit.cardTextEditable();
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
    } else if (note && bookCard.points && this.runAvailability.hasBookPipelineFor(node.id)) {
      // A planned card shows its content headings instead of the summary (the note keeps both).
      const list = card.createEl("ul", { cls: "vam-card-summary vam-book-points" });
      for (const point of bookCard.points) list.createEl("li", { text: point });
    } else if (!noSummary) {
      // Only a card without its note says that the file is gone.
      const shown = note ? (summary ?? "") : t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from");
      const summaryText = card.createEl("p", {
        cls: "vam-card-summary",
        text: cardSummary(shown),
        attr: { title: shown }
      });
      if (textEditable) summaryText.addClass("is-inline-editable");
      // Screen-only prefix ("this chapter will cover" / "what it covers"); the note's summary is not changed.
      if (note && bookCard.summaryPrefix && this.runAvailability.hasBookPipelineFor(node.id))
        summaryText.insertBefore(
          summaryText.createSpan({ cls: "vam-book-summary-prefix", text: bookCard.summaryPrefix }),
          summaryText.firstChild
        );
    }
    // What a researched card leaves open: the one question only the user can answer, or the questions an older note lists (read only, as the note wrote them).
    const open = note?.status === "completed" && node.treeKind !== "book" ? openQuestionsFor(node.id, note.detail) : [];
    const asked = open.length ? questionForUser(node.id, note?.detail) : null;
    if (asked)
      paintCardQuestion(
        card,
        asked,
        textEditable
          ? {
              answer: () => this.cardTextEdit.askQuestion(node, asked),
              skip: () => this.cardTextEdit.settleQuestion(node, asked, null)
            }
          : null
      );
    else if (open.length) {
      // The "+N" count sits in its own span so a long first question is cut short, never the count.
      const line = card.createEl("p", {
        cls: "vam-open-question-line",
        attr: { title: `${open.join("\n")}\n\n${t("ui.card_open_question_hint")}` }
      });
      line.createSpan({ cls: "vam-open-question-text", text: t("ui.card_open_question_0", open[0]) });
      if (open.length > 1) line.createSpan({ cls: "vam-open-question-more", text: ` +${open.length - 1}` });
    }
    if (held) card.addClass("vam-plain-held");
    if (note && bookCard.issueText && this.runAvailability.hasBookPipelineFor(node.id))
      card.createEl("p", { cls: "vam-card-book-issue", text: bookCard.issueText });
    // Shown (by the stylesheet) only while the card is selected.
    if (textEditable && !research?.preview?.summary && this.cardTextEdit.inlineSummary?.id !== node.id && noSummary)
      card.createEl("p", { cls: "vam-card-summary-add", text: t("ui.card_summary_add_hint") });
    else if (this.cardTextEdit.inlineSummary?.id === node.id && !textEditable) this.cardTextEdit.inlineSummary = null;
    this.cardMarks.paintCardImageRelations(card, node.id);
  }
}
