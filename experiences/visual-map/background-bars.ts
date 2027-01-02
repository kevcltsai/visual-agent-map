import { t } from "../../i18n";
import { runBox, runToggle } from "./run-box";
import { renderBackgroundStatus } from "../../ui/background-run";
import { type ConcludeMap } from "./conclude-map";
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
  conclude(): ConcludeMap;
}

/** The status bars under the toolbar for work that runs behind the map: tree proposals, AI drafts, titles, the upper cards' sentences and merge. */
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
    const proposals = this.reviewControl.treeProposalsOfMap().length;
    if (proposals && !this.reviewControl.treeProposalsClosed())
      renderBackgroundStatus(runBox(parent, "proposals", "rests"), {
        title: t("ui.tree_proposals_bar_0", proposals),
        value: "",
        running: false,
        review: { label: t("ui.tree_proposals_view"), open: () => this.reviewControl.openTreeProposals() },
        onDismiss: () => this.reviewControl.closeTreeProposalsBar()
      });
    this.outlineAi.renderBar(parent);
    this.titleSuggest.renderBar(parent);
    this.host.conclude().renderBar(parent, this.researchStageClock);
    const merge = this.mergeFlow.mergeDrafts.tasks.get(this.path);
    if (merge) {
      const names = merge.sources.map(source => this.notes.get(source.id)?.title ?? source.path);
      const box = runBox(parent, "merge", "runs");
      const row = renderBackgroundStatus(box, {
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
                  box.createDiv("vam-run-details"),
                  this.noteRecord.taskProgressKey("merge", merge.mapPath)
                )
            }
          : {})
      });
      runToggle(row);
    }
  }
}
