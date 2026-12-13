import { type MapSession } from "./session/map-session";
import { type CardTaskContext } from "./card-task-context";
import { type ResearchAllControl } from "./research-all-control";
import { type HoverCard } from "./hover-card";
import { type ResearchProgress } from "./research-progress";
import { type bookCardView } from "./book-pipeline-ui";
import { type CardMarks } from "./card-marks";
import { type ArgumentBar, argumentEnabled, requestArgumentResume } from "./argument-bar";
import { type MapLayout } from "./map-layout";
import { type CardPaintPass } from "./card-paint-pass";
import { type CardTextEdit } from "./card-text-edit";
import { type ResearchPaint } from "./research-paint";
import { type RunAvailability } from "./run-availability";
import { type TopicLinks } from "./topic-links";
import { type MapNode } from "../../map-model";
import { type Note, isPlaceholder } from "../../repository";
import { renderArgumentKind, renderArgumentCardBody } from "./argument-card";
import { t } from "../../i18n";
import { hypothesisTagText, renderHypothesisTag } from "./hypothesis-label";
import { TOPIC_KIND_SHAPES } from "./topic-kind-shape";
import type VisualAgentMapPlugin from "../../main";

export interface CardBodyHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardMarks(): CardMarks;
  argumentBar(): ArgumentBar;
  cardContext(): CardTaskContext;
  researchAll(): ResearchAllControl;
  mapLayout(): MapLayout;
  cardPaintPass(): CardPaintPass;
  cardTextEdit(): CardTextEdit;
  hoverPreview(): HoverCard;
  researchPaint(): ResearchPaint;
  runAvailability(): RunAvailability;
  topicLinks(): TopicLinks;
  rerunFromDefinitions(nodeId: string): Promise<unknown>;
}

/** What one paint of the card already worked out. */
export interface CardBodyPaint {
  kind: ReturnType<CardTaskContext["topicKindOf"]>;
  argumentView: ReturnType<ArgumentBar["argumentCardView"]>;
  research: ResearchProgress | undefined;
  loading: boolean;
  bookCard: ReturnType<typeof bookCardView>;
}

/** The kind a card is and the text under its title. */
export class CardBody {
  constructor(private readonly host: CardBodyHost) {}
  private get path(): string {
    return this.host.session().path;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get argumentBar(): ArgumentBar {
    return this.host.argumentBar();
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
  private rerunFromDefinitions(nodeId: string): Promise<unknown> {
    return this.host.rerunFromDefinitions(nodeId);
  }
  paintKind(
    card: HTMLElement,
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    kind: CardBodyPaint["kind"],
    argumentView: CardBodyPaint["argumentView"],
    analysisRole: unknown
  ): void {
    // A hypothesis: quiet "Hypothesis · strength" tag; every non-ordinary type sets `data-topic-kind` and is named in the card's accessible name.
    if (argumentView) {
      // The flow's cards carry their own role and kind line, not a type tag, so no type shape or colour rule matches them.
      card.dataset.argumentRole = argumentView.role;
      renderArgumentKind(header, argumentView);
      this.cardMarks.labelCard(
        card,
        t("ui.topic_card_label_0_1", this.argumentBar.argumentTitleOf(argumentView, note), argumentView.label)
      );
    } else if (kind !== "topic") {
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
  paintBody(card: HTMLElement, node: MapNode, note: Note | undefined, paint: CardBodyPaint): void {
    const { kind, argumentView, research, loading, bookCard } = paint;
    // An unresearched topic's placeholder summary repeats its status, so the frontier card stays quiet.
    // While a run streams its answer, the unsaved summary preview takes the place of the stored summary.
    // The summary text (and, for a card with none, the faint "add a summary" line) opens its field on a plain click.
    const textEditable = !!note && this.cardTextEdit.cardTextEditable();
    if (argumentView)
      renderArgumentCardBody(
        card,
        argumentEnabled(this.plugin) ? argumentView : { ...argumentView, action: undefined, resume: undefined },
        () => void this.rerunFromDefinitions(node.id),
        button => {
          this.argumentBar.argumentBarPressed = { path: this.path, action: "resume" };
          requestArgumentResume(this.plugin, this.path, button, () => (this.argumentBar.argumentBarPressed = null));
        }
      );
    else if (textEditable && this.cardTextEdit.inlineSummary?.id === node.id)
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
    } else if (!note || !isPlaceholder(note.livingNode?.summary || note.summary)) {
      const summaryText = card.createEl("p", {
        cls: "vam-card-summary",
        text:
          note?.livingNode?.summary ||
          note?.summary ||
          t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"),
        attr: {
          title:
            note?.livingNode?.summary ||
            note?.summary ||
            t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from")
        }
      });
      if (textEditable) summaryText.addClass("is-inline-editable");
      // Screen-only prefix ("this chapter will cover" / "what it covers"); the note's summary is not changed.
      if (note && bookCard.summaryPrefix && this.runAvailability.hasBookPipeline())
        summaryText.insertBefore(
          summaryText.createSpan({ cls: "vam-book-summary-prefix", text: bookCard.summaryPrefix }),
          summaryText.firstChild
        );
    }
    if (note && bookCard.issueText && this.runAvailability.hasBookPipeline())
      card.createEl("p", { cls: "vam-card-book-issue", text: bookCard.issueText });
    // Shown (by the stylesheet) only while the card is selected.
    if (
      !argumentView &&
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
