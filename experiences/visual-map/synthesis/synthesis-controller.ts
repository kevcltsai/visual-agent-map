import { referenceTitle, resolveKnowledgeRefs, type RefResolution } from "../knowledge-refs";
import { resolveMapTextLanguage, synthesisDefaultName } from "../map-text-language";
import { type ChatReplyStep, type MergeTask } from "../merge-drafts";
import { MergeDraftModal } from "../merge-draft-modal";
import { isTransactionError, type TransactionEntry } from "../map-transaction";
import { backgroundResultNotice } from "../../../ui/background-run";
import { formatIssuesPatch } from "../note-write-helpers";
import { noteLanguageOf, t, translateNote } from "../../../i18n";
import { Notice } from "obsidian";
import { documentsSnapshot, type ReferenceGroup } from "../../../ai/reference-materials";
import { type ModelChoice } from "../../../ai/model-resolution";
import { sanitizeGeneratedTitle } from "../../../core/title-safety";
import { clone, descendants, type MapDocument, type MapNode, retargetRelationsToTopic } from "../../../map-model";
import {
  checkMergePreservation,
  withoutPlainCounts,
  findingList,
  withSourceSupplement,
  type MergeCheckResult
} from "../../../core/steps/task/merge-check";
import { mergeGoalTask, synthesisDirectionsTask } from "../steps/fragments";
import {
  type Note,
  type NotePatch,
  type Repository,
  isPlaceholder,
  type TopicAppearanceChange
} from "../../../repository";
import { canonicalDetail, visualReferencesMarkdown } from "../../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../../ai/markdown-blocks";
import { dedupeImageEmbeds } from "../../../core/image-keys";
import { type SelectionSynthesisTask } from "../topic-run";
import { errorNotice } from "../note-style-picker";
import type { AiResult, TaskContext } from "../../../ai/types";
import { aiLockedError, type AiLockReason } from "../../../core/ai-lock";
import { aiWriteGate } from "../../../core/ai-write-gate";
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
} from "../merge-topics";
import { TaskOptions, NextStepModal, type SynthesisObserver } from "../modals";
import { Action } from "../view-shared";
import { MERGE_DONE_NOTICE_MS } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** How many found items the failed merge's Notice and chat line list (View draft lists them all). */
const MERGE_FINDINGS_NOTICE_LIMIT = 5;

/** Merging cards and selection synthesis: checks, drafts, failures, confirm and retry. Moved out of view.ts (PR #276). */
export class SynthesisController {
  constructor(private readonly view: VisualAgentMapView) {}

  /** How many same-pair relations the latest merge dropped (0 when none). */
  droppedSamePairOfLastMerge(): number {
    return this.view.lastDroppedSamePair;
  }
  /** How many prerequisite links the latest merge dropped to avoid a cycle (0 when none); P4 reports it. */
  droppedCyclesOfLastMerge(): number {
    return this.view.lastDroppedCycles;
  }
  /** A merge dialog is open or its write is queued; a second Merge press (or the Enter that confirmed) is ignored. */
  mergeOpen = false;
  mergeBusy(node: MapNode, except?: MergeTask): boolean {
    const batch = this.view.plugin.expansionBatches?.get(this.view.researchCtl.multiResearchKey()),
      task = this.view.plugin.topicRuns.syntheses(this.view).selection;
    return !!(
      this.view.plugin.topicRuns.isBusy(node.path) ||
      this.view.plugin.quickExpandPending?.has(node.path) ||
      this.view.plugin.topicRuns.hasTask(node.path) ||
      (batch?.status === "running" && (batch.currentPath === node.path || batch.queuedPaths.includes(node.path))) ||
      (task?.state === "running" &&
        task.mapPath === this.view.path &&
        task.sources.some(source => source.id === node.id)) ||
      this.view.isMerging(node.id, except)
    );
  }
  /** Refuses a change to merging cards with a Notice; true when `ids` hold none. */
  mergeUnlocked(ids: Iterable<string>): boolean {
    for (const id of ids)
      if (this.view.isMerging(id)) {
        new Notice(t("ui.merge_locked"));
        return false;
      }
    return true;
  }
  mergeCheck(ids: Iterable<string> = this.view.selection.state.multiSelected, except?: MergeTask): MergeEligibility {
    return mergeEligibility({
      ids,
      nodes: this.view.map?.nodes ?? [],
      hasNote: id => this.view.notes.has(id),
      busy: node => this.mergeBusy(node, except),
      livingNode: node => this.view.notes.get(node.id)?.aiCard === true
    });
  }
  /** Asks for the merged topic's name, then merges in the write queue (which checks everything again). */
  openMerge(
    ids: ReadonlySet<string> = this.view.selection.state.multiSelected,
    /** The tree proposal's merge: told once, true only when the merge really happened (not cancelled, not handed to the AI). */
    settled?: (merged: boolean) => void
  ): void {
    if (!this.view.map || this.mergeOpen || !ids.size) {
      settled?.(false);
      return;
    }
    // One AI merge per map: a running one is only reported.
    if (this.view.mergeDrafts.has(this.view.path)) {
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
      path: this.view.path,
      mapId: this.view.map.id,
      parentId: check.parentId,
      targetId: check.targetId,
      sources: check.sources.map(source => ({ id: source.id, path: source.path }))
    };
    // AI lock: a merge by hand stays possible, but the dialog offers no AI merge.
    const locked = !!this.mergeLockReason(
      check.sources.map(source => source.id),
      check.targetId
    );
    if (locked) new Notice(t("ui.ai_locked_notice"));
    const withContent =
      !locked &&
      hasMergeContent(
        check.sources.map(source => this.view.notes.get(source.id)),
        isPlaceholder
      );
    this.mergeOpen = true;
    new MergeTopicsModal(
      this.view.app,
      snapshot.sources.length,
      this.view.notes.get(
        (check.sources.find(source => this.view.notes.get(source.id)?.aiLocked) ?? check.sources[0]).id
      )?.title ?? "",
      title =>
        this.view.enqueue(async () => {
          let merged = false;
          try {
            await this.mergeSelected(title, snapshot);
            merged = snapshot.sources.every(
              source => source.id === check.targetId || !this.view.map?.nodes.some(node => node.id === source.id)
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
      check.targetId ? (this.view.notes.get(check.targetId)?.title ?? "") : undefined
    ).open();
  }
  /**
   * The model of a merged topic: the common parent's model like a new subtopic, else the workspace model. In parent mode
   * the parent topic itself is the one whose model counts.
   */
  async mergeModel(parentId: string | null): Promise<ModelChoice> {
    const parent = parentId ? this.view.map?.nodes.find(node => node.id === parentId) : undefined;
    const current: ModelChoice = this.view.plugin.currentModelChoice();
    if (!parent) return current;
    const resolved = await this.view.plugin.repo.resolveTopicModel(parent.path, this.view.map ?? undefined);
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
        !this.view.closed &&
        !!this.view.map &&
        this.view.path === snapshot.path &&
        this.view.map.id === snapshot.mapId &&
        check.ok &&
        check.targetId === (snapshot.targetId ?? null) &&
        check.sources.every(node => snapshot.sources.find(source => source.id === node.id)?.path === node.path)
      );
    };
    const fresh = await this.view.freshNotes();
    if (snapshot.sources.some(source => fresh.get(source.id)?.aiCard === true)) {
      new Notice(t("ui.merge_living_node_convert"));
      return false;
    }
    if (
      this.mergeLockReason(
        snapshot.sources.map(source => source.id),
        snapshot.targetId,
        fresh
      )
    ) {
      new Notice(t("ui.ai_locked_notice"));
      return false;
    }
    // The run below and its content check read the styles from this one refresh (no await inside the run, so its timing stays).
    await this.view.refreshNoteStyles();
    if (!stillValid()) {
      new Notice(t("ui.merge_draft_stale"));
      return false;
    }
    const { model, reasoning } = await this.mergeModel(snapshot.targetId ?? snapshot.parentId);
    let began = false;
    const accepted = await this.view.plugin.confirmAiUsage(model, async () => {
      if (signal.aborted || !stillValid()) return;
      began = true;
      const task: MergeTask = {
        mapPath: snapshot.path,
        mapId: snapshot.mapId,
        mapTitle: this.view.map?.title ?? "",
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
      this.view.mergeDrafts.start(task, () => {
        this.mergeOpen = false;
        started();
        this.view.render();
        this.view.chat?.refreshPlan();
      });
      if (!this.view.mergeDrafts.failedDraft) {
        this.view.mergeFailureNotice?.hide();
        this.view.mergeFailureNotice = undefined;
      }
    });
    if (accepted && !began && !signal.aborted) new Notice(t("ui.merge_draft_stale"));
    return began;
  }
  /** The merged result is written (History, the chat reply's step, Undo Notice); the run itself lives in MergeDrafts. */
  async writeMergeDraft(task: MergeTask, result: AiResult): Promise<void> {
    const previous = this.view.history.undoEntry;
    await this.confirmMergeDraft(task, result.summary, result.detail);
    let entry = this.view.history.undoEntry;
    // A merge the chat reply started joins that reply's step when the reply is still the newest one: one undo, one redo.
    let folded = false;
    const step = task.replyStep;
    if (step && entry && entry !== previous && previous === step.entry && this.view.history.dropTop(entry)) {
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
            if (this.view.history.undoEntry === entry && !this.view.closed)
              this.view.enqueue(() => this.view.travel(false));
          }
        },
        MERGE_DONE_NOTICE_MS
      );
    else new Notice(done, MERGE_DONE_NOTICE_MS);
  }
  /** What the content check found, as lists (the same lists the repair request gets). */
  mergeFindings(check: MergeCheckResult, limit?: number): string {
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
  mergeDraftFailed(task: MergeTask): void {
    const check = task.check;
    if (!check) return;
    this.view.plugin.recordFailure(
      t("log.merge_check_warning"),
      `${task.title}: missing ${JSON.stringify(check.missing)}; added ${JSON.stringify(check.added)}`
    );
    // Where the focus was when the merge ended: View draft puts it back there when its window closes.
    const back = this.view.contentEl?.ownerDocument?.activeElement;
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
    if (!check || this.view.closed || this.view.mergeDrafts.failedDraft !== task) return;
    const found = String(check.missing.length + check.added.length);
    this.view.mergeFailureNotice?.hide();
    this.view.mergeFailureNotice = backgroundResultNotice(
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
    this.view.mergeDrafts.dropFailed();
    this.view.mergeFailureNotice?.hide();
    this.view.mergeFailureNotice = undefined;
  }
  /** Retry of a failed merge: the user's press only; it starts the merge again through the usage notice, as the dialog does. */
  retryFailedMerge(task: MergeTask, back: Element | null | undefined): void {
    if (this.view.closed || this.view.mergeDrafts.failedDraft !== task || this.view.path !== task.mapPath) {
      new Notice(t("ui.merge_draft_gone"));
      return;
    }
    if (this.mergeOpen || this.view.mergeDrafts.has(this.view.path)) {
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
        new Notice(this.view.plugin.recordFailure(t("log.merge_failed"), error));
        again();
      }
    );
  }
  /** The draft of a failed merge, read only and copyable; nothing can be applied from it. */
  viewFailedMergeDraft(task: MergeTask, back: Element | null | undefined): void {
    const draft = task.draft,
      check = task.check;
    if (this.view.closed || this.view.mergeDrafts.failedDraft !== task || !draft || !check) {
      new Notice(t("ui.merge_draft_gone"));
      return;
    }
    new MergeDraftModal(
      this.view.app,
      {
        title: task.title,
        findings: `${t("ui.merge_check_failed_0_1", task.title, String(check.missing.length + check.added.length))}\n${this.mergeFindings(check)}`,
        text: `${draft.summary}\n\n${draft.detail}`.trim()
      },
      () => {
        const earlier = back as HTMLElement | null | undefined;
        const target = earlier?.isConnected && earlier !== earlier.ownerDocument.body ? earlier : this.view.contentEl;
        target.focus();
        this.showMergeFailure(task, back);
      }
    ).open();
  }
  /** The merged cards as one reference group, and the map's data sources, with the key that tells whether either changed. */
  async mergeSourceSnapshot(
    sources: { id: string; path: string }[],
    signal: AbortSignal
  ): Promise<{ group: ReferenceGroup; mapGroups: ReferenceGroup[]; content: string }> {
    const group = await this.view.topicReferenceGroup(sources, "strong", { origin: false });
    const mapGroups = await this.view.readMapSourceGroups(signal);
    const content = mapGroups.length
      ? `${documentsSnapshot(group.documents)}\n${JSON.stringify(mapGroups.map(item => item.documents))}`
      : documentsSnapshot(group.documents);
    return { group, mapGroups, content };
  }
  /** Compares the merged summary and Detail with what the sources hold (numbers, links, embeds; no invented numbers). */
  async checkMergeResult(task: MergeTask, result: AiResult): Promise<MergeCheckResult> {
    const notes = await Promise.all(
      task.sources.map(source => this.view.plugin.repo.readNote(source.path, this.view.map ?? undefined))
    );
    const sourceTexts = notes.flatMap(note => [note.summary, note.detail, note.newFindings]);
    const allowedTexts = task.sources.map(source => source.path);
    const logHeadings = this.view
      .mapStyleCached(this.view.plugin.settings.language)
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
  confirmMergeDraft(task: MergeTask, summary: string, detail: string): Promise<void> {
    const draft = task.draft;
    if (!draft) return Promise.reject(new Error(t("ui.merge_draft_stale")));
    return this.view.plugin.mutate(() =>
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
    if (this.view.closed || !this.view.map || this.view.path !== snapshot.path || this.view.map.id !== snapshot.mapId) {
      if (content) stale();
      return;
    }
    if (
      content &&
      (this.view.mergeDrafts.tasks.get(snapshot.path) !== content.task || content.task.state !== "applying")
    )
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
    const fresh = await this.view.freshNotes();
    if (check.sources.some(source => fresh.get(source.id)?.aiCard === true)) {
      if (content) throw new Error(t("ui.merge_living_node_convert"));
      new Notice(t("ui.merge_living_node_convert"));
      return;
    }
    // The late-result fence of the AI merge: a topic locked while the AI ran stops the write.
    if (
      content &&
      this.mergeLockReason(
        check.sources.map(source => source.id),
        check.targetId,
        fresh
      )
    )
      throw aiLockedError();
    const sources = check.sources,
      mapPath = this.view.path,
      repo = this.view.plugin.repo,
      before = clone(this.view.map),
      language = this.view.plugin.settings.language;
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
    const model = content?.task.model ?? (await this.mergeModel(check.parentId)).model;
    // The new topic keeps the type (and a hypothesis its strength) of the first source in reading order.
    const firstNote = this.view.notes.get(sources[0].id),
      firstKind = firstNote?.topicKind,
      firstHypothesis = firstNote?.topicKind === "hypothesis" ? firstNote : undefined;
    const mergeTemplate = content ? (await this.view.mapStyle(language)).template : undefined;
    // One write with the finished content (F06-z): a crash can never leave an empty shell for startup adoption to list.
    const created = await repo.createNote(
      sanitizeGeneratedTitle(title),
      model,
      before,
      mapPath,
      check.parentId ? "inherited" : "workspace",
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
                  detail: dedupeImageEmbeds(
                    withSourceSupplement(
                      canonicalDetail(guardInlineHtmlLinks(content.detail), noteLanguageOf(language), mergeTemplate),
                      content.supplement,
                      mergeTemplate,
                      noteLanguageOf(language)
                    )
                  ),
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
    const parkFolder = repo.topicFolder(mapPath, "Unassigned"),
      viewport = clone(this.view.map?.viewport ?? before.viewport);
    let entry: TransactionEntry;
    try {
      if (appearance) await repo.writeTopicAppearance(created.path, appearance);
      if (asked) await repo.writeTopicAppearance(created.path, asked);
      if (mergedAiLocked(sourceNotes)) await repo.writeAiLocked(created.path, true);
      if (this.view.bookCtl.hasBookPipeline())
        await this.view.plugin.repo.app.vault.process(repo.file(created.path), bookMergeStampRaw);
      // The sources may hold the title's file name until they are parked: the merged note takes it once they are.
      const tx = this.view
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
          this.view.takeRetargetDrops(retargetRelationsToTopic(map, ids, merged.id));
          if (adopted.size) this.view.arrangeBranch(map, merged.id, adopted, undefined);
        })
        .commit({ label: t("ui.merge_topics_history"), ...(beforeWrite ? { beforeWrite } : {}) });
    } catch (error) {
      this.view.render();
      // The new note is created outside the transaction: park it (never delete it) and rebuild.
      try {
        if (this.view.app.vault.getAbstractFileByPath(created.path)) {
          const parked = await repo.moveUnique(created.path, parkFolder);
          await repo.setLifecycle(parked, before.id, "", "unassigned");
          await this.view.plugin.rebuildDerivedData();
        }
      } catch (parkError) {
        const earlier: unknown[] = isTransactionError(error, "rollback-failed")
          ? ((error as Partial<AggregateError>).errors ?? [error])
          : [error];
        throw Object.assign(new AggregateError([...earlier, parkError], t("error.merge_rollback_failed")), {
          kind: "rollback-failed" as const
        });
      }
      throw this.mergeError(error);
    }
    // Parking the sources rewrote the links to them in the merged text: the program's fingerprint is taken again from the text as
    // committed, at the note's path now (it may have taken the title's file name). Undo parks the note and never compares its text.
    if (this.view.bookCtl.hasBookPipeline())
      try {
        const path = (await repo.readMap(mapPath)).nodes.find(item => item.id === created.id)?.path;
        if (path) await this.view.plugin.repo.app.vault.process(repo.file(path), bookMergeStampRaw);
      } catch {
        // the merge itself is done; without the new fingerprint the chapter only counts as hand-edited
      }
    if (content) this.view.mergeDrafts.forget(mapPath, content.task);
    const mergeStep = this.mergeEntry(entry);
    this.view.history.push(mergeStep);
    this.view.selection.afterMerge(created.id);
    // A merge by hand has no result notice of its own (the AI merge shows one): say it is done and offer the undo.
    if (!content)
      backgroundResultNotice(
        t("ui.merge_done_0", sanitizeGeneratedTitle(title)),
        {
          label: t("ui.undo"),
          open: () => {
            if (this.view.history.undoEntry === mergeStep && !this.view.closed)
              this.view.enqueue(() => this.view.travel(false));
          }
        },
        MERGE_DONE_NOTICE_MS
      );
    await this.finishMerge(created.id);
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
      mapPath = this.view.path,
      repo = this.view.plugin.repo,
      language = this.view.plugin.settings.language,
      detailTemplate = (await this.view.mapStyle(language)).template;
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
        detail: dedupeImageEmbeds(
          withSourceSupplement(
            canonicalDetail(guardInlineHtmlLinks(content.detail), noteLanguageOf(language), detailTemplate),
            content.supplement,
            detailTemplate,
            noteLanguageOf(language)
          )
        ),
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
    const book = this.view.bookCtl.hasBookPipeline();
    const parkFolder = repo.topicFolder(mapPath, "Unassigned"),
      viewport = clone(this.view.map?.viewport ?? before.viewport);
    let entry: TransactionEntry;
    try {
      const tx = this.view.beginMapTransaction().rewriteNote(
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
          this.view.takeRetargetDrops(retargetRelationsToTopic(map, ids, target.id));
          if (adopted.size) this.view.arrangeBranch(map, target.id, adopted, undefined);
        })
        .commit({ label: t("ui.merge_topics_history"), ...(beforeWrite ? { beforeWrite } : {}) });
    } catch (error) {
      this.view.render();
      throw this.mergeError(error);
    }
    if (content) this.view.mergeDrafts.forget(mapPath, content.task);
    const mergeStep = this.mergeEntry(entry);
    this.view.history.push(mergeStep);
    this.view.selection.afterMerge(target.id);
    // Same as the plain merge: a merge by hand says it is done and offers the undo.
    if (!content)
      backgroundResultNotice(
        t("ui.merge_done_0", sanitizeGeneratedTitle(name || sourceNotes[0].title)),
        {
          label: t("ui.undo"),
          open: () => {
            if (this.view.history.undoEntry === mergeStep && !this.view.closed)
              this.view.enqueue(() => this.view.travel(false));
          }
        },
        MERGE_DONE_NOTICE_MS
      );
    await this.finishMerge(target.id);
  }
  /** The merge is saved and in history; a failing reload must not look like the merge failed. */
  async finishMerge(id: string): Promise<void> {
    this.view.noticeDroppedCycles();
    try {
      await this.view.hydrate();
      this.view.render();
      const merged = this.view.map?.nodes.find(item => item.id === id);
      if (merged) this.view.focusNode(merged);
    } catch {
      this.view.render();
      new Notice(t("ui.merge_saved_refresh_failed"));
    }
  }
  /** What the user is told when the transaction refuses or cannot restore; other errors pass through unchanged. */
  mergeError(error: unknown): unknown {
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
  mergeEntry(entry: TransactionEntry): TransactionEntry {
    const travel =
      (work: (scope?: Repository) => Promise<void>) =>
      async (scope?: Repository): Promise<void> => {
        try {
          await work(scope);
        } catch (error) {
          throw this.mergeError(error);
        }
        this.view.selection.pruneSelectedOnly(new Set((this.view.map?.nodes ?? []).map(item => item.id)));
      };
    return { ...entry, undo: travel(entry.undo), redo: travel(entry.redo) };
  }
  /**
   * Why the AI may not merge these topics (AI lock), or null: the sources leave the map (their subtree, their parent's
   * child list and their semantic relations count), and in parent mode the parent topic is rewritten.
   */
  mergeLockReason(
    ids: readonly string[],
    targetId: string | null | undefined,
    fresh?: ReadonlyMap<string, Note>
  ): AiLockReason | null {
    const removed = ids.filter(id => id !== targetId);
    return (
      (targetId ? this.view.aiLockReason("write", [targetId], fresh) : null) ??
      this.view.aiLockReason("remove", removed, fresh)
    );
  }
  async startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string | null,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void> {
    if (!this.view.map) {
      failed(t("ui.no_mind_map_is_available"));
      return;
    }
    await this.view.plugin.topicRuns.startTopicSynthesis(this.view, node.path, {
      mapPath: this.view.path,
      mapId: this.view.map.id,
      options,
      direction,
      failed,
      accepted,
      observer,
      changed: () => this.view.render(),
      directions: (runOptions, found, fail, markAccepted) =>
        this.view.proposeIntegrationDirections(node, runOptions, found, fail, markAccepted),
      draft: (runOptions, chosen, drafted, fail, markAccepted) =>
        this.view.integrateChildren(node, runOptions, chosen, drafted, fail, markAccepted),
      undoMark: () => this.view.history.undoEntry,
      written: previous =>
        this.view.undoNotice(
          t("ui.synthesis_written_0", this.view.notes.get(node.id)?.title ?? ""),
          previous as Action | undefined
        )
    });
  }
  discardSynthesis(node: MapNode): void {
    if (this.view.notesLoading()) return;
    if (!this.view.plugin.topicRuns.discardSynthesis(this.view, node.path)) return;
    this.view.render();
  }
  retrySynthesis(node: MapNode): void {
    if (this.view.notesLoading()) return;
    const task = this.view.plugin.topicRuns.syntheses(this.view).topics.get(node.path);
    if (!task || (task.state !== "failed" && task.state !== "cancelled")) return;
    void this.view.plugin.repo.readNote(node.path, this.view.map ?? undefined).then(note =>
      this.view.plugin.confirmAiUsage(task.options.runOnce?.model || note.model, async () => {
        await this.startSynthesis(
          node,
          { ...task.options, continuesDirections: task.step === "draft" },
          task.step === "directions" ? null : task.direction,
          message => new Notice(message),
          () => {}
        );
      })
    );
  }
  /** Opens the synthesis dialog for the selected topics, or for the waiting task's topics with its directions. */
  openSelectionSynthesis(pending: SelectionSynthesisTask | null): void {
    if (this.view.notesLoading()) return;
    if (!this.view.map) return;
    const nodes =
      pending?.sources ??
      [...this.view.selection.state.multiSelected]
        .map(id => this.view.map!.nodes.find(node => node.id === id))
        .filter((node): node is MapNode => !!node);
    const cardNames = nodes.map(node => this.view.notes.get(node.id)?.title ?? node.path);
    const sources = this.view.taskSourceSettings();
    const settings = this.view.plugin.settings;
    // The styles are read again first (#38), so the line shows a style file made since the last run.
    this.view.enqueue(async () => {
      const current = await this.view.mapStyle(settings.language, { kind: "topic" });
      // The read-only references hanging on the selected cards are synthesized too (P4.6). They are read once here: the
      // dialog names exactly the ones the run sends (an unnamed one is not sent). An original with an empty title is still
      // listed, by its note name, so the set sent matches what the save check reads again.
      const refs = this.view.recombinedRefs(nodes);
      const found = refs.length
        ? await resolveKnowledgeRefs(refs, this.view.plugin.repo.knowledgeRefIO()).catch(
            () => new Map<string, RefResolution>()
          )
        : new Map<string, RefResolution>();
      const listed = new Map<string, RefResolution>();
      const refNames = refs.flatMap(ref => {
        const resolution = found.get(ref.id);
        if (!resolution?.ok) return [];
        const title = referenceTitle(resolution) ?? resolution.notePath.split("/").at(-1)?.replace(/\.md$/, "");
        listed.set(ref.id, resolution);
        return [`${t("ui.knowledge_ref_export_prefix")} ${title}`];
      });
      const names = [...cardNames, ...refNames];
      const dialog = new NextStepModal(
        this.view.app,
        this.view.plugin,
        (options, direction, failed, accepted, observer) =>
          this.startSelectionSynthesis(nodes, options, direction, failed, accepted, observer, undefined, listed),
        {
          names,
          initialTitle:
            pending?.title ??
            synthesisDefaultName(resolveMapTextLanguage(this.view.map, this.view.plugin.settings.language), cardNames),
          defaultDirection: t("ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne"),
          background: this.view.backgroundHooks(this.view.selectionTaskKey()),
          fields: {
            sources,
            currentStyle: current.recipe.name,
            ...this.view.outputLanguageMemory()
          },
          ...(pending
            ? { pending: { directions: pending.directions, discard: () => this.discardSelectionSynthesis() } }
            : {})
        }
      );
      this.view.openMapModal(dialog);
    });
  }
  /**
   * One step of multi-select synthesis: the AI's suggested directions (`direction === null`), then the draft. Both
   * report to the open dialog through `observer`; once it is closed the run carries on and the selection bar shows it.
   */
  async startSelectionSynthesis(
    sources: MapNode[],
    options: TaskOptions,
    direction: string | null,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver,
    errorSink?: (error: unknown) => void,
    /** The references the dialog named, as it read them; only these are sent. Without it they are read at run time. */
    listedRefs?: ReadonlyMap<string, RefResolution>
  ): Promise<void> {
    if (!this.view.map || sources.length < 2) {
      failed(t("ui.select_at_least_two_topics"));
      return;
    }
    // AI lock: a locked source refuses the synthesis before any AI call (synchronous, so the starting guard below still holds).
    if (sources.some(node => this.view.aiLockReason("write", [node.id]))) {
      failed(t("ui.ai_locked_notice"));
      return;
    }
    // The result is written as a new card, so a read-only map or a source an AI merge holds refuses it before any AI call.
    // Read-only is what the card actions call it: a presentation, or notes still loading.
    if (this.view.presentation || this.view.notesLoading()) {
      failed(t("ui.synthesis_readonly"));
      return;
    }
    if (sources.some(node => this.view.isMerging(node.id))) {
      failed(t("ui.merge_locked"));
      return;
    }
    const refs = this.view.recombinedRefs(sources);
    const mapId = this.view.map.id;
    let draftContext: TaskContext | undefined;
    await this.view.plugin.topicRuns.startSelectionSynthesis(this.view, {
      sources,
      options,
      direction,
      failed,
      accepted,
      observer,
      errorSink,
      mapPath: this.view.path,
      mapId,
      changed: () => this.view.render(),
      model: () => this.view.selectionModel(sources),
      readSources: (mode, language) => this.view.recombinationGroup(sources, refs, mode, language, listedRefs),
      startProgress: model => {
        return this.view.startTaskProgress(this.view.taskProgressKey("integration"), model);
      },
      buildContext: async (group, task, runOptions, progress) => {
        const language = this.view.plugin.settings.language;
        const title = task.title;
        if (direction === null)
          return {
            title,
            summary: translateNote(runOptions.outputLanguage ?? language, "note.no_conclusion_yet"),
            rules: "",
            detail: "",
            task: [synthesisDirectionsTask(runOptions.outputLanguage ?? language), runOptions.requirements]
              .filter(Boolean)
              .join("\n\n"),
            ancestors: "",
            referenceGroups: [...(runOptions.referenceGroups ?? []), group],
            // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
            referenceDelivery: "direct",
            onProgress: runOptions.onProgress,
            outputLanguage: runOptions.outputLanguage,
            ...(await this.view.proposalTone(undefined, runOptions)),
            mode: "synthesize",
            ...this.view.usageMapField(),
            researchMode: runOptions.researchMode,
            researchDepth: runOptions.researchDepth,
            visualMode: "off"
          } satisfies TaskContext;
        await this.view.noteStyles.refresh();
        const integrationStyle = await this.view.mapStyle(runOptions.outputLanguage ?? language, {
          style: runOptions.noteStyle,
          kind: "topic",
          notify: true
        });
        draftContext = {
          title,
          summary: translateNote(runOptions.outputLanguage ?? language, "note.no_conclusion_yet"),
          rules: "",
          detail: "",
          task: [direction ?? "", runOptions.requirements].filter(Boolean).join("\n\n"),
          ancestors: "",
          referenceGroups: [...(runOptions.referenceGroups ?? []), group],
          // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
          referenceDelivery: "direct",
          onProgress: progress,
          outputLanguage: runOptions.outputLanguage,
          ...(integrationStyle.toneText ? { toneText: integrationStyle.toneText } : {}),
          mode: "synthesize",
          ...this.view.usageMapField(),
          researchMode: runOptions.researchMode ?? "local",
          researchDepth: runOptions.researchDepth ?? "normal",
          visualMode: runOptions.visualMode ?? "auto",
          detailTemplate: integrationStyle.template,
          ...integrationStyle.contextFields,
          addCharts: true,
          notePreview: true
        };
        return draftContext;
      },
      mapChanged: (mapPath, id) => this.view.path !== mapPath || this.view.map?.id !== id,
      offerDirections: waiting =>
        backgroundResultNotice(t("ui.background_synthesis_directions_ready"), {
          label: t("ui.choose_synthesis_direction"),
          open: () => {
            if (this.view.plugin.topicRuns.syntheses(this.view).selection === waiting && waiting.state === "directions")
              this.openSelectionSynthesis(waiting);
          }
        }),
      closed: () => this.view.closed,
      undoMark: () => this.view.history.undoEntry,
      write: (result, task, model) => {
        const language = task.options.outputLanguage ?? this.view.plugin.settings.language;
        return this.view.saveIntegratedNode(
          task.title,
          sources,
          direction ?? "",
          "",
          model,
          result,
          language,
          task,
          draftContext!
        );
      },
      written: (previous, task) =>
        this.view.undoNotice(t("ui.synthesis_new_topic_0", task.title), previous as Action | undefined)
    });
  }
  discardSelectionSynthesis(): void {
    if (!this.view.plugin.topicRuns.discardSelection(this.view)) return;
    this.view.render();
  }
  retrySelectionSynthesis(task: SelectionSynthesisTask): void {
    if (this.view.notesLoading()) return;
    if (task.state !== "failed" && task.state !== "cancelled") return;
    // The stored options may carry the stopped run's aborted signal; a retry must start with its own.
    const { signal: _staleSignal, onProgress: _staleProgress, ...retained } = task.options;
    void this.view
      .selectionModel(task.sources)
      .then(chosen =>
        this.view.plugin.confirmAiUsage(chosen.model, async () => {
          await this.startSelectionSynthesis(
            task.sources,
            { ...retained, synthesisTitle: task.title, continuesDirections: task.directions.length > 0 },
            task.step === "directions" ? null : task.goal,
            message => new Notice(message),
            () => {}
          );
        })
      )
      .catch(error => errorNotice(error));
  }
}
