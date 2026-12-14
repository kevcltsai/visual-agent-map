import { type MergeDraftPorts, MergeDrafts, type ChatReplyStep, type MergeTask } from "./merge-drafts";
import { MergeDraftModal } from "./merge-draft-modal";
import { isTransactionError, type TransactionEntry } from "./map-transaction";
import { backgroundResultNotice } from "../../ui/background-run";
import { noteLanguageOf, t } from "../../i18n";
import { Notice } from "obsidian";
import { documentsSnapshot, type ReferenceGroup } from "../../ai/reference-materials";
import { type ModelChoice } from "../../ai/model-resolution";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { clone, descendants, type MapDocument, type MapNode, retargetRelationsToTopic } from "../../map-model";
import { History } from "../../map-history";
import {
  checkMergePreservation,
  withoutPlainCounts,
  findingList,
  withSourceSupplement,
  type MergeCheckResult
} from "../../core/steps/task/merge-check";
import { mergeGoalTask } from "./steps/fragments";
import {
  type Note,
  type NotePatch,
  type Repository,
  isPlaceholder,
  type TopicAppearanceChange
} from "../../repository";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import { dedupeImageEmbeds } from "../../core/image-keys";
import type { AiResult } from "../../ai/types";
import { aiLockedError, type AiLockReason } from "../../core/ai-lock";
import { aiWriteGate } from "../../core/ai-write-gate";
import {
  hasMergeContent,
  mergedAiLocked,
  sharedMergeAppearance,
  mergedDetail,
  bookMergeStampRaw,
  mergedStatus,
  mergeEligibility,
  MergeTopicsModal,
  resolveMergeModel,
  type MergeEligibility
} from "./merge-topics";
import type { TopicSelection } from "./topic-selection";
import type { Action } from "./session/map-session";
import type { RunStyle } from "../../ai/note-style-store";
import type { Transaction } from "./map-transaction";
import type { ContentLanguage } from "../../i18n";
import { formatIssuesPatch } from "./note-write-helpers";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** How long the "merged, can undo" Notice stays, so its Undo button can be used. */
export const MERGE_DONE_NOTICE_MS = 15000;
/** How many found items the failed merge's Notice and chat line list (View draft lists them all). */
const MERGE_FINDINGS_NOTICE_LIMIT = 5;

/** What merging needs from the map view. */
export interface MergeHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  closed(): boolean;
  notes(): Map<string, Note>;
  selection(): TopicSelection;
  history(): History<Action>;
  locks: {
    held(node: MapNode, except?: MergeTask): boolean;
    reason(ids: string[], targetId?: string | null, fresh?: ReadonlyMap<string, Note>): AiLockReason | null;
  };
  freshNotes(): Promise<Map<string, Note>>;
  queue: {
    enqueue(work: () => Promise<void>): void;
    travel(redo: boolean): Promise<void>;
  };
  paint: {
    render(): void;
    refreshPlan(): void;
    focus(node: MapNode): void;
    contentEl(): HTMLElement;
    progress(task: MergeTask): ReturnType<MergeDraftPorts["progress"]>;
  };
  style: {
    cached(language: ContentLanguage, options?: { notify?: boolean }): RunStyle;
    load(language: ContentLanguage): Promise<RunStyle>;
    refresh(): Promise<void>;
  };
  write: {
    hydrate(): Promise<unknown>;
    hasBookPipeline(): boolean;
    beginMapTransaction(): Transaction;
    arrangeBranch(map: MapDocument, parentId: string, movedIds: Set<string>, anchor: undefined): void;
  };
  sources: {
    topicReferenceGroup(
      sources: { id: string; path: string }[],
      strength: "strong",
      options: { origin: boolean }
    ): Promise<ReferenceGroup>;
    readMapSourceGroups(signal: AbortSignal): Promise<ReferenceGroup[]>;
  };
}

/** Merging topics of a map: the dialog, the AI merge with its content check, the writes and their undo. */
export class MergeFlow {
  /** A merge dialog is open or its write is queued; a second Merge press (or the Enter that confirmed) is ignored. */
  mergeOpen = false;
  readonly mergeDrafts: MergeDrafts;
  /** The Notice of the last merge whose content check failed (it stays until dismissed); hidden when its draft goes. */
  mergeFailureNotice: Notice | undefined;
  /** Prerequisite links the last merge or merge-style removal dropped because they would have closed a cycle (read by the notice that reports it). */
  private lastDroppedCycles = 0;
  /** Relations the last merge dropped because the merged topic already had one with the same other topic (one relation per pair, decision 37). */
  private lastDroppedSamePair = 0;
  constructor(private readonly host: MergeHost) {
    this.mergeDrafts = new MergeDrafts({
      path: () => this.path,
      closed: () => this.closed,
      changed: () => {
        this.host.paint.render();
        // A waiting card's Adopt follows the merge lock (greyed with the reason while merging, back when it ends).
        this.host.paint.refreshPlan();
      },
      language: () => this.plugin.settings.language,
      detailTemplate: language => this.host.style.cached(language, { notify: true }).template,
      progress: task => {
        return this.host.paint.progress(task);
      },
      snapshot: (sources, signal) => this.mergeSourceSnapshot(sources, signal),
      ask: (context, model, reasoning, signal, observer) =>
        // Each request is its own attempt of one entry: the repair request clears the first request's preview.
        this.plugin.askModel(context, model, reasoning, signal, undefined, undefined, undefined, observer),
      check: (task, result) => this.checkMergeResult(task, result),
      recordFailure: (label, error) => this.plugin.recordFailure(label, error),
      notice: message => new Notice(message),
      write: (task, result) => this.writeMergeDraft(task, result),
      failed: task => this.mergeDraftFailed(task)
    });
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get path(): string {
    return this.host.path();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** How many same-pair relations the latest merge dropped (0 when none). */
  droppedSamePairOfLastMerge(): number {
    return this.lastDroppedSamePair;
  }
  /** How many prerequisite links the latest merge dropped to avoid a cycle (0 when none); P4 reports it. */
  droppedCyclesOfLastMerge(): number {
    return this.lastDroppedCycles;
  }
  mergeCheck(ids: Iterable<string> = this.host.selection().state.multiSelected, except?: MergeTask): MergeEligibility {
    return mergeEligibility({
      ids,
      nodes: this.map?.nodes ?? [],
      hasNote: id => this.host.notes().has(id),
      busy: node => this.host.locks.held(node, except),
      livingNode: node => this.host.notes().get(node.id)?.aiCard === true
    });
  }
  /** Asks for the merged topic's name, then merges in the write queue (which checks everything again). */
  openMerge(
    ids: ReadonlySet<string> = this.host.selection().state.multiSelected,
    /** The tree proposal's merge: told once, true only when the merge really happened (not cancelled, not handed to the AI). */
    settled?: (merged: boolean) => void
  ): void {
    if (!this.map || this.mergeOpen || !ids.size) {
      settled?.(false);
      return;
    }
    // One AI merge per map: a running one is only reported.
    if (this.mergeDrafts.has(this.path)) {
      new Notice(t("ui.merge_locked"));
      settled?.(false);
      return;
    }
    const check = this.mergeCheck(ids);
    if (!check.ok) {
      new Notice(t(check.reason));
      settled?.(false);
      return;
    }
    const snapshot = {
      path: this.path,
      mapId: this.map.id,
      parentId: check.parentId,
      targetId: check.targetId,
      sources: check.sources.map(source => ({ id: source.id, path: source.path }))
    };
    // AI lock: a merge by hand stays possible, but the dialog offers no AI merge.
    const locked = !!this.host.locks.reason(
      check.sources.map(source => source.id),
      check.targetId
    );
    if (locked) new Notice(t("ui.ai_locked_notice"));
    const withContent =
      !locked &&
      hasMergeContent(
        check.sources.map(source => this.host.notes().get(source.id)),
        isPlaceholder
      );
    this.mergeOpen = true;
    new MergeTopicsModal(
      this.app,
      snapshot.sources.length,
      this.host
        .notes()
        .get((check.sources.find(source => this.host.notes().get(source.id)?.aiLocked) ?? check.sources[0]).id)
        ?.title ?? "",
      title =>
        this.host.queue.enqueue(async () => {
          let merged = false;
          try {
            await this.mergeSelected(title, snapshot);
            merged = snapshot.sources.every(
              source => source.id === check.targetId || !this.map?.nodes.some(node => node.id === source.id)
            );
          } finally {
            this.mergeOpen = false;
            settled?.(merged);
          }
        }),
      () => {
        this.mergeOpen = false;
        settled?.(false);
      },
      withContent
        ? {
            start: (title, started, signal) =>
              this.startMergeDraft(
                title,
                snapshot,
                () => {
                  started();
                  settled?.(false);
                },
                signal
              )
          }
        : undefined,
      check.targetId ? (this.host.notes().get(check.targetId)?.title ?? "") : undefined
    ).open();
  }
  /**
   * The model of a merged topic: the common parent's model like a new subtopic, else the workspace model. In parent mode
   * the parent topic itself is the one whose model counts.
   */
  private async mergeModel(parentId: string | null): Promise<ModelChoice> {
    const parent = parentId ? this.map?.nodes.find(node => node.id === parentId) : undefined;
    const current: ModelChoice = this.plugin.currentModelChoice();
    if (!parent) return current;
    const resolved = await this.plugin.repo.resolveTopicModel(parent.path, this.map ?? undefined);
    return {
      model: resolveMergeModel(resolved.model, current.model),
      reasoning: resolved.reasoning
    };
  }
  /**
   * Starts the AI merge from the dialog. The usage notice comes first (declining leaves the dialog open and starts
   * nothing); once accepted, `started` hides the dialog and the task lives on the cards and the status bar until the
   * merged result is written (no draft review). Resolves false when AI did not start.
   */
  async startMergeDraft(
    title: string,
    snapshot: {
      path: string;
      mapId: string;
      parentId: string | null;
      targetId?: string | null;
      sources: { id: string; path: string }[];
    },
    started: () => void,
    signal: AbortSignal,
    options: {
      keepTitle?: boolean;
      replyStep?: ChatReplyStep;
      appearance?: TopicAppearanceChange;
      failedLine?: (text: string) => void;
      referenceGroups?: ReferenceGroup[];
      /** The chat's stop signal: aborting it also stops the merge once it runs (the dialog stops through its own Stop). */
      stopWith?: AbortSignal;
    } = {}
  ): Promise<boolean> {
    const stillValid = (): boolean => {
      const check = this.mergeCheck(snapshot.sources.map(source => source.id));
      return (
        !this.closed &&
        !!this.map &&
        this.path === snapshot.path &&
        this.map.id === snapshot.mapId &&
        check.ok &&
        check.targetId === (snapshot.targetId ?? null) &&
        check.sources.every(node => snapshot.sources.find(source => source.id === node.id)?.path === node.path)
      );
    };
    const fresh = await this.host.freshNotes();
    if (snapshot.sources.some(source => fresh.get(source.id)?.aiCard === true)) {
      new Notice(t("ui.merge_living_node_convert"));
      return false;
    }
    if (
      this.host.locks.reason(
        snapshot.sources.map(source => source.id),
        snapshot.targetId,
        fresh
      )
    ) {
      new Notice(t("ui.ai_locked_notice"));
      return false;
    }
    // The run below and its content check read the styles from this one refresh (no await inside the run, so its timing stays).
    await this.host.style.refresh();
    if (!stillValid()) {
      new Notice(t("ui.merge_draft_stale"));
      return false;
    }
    const { model, reasoning } = await this.mergeModel(snapshot.targetId ?? snapshot.parentId);
    let began = false;
    const accepted = await this.plugin.confirmAiUsage(model, async () => {
      if (signal.aborted || !stillValid()) return;
      began = true;
      const task: MergeTask = {
        mapPath: snapshot.path,
        mapId: snapshot.mapId,
        mapTitle: this.map?.title ?? "",
        title,
        ...(options.keepTitle ? { keepTitle: true } : {}),
        ...(options.replyStep ? { replyStep: options.replyStep } : {}),
        ...(options.appearance ? { appearance: options.appearance } : {}),
        ...(options.failedLine ? { failedLine: options.failedLine } : {}),
        ...(options.referenceGroups?.length ? { referenceGroups: options.referenceGroups } : {}),
        sources: snapshot.sources,
        parentId: snapshot.parentId,
        targetId: snapshot.targetId ?? null,
        model,
        reasoning,
        sourceContent: "",
        controller: new AbortController(),
        state: "running"
      };
      options.stopWith?.addEventListener("abort", () => task.controller.abort(), { once: true });
      this.mergeDrafts.start(task, () => {
        this.mergeOpen = false;
        started();
        this.host.paint.render();
        this.host.paint.refreshPlan();
      });
      if (!this.mergeDrafts.failedDraft) {
        this.mergeFailureNotice?.hide();
        this.mergeFailureNotice = undefined;
      }
    });
    if (accepted && !began && !signal.aborted) new Notice(t("ui.merge_draft_stale"));
    return began;
  }
  /** The merged result is written (History, the chat reply's step, Undo Notice); the run itself lives in MergeDrafts. */
  private async writeMergeDraft(task: MergeTask, result: AiResult): Promise<void> {
    const previous = this.host.history().undoEntry;
    await this.confirmMergeDraft(task, result.summary, result.detail);
    let entry = this.host.history().undoEntry;
    // A merge the chat reply started joins that reply's step when the reply is still the newest one: one undo, one redo.
    let folded = false;
    const step = task.replyStep;
    if (step && entry && entry !== previous && previous === step.entry && this.host.history().dropTop(entry)) {
      await step.absorb(entry);
      entry = step.entry;
      folded = true;
    }
    const done = t("ui.merge_done_0", task.title);
    // The Undo button only while this merge is still the newest history step.
    if (entry && (entry !== previous || folded))
      backgroundResultNotice(
        done,
        {
          label: t("ui.undo"),
          open: () => {
            if (this.host.history().undoEntry === entry && !this.closed)
              this.host.queue.enqueue(() => this.host.queue.travel(false));
          }
        },
        MERGE_DONE_NOTICE_MS
      );
    else new Notice(done, MERGE_DONE_NOTICE_MS);
  }
  /** What the content check found, as lists (the same lists the repair request gets). */
  private mergeFindings(check: MergeCheckResult, limit?: number): string {
    const none = "";
    return [
      ...(check.missing.length ? [`${t("ui.merge_check_missing")}\n${findingList(check.missing, none, limit)}`] : []),
      ...(check.added.length ? [`${t("ui.merge_check_added")}\n${findingList(check.added, none, limit)}`] : [])
    ].join("\n");
  }
  /**
   * The content check still failed after the one repair: nothing was written and the cards are free again. The Notice (it
   * stays until dismissed) and the chat reply's result line say what is missing; Retry and View draft sit in the Notice.
   */
  private mergeDraftFailed(task: MergeTask): void {
    const check = task.check;
    if (!check) return;
    this.plugin.recordFailure(
      t("log.merge_check_warning"),
      `${task.title}: missing ${JSON.stringify(check.missing)}; added ${JSON.stringify(check.added)}`
    );
    // Where the focus was when the merge ended: View draft puts it back there when its window closes.
    const back = this.host.paint.contentEl()?.ownerDocument?.activeElement;
    const found = String(check.missing.length + check.added.length);
    this.showMergeFailure(task, back);
    const items = [...check.missing, ...check.added];
    const shown =
      items.slice(0, MERGE_FINDINGS_NOTICE_LIMIT).join(t("ui.list_separator")) +
      (items.length > MERGE_FINDINGS_NOTICE_LIMIT ? "…" : "");
    task.failedLine?.(t("ui.merge_check_failed_chat_0_1_2", task.title, found, shown));
  }
  /**
   * The failure Notice of the kept draft (it stays until dismissed). Pressing either button hides it, so it is shown again
   * when View draft closes or a Retry ends without starting, while that draft is still kept.
   */
  showMergeFailure(task: MergeTask, back: Element | null | undefined): void {
    const check = task.check;
    if (!check || this.closed || this.mergeDrafts.failedDraft !== task) return;
    const found = String(check.missing.length + check.added.length);
    this.mergeFailureNotice?.hide();
    this.mergeFailureNotice = backgroundResultNotice(
      `${t("ui.merge_check_failed_0_1", task.title, found)}\n${this.mergeFindings(check, MERGE_FINDINGS_NOTICE_LIMIT)}`,
      [
        { label: t("ui.merge_retry"), open: () => this.retryFailedMerge(task, back) },
        { label: t("ui.merge_view_draft"), open: () => this.viewFailedMergeDraft(task, back) }
      ],
      0
    );
  }
  /** The kept draft of a failed merge goes (the map is switched); its Notice goes with it. */
  dropFailedMergeDraft(): void {
    this.mergeDrafts.dropFailed();
    this.mergeFailureNotice?.hide();
    this.mergeFailureNotice = undefined;
  }
  /** Retry of a failed merge: the user's press only; it starts the merge again through the usage notice, as the dialog does. */
  retryFailedMerge(task: MergeTask, back: Element | null | undefined): void {
    if (this.closed || this.mergeDrafts.failedDraft !== task || this.path !== task.mapPath) {
      new Notice(t("ui.merge_draft_gone"));
      return;
    }
    if (this.mergeOpen || this.mergeDrafts.has(this.path)) {
      new Notice(t("ui.merge_locked"));
      this.showMergeFailure(task, back);
      return;
    }
    // A retry that did not start (usage declined, refused) leaves the draft kept: its Notice comes back. One that started
    // dropped the draft (same cards), so nothing stale is shown.
    const again = (): void => this.showMergeFailure(task, back);
    this.startMergeDraft(
      task.title,
      {
        path: task.mapPath,
        mapId: task.mapId,
        parentId: task.parentId,
        targetId: task.targetId,
        sources: task.sources
      },
      () => {},
      new AbortController().signal,
      {
        ...(task.keepTitle ? { keepTitle: true } : {}),
        ...(task.appearance ? { appearance: task.appearance } : {}),
        // The chat's merge keeps what it was started with: the turn's sources, the reply step and the failure line.
        ...(task.referenceGroups?.length ? { referenceGroups: task.referenceGroups } : {}),
        ...(task.replyStep ? { replyStep: task.replyStep } : {}),
        ...(task.failedLine ? { failedLine: task.failedLine } : {})
      }
    ).then(
      began => {
        if (!began) again();
      },
      error => {
        new Notice(this.plugin.recordFailure(t("log.merge_failed"), error));
        again();
      }
    );
  }
  /** The draft of a failed merge, read only and copyable; nothing can be applied from it. */
  viewFailedMergeDraft(task: MergeTask, back: Element | null | undefined): void {
    const draft = task.draft,
      check = task.check;
    if (this.closed || this.mergeDrafts.failedDraft !== task || !draft || !check) {
      new Notice(t("ui.merge_draft_gone"));
      return;
    }
    new MergeDraftModal(
      this.app,
      {
        title: task.title,
        findings: `${t("ui.merge_check_failed_0_1", task.title, String(check.missing.length + check.added.length))}\n${this.mergeFindings(check)}`,
        text: `${draft.summary}\n\n${draft.detail}`.trim()
      },
      () => {
        const earlier = back as HTMLElement | null | undefined;
        const target =
          earlier?.isConnected && earlier !== earlier.ownerDocument.body ? earlier : this.host.paint.contentEl();
        target.focus();
        this.showMergeFailure(task, back);
      }
    ).open();
  }
  /** The merged cards as one reference group, and the map's data sources, with the key that tells whether either changed. */
  private async mergeSourceSnapshot(
    sources: { id: string; path: string }[],
    signal: AbortSignal
  ): Promise<{ group: ReferenceGroup; mapGroups: ReferenceGroup[]; content: string }> {
    const group = await this.host.sources.topicReferenceGroup(sources, "strong", { origin: false });
    const mapGroups = await this.host.sources.readMapSourceGroups(signal);
    const content = mapGroups.length
      ? `${documentsSnapshot(group.documents)}\n${JSON.stringify(mapGroups.map(item => item.documents))}`
      : documentsSnapshot(group.documents);
    return { group, mapGroups, content };
  }
  /** Compares the merged summary and Detail with what the sources hold (numbers, links, embeds; no invented numbers). */
  private async checkMergeResult(task: MergeTask, result: AiResult): Promise<MergeCheckResult> {
    const notes = await Promise.all(
      task.sources.map(source => this.plugin.repo.readNote(source.path, this.map ?? undefined))
    );
    const sourceTexts = notes.flatMap(note => [note.summary, note.detail, note.newFindings]);
    const allowedTexts = task.sources.map(source => source.path);
    const logHeadings = this.host.style
      .cached(this.plugin.settings.language)
      .template.sections.filter(section => section.role === "log")
      .flatMap(section => [section.name, ...section.aliases]);
    // The preview is not part of the preserved text: a number in it that no source has drops the preview, never the merge.
    // Ordinary counts (a bare 0 to 10) are not compared here; percentages, amounts and multiples are.
    if (
      result.preview &&
      checkMergePreservation({
        sourceTexts,
        allowedTexts,
        logHeadings,
        mergedTexts: [withoutPlainCounts(result.preview)]
      }).added.length
    )
      result.preview = undefined;
    return checkMergePreservation({
      sourceTexts,
      sourceLinkTexts: notes.map(note => note.visualReferences),
      allowedTexts,
      logHeadings,
      mergedTexts: [result.summary, result.detail],
      mergedLinkTexts: result.visualReferences.map(reference => `${reference.imageUrl} ${reference.sourceUrl}`)
    });
  }
  /** Writes the AI merge result through the write queue, which checks the snapshot and the sources again. */
  private confirmMergeDraft(task: MergeTask, summary: string, detail: string): Promise<void> {
    const draft = task.draft;
    if (!draft) return Promise.reject(new Error(t("ui.merge_draft_stale")));
    return this.plugin.mutate(() =>
      this.mergeSelected(
        task.title,
        { path: task.mapPath, mapId: task.mapId, targetId: task.targetId, sources: task.sources },
        {
          summary,
          detail,
          ...(draft.preview && summary === draft.summary && detail === draft.detail ? { preview: draft.preview } : {}),
          visualReferences: draft.visualReferences,
          formatIssues: draft.formatIssues,
          sourceContent: task.sourceContent,
          supplement: task.supplementFailed ? null : (task.supplement ?? ""),
          task
        },
        task.appearance
      )
    );
  }
  /**
   * Replaces the selected sibling topics with one new topic: their Details become sections of the new Detail, their
   * notes go to Unassigned, their subtopics move under the new topic. One history step; a failure puts everything back.
   */
  async mergeSelected(
    title: string,
    snapshot: { path: string; mapId: string; targetId?: string | null; sources: { id: string; path: string }[] },
    content?: {
      summary: string;
      detail: string;
      /** The AI's own preview for this summary and Detail (absent when the text was edited or none came). */
      preview?: string;
      visualReferences: AiResult["visualReferences"];
      formatIssues: AiResult["formatIssues"];
      sourceContent: string;
      /** The data-source block: its text, "" for none, null when the request failed. */
      supplement?: string | null;
      task: MergeTask;
    },
    /** What the chat reply asked for the merged card (colour, markers, styles); written on top of what the sources share. */
    asked?: TopicAppearanceChange
  ): Promise<void> {
    // An AI result that no longer fits fails loudly and writes nothing (the caller forgets the task); the plain merge
    // just does nothing.
    const stale = (): never => {
      throw new Error(t("ui.merge_draft_stale"));
    };
    if (this.closed || !this.map || this.path !== snapshot.path || this.map.id !== snapshot.mapId) {
      if (content) stale();
      return;
    }
    if (content && (this.mergeDrafts.tasks.get(snapshot.path) !== content.task || content.task.state !== "applying"))
      stale();
    const check = this.mergeCheck(
      snapshot.sources.map(source => source.id),
      content?.task
    );
    if (!check.ok) {
      if (content) stale();
      new Notice(t(check.reason));
      return;
    }
    if (
      (snapshot.targetId ?? null) !== check.targetId ||
      check.sources.some(node => snapshot.sources.find(source => source.id === node.id)?.path !== node.path)
    ) {
      if (content) stale();
      new Notice(t("ui.merge_missing_note"));
      return;
    }
    const fresh = await this.host.freshNotes();
    if (check.sources.some(source => fresh.get(source.id)?.aiCard === true)) {
      if (content) throw new Error(t("ui.merge_living_node_convert"));
      new Notice(t("ui.merge_living_node_convert"));
      return;
    }
    // The late-result fence of the AI merge: a topic locked while the AI ran stops the write.
    if (
      content &&
      this.host.locks.reason(
        check.sources.map(source => source.id),
        check.targetId,
        fresh
      )
    )
      throw aiLockedError();
    const sources = check.sources,
      mapPath = this.path,
      repo = this.plugin.repo,
      before = clone(this.map),
      language = this.plugin.settings.language;
    // The sources must still be what the model was given (the shared AI write gate, version part). Compared here so a
    // changed source writes nothing at all, and again inside the commit, right before its first write, so an edit made
    // while the merge is being prepared abandons it too.
    const sourcesUnchanged = async (): Promise<void> => {
      if (!content) return;
      let latest = "";
      try {
        latest = (await this.mergeSourceSnapshot(sources, new AbortController().signal)).content;
      } catch {
        /* An unreadable source is a changed source. */
        latest = "\u0000unreadable";
      }
      if (aiWriteGate({ owned: true, version: { read: content.sourceContent, now: latest } }).length) stale();
    };
    await sourcesUnchanged();
    const beforeWrite = content ? sourcesUnchanged : undefined;
    if (check.targetId) return this.mergeIntoParent(title, check.sources, content, before, asked, beforeWrite);
    return this.mergeIntoNew({ title, check, sources, content, before, mapPath, repo, language, asked, beforeWrite });
  }
  /** Merge into a new card: the sources' notes are parked and their subtopics move under it. */
  private async mergeIntoNew(job: {
    title: string;
    check: Extract<MergeEligibility, { ok: true }>;
    sources: MapNode[];
    content: Parameters<MergeFlow["mergeSelected"]>[2];
    before: MapDocument;
    mapPath: string;
    repo: Repository;
    language: ContentLanguage;
    asked: TopicAppearanceChange | undefined;
    beforeWrite: (() => Promise<void>) | undefined;
  }): Promise<void> {
    const { title, check, sources, content, before, mapPath, repo, language, asked, beforeWrite } = job;
    let detail = "";
    const sourceNotes: Note[] = [];
    for (const source of sources) sourceNotes.push(await repo.readNote(source.path, before));
    if (sourceNotes.some(note => note.aiCard === true)) throw new Error(t("ui.merge_living_node_convert"));
    if (!content)
      detail = mergedDetail(
        sources.map((_, index) => ({ title: sourceNotes[index].title, detail: sourceNotes[index].detail }))
      );
    // The new topic keeps the colour, markers and styles all sources share (a chat's "merge and make it red" colours the
    // sources first, as the merged card does not exist yet).
    const appearance = sharedMergeAppearance(sourceNotes);
    const created = await this.createMergedNote({
      title,
      parentId: check.parentId,
      sources,
      content,
      detail,
      before,
      mapPath,
      repo,
      language
    });
    const parkFolder = repo.topicFolder(mapPath, "Unassigned"),
      viewport = clone(this.map?.viewport ?? before.viewport);
    let entry: TransactionEntry;
    try {
      if (appearance) await repo.writeTopicAppearance(created.path, appearance);
      if (asked) await repo.writeTopicAppearance(created.path, asked);
      if (mergedAiLocked(sourceNotes)) await repo.writeAiLocked(created.path, true);
      if (this.host.write.hasBookPipeline())
        await this.plugin.repo.app.vault.process(repo.file(created.path), bookMergeStampRaw);
      // The sources may hold the title's file name until they are parked: the merged note takes it once they are.
      const tx = this.host.write
        .beginMapTransaction()
        .create(created.path, parkFolder, before.id, sanitizeGeneratedTitle(title));
      for (const source of sources) tx.park(source.path, parkFolder, before.id, "unassigned");
      entry = await tx
        .editMap(mapPath, (map, resolve) => {
          // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
          map.viewport = clone(viewport);
          const ids = new Set(sources.map(source => source.id)),
            first = map.nodes.find(item => item.id === sources[0].id);
          if (!first || sources.some(source => !map.nodes.some(item => item.id === source.id)))
            throw new Error(t("ui.merge_missing_note"));
          const merged: MapNode = {
              ...created,
              path: resolve(created.path),
              parentId: check.parentId,
              x: first.x,
              y: first.y,
              collapsed: false
            },
            adopted = new Set<string>();
          for (const item of map.nodes)
            if (item.parentId !== null && ids.has(item.parentId)) {
              item.parentId = merged.id;
              adopted.add(item.id);
              for (const id of descendants(map.nodes, item.id)) adopted.add(id);
            }
          map.nodes = map.nodes.flatMap(item => (item.id === first.id ? [merged] : ids.has(item.id) ? [] : [item]));
          this.takeRetargetDrops(retargetRelationsToTopic(map, ids, merged.id));
          if (adopted.size) this.host.write.arrangeBranch(map, merged.id, adopted, undefined);
        })
        .commit({ label: t("ui.merge_topics_history"), ...(beforeWrite ? { beforeWrite } : {}) });
    } catch (error) {
      this.host.paint.render();
      throw await this.parkUnfinished(error, created, parkFolder, before.id, repo);
    }
    // Parking the sources rewrote the links to them in the merged text: the program's fingerprint is taken again from the text as
    // committed, at the note's path now (it may have taken the title's file name). Undo parks the note and never compares its text.
    if (this.host.write.hasBookPipeline())
      try {
        const path = (await repo.readMap(mapPath)).nodes.find(item => item.id === created.id)?.path;
        if (path) await this.plugin.repo.app.vault.process(repo.file(path), bookMergeStampRaw);
      } catch {
        // the merge itself is done; without the new fingerprint the chapter only counts as hand-edited
      }
    if (content) this.mergeDrafts.forget(mapPath, content.task);
    const mergeStep = this.mergeEntry(entry);
    this.host.history().push(mergeStep);
    this.host.selection().afterMerge(created.id);
    // A merge by hand has no result notice of its own (the AI merge shows one): say it is done and offer the undo.
    if (!content) this.mergeDoneNotice(title, mergeStep);
    await this.finishMerge(created.id);
  }
  /** The new topic of a merge into a new card, written once with its finished content. */
  private async createMergedNote(job: {
    title: string;
    parentId: string | null;
    sources: MapNode[];
    content: Parameters<MergeFlow["mergeSelected"]>[2];
    /** The joined Detail of a merge by hand ("" for an AI merge). */
    detail: string;
    before: MapDocument;
    mapPath: string;
    repo: Repository;
    language: ContentLanguage;
  }): Promise<MapNode> {
    const { title, parentId, sources, content, detail, before, mapPath, repo, language } = job;
    const model = content?.task.model ?? (await this.mergeModel(parentId)).model;
    // The new topic keeps the type (and a hypothesis its strength) of the first source in reading order.
    const firstNote = this.host.notes().get(sources[0].id),
      firstKind = firstNote?.topicKind,
      firstHypothesis = firstNote?.topicKind === "hypothesis" ? firstNote : undefined;
    const mergeTemplate = content ? (await this.host.style.load(language)).template : undefined;
    // One write with the finished content (F06-z): a crash can never leave an empty shell for startup adoption to list.
    return await repo.createNote(
      sanitizeGeneratedTitle(title),
      model,
      before,
      mapPath,
      parentId ? "inherited" : "workspace",
      {
        ...(content ? {} : { detail }),
        ...(firstKind ? { topicKind: firstKind } : {}),
        // A leaning on a non-hypothesis is not carried over.
        ...(firstHypothesis?.hypothesisLeaning ? { hypothesisLeaning: firstHypothesis.hypothesisLeaning } : {}),
        ...(firstHypothesis?.hypothesisStrength ? { hypothesisStrength: firstHypothesis.hypothesisStrength } : {}),
        complete:
          content && mergeTemplate
            ? {
                patch: {
                  summary: content.summary,
                  ...(content.preview ? { autoPreview: content.preview } : {}),
                  // A new note: only an image repeated inside the merged Detail is dropped.
                  detail: this.mergedText(content, mergeTemplate, language),
                  visualReferences: visualReferencesMarkdown(content.visualReferences, noteLanguageOf(language)),
                  prompt: mergeGoalTask(language),
                  sourcePaths: sources.map(source => source.path),
                  status: "completed",
                  ...formatIssuesPatch(content.formatIssues, language)
                },
                options: { detailTemplate: mergeTemplate, newVisualReferences: true }
              }
            : {
                patch: { sourcePaths: sources.map(source => source.path), status: mergedStatus(detail) }
              }
      }
    );
  }
  /** After a failed merge into a new card: moves the new note away and returns the error to throw. */
  private async parkUnfinished(
    error: unknown,
    created: MapNode,
    parkFolder: string,
    mapId: string,
    repo: Repository
  ): Promise<unknown> {
    // The new note is created outside the transaction: park it (never delete it) and rebuild.
    try {
      if (this.app.vault.getAbstractFileByPath(created.path)) {
        const parked = await repo.moveUnique(created.path, parkFolder);
        await repo.setLifecycle(parked, mapId, "", "unassigned");
        await this.plugin.rebuildDerivedData();
      }
    } catch (parkError) {
      const earlier: unknown[] = isTransactionError(error, "rollback-failed")
        ? ((error as Partial<AggregateError>).errors ?? [error])
        : [error];
      return Object.assign(new AggregateError([...earlier, parkError], t("error.merge_rollback_failed")), {
        kind: "rollback-failed" as const
      });
    }
    return this.mergeError(error);
  }
  /**
   * Merge into a parent topic (`sources[0]`): the parent keeps its card, id, path, place and other properties; its
   * Summary and Detail become the merged content (its own content is a source too), the selected subtopics go to
   * Unassigned and their subtopics move under the parent. One history step; a failure puts everything back, including
   * the parent's exact text.
   */
  async mergeIntoParent(
    title: string,
    sources: MapNode[],
    content:
      | {
          summary: string;
          detail: string;
          preview?: string;
          visualReferences: AiResult["visualReferences"];
          formatIssues: AiResult["formatIssues"];
          supplement?: string | null;
          task: MergeTask;
        }
      | undefined,
    before: MapDocument,
    asked?: TopicAppearanceChange,
    /** The AI merge's last look at its sources, inside the commit (see mergeSelected). */
    beforeWrite?: () => Promise<void>
  ): Promise<void> {
    const [target, ...children] = sources,
      mapPath = this.path,
      repo = this.plugin.repo,
      language = this.plugin.settings.language,
      detailTemplate = (await this.host.style.load(language)).template;
    const sourceNotes: Note[] = [];
    for (const source of sources) sourceNotes.push(await repo.readNote(source.path, before));
    if (sourceNotes.some(note => note.aiCard === true)) throw new Error(t("ui.merge_living_node_convert"));
    const name = title.trim(),
      sourcePaths = [...new Set([...sourceNotes[0].sourcePaths, ...children.map(child => child.path)])];
    let patch: NotePatch;
    if (content) {
      const references = visualReferencesMarkdown(content.visualReferences, noteLanguageOf(language));
      patch = {
        summary: content.summary,
        ...(content.preview ? { autoPreview: content.preview } : {}),
        // The merge rewrites the target's Detail in full: only an image repeated inside the new Detail is dropped.
        detail: this.mergedText(content, detailTemplate, language),
        status: "completed",
        sourcePaths,
        ...(references.trim() ? { visualReferences: references } : {}),
        ...formatIssuesPatch(content.formatIssues, language)
      };
    } else {
      const detail = mergedDetail(sourceNotes.map(note => ({ title: note.title, detail: note.detail })));
      patch = { detail, status: mergedStatus(detail), sourcePaths };
    }
    if (name && name !== sourceNotes[0].title) patch.title = name;
    const book = this.host.write.hasBookPipeline();
    const parkFolder = repo.topicFolder(mapPath, "Unassigned"),
      viewport = clone(this.map?.viewport ?? before.viewport);
    let entry: TransactionEntry;
    try {
      const tx = this.host.write.beginMapTransaction().rewriteNote(
        target.path,
        async (path, _attachment, scoped) => {
          await scoped.updateNote(path, patch, { detailTemplate, newVisualReferences: true });
          if (book) await scoped.app.vault.process(scoped.file(path), bookMergeStampRaw);
          if (mergedAiLocked(sourceNotes)) await scoped.writeAiLocked(path, true);
          if (asked) await scoped.writeTopicAppearance(path, asked);
        },
        // Parking the children rewrites the links to them in the merged text: the program's fingerprint is taken again from the
        // text as committed (before the step records it, so undo still recognises it; redo does it again).
        book
          ? async (path, scoped) => {
              await scoped.app.vault.process(scoped.file(path), bookMergeStampRaw);
            }
          : undefined
      );
      for (const child of children) tx.park(child.path, parkFolder, before.id, "unassigned");
      entry = await tx
        .editMap(mapPath, map => {
          // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
          map.viewport = clone(viewport);
          const ids = new Set(children.map(child => child.id));
          if (
            !map.nodes.some(item => item.id === target.id) ||
            children.some(child => !map.nodes.some(item => item.id === child.id))
          )
            throw new Error(t("ui.merge_missing_note"));
          const adopted = new Set<string>();
          for (const item of map.nodes)
            if (item.parentId !== null && ids.has(item.parentId)) {
              item.parentId = target.id;
              adopted.add(item.id);
              for (const id of descendants(map.nodes, item.id)) adopted.add(id);
            }
          map.nodes = map.nodes.filter(item => !ids.has(item.id));
          this.takeRetargetDrops(retargetRelationsToTopic(map, ids, target.id));
          if (adopted.size) this.host.write.arrangeBranch(map, target.id, adopted, undefined);
        })
        .commit({ label: t("ui.merge_topics_history"), ...(beforeWrite ? { beforeWrite } : {}) });
    } catch (error) {
      this.host.paint.render();
      throw this.mergeError(error);
    }
    if (content) this.mergeDrafts.forget(mapPath, content.task);
    const mergeStep = this.mergeEntry(entry);
    this.host.history().push(mergeStep);
    this.host.selection().afterMerge(target.id);
    // Same as the plain merge: a merge by hand says it is done and offers the undo.
    if (!content) this.mergeDoneNotice(name || sourceNotes[0].title, mergeStep);
    await this.finishMerge(target.id);
  }
  /** The merged Detail as it is written: links guarded, sections in order, the data-source block, no repeated image. */
  private mergedText(
    content: { detail: string; supplement?: string | null },
    template: Parameters<typeof withSourceSupplement>[2],
    language: ContentLanguage
  ): string {
    return dedupeImageEmbeds(
      withSourceSupplement(
        canonicalDetail(guardInlineHtmlLinks(content.detail), noteLanguageOf(language), template),
        content.supplement,
        template,
        noteLanguageOf(language)
      )
    );
  }
  /** A merge by hand says it is done and offers the undo while it is still the newest step. */
  private mergeDoneNotice(title: string, mergeStep: TransactionEntry): void {
    backgroundResultNotice(
      t("ui.merge_done_0", sanitizeGeneratedTitle(title)),
      {
        label: t("ui.undo"),
        open: () => {
          if (this.host.history().undoEntry === mergeStep && !this.closed)
            this.host.queue.enqueue(() => this.host.queue.travel(false));
        }
      },
      MERGE_DONE_NOTICE_MS
    );
  }
  /** Keeps what a merge's relation retargeting dropped, for the notice that follows the save. */
  takeRetargetDrops(result: { droppedCycles: number; droppedSamePair: number }): void {
    this.lastDroppedCycles = result.droppedCycles;
    this.lastDroppedSamePair = result.droppedSamePair;
  }
  /** Tells the user how many links the last merge removed: duplicates of a pair, and links that would have formed a cycle (both sentences when both happened). */
  noticeDroppedCycles(): void {
    if (this.lastDroppedSamePair > 0) new Notice(t("ui.merge_dropped_same_pair_0", String(this.lastDroppedSamePair)));
    if (this.lastDroppedCycles > 0) new Notice(t("ui.merge_dropped_cycles_0", String(this.lastDroppedCycles)));
  }
  /** The merge is saved and in history; a failing reload must not look like the merge failed. */
  private async finishMerge(id: string): Promise<void> {
    this.noticeDroppedCycles();
    try {
      await this.host.write.hydrate();
      this.host.paint.render();
      const merged = this.map?.nodes.find(item => item.id === id);
      if (merged) this.host.paint.focus(merged);
    } catch {
      this.host.paint.render();
      new Notice(t("ui.merge_saved_refresh_failed"));
    }
  }
  /** What the user is told when the transaction refuses or cannot restore; other errors pass through unchanged. */
  private mergeError(error: unknown): unknown {
    if (isTransactionError(error, "guard"))
      return Object.assign(new Error(t("ui.merge_target_changed")), { kind: "guard" as const });
    if (isTransactionError(error, "rollback-failed"))
      return Object.assign(
        new AggregateError((error as Partial<AggregateError>).errors ?? [error], t("error.merge_rollback_failed")),
        { kind: "rollback-failed" as const }
      );
    return error;
  }
  /** One history step for a merge: the commit's entry, plus the selection clean-up and the merge's own error messages. */
  private mergeEntry(entry: TransactionEntry): TransactionEntry {
    const travel =
      (work: (scope?: Repository) => Promise<void>) =>
      async (scope?: Repository): Promise<void> => {
        try {
          await work(scope);
        } catch (error) {
          throw this.mergeError(error);
        }
        this.host.selection().pruneSelectedOnly(new Set((this.map?.nodes ?? []).map(item => item.id)));
      };
    return { ...entry, undo: travel(entry.undo), redo: travel(entry.redo) };
  }
}
