import { errorMessage } from "../../../core/error-message";
import { mapChatLanguageSources, outputLanguageForMap, selectionOutputLanguage } from "../../../core/content-language";
import { unitForLanguage } from "../../../core/book-pipeline/length-plan";
import { type TextItem } from "../canvas-items";
import { visibleKnowledgeRefs } from "../knowledge-refs";
import { runPromptImprove, type PromptImproveResult } from "../../../core/prompt-improve-service";
import { type TransactionEntry } from "../map-transaction";
import { skipped, type ChatOutcome, type ChatRun, chatFailureReason } from "../chat-action-writer";
import { t, type TranslationKey } from "../../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../../ai/reference-materials";
import { livingNoteForModel } from "../living-node-markdown";
import { basisIds, rollupOrder, supportOf } from "../question-plan";
import { plainFailure, rawErrorText } from "../../../ai/plain-error";
import { type ModelChoice } from "../../../ai/model-resolution";
import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle } from "../../../core/default-names";
import { type MapNode } from "../../../map-model";
import { isManagedMapPath, isPlaceholder, type TopicAppearanceChange } from "../../../repository";
import { bookPlanChatInput } from "../book-plan-chat";
import { errorNotice } from "../note-style-picker";
import { type HypothesisLeaning, type HypothesisStrength, type TopicKind } from "../../../note-values";
import { LEANING_LABEL, STRENGTH_LABEL } from "../hypothesis-label";
import {
  MapChatPanel,
  type MapChatChip,
  type MapChatLine,
  type MapChatOrigin,
  settledLine,
  expandFailureLine
} from "../map-chat";
import { newChatImageBatch, type ChatImageBatch } from "../chat-image-finder";
import { expandBasisOf, type MapChatBasis } from "../../../core/map-chat-basis";
import {
  buildMapChatContext,
  type MapChatFinalQuestion,
  type MapChatResearchNote,
  type MapChatUserText,
  type MapChatOutlineNode,
  type MapChatTopicRef
} from "../../../core/map-chat-context";
import { normalizeVaultPath } from "../../../core/map-chat-guard";
import { outlineSize } from "../map-chat-book-ask";
import type { MapChatRequest } from "../../../core/map-chat-service";
import { MAP_CHAT_ANCHOR_PREFIX, MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../../core/steps/map-chat/step";
import { buildResumeSummary, type ResumeSummary } from "../../../core/map-chat-resume";
import {
  type ChatChainRun,
  type ChatExpandOutcome,
  type ChatResearchOutcome,
  type ChatRoundWork,
  type ChatWorkTopic
} from "../map-chat-chain-run";
import { chatResearchRequest } from "../../../core/map-chat-plan";
import { type ChatBatch, type ChatBatchRequest } from "../../../core/map-chat-batch";
import { chatDockedWidth, chatOverlayWidth, clampMapChatWidth, isChatNarrow } from "../../../core/map-chat-layout";
import { isAiCard } from "../prompt-run";
import { chatResearchReferenceGroups } from "../chat-research-sources";
import { hasMergeContent } from "../merge-topics";
import { researchWebLines, livingRunSummary } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** Map chat: sending a turn, model choice, the request, stop and resume. Moved out of view.ts (PR #276). */
export class MapChatSend {
  constructor(private readonly view: VisualAgentMapView) {}

  /** The attachments of the latest chat turn, as reference documents for a research the chat starts. */
  chatTurnReferences: ReferenceGroup[] = [];
  get chatController(): AbortController | null {
    return this.view.mapChatConversation?.controller ?? null;
  }
  set chatController(value: AbortController | null) {
    this.view.mapChatConversation.controller = value;
  }
  get chatPrepAbandon(): (() => void) | null {
    return this.view.mapChatConversation?.prepAbandon ?? null;
  }
  set chatPrepAbandon(value: (() => void) | null) {
    this.view.mapChatConversation.prepAbandon = value;
  }
  get chatPlanToken(): number {
    return this.view.mapChatConversation?.planToken ?? 0;
  }
  set chatPlanToken(value: number) {
    this.view.mapChatConversation.planToken = value;
  }
  /** Cards this conversation researched (a `research_standard` that really started) and how each came out; reset with the conversation. */
  chatResearched = new Map<string, { title: string; status: "succeeded" | "failed" | "stopped" }>();
  /** The contexts built for a request that may apply a model-written brief without a plan (see `planFor`'s `briefMayApply`). */
  chatBriefMayApply = new WeakSet<object>();
  /** The typed message a final-question card made without a brief takes as its brief (set only for a round that answers the user's own words). */
  chatBriefFallback = new WeakMap<object, string>();
  /** Research notes an earlier round already sent whole (they go last when the budget is short). */
  chatResearchSent = new Set<string>();
  /** Counts conversations: the result of research another conversation started is not recorded in this one. */
  chatConversation = 0;
  heldViews: VisualAgentMapView[] = [];
  /**
   * {@link hasRunningWork} without the chat turn itself: inside its own turn the chat always counts as running, so a chat
   * open_map asks this to know whether switching would stop anything else.
   */
  hasRunningWorkBesideChatTurn(): boolean {
    if (this.view.chatImageFinder.isRunning()) return true;
    for (const task of this.view.plugin.topicRuns.syntheses(this.view).topics.values())
      if (task.state === "running") return true;
    if (this.view.startingTasks.size || this.view.startingExpand.size || this.view.mergeDrafts.isRunning()) return true;
    if (this.view.structureReviewTask || this.view.outlineDraftTask) return true;
    const runs = this.view.plugin.topicRuns,
      batches = this.view.plugin.expansionCoordinator;
    return (this.view.map?.nodes ?? []).some(
      node =>
        runs.isBusy(node.path) ||
        this.view.plugin.quickExpandPending?.has(node.path) ||
        batches.isRunning(node.path) ||
        batches.isQueued(node.path)
    );
  }
  /** The map chat's "Complete my prompt": one call on the chat's current model; declining the usage notice closes it quietly (null). */
  async improveChatPrompt(draft: string, signal: AbortSignal): Promise<PromptImproveResult | null> {
    const settings = this.view.plugin.settings;
    const { model, reasoning } = this.view.plugin.treeModelChoice();
    let result: PromptImproveResult | null = null;
    await this.view.plugin.confirmAiUsage(model, async () => {
      result = await runPromptImprove(
        this.view.plugin.aiCalls,
        {
          ...this.view.usageMapField(),
          draft,
          language: settings.language,
          model,
          reasoning
        },
        signal
      );
    });
    // Declined (or no AI for the model): the suggestion closes without a word.
    return result;
  }
  /** Every text node of the map for the chat context; a free one (its topic is gone) goes with `parentId: null` (decision #4). */
  chatUserTexts(): MapChatUserText[] {
    const items = this.view.map?.canvasItems ?? [];
    const ids = new Set((this.view.map?.nodes ?? []).map(node => node.id));
    // The topics that follow each text block, in map order; a map without any adds no field to any text.
    const followers = new Map<string, string[]>();
    for (const node of this.view.map?.nodes ?? [])
      if (node.afterTextId) followers.set(node.afterTextId, [...(followers.get(node.afterTextId) ?? []), node.id]);
    return items
      .filter((item): item is TextItem => item.kind === "text")
      .map(text => ({
        id: text.id,
        parentId: text.parentId && ids.has(text.parentId) ? text.parentId : null,
        text: text.text,
        ...(text.links?.length ? { links: text.links } : {}),
        ...(followers.has(text.id) ? { followedBy: followers.get(text.id) } : {})
      }));
  }
  /** The final questions of the map this chain works on (see MapChatChainPorts.finalFacts); null when there is none. */
  chatFinalFacts(input: {
    researched: ReadonlySet<string>;
    briefChanged: ReadonlySet<string>;
    created: readonly string[];
    asked: boolean;
  }): { due: boolean; leaves: boolean } | null {
    const nodes = this.view.subtreePlanNodes();
    const relations = this.view.basisRelations();
    const questions = new Map(this.chatFinalQuestions().map(question => [question.id, question]));
    const rewritable = this.view.chatApply.chatRewritable(input.created);
    let active = false;
    let due = false;
    let leaves = false;
    for (const [id, question] of questions) {
      const support = new Set(supportOf(nodes, relations, id));
      if (
        !input.asked &&
        !input.briefChanged.has(id) &&
        !input.created.includes(id) &&
        ![...input.researched].some(other => support.has(other))
      )
        continue;
      active = true;
      due = due || rollupOrder(nodes, relations, id, input.researched, rewritable).length > 0;
      leaves = leaves || question.unresearched.length > 0;
    }
    return active ? { due, leaves } : null;
  }
  /** The map's final-question cards as the map chat sees them (see MapChatContextInput.finalQuestions). */
  chatFinalQuestions(): MapChatFinalQuestion[] {
    const nodes = this.view.subtreePlanNodes();
    const relations = this.view.basisRelations();
    const stillOpen = /^(待查|尚未確定|To check|Not settled)/;
    return (this.view.map?.nodes ?? []).flatMap(node => {
      if (!this.view.isFinalQuestionId(node.id)) return [];
      const note = this.view.notes.get(node.id);
      if (!note) return [];
      const support = new Set(supportOf(nodes, relations, node.id));
      const unresearched = [...support].flatMap(id => {
        const card = this.view.notes.get(id);
        return card && (card.status === "idea" || card.status === "error") && !nodes.some(n => n.parentId === id)
          ? [{ id, title: card.title }]
          : [];
      });
      return [
        {
          id: node.id,
          title: note.title,
          brief: note.prompt,
          uses: basisIds(nodes, relations, node.id),
          unresearched,
          open: note.status === "idea" || note.status === "error" || stillOpen.test(note.summary.trim())
        }
      ];
    });
  }
  /** The pane's width and what the topic panel takes of it; null while the pane has no size yet (not shown, or a test). */
  chatPaneWidths(): { pane: number; inspector: number } | null {
    const pane = this.view.contentEl?.clientWidth;
    if (!pane) return null;
    const inspector = this.view.contentEl.querySelector<HTMLElement>(".vam-inspector");
    return { pane, inspector: inspector?.offsetWidth ?? 0 };
  }
  /** What the pane gives the window for a set width: docked beside the canvas, or laid over a narrow pane. */
  chatWidths(setWidth: number): { docked: number; overlay: number } | null {
    const measured = this.chatPaneWidths();
    if (!measured) return null;
    return {
      docked: chatDockedWidth(measured.pane, setWidth, measured.inspector),
      overlay: chatOverlayWidth(measured.pane, setWidth)
    };
  }
  /**
   * The window folds to a narrow edge only when even its narrowest form would leave the canvas under 360px; wider than that it
   * docks and gives way in width (see chatDockedWidth). A pane on the limit keeps its state until it is a little wider.
   */
  syncChatNarrow(): void {
    const measured = this.chatPaneWidths();
    if (!this.view.chat || !measured) return;
    const widths = this.chatWidths(this.chatWidth());
    if (!widths) return;
    this.view.chat.setNarrow(isChatNarrow(measured.pane, measured.inspector, this.view.chat.isNarrow), widths);
    this.view.placeMapTools();
  }
  chatWidth(): number {
    return clampMapChatWidth(this.view.plugin.settings.mapChatWidth);
  }
  /** The map chat's model list (the tree setting): fast (automatic), the settings page's list, plus the chosen model when it has gone from that list. */
  chatModelChoices(): { value: string; label: string; short?: string }[] {
    const current = this.view.plugin.settings.treeModel;
    const choices = [
      { value: "", label: t("ui.settings_tree_model_auto") },
      ...this.view.plugin.availableModels().map(id => ({ value: id, label: this.view.plugin.modelLabel(id) }))
    ];
    if (current && !choices.some(choice => choice.value === current))
      choices.push({
        value: current,
        label: `${this.view.plugin.modelLabel(current)} (${t("ui.current_model_is_unavailable")})`
      });
    return choices;
  }
  /** The cards the user has selected: they count as chat references without being dragged in. */
  chatSelectionIds(): string[] {
    if (this.view.selection.state.multiSelected.size) return [...this.view.selection.state.multiSelected];
    return this.view.selection.state.selected ? [this.view.selection.state.selected] : [];
  }
  /** What the finished turn tells the panel: the picture it sent ("AI looked at this picture") and, when applied directly, the undo step. */
  markChatTurn(
    origin: MapChatOrigin,
    request: { imageDataUrl?: string; context?: object },
    written?: TransactionEntry
  ): void {
    // The cards VAM found are named only now that the request went through (a failed or stopped one tells nothing).
    const found = request.context ? this.view.chatFound.get(request.context) : undefined;
    if (found && request.context) {
      this.view.chatFound.delete(request.context);
      this.view.noticeFoundCards(found);
    }
    if (!request.imageDataUrl) return;
    const picture = this.view.chatImages.chatSelectedImage(origin.imageId);
    const note = picture?.selected.kind === "annotated" ? (picture.selected.note ?? "").trim() : "";
    const name = picture ? (picture.path.split("/").pop() ?? picture.path) : "";
    const entry = this.view.chatImages.chatImageMode() === "direct" ? written : undefined;
    this.view.chat?.markTurn({
      seenImage: { note: note || name },
      ...(entry ? { replyUndo: { token: entry } } : {})
    });
  }
  async buildChatRequest(
    message: string,
    chat: MapChatPanel,
    origin: MapChatOrigin,
    signal: AbortSignal = new AbortController().signal,
    /** The model of this turn, resolved once by the conversation (after its usage notice): every AI call of the build uses it. */
    choice: ModelChoice = this.view.plugin.treeModelChoice()
  ): Promise<MapChatRequest> {
    this.view.chatTurnChoice = choice;
    const continuation = origin.chain?.continuation;
    const map = this.view.map!;
    const settings = this.view.plugin.settings;
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const summaryOf = (id: string): string => this.view.chatMapActions.chatTopicState(id)?.summary ?? "";
    const titleOf = (node: MapNode): string => this.view.chatMapActions.chatTopicState(node.id)?.title ?? node.path;
    const depthOf = (node: MapNode): number => {
      const seen = new Set<string>([node.id]);
      let depth = 0;
      for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
        seen.add(at);
        depth++;
      }
      return depth;
    };
    const failureOf = (id: string): { status?: "error"; error?: string; retryWith?: string } => {
      const note = this.view.notes.get(id);
      if (note?.status !== "error") return {};
      // A provider error with another provider to offer carries that model's label (the card's own button uses the same rule).
      const node = byId.get(id);
      const target = node ? this.view.otherProviderTarget([node]) : null;
      return {
        status: "error",
        ...(note.lastError ? { error: note.lastError } : {}),
        ...(target ? { retryWith: this.view.plugin.modelLabel(target) } : {})
      };
    };
    // Type and strength come from the same readers the cards use, so an AIM map (and an AIM card) reads as an ordinary topic.
    const outline: MapChatOutlineNode[] = this.view.onScreenSiblingOrder(map).map(node => {
      const strength = this.view.hypothesisStrengthOf(node.id),
        leaning = this.view.hypothesisLeaningOf(node.id);
      return {
        id: node.id,
        title: titleOf(node),
        summary: summaryOf(node.id),
        parentId: node.parentId,
        depth: depthOf(node),
        kind: this.view.topicKindOf(node.id),
        ...(leaning ? { leaning } : {}),
        ...(strength ? { strength } : {}),
        // The appearance the card shows (whitelisted values only).
        color: this.view.notes.get(node.id)?.color,
        markers: this.view.notes.get(node.id)?.markers,
        styles: this.view.notes.get(node.id)?.style,
        ...(this.view.notes.get(node.id)?.aiLocked ? { aiLocked: true } : {}),
        ...(this.view.notes.get(node.id)?.aiCard ? { aiCard: true } : {}),
        ...failureOf(node.id)
      };
    });
    // The whole text of the research this conversation ran, as the notes are now (never `this.notes`: a card may have been written
    // since), so a message after the research (or the next round of a continuation) builds on what it found.
    const researchNotes: MapChatResearchNote[] = [];
    // A researched card that is also selected is sent from the same fresh read (the view's own copy may not have caught up with the
    // research that just wrote it), so its text is never lost to a stale empty one.
    const freshDetail = new Map<string, string>();
    for (const [id, info] of this.chatResearched) {
      const node = info.status === "succeeded" ? byId.get(id) : undefined;
      if (!node) continue;
      try {
        const note = await this.view.plugin.repo.readNote(node.path, map);
        freshDetail.set(id, note.detail);
        researchNotes.push({
          id,
          title: titleOf(node),
          path: node.path,
          detail: note.detail,
          sentBefore: this.chatResearchSent.has(id)
        });
      } catch {
        // The note cannot be read now: it is left out like a card that is gone.
      }
    }
    const ref = (id: string): MapChatTopicRef | null => {
      const node = byId.get(id);
      return node
        ? {
            id,
            title: titleOf(node),
            summary: summaryOf(id),
            detail: freshDetail.get(id) ?? this.view.notes.get(id)?.detail ?? "",
            ...(this.view.notes.get(id)?.aiCard
              ? {
                  livingPrompt: this.view.notes.get(id)?.prompt,
                  livingConfigRevision: this.view.notes.get(id)?.livingNode?.configRevision
                }
              : {}),
            path: node.path,
            ...failureOf(id)
          }
        : null;
    };
    const notNull = <T>(value: T | null): value is T => value !== null;
    const selectedIds = origin.selectedIds;
    const attached = origin.chips;
    const snippets: NonNullable<Parameters<typeof buildMapChatContext>[0]["snippets"]> = [];
    const files: NonNullable<Parameters<typeof buildMapChatContext>[0]["files"]> = [];
    for (const chip of attached) {
      if (chip.kind === "snippet") {
        const source = chip.path ? await this.view.chatMapActions.readChatFile(chip.path) : null;
        snippets.push({
          path: chip.path,
          text: chip.text,
          pathGuessed: chip.pathGuessed,
          ...(source ? { fileContent: source.text } : {})
        });
      } else if (chip.kind === "file") {
        const source = await this.view.chatMapActions.readChatFile(chip.path);
        if (source) {
          files.push({ path: source.file.path, content: source.text });
          if (this.view.chatFiles.noteAttached(source.file.path, source.text))
            this.view.markOwnFilesRecorded(this.view.chatRecordsCtl.chatLastRecord);
        }
      }
    }
    const chipPaths = new Set(files.flatMap(file => normalizeVaultPath(file.path) ?? []));
    // Only the note the chip shows is sent; with the chip taken off nothing is, so no edit of it has a baseline.
    const activePath = chat.currentNote();
    const activeSource = activePath ? await this.view.chatMapActions.readChatFile(activePath) : null;
    // A research this turn starts gets the same attachments (read once, here); a later turn replaces them.
    this.chatTurnReferences = chatResearchReferenceGroups({
      files,
      activeFile: activeSource ? { path: activeSource.file.path, content: activeSource.text } : null,
      snippets
    });
    // Titles let the model tell "make a new map" from "go to that one"; a failure to list them only leaves the list empty.
    const mapTitles = await Promise.resolve()
      .then(() => this.view.plugin.repo.topics())
      .then(topics => topics.map(topic => topic.title))
      .catch(() => [] as string[]);
    // The selected picture: its words go into the context; the picture itself (an annotated one only) travels beside it, once.
    const picture = this.view.chatImages.chatSelectedImage(origin.imageId);
    let imageDataUrl: string | undefined;
    if (picture?.selected.kind === "annotated") {
      imageDataUrl = await this.view.chatImages.readChatImage(picture.path, choice.model, signal);
      picture.selected.imageAttached = true;
    }
    const mapSources = await this.view.chatMapActions.chatMapSources(signal, choice);
    // The chat's own language, worked out once: the past-card ranking and the request below use the same value.
    const chatLanguage = outputLanguageForMap(map, settings.language, ...mapChatLanguageSources(message));
    const otherMapCards = await this.view.takeOtherMapCards(
      await this.view.findPastCards(message, signal, chatLanguage),
      message
    );
    const foundNow = this.view.foundSent;
    // Files this conversation made that hold what it wrote: sent whole so edit_md_file can update them. A file already sent as a
    // chip, the open note or a map source goes in that part, not twice.
    const sentPaths = new Set<string>();
    for (const item of [
      ...files,
      ...(activeSource ? [{ path: activeSource.file.path }] : []),
      ...snippets,
      ...(mapSources?.paths ?? []).map(path => ({ path }))
    ]) {
      const key = normalizeVaultPath(item.path);
      if (key) sentPaths.add(key);
    }
    const ownFiles = await this.view.chatFiles.carry(sentPaths);
    // The chief editor's turn: only while the plan waits for the author (gate1, plan review, running); everything else is as always.
    const bookPlan = await bookPlanChatInput(this.view.chatMapActions.bookPlanChatDeps()).catch(() => undefined);
    const context = buildMapChatContext({
      noteForModel: livingNoteForModel,
      message,
      mapTitle: map.title,
      mapFolder: this.view.plugin.repo.topicRoot(this.view.path),
      mapTitles,
      noEditableMap: !isManagedMapPath(settings, this.view.path),
      mapNeedsName: isPlaceholderMapTitle(map.title, PLACEHOLDER_MAP_NAMES),
      outline,
      selected: selectedIds.map(ref).filter(notNull),
      references: attached
        .filter((chip): chip is Extract<MapChatChip, { kind: "topic" }> => chip.kind === "topic")
        .map(chip => ref(chip.id))
        .filter(notNull)
        .filter(item => !selectedIds.includes(item.id)),
      snippets,
      files,
      ...(ownFiles.length ? { ownFiles } : {}),
      userTexts: this.chatUserTexts(),
      summaries: this.view.chatMapActions.chatSummaries(),
      aim: !this.view.relationsEnabled(),
      relations: this.view.relationsEnabled() ? (map.topicRelations ?? []) : [],
      ...(this.view.relationsEnabled() ? { finalQuestions: this.chatFinalQuestions() } : {}),
      // This map's own references (V3.3 P4.4): a relation may end at one; the title only when it is already resolved.
      knowledgeRefs: this.view.relationsEnabled()
        ? visibleKnowledgeRefs(map).map(ref => {
            const found = this.view.refResolved.get(ref.id);
            return { id: ref.id, ...(found?.ok ? { title: found.title } : {}) };
          })
        : [],
      activeFile: activeSource ? { path: activeSource.file.path, content: activeSource.text } : null,
      history: chat.turns(),
      ...(picture ? { selectedImage: picture.selected } : {}),
      ...(chat.bookOutline ? { bookOutline: true } : {}),
      ...(chat.bookLengthAnswer
        ? {
            bookLength: outlineSize(
              chat.bookLengthAnswer,
              unitForLanguage(selectionOutputLanguage(this.view.plugin.settings.language, ""))
            )
          }
        : {}),
      ...(researchNotes.length ? { researchNotes } : {}),
      ...(mapSources ? { mapSources } : {}),
      ...(otherMapCards.length ? { otherMapCards } : {}),
      ...(bookPlan ? { bookPlan } : {}),
      ...(continuation ? { continuation } : {})
    });
    // From this turn on the conversation holds source text (and what the model made of it): its writes need the user's yes.
    if (context.mapSourcesSent) this.view.chatReadsSources = true;
    this.view.chatChipPaths.set(context, chipPaths);
    // A brief applies without a plan only on an empty map (no cards, text boxes or canvas items), with no earlier entry (failed ones too), as the first round, with nothing attached or included.
    if (
      outline.length === 0 &&
      chat.earlierEntries() === 0 &&
      this.chatUserTexts().length === 0 &&
      (map.canvasItems ?? []).length === 0 &&
      !origin.chain &&
      !continuation &&
      !this.view.chatReadsSources &&
      !this.view.researchCtl.chatStartedResearch &&
      selectedIds.length === 0 &&
      attached.length === 0 &&
      snippets.length === 0 &&
      files.length === 0 &&
      ownFiles.length === 0 &&
      !activeSource &&
      !picture &&
      !imageDataUrl &&
      researchNotes.length === 0 &&
      !mapSources &&
      otherMapCards.length === 0 &&
      !bookPlan &&
      visibleKnowledgeRefs(map).length === 0
    )
      this.chatBriefMayApply.add(context);
    // The user's own typed message may become the brief of a final-question card the reply creates without one: a first round on a map
    // with no final question (not AIM, not a book), with nothing read from research, files, images or the continuation.
    if (
      message.trim() &&
      !origin.chain &&
      !continuation &&
      !map.bookPipeline &&
      !context.aim &&
      attached.length === 0 &&
      snippets.length === 0 &&
      files.length === 0 &&
      ownFiles.length === 0 &&
      !picture &&
      !imageDataUrl &&
      researchNotes.length === 0 &&
      !mapSources &&
      otherMapCards.length === 0 &&
      this.chatFinalQuestions().length === 0
    )
      this.chatBriefFallback.set(context, message);
    if (foundNow.cards.length) this.view.chatFound.set(context, foundNow);
    return {
      message,
      context,
      ...(imageDataUrl ? { imageDataUrl } : {}),
      language: settings.language,
      contentLanguage: chatLanguage,
      ...choice
    };
  }
  /** The text of a failed turn; `wrapped` when it already says that the chat failed (so a reader is not told twice). */
  chatErrorText(error: unknown): { text: string; wrapped: boolean; technical?: string } {
    const code =
      (error as { name?: unknown; code?: unknown } | null)?.name === "MapChatError"
        ? (error as { code?: unknown }).code
        : null;
    if (code === "over_budget") return { text: t("ui.map_chat_error_over_budget"), wrapped: false };
    if (code === "invalid") return { text: t("ui.map_chat_error_invalid"), wrapped: false };
    if (code === "stopped") return { text: t("ui.map_chat_stopped"), wrapped: false };
    // Three plain sentences (what did not finish, the map is unchanged, what next); the raw text only under "Technical details".
    return {
      text: plainFailure(t("error.plain_chat_context"), error),
      wrapped: true,
      technical: rawErrorText(error) || errorMessage(error)
    };
  }
  /** Sends the draft (see MapChatConversation). */
  sendMapChat(again?: MapChatOrigin, restore?: string, retryOf?: ChatChainRun): Promise<void> {
    // Send is off while the chip says the model cannot read the picture; nothing is read, sent or asked.
    if (!again && this.view.chatImages.chatImageNotice()) return Promise.resolve();
    return this.view.mapChatConversation.sendMapChat(again, restore, retryOf);
  }
  steerMapChat(): void {
    this.view.mapChatConversation.steerMapChat();
  }
  /** A new conversation (another map, "New conversation"): the research of the old one is no longer this one's, and results still to come are not recorded. */
  resetChatResearch(): void {
    this.chatConversation++;
    // "Apply this conversation automatically" belongs to the conversation: a new one starts with it off.
    this.view.chatApply.chatAutoApply = false;
    this.chatResearched.clear();
    this.chatResearchSent.clear();
    this.view.chatOtherCards.clear();
    this.view.researchCtl.chatStartedResearch = false;
    this.view.chatReadsSources = false;
    this.view.chatSourcesMarkedIn = null;
    this.view.chatSourceCache = null;
    this.view.chatFiles.reset();
  }
  chatRestoreSeq = 0;
  /** "Resume summary": built from this map's saved records only; nothing is written, no provider is called. */
  async chatResumeSummary(): Promise<ResumeSummary> {
    const map = this.view.map;
    if (
      !map ||
      this.view.plugin.settings.mapChatRecords !== true ||
      !isManagedMapPath(this.view.plugin.settings, this.view.path)
    )
      return { state: "empty", items: [] };
    try {
      const files = await this.view.chatRecordSession.readAll(this.view.plugin.repo.topicRoot(this.view.path));
      return buildResumeSummary(files, map.id);
    } catch (error) {
      this.view.plugin.logs.appendLog("error", `Map chat resume: ${errorMessage(error)}`);
      return { state: "empty", items: [] };
    }
  }
  /** "New conversation" (the panel is already empty): the next send starts a new file. */
  newChatConversation(): void {
    this.view.interruptChain(this.view.chatMapActions.chatChain, "user_took_over");
    // The searches of the old conversation stop: a late picture is not put into a card for a conversation that is gone.
    this.view.chatImages.abortChatImageSearches();
    this.resetChatResearch();
    this.view.chat?.refreshAutoApply();
    this.chatPlanToken++;
    this.view.chatRecordSession.restart();
    this.view.chiefOpened.clear();
    this.view.syncChiefEditor();
  }
  releaseChatTask(): void {
    this.view.mapChatConversation.releaseChatTask();
  }
  /**
   * The one gate of a plan's Apply (V3.3 E3): the reason it cannot be applied now, or null. Its map is not the open one (stale), or
   * the map is read-only here: presented, or its notes still loading. Read when the card is drawn and again just before the write.
   */
  chatPlanBlock(anchor: { path: string; id: string | undefined }): string | null {
    if (this.view.closed || !this.view.map || this.view.path !== anchor.path || this.view.map.id !== anchor.id)
      return t("ui.map_chat_plan_blocked_stale");
    if (this.view.presentation) return t("ui.map_chat_plan_blocked_presenting");
    if (this.view.notesLoading()) return t("ui.map_chat_plan_blocked_loading");
    return null;
  }
  /** Stop button: the request is aborted and whatever came back is dropped. */
  stopMapChat(): void {
    this.view.mapChatConversation.stopMapChat();
  }
  /** Closing the view or leaving the map: abort without touching the window. */
  abortMapChat(): void {
    // The continuation ends; the research and expansions it started go on (a map switch or a close is not a Stop).
    this.view.interruptChain(this.view.chatMapActions.chatChain, "map_changed");
    this.chatPlanToken++;
    this.view.chatPanel.clearChatPreview();
    const controller = this.chatController;
    this.releaseChatTask();
    controller?.abort();
    this.view.chatImages.abortChatImageSearches();
  }
  /** Titles the reply gave to the cards it creates, by `new:<ref>` id, so a later action can name them before they exist. */
  chatRefTitles(actions: readonly MapChatAction[]): Map<string, string> {
    const titles = new Map<string, string>();
    for (const action of actions)
      if (action.kind === "add_child" && action.ref) titles.set(`${MAP_CHAT_NEW_PREFIX}${action.ref}`, action.title);
      else if (action.kind === "add_anchor") titles.set(`${MAP_CHAT_ANCHOR_PREFIX}${action.ref}`, action.note);
    return titles;
  }
  /** "Hypothesis" or "Hypothesis (Strong)" in the language of the UI. */
  chatKindText(kind: TopicKind, strength?: HypothesisStrength, leaning?: HypothesisLeaning): string {
    const name = t(`ui.topic_kind_${kind}`);
    if (kind !== "hypothesis" || (!strength && !leaning)) return name;
    // Only the values the action gives, in the card tag's order and separator: "Hypothesis (Supported · Weak)".
    const parts = [leaning ? t(LEANING_LABEL[leaning]) : "", strength ? t(STRENGTH_LABEL[strength]) : ""].filter(
      Boolean
    );
    return t("ui.map_chat_kind_with_strength_0_1", name, parts.join(t("ui.map_chat_kind_part_separator")));
  }
  /**
   * An ask_topic_kind of a reply: the three ways to read it are offered under the answer and nothing happens until one is
   * picked. "Only the type" applies a set_topic_kind; the other two send the user's choice to the chat as a new message, with
   * the cards selected so their notes are in it.
   */
  offerChatKindChoices(ids: string[], kind: TopicKind): void {
    const chat = this.view.chat;
    if (!chat || !ids.length) return;
    const kindText = this.chatKindText(kind);
    const titles = (): string =>
      ids
        .map(id => `“${this.view.chatMapActions.chatTopicState(id)?.title ?? id}”`)
        .join(t("ui.map_chat_kind_choice_topics_separator"));
    const follow = (key: TranslationKey): void => {
      if (
        !this.view.chat ||
        this.view.chat !== chat ||
        chat.isBusy ||
        this.view.chatApply.chatApplying ||
        this.view.closed
      )
        return;
      const known = ids.filter(id => this.view.map?.nodes.some(node => node.id === id));
      void this.sendMapChat({ text: t(key, titles(), kindText), chips: [], selectedIds: known });
    };
    chat.showChoices({
      prompt: t("ui.map_chat_kind_choice_prompt_0", kindText),
      options: [
        { label: t("ui.map_chat_kind_choice_type_only"), pick: () => void this.chatPickKind(ids, kind) },
        {
          label: t("ui.map_chat_kind_choice_split"),
          pick: () => follow("ui.map_chat_kind_choice_split_message_0_1")
        },
        {
          label: t("ui.map_chat_kind_choice_rewrite"),
          pick: () => follow("ui.map_chat_kind_choice_rewrite_message_0_1")
        }
      ],
      picked: false
    });
  }
  /** "Only the type" of an ask_topic_kind: one set_topic_kind, applied like any reply, its result lines added to the answer. */
  async chatPickKind(ids: string[], kind: TopicKind): Promise<void> {
    const chat = this.view.chat;
    if (!chat || this.view.closed || chat.isBusy || this.view.chatApply.chatApplying || !this.view.map) return;
    this.view.chatApply.chatApplying = true;
    try {
      const lines = await this.view.chatApply.applyMapChatActions(
        { actions: [{ kind: "set_topic_kind", nodeIds: ids, topicKind: kind }], rejected: [] },
        { mdHashes: {}, topicHashes: {} }
      );
      if (this.view.chat === chat) chat.appendLines(lines);
    } catch (error) {
      if (this.view.chat === chat) chat.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.view.chatApply.chatApplying = false;
    }
    if (!this.view.closed) this.view.flushSteers(true);
  }
  /** The models the named cards (else the selection sent with the message) run on, each once, from the cards the view already holds. */
  chatTargetModels(ids: string[], selection: readonly string[]): string[] {
    const list = ids.length ? ids : selection;
    const models = list.map(id => this.view.notes.get(id)?.model || this.view.currentModelId());
    return [...new Set(models.length ? models : [this.view.currentModelId()])];
  }
  /** "（label）" after a result row: the model(s) the task really runs on. */
  chatModelSuffix(models: string[]): string {
    return t(
      "ui.map_chat_model_suffix_0",
      models.map(model => this.view.plugin.modelLabel(model)).join(t("ui.map_chat_model_separator"))
    );
  }
  chatLine(label: string, outcome: ChatOutcome): MapChatLine {
    // The picture searches of the action: the line follows their blocks from then on (settledLine).
    if (outcome.status === "done" && outcome.images) {
      const line: MapChatLine = { status: "done", text: "", imageGroup: outcome.images };
      return { ...line, text: settledLine(line).text };
    }
    if (outcome.status === "done")
      return {
        status: "done",
        ...(outcome.basis ? { basis: outcome.basis } : {}),
        ...(outcome.loud ? { loud: true } : {}),
        text:
          t("ui.map_chat_line_done_0", outcome.label ?? label) +
          (outcome.note ?? "") +
          (outcome.skippedCards ? t("ui.map_chat_line_cards_skipped_hidden_0", outcome.skippedCards) : "")
      };
    return {
      status: outcome.status,
      ...(outcome.noticed ? { noticed: true } : {}),
      text: t(
        outcome.status === "skipped" ? "ui.map_chat_line_skipped_0_1" : "ui.map_chat_line_failed_0_1",
        label,
        outcome.reason
      )
    };
  }
  /**
   * The line with the one card it is about (P2.4a), so the panel can offer "Locate": the card an add_child made (the first the run
   * gained from `made` on), else the action's nodeId or its only nodeIds entry, a `new:` ref resolved to the card this reply made.
   * Kept in memory only: the record does not save it.
   */
  chatTargetLine(line: MapChatLine, action: MapChatAction, run: ChatRun, made: number): MapChatLine {
    let raw: string | undefined;
    if (action.kind === "add_child") raw = run.created[made];
    else if ("nodeId" in action && typeof action.nodeId === "string") raw = action.nodeId;
    else if ("nodeIds" in action && Array.isArray(action.nodeIds) && action.nodeIds.length === 1)
      raw = action.nodeIds[0];
    const id = raw?.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(raw.slice(MAP_CHAT_NEW_PREFIX.length)) : raw;
    return id ? { ...line, nodeId: id } : line;
  }
  /** `selection`: the cards selected when the message was sent (see applyMapChatActions), never the selection of now. */
  chatTargetIds(selection: readonly string[]): string[] {
    const known = (ids: readonly string[]): string[] =>
      ids.filter(id => this.view.map?.nodes.some(node => node.id === id));
    if (this.view.selection.state.multiSelectMode) return known(selection);
    const ids = known(this.view.aiTargets ?? []);
    return ids.length ? ids : known(selection);
  }
  /** Forgets the departing map's AI targets and cancels its pending fade. */
  clearChatHighlight(): void {
    if (this.view.highlightFadeTimer !== null) window.clearTimeout(this.view.highlightFadeTimer);
    this.view.highlightFadeTimer = null;
    this.view.aiTargets = null;
    this.view.chatPanel.hideChatAddedHint();
  }
  rememberChatResearched(topics: ChatWorkTopic[]): void {
    for (const topic of topics) {
      if (topic.status !== "succeeded" && this.chatResearched.get(topic.id)?.status === "succeeded") continue;
      this.chatResearched.delete(topic.id);
      this.chatResearched.set(topic.id, { title: topic.title, status: topic.status });
    }
  }
  /** What the user wrote in this conversation (messages and follow-ups, not the plugin's own rounds): the words a research plan may rely on. */
  chatUserWords(): string[] {
    return (this.view.chat?.transcript() ?? [])
      .filter(item => item.role === "user" && !item.auto)
      .flatMap(item => [item.text, ...(item.steers ?? []).map(steer => steer.text)]);
  }
  /** Selecting cards, and the run actions that start the map's own tasks; both after every write, outside a mutate. */
  async runChatSelection(
    action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
    /** The user's message: the direction of an integration. */
    message = "",
    /** What the later actions of this reply have started so far. */
    batch: ChatImageBatch = newChatImageBatch(),
    /** The appearance the reply asked for the cards this merge takes: it goes to the merged card. */
    held?: TopicAppearanceChange,
    /** Where the research and expansions this action starts are collected, for a continuation to wait for. */
    work?: ChatRoundWork,
    /** An automatic continuation round: a picture search reads researched text and ignores the model's direction. */
    continuation = false,
    /** The cards selected when the message was sent (none given: none); a select_topics of the reply replaces them. */
    selection: { ids: string[] } = { ids: [] }
  ): Promise<ChatOutcome> {
    const map = this.view.map;
    if (!map) return skipped("ui.map_chat_skip_map_changed");
    const known = (ids: string[]): string[] => ids.filter(id => this.view.map?.nodes.some(node => node.id === id));
    if (action.kind === "select_topics") {
      if (!this.view.canSelectTopics()) return skipped("ui.map_chat_skip_unavailable");
      const ids = action.all ? map.nodes.map(node => node.id) : known(action.nodeIds);
      if (!ids.length) return skipped("ui.map_chat_skip_topic_gone");
      this.view.chatMapActions.chatSelect(ids);
      selection.ids = ids;
      if (work) work.selected = ids;
      return { status: "done" };
    }
    if (!this.view.canSelectTopics()) return skipped("ui.map_chat_skip_unavailable");
    const targets = known(action.nodeIds);
    if (action.nodeIds.length && !targets.length) return skipped("ui.map_chat_skip_topic_gone");
    // AI lock: the actions that write into their target cards are a tool error when every target is locked (mixed targets
    // skip the locked ones further on); integrating several cards writes a new topic only.
    const lockedOnly = async (ids: string[]): Promise<boolean> => {
      if (!ids.length) return false;
      const fresh = await this.view.freshNotesOf(ids);
      return ids.every(id => !!this.view.aiLockReason("write", [id], fresh));
    };
    const writesTargets =
      action.action === "research_standard" || action.action === "expand" || action.action === "find_images";
    const lockIds = targets.length ? targets : this.chatTargetIds(selection.ids);
    if ((writesTargets || (action.action === "synthesize" && lockIds.length === 1)) && (await lockedOnly(lockIds)))
      return skipped("ui.ai_locked_notice");
    switch (action.action) {
      case "run_living_card":
      case "run_living_all": {
        if (work?.controller.signal.aborted) return skipped("ui.map_chat_skip_stopped");
        if (this.view.promptRunning()) return skipped("ui.prompt_run_already");
        if (this.view.notesLoading() || this.view.bookCtl.bookLock().ai || this.view.presentation)
          return skipped("ui.map_chat_skip_unavailable");
        const fresh = await this.view.freshNotesOf(
          action.action === "run_living_all" ? map.nodes.map(node => node.id) : targets
        );
        if (this.view.map?.id !== map.id || work?.controller.signal.aborted)
          return skipped("ui.map_chat_skip_map_changed");
        const ids = action.action === "run_living_all" ? [...fresh.keys()] : targets;
        if (
          action.action === "run_living_card" &&
          (ids.length !== action.nodeIds.length || ids.some(id => !isAiCard(fresh.get(id))))
        )
          return skipped("ui.map_chat_skip_unavailable");
        if (action.action === "run_living_card" && ids.some(id => fresh.get(id)?.aiLocked))
          return skipped("ui.ai_locked_notice");
        if (!ids.some(id => isAiCard(fresh.get(id)) && !fresh.get(id)?.aiLocked))
          return skipped("ui.prompt_run_nothing");
        // Formal Run Card / Run All use the identical planner and per-model usage confirmation.
        if (this.view.promptRunning()) return skipped("ui.prompt_run_already");
        const outcome = await this.view.livingCtl.runLivingBatch(
          action.action === "run_living_all" ? undefined : ids,
          work?.controller.signal
        );
        if (!outcome || outcome.stopped) return skipped("ui.map_chat_skip_stopped");
        if (outcome.failed || outcome.blocked) return { status: "failed", reason: livingRunSummary(outcome) };
        if (outcome.done) return { status: "done" };
        // Every card was already current: nothing ran, so it is not "done".
        return skipped(outcome.reused ? "ui.map_chat_skip_living_current" : "ui.prompt_run_nothing");
      }
      case "research_standard": {
        // A picture book was asked for: this turn builds the outline only; the sources are looked up when the book is written.
        if (this.view.chat?.bookOutline) return skipped("ui.map_chat_skip_book_outline");
        // The final question is worked out from what the research finds, never looked up itself (the program integrates it last).
        const researchTargets = (targets.length ? targets : this.chatTargetIds(selection.ids)).filter(
          id => !this.view.isFinalQuestionId(id)
        );
        if (!researchTargets.length) return skipped("ui.map_chat_skip_unavailable");
        this.view.chatMapActions.chatSelect(researchTargets);
        if (!this.view.selection.state.multiSelected.size) return skipped("ui.map_chat_skip_unavailable");
        // A batch already running is told in the result, not only by the Notice the research itself shows.
        if (this.view.plugin.expansionCoordinator.isRunning(this.view.researchCtl.multiResearchKey()))
          return skipped("ui.map_chat_skip_research_running");
        // The search count comes when the batch ends, long after this turn: it joins this answer's lines if no newer turn began.
        const chat = this.view.chat;
        const turns = chat?.transcript().length ?? 0;
        // otherProvider counts only when every target offers the same other-provider model; otherwise it is ignored (D15).
        const retryModel = action.otherProvider
          ? this.view.otherProviderTarget(
              [...this.view.selection.state.multiSelected].flatMap(
                id => this.view.map?.nodes.filter(node => node.id === id) ?? []
              )
            )
          : null;
        const researchIds = [...this.view.selection.state.multiSelected];
        const conversation = this.chatConversation;
        const key = this.view.researchCtl.multiResearchKey();
        // The map's own source files (as a single research gets them) plus what this turn attached; read before the batch starts.
        const mapSourceGroups = await this.view.readMapSourceGroups(
          work?.controller.signal ?? new AbortController().signal
        );
        const referenceGroups = [...mapSourceGroups, ...this.chatTurnReferences];
        // The user may have clicked a card while the sources were read: the batch runs on the cards this action took.
        if (!this.view.selection.state.multiSelectMode) this.view.selection.chatSelect(researchIds);
        // From here on any turn of this conversation may read web text (decision #17): set before the first card is written, and
        // kept in the record so a reopened conversation keeps it.
        this.view.researchCtl.chatStartedResearch = true;
        this.view.researchCtl.markResearchRecorded(this.view.chatRecordsCtl.chatLastRecord);
        // Told once (see startMultiResearch), whichever way the batch ends or never starts; the conversation remembers what
        // it researched, and the continuation (if any) waits on the same promise.
        // The cards without their own model run on the model the chat menu shows now, in every rerun too (kept in the record).
        const request: ChatBatchRequest = {
          ...chatResearchRequest(action, () => this.view.modeOptions()),
          ...(retryModel ? { model: retryModel } : {}),
          batchModel: this.view.currentModelId()
        };
        // The cards the chat asked for: a batch that stops is told in the chat.
        const watch = researchIds.length
          ? (() => {
              const batch: ChatBatch = {
                turn: this.view.chatRecordsCtl.chatLastRecord?.turn ?? 0,
                topics: researchIds.map(id => ({ id, title: this.view.notes.get(id)?.title ?? id })),
                succeeded: [],
                failed: [],
                ended: false,
                request
              };
              return this.view.chatApply.watchChatBatch(
                chat,
                chat?.attachBatch(batch) ?? null,
                batch,
                conversation,
                false
              );
            })()
          : null;
        const outcome = new Promise<ChatResearchOutcome>(resolve => {
          const settle = (result: ChatResearchOutcome): void => {
            if (result.kind === "settled" && conversation === this.chatConversation)
              this.rememberChatResearched(result.topics);
            if (result.kind === "settled" && request.imageSearch)
              void this.view.chatImages.chatNoImageLine(result.topics).then(line => {
                if (line && chat && this.view.chat === chat && !this.view.closed && chat.transcript().length === turns)
                  chat.appendLines([line]);
              });
            watch?.settled(result);
            resolve(result);
          };
          Promise.resolve(
            this.view.researchCtl.startMultiResearch(
              {
                ...request,
                // The chat sets imageSearch only when the user asked for images: they are required.
                imagesRequired: request.imageSearch,
                ...(referenceGroups.length ? { referenceGroups } : {})
              },
              undefined,
              web => {
                const lines = researchWebLines(web);
                if (
                  lines.length &&
                  chat &&
                  this.view.chat === chat &&
                  !this.view.closed &&
                  chat.transcript().length === turns
                )
                  chat.appendLines(lines);
              },
              settle,
              work?.controller.signal,
              watch
                ? topic => {
                    watch.onTopic(topic);
                    work?.onResearchCard?.();
                  }
                : undefined,
              undefined,
              undefined,
              { userWords: [...(continuation ? [] : [message]), ...this.chatUserWords()].filter(Boolean) }
            )
          ).catch(error => {
            errorNotice(error);
            settle({ kind: "not_started" });
          });
        });
        if (work) {
          work.research.push(outcome);
          work.researchTargets += researchIds.length;
          work.researchIds = [...(work.researchIds ?? []), ...researchIds];
          work.researchKeys.add(key);
        }
        return { status: "done" };
      }
      case "expand": {
        const ids = targets.length ? targets : this.chatTargetIds(selection.ids);
        const parents = known(ids)
          .map(id => this.view.map?.nodes.find(node => node.id === id))
          .filter((node): node is MapNode => !!node && !this.view.aiLockReason("addChild", [node.id]));
        if (!parents.length) return skipped("ui.map_chat_skip_unavailable");
        // The chat request is the confirmation of the changes, not of the AI call: each parent asks for its own model's
        // usage notice first, like the expand button. The subtopics are then added without the review window.
        const infos = await Promise.all(
          parents.map(async parent => ({
            parent,
            note: await this.view.plugin.repo.readNote(parent.path, this.view.map ?? undefined)
          }))
        );
        const expandChat = this.view.chat;
        const expandTurns = expandChat?.transcript().length ?? 0;
        const expandRecord = this.view.chatRecordsCtl.chatLastRecord;
        // The same sources as a research this turn starts: the map's own (read by the outline request) plus this turn's attachments.
        const expandGroups = this.chatTurnReferences;
        const cards = infos.map(({ parent, note }) => ({
          id: parent.id,
          title: note.title,
          hasNote: !!note.detail.trim(),
          existingChildren: map.nodes.filter(node => node.parentId === parent.id).length
        }));
        const allBasis = expandBasisOf(cards);
        // The basis counts only the expansions that did not fail: a failure takes its card out of it.
        let liveBasis: MapChatBasis | null = allBasis;
        const failedIds = new Set<string>();
        for (const { parent, note } of infos) {
          const done = new Promise<ChatExpandOutcome>(resolve => {
            Promise.resolve(
              this.view.plugin.confirmAiUsage(this.view.treeModelIdFor(note), async () => {
                if (work?.controller.signal.aborted) {
                  resolve({ status: "stopped" });
                  return;
                }
                const outcome = (await this.view.chatMapActions.chatExpand(
                  parent,
                  action.direction,
                  work?.controller.signal,
                  undefined,
                  expandGroups
                )) ?? {
                  status: "succeeded" as const,
                  titles: []
                };
                resolve(outcome);
              })
            ).then(
              went => {
                // Declined or not ready: nothing started (a started run has already told its own outcome).
                if (!went) resolve({ status: "failed", reason: t("ui.map_chat_skip_not_started") });
              },
              error => {
                errorNotice(error);
                resolve({ status: "failed", reason: chatFailureReason(error) });
              }
            );
          }).then(outcome => {
            // A failure of an expansion that started with this reply is a result line of it, like the search count of research.
            // The basis is judged by the expansions that did not fail; with none left the failure replaces the start line.
            if (
              outcome.status === "failed" &&
              expandChat &&
              this.view.chat === expandChat &&
              !this.view.closed &&
              expandChat.transcript().length === expandTurns
            ) {
              failedIds.add(parent.id);
              if (liveBasis)
                liveBasis = expandChat.settleExpandFailure(
                  liveBasis,
                  expandBasisOf(cards.filter(card => !failedIds.has(card.id))),
                  expandFailureLine(note.title, outcome.reason)
                );
              else expandChat.appendLines([expandFailureLine(note.title, outcome.reason)]);
              // The record keeps the turn's lines as they are on screen now (a restore shows the same).
              expandRecord?.relines();
            }
            return outcome;
          });
          work?.expand.push({ id: parent.id, title: note.title, path: parent.path, done });
        }
        return { status: "done", ...(allBasis ? { basis: allBasis } : {}) };
      }
      case "synthesize": {
        const ids = targets.length ? targets : this.chatTargetIds(selection.ids);
        // The final question alone: the chain integrates it, and what it rests on, when its work is done (it is waited for).
        if (work && ids.length === 1 && this.view.isFinalQuestionId(ids[0])) {
          if (
            !this.view
              .basisNodes(ids[0])
              .some(card => this.view.subtreePlanNodes().some(n => n.id === card.id && n.researched))
          )
            return skipped("ui.map_chat_skip_no_children");
          work.rollup = true;
          return { status: "done", rollup: true };
        }
        return this.view.chatMapActions.chatSynthesize(ids, message);
      }
      case "merge": {
        const mergeIds = targets.length ? targets : this.chatTargetIds(selection.ids);
        if (!mergeIds.length) return skipped("ui.map_chat_skip_unavailable");
        this.view.chatMapActions.chatSelect(mergeIds);
        const title = action.title.trim();
        if (!title) return skipped("ui.map_chat_skip_unavailable");
        if (this.view.mergeDrafts.has(this.view.path)) return skipped("ui.map_chat_skip_merge_locked");
        const check = this.view.synthesisCtl.mergeCheck();
        if (!check.ok) return skipped("ui.map_chat_skip_unavailable");
        // AI lock: the chat's merge is AI-initiated, so locked topics, their parents and relations refuse it.
        if (
          this.view.synthesisCtl.mergeLockReason(
            check.sources.map(source => source.id),
            check.targetId,
            await this.view.freshNotes()
          )
        )
          return skipped("ui.ai_locked_notice");
        const snapshot = {
          path: this.view.path,
          mapId: map.id,
          parentId: check.parentId,
          targetId: check.targetId,
          sources: check.sources.map(source => ({ id: source.id, path: source.path }))
        };
        // The same merge as the merge button, without its dialog: sources with content (Detail or a summary) are merged
        // by AI in the background under the name the user gave; only all-empty cards get the structure merge.
        const sourceNotes = await Promise.all(
          snapshot.sources.map(source => this.view.plugin.repo.readNote(source.path, this.view.map ?? undefined))
        );
        if (hasMergeContent(sourceNotes, isPlaceholder)) {
          // A merge that fails its content check later says so under this reply, while the reply is still the last one.
          const mergeChat = this.view.chat;
          const mergeTurns = mergeChat?.transcript().length ?? 0;
          const mergeRecord = this.view.chatRecordsCtl.chatLastRecord;
          const stop = work?.controller.signal ?? new AbortController().signal;
          const began = await this.view.synthesisCtl.startMergeDraft(title, snapshot, () => {}, stop, {
            stopWith: stop,
            keepTitle: true,
            // The same sources as a research this turn starts: this turn's attachments join the map's in the supplement request.
            referenceGroups: this.chatTurnReferences,
            ...(this.view.chatRecordsCtl.chatReplyStep ? { replyStep: this.view.chatRecordsCtl.chatReplyStep } : {}),
            ...(held ? { appearance: held } : {}),
            failedLine: text => {
              if (
                !mergeChat ||
                this.view.chat !== mergeChat ||
                this.view.closed ||
                mergeChat.transcript().length !== mergeTurns
              )
                return;
              mergeChat.appendLines([{ status: "failed", text, loud: true }]);
              mergeRecord?.relines();
            }
          });
          return began ? { status: "done" } : skipped("ui.map_chat_skip_unavailable");
        }
        await this.view.plugin.mutate(() => this.view.synthesisCtl.mergeSelected(title, snapshot, undefined, held));
        return { status: "done" };
      }
      case "find_images":
        return this.view.chatImages.chatFindImages(
          action.direction,
          targets.length ? targets : this.chatTargetIds(selection.ids),
          batch,
          continuation
        );
    }
  }
  /**
   * Starts a task for the chat after its model's usage notice. The outcome is "done" once the provider accepted the request, and
   * "failed" when it said no before that (a failure after that is the task's own Notice); a declined notice is a skip.
   */
  launchChatTask(
    model: string,
    start: (failed: (message: string) => void, accepted: () => void) => Promise<void>
  ): Promise<ChatOutcome> {
    return new Promise<ChatOutcome>(resolve => {
      let settled = false;
      const settle = (outcome: ChatOutcome): void => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };
      void this.view.plugin
        .confirmAiUsage(model, async () => {
          await start(
            message => {
              if (settled) new Notice(message);
              else settle({ status: "failed", reason: message });
            },
            () => settle({ status: "done" })
          );
        })
        .then(
          () => settle(skipped("ui.map_chat_skip_not_started")),
          error => settle({ status: "failed", reason: errorMessage(error) })
        );
    });
  }
}
