import { movedPaths } from "../../core/moved-paths";
import { openNoteVersion } from "./old-version-open";
import { withoutBookTrees } from "../../core/book-tree";
import { cardSummary } from "../../core/deep-summary";
import { webBasisNow } from "../../core/web-basis";
import { type MapSession } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type ResearchStageClock } from "./research-stage-clock";
import { type CardMarks } from "./card-marks";
import { type CardFit } from "./card-fit";
import { type CardTaskContext } from "./card-task-context";
import { type EdgeLayer } from "./edge-layer";
import { type CanvasHold } from "./canvas-hold";
import { type CardCoverLayer } from "./card-cover-layer";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note, isPlaceholder } from "../../repository";
import { type NoteWriteRecord, TASK_PROGRESS_PREFIX } from "./note-write-record";
import { type HoverCard } from "./hover-card";
import { t } from "../../i18n";
import { type ResearchProgress } from "./research-progress";
import type { StepPaint } from "./step-paint";
import type { UiParts } from "./ui-parts";
import type VisualAgentMapPlugin from "../../main";
import { setIcon } from "obsidian";
import type { HistoryTravel } from "./history-travel";
import type { ResearchBar } from "./research-bar";
import type { BookBar } from "./book-bar";
import {
  ABOUT_TEXT,
  cardsIn,
  isEarlier,
  justDoneOf,
  RunLeftModal,
  textMark,
  type LeftItem,
  type LeftKind,
  type RunLeftActions,
  type AiDraft,
  type DraftPlace
} from "./just-done";
import { openAiDraft } from "./merge-draft-modal";
import { holdsKeptLines } from "../../core/steps/task/merge-check";
import { errorNotice } from "./note-style-picker";
import type { ResearchStatus } from "./research-status";
import type { NoteCheckHere } from "./note-check-view";
import type { RunClock } from "./cards-progress";

export interface ResearchPaintHost {
  session(): MapSession;
  closed(): boolean;
  mapCanvas(): MapCanvas;
  noteRecord(): NoteWriteRecord;
  researchStageClock(): ResearchStageClock;
  plugin(): VisualAgentMapPlugin;
  hoverPreview(): HoverCard;
  cardMarks(): CardMarks;
  cardFit(): CardFit;
  cardContext(): CardTaskContext;
  edgeLayer(): EdgeLayer;
  canvasHold(): CanvasHold;
  cardCoverLayer(): CardCoverLayer;
  /** How far the research that runs on the open map is, and what stops it; null when none runs. */
  researchRun(): ResearchMeter | null;
  /** The view: `revealPath` opens folded branches, selects the card and centres it. */
  owner(): {
    revealPath(path: string): Promise<boolean>;
    readonly uiParts: Pick<UiParts, "newMenu" | "openMapModal" | "iconButton">;
    readonly researchStatus: ResearchStatus;
    /** A card changed where it stands is told to it. */
    readonly stepPaint: Pick<StepPaint, "touched">;
    readonly bookBar: Pick<BookBar, "showsBookBar">;
    readonly noteCheck: Pick<NoteCheckHere, "render" | "unchecked" | "startMany">;
    readonly historyTravel: Pick<HistoryTravel, "undoStep" | "offeredByReply">;
    readonly researchBar: Pick<
      ResearchBar,
      "proofOffered" | "chooseProof" | "finishRest" | "chooseAgain" | "numberFix"
    >;
  };
}
export interface ResearchMeter {
  done: number;
  total: number;
  /** Only for a research of picked cards: the header's button is the Stop of 全部研究. */
  stop?: () => void;
}

/** A saved summary on a card: the first sentence of a 深摘要, with the whole text as its tooltip. */
export function paintSummary(el: HTMLElement | null | undefined, summary: string): void {
  if (!el) return;
  el.removeClass("is-preview");
  el.setText(cardSummary(summary));
  el.title = summary;
}

/** Running research on the cards already drawn: the stage chip, the searches and the streaming summary, and the header's meter. */
export class ResearchPaint {
  constructor(private readonly host: ResearchPaintHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get hoverPreview(): HoverCard {
    return this.host.hoverPreview();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get cardFit(): CardFit {
    return this.host.cardFit();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get edgeLayer(): EdgeLayer {
    return this.host.edgeLayer();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get cardCoverLayer(): CardCoverLayer {
    return this.host.cardCoverLayer();
  }
  researchRenderTimer: number | null = null;
  onResearchProgress(path: string): void {
    // Before the returns below: the card may be gone, or another map open, when its work ends.
    if (!this.plugin.researchProgress.get(path)) this.researchStageClock.hush(path);
    if (this.closed || !this.map || !this.mapCanvas.stageEl) return;
    if (path.startsWith(TASK_PROGRESS_PREFIX)) {
      const kind = movedPaths.same(path, this.noteRecord.taskProgressKey("integration"))
        ? "integration"
        : movedPaths.same(path, this.noteRecord.taskProgressKey("merge"))
          ? "merge"
          : null;
      if (!kind) return;
      this.researchStageClock.paintTaskPreview(path);
      // The labels end in punctuation ("Merging:", "…") that the "{0}: {1}" announcement would double.
      this.researchStageClock.announceStage(
        path,
        t(kind === "integration" ? "ui.integration_running" : "ui.merge_bar_title").replace(/\s*[:：…]+\s*$/u, "")
      );
      if (
        this.researchStageClock.researchSig(this.plugin.researchProgress.get(path)) !==
        (this.researchStageClock.researchSigs.get(path) ?? "")
      )
        this.scheduleResearchRender();
      return;
    }
    const shown = this.map.nodes.find(node => movedPaths.same(node.path, path));
    if (!shown) return;
    this.hoverPreview.paintHoverResearch();
    const card = this.mapCanvas.cardEls?.get(shown.id);
    const height = card?.offsetHeight;
    this.host.owner().stepPaint.touched(shown.id);
    this.paintCardPreview(path);
    this.paintCardSources(path);
    // A source list or a preview that made the card taller gets its room now, not at the next redraw.
    if (card && card.offsetHeight !== height) {
      this.edgeLayer.drawEdges();
      this.cardFit.settleCardHeights();
    }
    this.researchStageClock.announceResearchStage(path);
    const progress = this.plugin.researchProgress.get(path);
    const sig = this.researchStageClock.researchSig(progress);
    const drawn = this.researchStageClock.researchSigs.get(path) ?? "";
    if (sig !== drawn && !this.paintCardStage(path, progress, drawn, sig)) this.scheduleResearchRender();
  }
  /**
   * A stage or query change inside a running research only changes the chip text, so the card is patched in place
   * instead of redrawing the map. Returns false when the full redraw is still needed (begin, end, slow, resend, charts,
   * or no chip to patch).
   */
  private paintCardStage(path: string, progress: ResearchProgress | undefined, drawn: string, sig: string): boolean {
    if (!progress || !drawn || !sig) return false;
    // Everything after the stage and the query: slow, resend, model and step; a change there redraws the card.
    const flags = (value: string): string => value.split("|").slice(2).join("|");
    const stageOf = (value: string): string => value.split("|")[0];
    if (flags(drawn) !== flags(sig) || stageOf(drawn) === "charts" || stageOf(sig) === "charts") return false;
    const node = this.map?.nodes.find(item => movedPaths.same(item.path, path));
    const card = node && this.mapCanvas.cardEls?.get(node.id);
    if (!node || !card) return true; // not drawn (collapsed): nothing to repaint
    const stageEl = card.querySelector<HTMLElement>(".vam-research-stage");
    if (!stageEl) return false;
    const oldText = stageEl.textContent ?? "";
    const before = card.offsetHeight; // before the chip text changes: the header may wrap to another height
    // A card that lists its searches shows the query there, not in the chip.
    const text = this.researchStageClock.researchStageText(progress, !card.querySelector(".vam-card-sources"));
    stageEl.setText(text);
    stageEl.setAttr("title", text);
    const named = this.cardMarks.cardName(card);
    if (named && oldText) {
      const at = named.lastIndexOf(oldText);
      if (at >= 0) this.cardMarks.labelCard(card, named.slice(0, at) + text + named.slice(at + oldText.length));
    }
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
    if (card.offsetHeight !== before) {
      this.edgeLayer.drawEdges();
      this.cardFit.settleCardHeights();
    }
    this.researchStageClock.researchSigs.set(path, sig);
    return true;
  }
  /** A full redraw as soon as no card is dragged and no field is typed in. */
  scheduleResearchRender(): void {
    if (this.researchRenderTimer !== null) return;
    this.researchRenderTimer = window.setTimeout(() => {
      this.researchRenderTimer = null;
      if (this.closed) return;
      // Like AIM progress: never interrupt a drag or an open input; try again shortly instead.
      const typing = this.mapCanvas.typingInField();
      if (this.canvasHold.dragging || typing || this.mapCanvas.pointerHeld) this.scheduleResearchRender();
      else if (this.mapCanvas.pace.slow) this.mapCanvas.renderForRun();
      else this.mapCanvas.renderPreservingFocus();
    }, 150);
  }
  /**
   * Streams the summary preview into the card itself. Text only: no render, nothing is saved. Once the preview is gone
   * (Stop, stale, failure, a retraction) the stored summary comes back; success is drawn by the note refresh.
   */
  /**
   * Whether a card lists the searches and pages of its running research: only before the answer preview arrives, and only
   * on a card with no summary of its own to show (a stored summary stays as it is).
   */
  cardShowsSources(progress: ResearchProgress | undefined, note: Note | undefined): progress is ResearchProgress {
    return (
      !!progress &&
      progress.stage !== "charts" &&
      !progress.preview?.summary &&
      !!(progress.sources?.length || (progress.stage === "searching" && progress.query)) &&
      (!note || !note.summary.trim() || isPlaceholder(note.summary))
    );
  }
  /** Adds, refreshes or removes a card's source list in place as its research reports searches and pages. */
  private paintCardSources(path: string): void {
    const node = this.map?.nodes.find(item => movedPaths.same(item.path, path));
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const progress = this.plugin.researchProgress?.get(path);
    let list = card.querySelector<HTMLElement>(".vam-card-sources");
    if (!this.cardShowsSources(progress, this.notes.get(node.id))) {
      if (!list) return;
      list.remove();
      this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
      return;
    }
    if (!list) {
      const title = card.querySelector<HTMLElement>(".vam-card-title");
      if (!title) return;
      card.querySelector(".vam-card-loading-bars")?.remove();
      list = card.createEl("ul", { cls: "vam-card-sources" });
      (card.querySelector(".vam-ai-question") ?? title).after(list);
    }
    this.hoverPreview.fillCardSources(list, progress);
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
  }
  private paintCardPreview(path: string): void {
    const node = this.map?.nodes.find(item => movedPaths.same(item.path, path));
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    let summary = card.querySelector<HTMLElement>(".vam-card-summary");
    const text = this.plugin.researchProgress?.get(path)?.preview?.summary;
    if (text) {
      if (!summary && title) {
        summary = card.createEl("p", { cls: "vam-card-summary" });
        (card.querySelector(".vam-ai-question") ?? title).after(summary);
        this.cardCoverLayer.arrangeCardCover(card);
      }
      if (!summary) return;
      this.paintPreviewLabel(card, true);
      if (!summary.hasClass("is-preview")) this.hoverPreview.fillCardPreview(summary, text, false);
      else {
        summary.querySelector<HTMLElement>(".vam-card-preview-text")?.setText(text);
        summary.title = text;
      }
      this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
      return;
    }
    this.paintPreviewLabel(card, false);
    if (!summary?.hasClass("is-preview")) return;
    const note = this.notes.get(node.id);
    if (!note || isPlaceholder(note.summary)) summary.remove();
    else {
      paintSummary(summary, note.summary);
    }
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
  }
  /** The header's grey "Preview · not saved yet" label while a card streams an unsaved summary (V3.3 P1.2). */
  paintPreviewLabel(card: HTMLElement, on: boolean): void {
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const old = header?.querySelector<HTMLElement>(".vam-status-preview");
    if (!header || on === !!old) return;
    if (old) {
      old.remove();
      return;
    }
    const label = header.createSpan({ cls: "vam-status vam-status-preview", text: t("ui.card_state_preview") });
    const check = header.querySelector<HTMLElement>(":scope > input");
    if (check) check.after(label);
    else header.prepend(label);
  }
  /**
   * After cards were refreshed in place: the edges, and the header's meter redrawn alone (no map redraw, so a field being
   * typed in stays).
   */
  follow(drawn: boolean, root: HTMLElement, plain: { done: number; total: number } | null): void {
    if (drawn) this.edgeLayer.drawEdges();
    const old = root.querySelector<HTMLElement>(".vam-research-progress");
    if (old) this.redrawMeter(old, plain);
  }
  /** The cards marked as just done changed on this map: the cards and the meter follow, without a redraw of the map. */
  followDone(mapId: string): void {
    if (this.closed || this.map?.id !== mapId || !this.mapCanvas.stageEl) return;
    // Drawn again under a pressed button, the line would lose its click.
    if (this.mapCanvas.pointerHeld) {
      if (this.doneWaits === null)
        this.doneWaits = window.setTimeout(() => {
          this.doneWaits = null;
          this.followDone(mapId);
        }, 50);
      return;
    }
    this.cardMarks.paintJustDone();
    if (this.meter?.el.isConnected) this.redrawMeter(this.meter.el, this.meter.plain);
  }
  private doneWaits: number | null = null;
  private meter: { el: HTMLElement; plain: { done: number; total: number } | null } | null = null;
  private redrawMeter(old: HTMLElement, plain: { done: number; total: number } | null): void {
    const toolbar = old.parentElement;
    if (!toolbar) return;
    // A button in the meter keeps the keyboard when the meter is drawn again.
    const buttons = Array.from(old.querySelectorAll<HTMLElement>(".vam-research-progress-open"));
    const held = buttons.indexOf(old.ownerDocument?.activeElement as HTMLElement);
    this.renderResearchProgress(toolbar, plain);
    const fresh = toolbar.lastElementChild!;
    old.replaceWith(fresh);
    if (held >= 0) fresh.querySelectorAll<HTMLElement>(".vam-research-progress-open")[held]?.focus();
  }
  /**
   * `plain`: how far 全部改寫 is, shown where research shows how many it runs; so is 深摘要. `book`: a picture book shows its own bar here, so
   * the meter is left out; only what a research says of the text it wrote is told, which nothing else on such a map says.
   */
  renderResearchProgress(
    parent: HTMLElement,
    plain: { done: number; total: number } | null,
    book = this.host.owner().bookBar.showsBookBar()
  ): void {
    const allNodes = this.map?.nodes ?? [];
    // Book cards are not researched: only the research tree is looked at.
    const nodes = withoutBookTrees(allNodes);
    const progress = parent.createDiv("vam-research-progress");
    this.meter = { el: progress, plain };
    this.renderSaved(progress);
    this.host.owner().noteCheck.render(progress, this.researchStageClock);
    if (book) return this.renderRunLeft(progress, nodes, ABOUT_TEXT);
    // Only while 全部研究 runs, and only that run (owner 2026-12-23: a standing count of researched cards is not needed). A full count
    // would read as finished, so the last closing steps show none.
    const run = this.host.researchRun();
    if (run) this.renderRun(progress, run);
    else this.renderDone(progress);
    this.host.owner().researchBar.numberFix.paint(progress, nodes, this.researchStageClock);
    this.renderRunLeft(progress, nodes);
    const { outlineLevels } = this.host.cardMarks();
    const running = (text: string, clock: RunClock | null): void => {
      progress.addClass("has-run", "has-clock");
      const line = progress.createSpan({ cls: "vam-status vam-status-running", text });
      this.researchStageClock.showRun(line, clock);
    };
    if (plain) running(t("ui.plain_writing_0_1", plain.done, plain.total), outlineLevels.plainClock());
    const outline = outlineLevels.outlineProgress();
    if (outline)
      running(
        t(
          outline.looking ? "ui.research_outline_looking_0_1" : "ui.research_outline_progress_0_1",
          outline.done,
          outline.total
        ),
        outlineLevels.outlineClock()
      );
  }
  /** While a research runs: how far it is, in the place where the finished cards are counted after it. */
  private renderRun(parent: HTMLElement, run: ResearchMeter): void {
    parent.addClass("has-run");
    if (run.done < run.total) this.renderCount(parent, run.done, run.total);
    const { stop } = run;
    if (!stop) return;
    parent
      .createEl("button", { cls: "vam-research-progress-stop", text: t("ui.stop_research"), attr: { type: "button" } })
      .addEventListener("click", () => stop());
  }
  /**
   * 「已另存成新卡：… ✕」: what the last press that saves something from the chat made. Its name goes to the card or opens the note; doing
   * that, the ✕ or an undo takes it away. In orange, why nothing was saved: a press puts it away, and the button in the chat is there to try again.
   */
  private renderSaved(parent: HTMLElement): void {
    if (!this.map) return;
    const { id: mapId, nodes } = this.map;
    const store = justDoneOf(this.plugin);
    const saved = store.savedOn(mapId);
    if (!saved) return;
    let label: string,
      go = (): void => {};
    if ("failed" in saved)
      label = t(saved.failed === "card" ? "ui.saved_card_failed_0" : "ui.map_chat_save_failed_0", saved.why);
    else if ("id" in saved) {
      const node = nodes.find(({ id }) => id === saved.id);
      if (!node) return;
      label = t("ui.saved_card_0", this.notes.get(node.id)?.title ?? "");
      go = () => void this.host.owner().revealPath(node.path);
    } else {
      const { path } = saved;
      const { vault, workspace } = this.plugin.app;
      if (!vault.getAbstractFileByPath(path)) return;
      label = t("ui.saved_chat_0", path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""));
      go = () => void workspace.openLinkText(path, "", "tab").catch((error: unknown) => errorNotice(error));
    }
    parent.addClass("has-run");
    const clear = (): void => store.tellSaved(mapId, null);
    const chip = parent.createDiv(`vam-research-rest vam-saved-card${"failed" in saved ? " is-failed" : ""}`);
    chip
      .createEl("button", { text: label, attr: { type: "button", title: label, dir: "auto" } })
      .addEventListener("click", () => {
        clear();
        go();
      });
    const close = t("ui.close");
    chip
      .createEl("button", {
        cls: "vam-just-done-close",
        text: "✕",
        attr: { type: "button", title: close, "aria-label": close }
      })
      .addEventListener("click", clear);
  }
  /** 「● 8 ✕」: the just written cards nobody opened yet. A press marks them all as seen. */
  private renderDone(parent: HTMLElement): void {
    if (!this.map) return;
    const mapId = this.map.id;
    const store = justDoneOf(this.plugin);
    const step = store.stepOf(mapId);
    this.renderRest(parent);
    const cards = store.cards(mapId, this.map.nodes, this.notes);
    const { length } = cards;
    if (!length) return;
    parent.addClass("has-run");
    const label = t("ui.just_done_0", length);
    const button = parent.createEl("button", {
      cls: "vam-just-done",
      attr: { type: "button", title: label, "aria-label": label }
    });
    button.createSpan({ cls: "vam-just-done-dot" });
    button.createSpan({ text: String(length) });
    button.createSpan({ cls: "vam-just-done-close", text: "✕" });
    button.addEventListener("click", () => store.seeAll(mapId));
    // A full research does not compare what it wrote with the pages: whether that is worth it is the user's to say.
    const { noteCheck } = this.host.owner();
    const unchecked = noteCheck.unchecked(cards);
    if (unchecked.length)
      parent
        .createEl("button", {
          cls: "vam-just-done-check",
          text: t("ui.note_check"),
          attr: { type: "button", title: t("ui.note_check_written_0", unchecked.length) }
        })
        .addEventListener("click", () => noteCheck.startMany(unchecked));
    if (!step || !this.host.session().history.stepsBackTo(step)) return;
    // One 「復原」 at a time: the one beside the reply that did it, while the chat shows that reply.
    if (this.host.owner().historyTravel.offeredByReply(step)) return;
    const undo = parent.createEl("button", { cls: "vam-just-done-undo", attr: { type: "button" } });
    setIcon(undo.createSpan(), "undo-2");
    undo.createSpan({ text: t("ui.undo") });
    undo.addEventListener("click", () => {
      store.seeAll(mapId);
      this.host.owner().historyTravel.undoStep(step);
    });
  }
  /** 「把剩下 N 張做完」: the last research was closed before it was through. */
  private renderRest(parent: HTMLElement): void {
    const { id: mapId, nodes } = this.map!;
    const store = justDoneOf(this.plugin);
    const rest = store.restOf(mapId, nodes);
    if (!rest) return;
    parent.addClass("has-run");
    const chip = parent.createDiv("vam-research-rest");
    chip
      .createEl("button", { text: t("ui.research_rest_0", rest.ids.length), attr: { type: "button" } })
      .addEventListener("click", () => this.host.owner().researchBar.finishRest());
    const close = t("ui.close");
    chip
      .createEl("button", {
        cls: "vam-just-done-close",
        text: "✕",
        attr: { type: "button", title: close, "aria-label": close }
      })
      .addEventListener("click", () => store.dropRest(mapId));
  }
  /** 「N 件要看」: what the last research left for the user, and every card whose last research failed. Beside it 「N 張換了新內容 ✕」, only for reference. */
  private renderRunLeft(parent: HTMLElement, nodes: readonly MapNode[], only?: ReadonlySet<LeftKind>): void {
    if (!this.map) return;
    const { id: mapId } = this.map;
    const store = justDoneOf(this.plugin);
    const failedNow = nodes
      .filter(
        node =>
          this.notes.get(node.id)?.status === "error" && !this.plugin.topicRuns.noteRuns.holds(node.path, "researching")
      )
      .map((node): LeftItem => {
        const why = this.notes.get(node.id)?.lastError;
        return { kind: "failed", id: node.id, ...(why ? { why } : {}) };
      });
    const quiet = store.quietOf(mapId);
    if (quiet.size) {
      const failing = new Set(failedNow.map(item => item.id));
      // A note that is still being read says nothing yet.
      const over = nodes.filter(({ id }) => quiet.has(id) && !failing.has(id) && this.notes.has(id));
      if (over.length)
        store.failedNoMore(
          mapId,
          over.map(({ id }) => id)
        );
    }
    const byId = new Map(nodes.map(node => [node.id, node]));
    // These are about the text that run wrote: gone once it was undone or written anew, not told while that goes on.
    const all = store.left(mapId, nodes, failedNow).filter(({ kind, id, before }) => {
      if (only && !only.has(kind)) return false;
      if (!ABOUT_TEXT.has(kind)) return true;
      const node = byId.get(id);
      if (node && this.plugin.topicRuns.noteRuns.holds(node.path, "researching")) return false;
      const note = this.notes.get(id);
      if (!note) return true;
      if (kind === "kept") return holdsKeptLines(note.detail);
      return kind === "no-web" ? webBasisNow(note) === "memory" : textMark(note) !== before;
    });
    // Of every tree, also while a picture book hides the rest of the row: a merge or a research of any card can leave one.
    const drafts = store.draftsOn(mapId, this.map.nodes);
    const hasDraft = ({ kind, id }: LeftItem): boolean => kind === "failed" && drafts.has(id);
    if (!all.length && !drafts.size) return;
    parent.addClass("has-run");
    const items = [
      ...[...drafts.keys()].map((id): LeftItem => ({ kind: "draft", id })),
      ...all.filter(item => !isEarlier(item) && !hasDraft(item))
    ];
    const replaced = all.filter(isEarlier);
    const owner = this.host.owner();
    const show = (id: string): void => {
      const node = this.map?.nodes.find(item => item.id === id);
      if (node) void owner.revealPath(node.path);
    };
    const open = (rows: readonly LeftItem[], ends: Pick<RunLeftActions, "seen" | "quiet">): void => {
      owner.uiParts.openMapModal(
        new RunLeftModal(this.plugin.app, rows, {
          titleOf: id => this.notes.get(id)?.title ?? "",
          show,
          openBackup: path =>
            void this.plugin.noteBackups.find(path).then(kept => openNoteVersion(this.plugin.app, kept), errorNotice),
          openDraft: id => {
            const draft = drafts.get(id);
            if (draft) this.openDraft(mapId, draft);
          },
          sawUnsure: id => store.sawUnsure(mapId, id),
          again: id => owner.researchStatus.researchAgain(id),
          ...(this.plugin.feedback?.available ? { report: why => this.plugin.feedback.report(why) } : {}),
          lookUp: ids => {
            if (!owner.researchBar.chooseAgain(ids)) owner.researchStatus.researchAgain(...ids);
          },
          proofread: owner.researchBar.proofOffered() ? () => owner.researchBar.chooseProof() : null,
          retry: (el, close) => owner.researchStatus.renderRetry(el, close),
          ...ends
        })
      );
    };
    if (items.length)
      parent
        .createEl("button", {
          cls: "vam-research-progress-open",
          text: t("ui.run_left_0", cardsIn(items)),
          attr: { type: "button", "aria-haspopup": "dialog" }
        })
        .addEventListener("click", () =>
          open(items, {
            seen: went => store.sawList(mapId, went, only),
            quiet: () => {
              store.dropDraft(mapId);
              // In a book's map only what is said of the text was in the list.
              if (only) return store.sawList(mapId, undefined, only);
              store.dropLeft(
                mapId,
                items.filter(item => item.kind === "failed").map(item => item.id)
              );
            }
          })
        );
    if (!replaced.length) return;
    const chip = parent.createDiv("vam-research-rest vam-run-replaced");
    const label = t("ui.run_replaced_0", cardsIn(replaced));
    chip
      .createEl("button", {
        text: label,
        attr: { type: "button", title: label, "aria-haspopup": "dialog" }
      })
      .addEventListener("click", () =>
        open(replaced, { seen: () => {}, quiet: () => store.dropReplaced(mapId, only) })
      );
    const close = t(replaced.some(item => item.backup) ? "ui.run_replaced_close" : "ui.run_left_quiet");
    chip
      .createEl("button", {
        cls: "vam-just-done-close",
        text: "✕",
        attr: { type: "button", title: close, "aria-label": close }
      })
      .addEventListener("click", () => store.dropReplaced(mapId, only));
  }
  /** The window of an AI text that was not written because its card had changed. */
  openDraft(mapId: string, draft: AiDraft): void {
    const owner = this.host.owner();
    const place = (): DraftPlace => ({ map: this.map, noteRecord: this.noteRecord, origin: owner });
    openAiDraft({ plugin: this.plugin, uiParts: owner.uiParts, place }, mapId, draft);
  }
  private renderCount(parent: HTMLElement, done: number, total: number): void {
    const label = t("ui.research_progress_0_of_1", done, total);
    parent.createSpan({ cls: "vam-research-progress-label", text: label });
    const track = parent.createDiv("vam-research-progress-track");
    track.setAttr("role", "progressbar");
    track.setAttr("aria-valuemin", "0");
    track.setAttr("aria-valuemax", String(total));
    track.setAttr("aria-valuenow", String(done));
    track.setAttr("aria-label", label);
    track.createDiv("vam-research-progress-fill").style.width = `${(done / total) * 100}%`;
  }
}
