import { t } from "../../i18n";
import { renderBackgroundStatus } from "../../ui/background-run";
import { type MergeFlow } from "./merge-flow";
import { type NoteWriteRecord } from "./note-write-record";
import { type OutlineAiDraft } from "./outline-ai-draft";
import { type ResearchStageClock } from "./research-stage-clock";
import { type MapSession } from "./session/map-session";
import { type StructureReviewControl } from "./structure-review-control";
import { type TitleSuggest } from "./title-suggest";

/** What the background work bars need from the map view. */
export interface BackgroundBarsHost {
  session(): MapSession;
  reviewControl(): StructureReviewControl;
  outlineAi(): OutlineAiDraft;
  titleSuggest(): TitleSuggest;
  mergeFlow(): MergeFlow;
  researchStageClock(): ResearchStageClock;
  noteRecord(): NoteWriteRecord;
  closed(): boolean;
  render(): void;
}

/** The status bars under the toolbar for work that runs behind the map: structure review, proposals, AI drafts, titles and merge. */
export class BackgroundBars {
  constructor(private readonly host: BackgroundBarsHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get path(): string {
    return this.session.path;
  }
  private get notes(): MapSession["notes"] {
    return this.session.notes;
  }
  private get reviewControl(): StructureReviewControl {
    return this.host.reviewControl();
  }
  private get outlineAi(): OutlineAiDraft {
    return this.host.outlineAi();
  }
  private get titleSuggest(): TitleSuggest {
    return this.host.titleSuggest();
  }
  private get mergeFlow(): MergeFlow {
    return this.host.mergeFlow();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  renderBackgroundBars(parent: HTMLElement): void {
    const review = this.reviewControl.structureReviewTask;
    if (review && review.mapPath === this.path) {
      const running = review.state === "running";
      const count = review.result?.suggestions.length ?? 0;
      renderBackgroundStatus(parent, {
        title: t(review.scopeId ? "ui.structure_review_branch" : "ui.structure_review_map"),
        value: running
          ? t("ui.structure_review_running")
          : review.state === "done"
            ? t("ui.structure_review_ready_0", count)
            : (review.message ?? ""),
        running,
        ...(running ? { onStop: () => this.reviewControl.stopStructureReview(review) } : {}),
        ...(review.state === "done" && review.result
          ? {
              review: {
                label: t("ui.structure_review_view_0", count),
                open: () => this.reviewControl.reopenStructureReview(review)
              }
            }
          : {}),
        onDismiss: () => {
          if (this.host.closed() || this.reviewControl.structureReviewTask !== review || review.mapPath !== this.path)
            return;
          this.reviewControl.structureReviewTask = null;
          this.host.render();
        }
      });
    }
    const proposals = this.reviewControl.treeProposalsOfMap().length;
    if (proposals)
      renderBackgroundStatus(parent, {
        title: t("ui.tree_proposals_bar_0", proposals),
        value: "",
        running: false,
        review: { label: t("ui.tree_proposals_view"), open: () => this.reviewControl.openTreeProposals() }
      });
    this.outlineAi.renderBar(parent);
    this.titleSuggest.renderBar(parent);
    const merge = this.mergeFlow.mergeDrafts.tasks.get(this.path);
    if (merge) {
      const names = merge.sources.map(source => this.notes.get(source.id)?.title ?? source.path);
      renderBackgroundStatus(parent, {
        title: t("ui.merge_bar_title"),
        value: names.join(t("ui.list_separator")),
        running: true,
        ...(merge.state === "running"
          ? {
              onStop: () => this.mergeFlow.mergeDrafts.stop(merge),
              stopLabel: t("ui.merge_stop"),
              detail: bar =>
                this.researchStageClock.renderTaskProgress(
                  bar,
                  parent,
                  this.noteRecord.taskProgressKey("merge", merge.mapPath)
                )
            }
          : {})
      });
    }
  }
}
