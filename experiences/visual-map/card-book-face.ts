import { type MapSession } from "./session/map-session";
import { type BookChapterReview } from "./book-chapter-review";
import { type BookChapterRewrite } from "./book-chapter-rewrite";
import { type CardPaintPass } from "./card-paint-pass";
import { type BookStructurePanel } from "./book-structure-panel";
import { type RunAvailability } from "./run-availability";
import { type BookBar } from "./book-bar";
import { type BookStart } from "./book-start";
import { type ResearchStageClock } from "./research-stage-clock";
import { type MapCanvas } from "./map-canvas";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";
import { type MapDocument, type MapNode } from "../../map-model";
import { bookCardView, renderBookCardLabels, renderBookLeftOut } from "./book-pipeline-ui";
import { readBookPipeline, readPipelineStage } from "../../core/book-pipeline/model";
import { proofIsStale } from "./book-pipeline-review";
import { errorNotice } from "./note-style-picker";
import { openTagMenu, pressable, type TagStep } from "./tag-menu";
import { cardRevision } from "../../core/book-pipeline/machine";
import { setIcon } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { Note } from "../../repository";

export interface CardBookFaceHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardPaintPass(): CardPaintPass;
  bookStructurePanel(): BookStructurePanel;
  chapterReview(): BookChapterReview;
  runAvailability(): RunAvailability;
  bookBar(): BookBar;
  bookStart(): BookStart;
  researchStageClock(): ResearchStageClock;
  mapCanvas(): MapCanvas;
  selection(): TopicSelection;
  chapterRewrite(): BookChapterRewrite;
  uiParts(): UiParts;
  openCard(id: string): void;
}

/** What a picture-book map adds to a card's face. Any other map gets an empty view and draws nothing. */
export class CardBookFace {
  constructor(private readonly host: CardBookFaceHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardPaintPass(): CardPaintPass {
    return this.host.cardPaintPass();
  }
  private get bookStructurePanel(): BookStructurePanel {
    return this.host.bookStructurePanel();
  }
  private get chapterReview(): BookChapterReview {
    return this.host.chapterReview();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get bookBar(): BookBar {
    return this.host.bookBar();
  }
  private get bookStart(): BookStart {
    return this.host.bookStart();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get chapterRewrite(): BookChapterRewrite {
    return this.host.chapterRewrite();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  bookCardOf(node: MapNode, note: Note | undefined): ReturnType<typeof bookCardView> {
    // Once the owner accepted the book (phase done) the proof marks go away; same phase source as BookChapterRewrite.why.
    const bookDone =
      !!note &&
      this.runAvailability.hasBookPipelineFor(node.id) &&
      (() => {
        const read = this.map ? readBookPipeline(this.map) : undefined;
        if (read?.kind !== "usable") return false;
        return (this.plugin.getBookPipelineProgress(this.path ?? "")?.phase ?? read.data.phase) === "done";
      })();
    const bookStale = (() => {
      const read =
        note && this.map && this.runAvailability.hasBookPipelineFor(node.id) ? readBookPipeline(this.map) : undefined;
      if (read?.kind !== "usable") return false;
      return proofIsStale(
        note ?? { prompt: "", detail: "" },
        readPipelineStage(note?.pipelineStage) ?? "pending",
        node.id,
        read.data.runId,
        cardRevision(read.data, node.id)
      );
    })();
    const bookPlace =
      note && this.runAvailability.hasBookPipelineFor(node.id)
        ? (this.cardPaintPass.paintBookStructure
            ? this.cardPaintPass.paintBookStructure.value
            : this.bookStructurePanel.bookStructureNow()
          )?.placeOf(node.id)
        : undefined;
    const bookRerunning =
      !!note &&
      !!this.path &&
      this.runAvailability.hasBookPipelineFor(node.id) &&
      this.plugin.getBookPipelineProgress(this.path)?.rerun?.nodeId === node.id;
    const bookCard = bookCardView(
      note ?? {},
      bookDone,
      bookStale,
      this.chapterReview.isResolved(node.id),
      bookPlace,
      bookRerunning
    );
    return bookCard;
  }
  /** 接縫需看: read the chapter, or say its joins were looked at (the mark goes until a chapter beside it changes again). */
  private seamSteps(id: string): TagStep[] {
    const done = (ids: readonly string[]) => (): void => void this.confirmSeams(this.path, ids).catch(errorNotice);
    const all = this.seams();
    return [
      { title: t("ui.book_unfinished_open_chapter"), icon: "file-text", run: () => this.host.openCard(id) },
      { title: t("ui.book_seam_done"), icon: "check", run: done([id]) },
      ...(all.length > 1
        ? [{ title: t("ui.book_seam_done_all_0", all.length), icon: "check-check", run: done(all) }]
        : [])
    ];
  }
  /** One after another: a book takes one change at a time. */
  private async confirmSeams(path: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) await this.plugin.confirmBookSeam(path, id);
  }
  /** The chapters of the book that show 接縫需看 now. */
  private seams(): string[] {
    return (this.map?.nodes ?? [])
      .filter(node => {
        const note = this.notes.get(node.id);
        return !!note && this.runAvailability.hasBookPipelineFor(node.id) && this.bookCardOf(node, note).seam;
      })
      .map(node => node.id);
  }
  paintBookHeader(
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    bookCard: ReturnType<typeof bookCardView>
  ): void {
    // Picture-book labels: only on a map that has a usable `bookPipeline`; any other map draws nothing new.
    if (note && this.runAvailability.hasBookPipelineFor(node.id)) {
      // The step this card is in right now (memory only): the label says it, the clock runs from when the step began.
      const working = this.bookBar.bookWorkingStep(node.id, node.path);
      const lights = this.bookStart.bookLightsOf(node.id);
      // An author call this view runs itself is not in the runner's record: its writing light blinks too (the runner's own jobs
      // are in the model already, and only while a drive runs).
      const card =
        lights && working && !working.rerun && this.bookBar.bookAuthoring.has(node.path) && lights.write.state !== "run"
          ? { ...lights, write: { state: "run" as const, startedAt: working.startedAt } }
          : lights;
      renderBookCardLabels(
        header,
        bookCard,
        working
          ? {
              step: working.step,
              ...(working.rerun ? { rerun: true } : {}),
              track: element => {
                element.setText(this.researchStageClock.researchElapsedText(working.startedAt));
                this.researchStageClock.trackResearchElapsed(element, working.startedAt);
              }
            }
          : undefined,
        card
          ? {
              card,
              track: (element, startedAt) => {
                element.setText(this.researchStageClock.researchElapsedText(startedAt));
                this.researchStageClock.trackResearchElapsed(element, startedAt);
              }
            }
          : undefined,
        seam => pressable(seam, at => openTagMenu(at, t("ui.book_seam_reason"), this.seamSteps(node.id)))
      );
      const left = this.bookBar.bookLeftOut(node.id);
      if (left) renderBookLeftOut(header, left, left.into ? this.notes.get(left.into)?.title : undefined);
      // The card the run works on right now stands out on the map; a card no longer in the book fades (owner 2026-12-09).
      if (working) this.mapCanvas.cardEls.get(node.id)?.addClass("vam-book-working");
      if (left) this.mapCanvas.cardEls.get(node.id)?.addClass("vam-book-out");
    }
    // A picture-book card at gate 2 or when done: "rerun this card" always shown in the card header (the right-click item stays).
    const rerunWhy = this.selection.state.multiSelectMode ? undefined : this.chapterRewrite.why(node, true);
    if (rerunWhy !== undefined) {
      const rerun = this.uiParts.button(header, "", () => this.chapterRewrite.rerun(node));
      rerun.addClass("vam-node-rerun");
      setIcon(rerun.createSpan({ cls: "vam-node-rerun-icon" }), "refresh-cw");
      rerun.createSpan({ text: t("ui.book_panel_rerun_card") });
      const rerunName = t("ui.book_panel_rerun_card_0", note?.title ?? node.path);
      rerun.setAttr("aria-label", rerunName);
      rerun.setAttr("title", rerunName);
      if (rerunWhy) {
        rerun.disabled = true;
        rerun.setAttr("title", rerunWhy);
        rerun.setAttr("aria-description", rerunWhy);
      }
    }
  }
}
