import { errorMessage } from "../../../core/error-message";
import { cardOutputLanguage, defaultOutputLanguage, existingNoteLanguage } from "../../../core/content-language";
import { effectiveSummaryRange, findAnnotatedImage, type SummaryItem } from "../canvas-items";
import { readKnowledgeRefs } from "../knowledge-refs";
import type { CorpusCard } from "../cross-map-corpus";
import { estimateCondenseCalls } from "../../../core/source-gateway";
import { resolveMapTextLanguage, synthesisDefaultName } from "../map-text-language";
import { type TransactionEntry } from "../map-transaction";
import { skipped, type ChatOutcome, type ChatRun, chatFailureReason } from "../chat-action-writer";
import { noteLanguageOf, t } from "../../../i18n";
import { type Editor, Notice, TFile } from "obsidian";
import { type ReferenceGroup } from "../../../ai/reference-materials";
import { type ModelChoice } from "../../../ai/model-resolution";
import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle } from "../../../core/default-names";
import { sanitizeModelTitle } from "../../../core/title-safety";
import { canParent, descendants, type MapNode } from "../../../map-model";
import { layoutOf, reorderSiblings, orderSiblings } from "../../../map-layout";
import { type Note, isPlaceholder } from "../../../repository";
import { canonicalDetail } from "../../../ai/result-utils";
import { DEFAULT_OUTLINE_PRESET_ID } from "../../../ai/prompt-presets";
import { replanRun, reviewRun, type BookPlanChatDeps } from "../book-plan-chat";
import { readBookPipeline } from "../../../core/book-pipeline/model";
import { bookProgressAnswerText, bookRefusalText, isBookGate1Waiting } from "../book-pipeline-ui";
import { errorNotice } from "../note-style-picker";
import { type MapChatHost, type MapChatMessage } from "../map-chat";
import { planChainOf } from "../../../core/map-chat-chain";
import { contentHash, MAP_CHAT_OTHER_CARDS_LIMIT, type MapChatSummary } from "../../../core/map-chat-context";
import { mapChatSourceMaterial } from "../../../core/map-chat-sources";
import { normalizeVaultPath } from "../../../core/map-chat-guard";
import { WORST_CASE_AI_CALLS } from "../argument-run";
import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../../core/steps/map-chat/step";
import { type MapChatConversationPorts } from "../map-chat-conversation";
import { type ChatChainRun, type ChatExpandOutcome, type MapChatChainPorts } from "../map-chat-chain-run";
import { MapChatTurnRecord } from "../map-chat-turn-record";
import { clampMapChatWidth } from "../../../core/map-chat-layout";
import { OUTLINE_NODE_LIMIT } from "../outline-import";
import type { ResearchSteer } from "../../../ai/research-observer";
import { outlineProposals, proposalOutline } from "../modals";
import { chatSynthesisOptions, MapSourceWriteError, nextMapChatTaskSequence, argumentEnabled } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** A chat expand that produced this many headings (root included) or more tells the user it came close to the ceiling (OUTLINE_NODE_LIMIT). */
const EXPAND_NEAR_LIMIT = 90;

/** Map chat: the map operations a chat turn performs (select, expand, move, rename, read files) and the ports other chat modules call. Moved out of view.ts (PR #276). */
export class MapChatMapActions {
  constructor(private readonly view: VisualAgentMapView) {}

  // The runner's chain under its old name (the `?.` is for fixtures that never ran the constructor).
  get chatChain(): ChatChainRun | null {
    return this.view.chatChainRunner?.current ?? null;
  }
  set chatChain(run: ChatChainRun | null) {
    this.view.chatChainRunner.current = run;
  }
  bookPlanChatDeps(): BookPlanChatDeps {
    return {
      map: () => this.view.map,
      readMap: () => this.view.plugin.repo.readMap(this.view.path),
      readCard: path => this.view.plugin.readBookCardForChat(path),
      updateNoteGuarded: (path, patch, options) =>
        this.view.plugin.repo.updateNoteGuarded(path, patch, { ...options, rejectAiCard: true }),
      language: () => this.view.plugin.settings.language,
      updateNoteRawGuarded: (path, transform, options) =>
        this.view.plugin.repo.updateNoteRawGuarded(path, transform, { ...options, rejectAiCard: true }),
      editStructure: (ops, expect, opening) =>
        this.view.plugin.editBookStructureAtReview(this.view.path, ops, expect, opening)
    };
  }
  addCrossMapCardToChat(card: Pick<CorpusCard, "mapId" | "mapPath" | "nodeId" | "title">): void {
    const key = `${card.mapId}\u0000${card.nodeId}`;
    if (this.view.chatOtherCards.has(key)) {
      new Notice(t("ui.map_search_chat_already"));
      return;
    }
    if (this.view.chatOtherCards.size >= MAP_CHAT_OTHER_CARDS_LIMIT) {
      new Notice(t("ui.map_search_chat_full_0", MAP_CHAT_OTHER_CARDS_LIMIT));
      return;
    }
    this.view.chatOtherCards.set(key, { mapId: card.mapId, nodeId: card.nodeId, mapPath: card.mapPath });
    new Notice(t("ui.map_search_chat_added_0", card.title));
  }
  /**
   * move_topic with `beforeId`: the card goes under `parent` (or stays there) right in front of `before`, in one undoable Map.md
   * change. The children of `parent` change places in the map's order, which every arrangement follows; then the branch is
   * laid out again in that order. A first-level topic of a timeline map is laid out as a dragged one is: the whole map again.
   * False (nothing written) when `before` is no longer a child of `parent` on the map being edited.
   */
  async chatMoveBefore(node: MapNode, parent: MapNode, before: MapNode): Promise<boolean> {
    if (!this.view.synthesisCtl.mergeUnlocked([node.id, parent.id])) return false;
    const box = { placed: false };
    await this.view.mapChange(map => {
      const moving = map.nodes.find(item => item.id === node.id);
      const target = map.nodes.find(item => item.id === parent.id);
      const next = map.nodes.find(item => item.id === before.id);
      if (
        !moving ||
        !target ||
        next?.parentId !== parent.id ||
        next.afterTextId ||
        !canParent(map.nodes, node.id, parent.id)
      )
        return;
      // The children of the new parent first take the order on screen (what the model was told), so the reorder keeps what was seen.
      map.nodes = this.view.onScreenSiblingOrder(map);
      const oldParentId = map.nodes.find(item => item.id === node.id)?.parentId ?? null;
      moving.parentId = parent.id;
      delete moving.afterTextId;
      target.collapsed = false;
      map.nodes = reorderSiblings(map.nodes, parent.id, node.id, before.id);
      box.placed = true;
      this.view.closeGapAt(map, oldParentId, parent.id, new Set([node.id, ...descendants(map.nodes, node.id)]));
      if (!map.aim && layoutOf(map).direction === "timeline" && !target.parentId) this.view.arrangeAll(map);
      else this.view.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
    return box.placed;
  }
  /**
   * reorder_topics: the listed children of `parent` take the given order among their siblings, in one undoable Map.md change,
   * then the branch is laid out again in that order (a first-level topic of a timeline map: the whole map, as a drag does).
   * Nothing is written when they already are in that order.
   */
  async chatReorderChildren(parent: MapNode, ids: string[]): Promise<void> {
    await this.view.mapChange(map => {
      // The children first take the order on screen (what the model was told), so the reorder keeps what was seen.
      const aligned = this.view.onScreenSiblingOrder(map);
      const next = orderSiblings(aligned, parent.id, ids);
      if (next === aligned) return;
      map.nodes = next;
      if (!map.aim && layoutOf(map).direction === "timeline" && !parent.parentId) this.view.arrangeAll(map);
      else this.view.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
  }
  /** Every bracket of the map for the chat context: the effective range, so the AI reads what the canvas shows (decision #6). */
  chatSummaries(): MapChatSummary[] | undefined {
    const map = this.view.map;
    if (!map?.canvasItems?.some(item => item.kind === "summary")) return undefined;
    return map.canvasItems
      .filter((item): item is SummaryItem => item.kind === "summary")
      .flatMap(summary => {
        const members = effectiveSummaryRange(summary, map.nodes);
        return members.length ? [{ id: summary.id, parentId: summary.parentId, members, text: summary.text }] : [];
      });
  }
  /**
   * The map's sources for one chat turn (map chat and topic chat), read-only and untrusted: the documents as they are within the
   * per-turn limit, else their findings (condensed once, reused while the sources are unchanged). A stop is rethrown; a failed read
   * gives no sources. A result that arrives after the map changed or the view closed is dropped (nothing is cached or sent).
   */
  async chatMapSources(
    signal: AbortSignal,
    used: ModelChoice
  ): Promise<{ text: string; paths: string[]; documents: string[] } | undefined> {
    const mapPath = this.view.path;
    const mapId = this.view.map?.id;
    const conversation = this.view.chatSend.chatConversation;
    const current = (): boolean =>
      !this.view.closed &&
      this.view.path === mapPath &&
      this.view.map?.id === mapId &&
      this.view.chatSend.chatConversation === conversation;
    this.view.chatTurnCalls = 0;
    const groups = await this.view.readMapSourceGroups(signal);
    const material = await mapChatSourceMaterial({
      groups,
      mapPath,
      cache: this.view.chatSourceCache,
      condense: () => {
        // Condensing is not reserved call by call here: this turn's budget counts its worst case.
        this.view.chatTurnCalls = estimateCondenseCalls(groups);
        return this.view.plugin.aiTasks.condenseReferences(
          {
            title: this.view.map?.title ?? "",
            summary: "",
            rules: "",
            detail: "",
            task: "",
            ancestors: "",
            referenceGroups: groups,
            mode: "task",
            researchMode: "local",
            researchDepth: "fast",
            visualMode: "off",
            ...this.view.usageMapField()
          },
          used.model,
          used.reasoning,
          signal
        );
      },
      refuse: () => new Error(t("ui.source_context_exceeds_budget"))
    });
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (!current()) return undefined;
    this.view.chatSourceCache = material.cache;
    // The documents as read go along for the picture guard only: `material.text` may be findings a model condensed.
    return material.text
      ? {
          text: material.text,
          paths: material.paths,
          documents: groups.flatMap(group => group.documents.map(document => document.content))
        }
      : undefined;
  }
  /** The chat's answer when asked how far the book is; null on a map without a book (the message then goes to the AI). */
  bookProgressFromChat(): string | null {
    if (this.view.notesLoading()) return null;
    const model = this.view.bookCtl.bookModel();
    return model ? bookProgressAnswerText(model) : null;
  }
  /** The chat's "continue" while the run waits at gate 1: confirms the plan. null when this map is not waiting there. */
  bookGate1FromChat(): Promise<string> | null {
    const path = this.view.path;
    const read = this.view.map ? readBookPipeline(this.view.map) : null;
    if (!path || !read || read.kind !== "usable") return null;
    if (!isBookGate1Waiting(this.view.plugin.getBookPipelineProgress(path), read.data)) return null;
    return this.view.plugin.confirmBookGate1(path).then(
      () => {
        if (!this.view.closed) this.view.render();
        return t("ui.book_chat_gate1_confirmed");
      },
      error => {
        if (!this.view.closed) this.view.render();
        return bookRefusalText(error);
      }
    );
  }
  chatHost(): MapChatHost {
    return {
      createEmptyMap: () => this.view.startBlankMap(),
      startBook: prefill => void this.view.bookCtl.startBookPipelineFromUi(prefill ? { prefill } : {}),
      hasChapters: () => !!this.view.map?.nodes.some(node => node.parentId),
      sendUpgrade: text => {
        const chat = this.view.chat;
        if (!chat || chat.isBusy || this.view.chatApply.chatApplying || this.view.closed) return;
        this.view.aiTargets = null;
        void this.view.chatSend.sendMapChat({ text, chips: [], selectedIds: [] });
      },
      bookReady: () => {
        const map = this.view.map;
        const roots = map?.nodes.filter(node => !node.parentId) ?? [];
        // One root topic with chapter cards under it, and no book run on the map yet; otherwise the first thing in the way.
        if (roots.length !== 1) return { ok: false, reason: "root" };
        if (!map?.nodes.some(node => node.parentId === roots[0].id)) return { ok: false, reason: "empty" };
        if (readBookPipeline(map).kind !== "absent") return { ok: false, reason: "exists" };
        return { ok: true };
      },
      ...(argumentEnabled(this.view.plugin)
        ? { startArgumentResearch: (claim: string) => this.view.argumentCtl.startArgumentFromTab(claim) }
        : {}),
      argumentCalls: () => WORST_CASE_AI_CALLS,
      topicTitle: id => this.chatTopicTitle(id),
      comparisonSaveBlock: (comparison, anchor) => this.view.comparisonSaveBlock(comparison, anchor),
      saveComparison: (comparison, anchor) => this.view.saveComparison(comparison, anchor),
      selectedIds: () => this.view.chatSend.chatSelectionIds(),
      deselectTopic: id => this.view.applySelectionChange(this.view.selection.deselect(id), { keepChatImage: true }),
      send: () => {
        // A new message of the user starts a new piece of work: the AI's earlier picks no longer stand in for "the selection".
        this.view.aiTargets = null;
        void this.view.chatSend.sendMapChat();
      },
      stop: () => this.view.chatSend.stopMapChat(),
      steer: () => this.view.chatSend.steerMapChat(),
      modelChoices: () => this.view.chatSend.chatModelChoices(),
      model: () => this.view.plugin.settings.treeModel,
      setModel: model => {
        void this.view.plugin.setTreeModel(model);
      },
      watchModels: changed => {
        const stopDiscovery = this.view.plugin.subscribeModelDiscovery(changed);
        const stopCurrent = this.view.plugin.subscribeTreeModel(changed);
        void this.view.plugin.refreshModelDiscovery("codex");
        void this.view.plugin.refreshModelDiscovery("claude");
        return () => {
          stopDiscovery();
          stopCurrent();
        };
      },
      retry: origin => {
        void this.view.chatSend.sendMapChat(origin);
      },
      resumeChain: message => this.resumeChatChain(message),
      rerunBatch: message => {
        void this.view.chatApply.rerunChatBatch(message).catch(error => errorNotice(error));
      },
      modelName: id => this.view.plugin.modelLabel(id || this.view.plugin.treeModelChoice().model),
      planReview: () => reviewRun(this.view.map) !== undefined || replanRun(this.view.map) !== undefined,
      resolveLink: link => {
        const file = this.view.app.metadataCache.getFirstLinkpathDest(link, this.view.sourceMarkdownFile()?.path ?? "");
        return file && file.extension === "md" ? file.path : null;
      },
      activeNotePath: () => this.view.sourceMarkdownFile()?.path ?? null,
      visibleNotePath: () => this.view.visibleMarkdownFile()?.path ?? null,
      openLink: (href, newLeaf) => {
        void this.view.app.workspace.openLinkText(href, this.view.path, newLeaf);
      },
      activeElement: () => this.view.contentEl.ownerDocument?.activeElement ?? null,
      layoutChanged: () => {
        const chat = this.view.chat;
        this.view.chatPanel.chatWorkspaceEl?.toggleClass("has-map-chat-open", !!chat?.isOpen);
        this.view.placeMapTools();
        // Only what the user chose is remembered, not the fold a narrow pane forces on the window.
        if (
          chat &&
          !chat.isHero &&
          !this.view.chatPanel.chatForcedOpen &&
          this.view.plugin.settings.mapChatOpen !== chat.wantsOpen
        ) {
          this.view.plugin.settings.mapChatOpen = chat.wantsOpen;
          void this.view.plugin.saveSettings();
        }
      },
      width: () => this.view.chatSend.chatWidth(),
      widths: setWidth => this.view.chatSend.chatWidths(setWidth),
      stateChanged: () => this.view.refreshEmptyMap(),
      image: () => this.view.chatImages.chatImage(),
      imageNotice: () => this.view.chatImages.chatImageNotice(),
      watchImage: changed => this.view.chatImages.watchChatImage(changed),
      imageMode: () => this.view.chatImages.chatImageMode(),
      setImageMode: mode => {
        if (this.view.plugin.settings.mapChatImageMode === mode) return;
        this.view.plugin.settings.mapChatImageMode = mode;
        void this.view.plugin.saveSettings();
      },
      findImages: () => this.view.plugin.settings.mapChatFindImages,
      openFindImagesSettings: () => this.view.plugin.openSettingsTab(),
      improvePrompt: (draft, signal) => this.view.chatSend.improveChatPrompt(draft, signal),
      replyUndoState: token => this.view.chatRecordsCtl.chatReplyUndoState(token as TransactionEntry),
      undoReply: token => this.view.chatRecordsCtl.undoChatReply(token as TransactionEntry),
      setWidth: (width, commit) => {
        if (!commit) return;
        this.view.plugin.settings.mapChatWidth = clampMapChatWidth(width);
        void this.view.plugin.saveSettings();
        // The width decides whether the pane has room for the window beside the canvas.
        this.view.chatSend.syncChatNarrow();
      },
      canSave: () => (!this.view.map ? { ok: false, reason: t("ui.map_chat_save_unavailable") } : { ok: true }),
      saveTranscript: turns => this.view.chatRecordsCtl.saveChatTranscript(turns),
      recordsEnabled: () => this.view.plugin.settings.mapChatRecords === true,
      autoApply: () => this.view.chatApply.chatAutoApply,
      setAutoApply: on => this.view.chatApply.setChatAutoApply(on),
      newConversation: () => this.view.chatSend.newChatConversation(),
      resumeSummary: () => this.view.chatSend.chatResumeSummary(),
      locateTopic: id => this.view.chatPanel.locateChatTopic(id)
    };
  }
  /** A vault note's text as it is right now (an open note is read from its editor, which may hold unsaved typing). */
  async readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null> {
    const key = normalizeVaultPath(path);
    const file = key ? this.view.app.vault.getAbstractFileByPath(key) : null;
    if (!(file instanceof TFile)) return null;
    const editor = this.view.openMarkdownEditor(file.path);
    return { file, editor, text: editor ? editor.getValue() : await this.view.app.vault.read(file) };
  }
  /** What a chat turn sees of a card right now: the values the turn's baseline hashes are compared with. */
  chatTopicState(
    id: string,
    fresh?: Note
  ): { title: string; summary: string; detail: string; parentId: string | null } | null {
    const node = this.view.map?.nodes.find(item => item.id === id);
    if (!node) return null;
    const note = fresh ?? this.view.notes.get(id);
    const summary = note?.summary ?? "";
    return {
      title: note?.title ?? node.path,
      summary: isPlaceholder(summary) ? "" : summary,
      detail: note?.detail ?? "",
      parentId: node.parentId
    };
  }
  resumeChatChain(message: MapChatMessage): boolean {
    return this.view.chatChainRunner.resumeChatChain(message);
  }
  chatChainPorts(): MapChatChainPorts {
    return {
      panel: () => this.view.chat,
      closed: () => this.view.closed,
      applying: () => this.view.chatApply.chatApplying,
      notesLoading: () => this.view.notesLoading(),
      path: () => this.view.path,
      map: () => this.view.map,
      selectionIds: () => this.view.chatSend.chatSelectionIds(),
      imageExists: id => !!findAnnotatedImage(this.view.map?.canvasItems ?? [], id),
      autoApply: () => this.view.chatApply.chatAutoApply,
      researchBasis: () => this.view.researchCtl.researchCallBasis(),
      lastRecord: () => this.view.chatRecordsCtl.chatLastRecord,
      stopResearch: key => this.view.plugin.expansionCoordinator.stop(key),
      titleOf: id => this.view.notes.get(id)?.title ?? id,
      finalFacts: input => this.view.chatSend.chatFinalFacts(input),
      rollupPlan: changed => this.view.chatApply.chatRollupPlan(changed),
      rollupCard: (id, signal) => this.view.chatApply.chatRollupCard(id, signal),
      rollupModel: async id => {
        const node = this.view.map?.nodes.find(item => item.id === id);
        return node
          ? (await this.view.plugin.repo.resolveTopicModel(node.path, this.view.map ?? undefined)).model
          : this.view.currentModelId();
      },
      confirmUsage: (model, run) => this.view.plugin.confirmAiUsage(model, run),
      finalOpen: ids =>
        this.view.chatSend.chatFinalQuestions().some(question => ids.includes(question.id) && question.open),
      refresh: async () => {
        await this.view.hydrate();
      },
      flushSteers: send => this.view.flushSteers(send),
      // Read at call time (a wrapped or replaced sendMapChat is used); the failure notice is the view's.
      send: (...args) => {
        void this.view.chatSend.sendMapChat(...args).catch(error => errorNotice(error));
      }
    };
  }
  mapChatConversationPorts(): MapChatConversationPorts {
    return {
      panel: () => this.view.chat,
      closed: () => this.view.closed,
      path: () => this.view.path,
      map: () => this.view.map,
      chain: () => this.view.chatChainRunner,
      plans: () => this.view.chatRecordSession.plans,
      showPreview: (token, anchors, cards, relations = [], moves = []) => {
        this.view.chatPreview =
          anchors.length || cards.length || relations.length || moves.length
            ? {
                token,
                anchors,
                ...(cards.length ? { cards } : {}),
                ...(relations.length ? { relations } : {}),
                ...(moves.length ? { moves } : {})
              }
            : null;
        this.view.syncAnchorPreview();
        this.view.paintPlanGhosts();
      },
      clearPreview: () => this.view.chatPanel.clearChatPreview(),
      applyBlock: anchor => this.view.chatSend.chatPlanBlock(anchor),
      mergeBlock: ids => (ids.some(id => this.view.isMerging(id)) ? t("ui.merge_locked") : null),
      targetStamps: async ids => {
        const stamps: Record<string, string> = {};
        for (const id of ids) {
          const node = this.view.map?.nodes.find(item => item.id === id);
          if (!node) continue;
          const text = await this.chatFileText(node.path).catch(() => "unreadable");
          stamps[id] = `${node.parentId ?? ""}|${text === null ? "missing" : contentHash(text)}`;
        }
        return stamps;
      },
      endBlock: ids =>
        this.view.map &&
        ids.some(
          id =>
            !this.view.map!.nodes.some(node => node.id === id) &&
            !readKnowledgeRefs(this.view.map!).some(ref => ref.id === id)
        )
          ? t("ui.map_chat_impact_missing")
          : null,
      refTitles: actions => this.view.chatSend.chatRefTitles(actions),
      actionLabel: (action, refTitles, selection) => this.view.chatPanel.chatActionLabel(action, refTitles, selection),
      // Read at call time (a wrapped or replaced applyMapChatActions is used).
      applyActions: (...args) => this.view.chatApply.applyMapChatActions(...args),
      notesLoading: () => this.view.notesLoading(),
      selectionIds: () => this.view.chatSend.chatSelectionIds(),
      imageId: () => this.view.chatImageId,
      modelChoice: () => this.view.plugin.treeModelChoice(),
      usageNoticePending: model => this.view.plugin.usageNoticePending?.(model) ?? false,
      buildRequest: async (message, origin, signal, choice) => ({
        ...(await this.view.chatSend.buildChatRequest(message, this.view.chat!, origin, signal, choice)),
        ...this.view.usageMapField()
      }),
      confirmAiUsage: (model, run, hooks) => this.view.plugin.confirmAiUsage(model, run, hooks),
      rollupRewrites: (run, actions) => this.view.chatApply.chatRollupRewrites(run, actions),
      briefFallback: request => this.view.chatSend.chatBriefFallback.get(request.context) ?? "",
      briefAnyCard: request => this.view.chatSend.chatBriefMayApply.has(request.context),
      beginRecord: (turn, request, origin) =>
        this.view.chatRecordsCtl.beginChatRecord(this.view.chat!, turn, request, origin),
      endRecord: (status, fields) => this.view.chatRecordsCtl.endChatRecord(status, fields),
      markLogged: answer => this.view.chatRecordSession.markLogged(answer),
      taskKey: () => `map-chat-view:${nextMapChatTaskSequence()}`,
      registerTask: (key, controller) => this.view.plugin.activeTasks?.set(key, controller),
      unregisterTask: key => this.view.plugin.activeTasks?.delete(key),
      relocate: () => this.view.chatPanel.relocateMapChat(),
      modelLabel: model => this.view.plugin.modelLabel(model),
      requestChat: (...args) => this.view.plugin.mapChat.chat(...args),
      researchSent: () => this.view.chatSend.chatResearchSent,
      autoApply: () => this.view.chatApply.chatAutoApply,
      planOptions: (run, request) => ({
        ...this.view.researchCtl.researchCallBasis(),
        imageMode: this.view.chatImages.chatImageMode(),
        imageAttached: !!request.imageDataUrl,
        chain: planChainOf(run.state),
        autoApply: this.view.chatApply.chatAutoApply,
        mapFolder: this.view.path.slice(0, Math.max(0, this.view.path.lastIndexOf("/"))),
        readablePaths: this.view.chatFiles.readablePaths(),
        callsSoFar: run.state.calls,
        chatStartedResearch: this.view.researchCtl.chatStartedResearch,
        chatReadSources: this.view.chatReadsSources || request.context.mapSourcesSent === true,
        briefMayApply: this.view.chatSend.chatBriefMayApply.has(request.context),
        trusted: {
          createdIds: run.createdIds,
          researchedIds: new Set(
            [...this.view.chatSend.chatResearched].filter(([, info]) => info.status === "succeeded").map(([id]) => id)
          )
        }
      }),
      replyEntry: () => this.view.chatRecordsCtl.chatReplyEntry(),
      markTurn: (origin, request, entry) => this.view.chatSend.markChatTurn(origin, request, entry),
      errorText: error => this.view.chatSend.chatErrorText(error),
      notice: text => {
        new Notice(text);
      },
      bookGate1Confirm: () => this.bookGate1FromChat(),
      bookProgressAnswer: () => this.bookProgressFromChat(),
      send: (...args) => this.view.chatSend.sendMapChat(...args)
    };
  }
  insideChatMapFolder(key: string): boolean {
    const root = normalizeVaultPath(this.view.plugin.repo.topicRoot(this.view.path));
    return root !== null && key.startsWith(`${root}/`);
  }
  /** A `read_md_file` of the chat: the file ledger decides (see {@link MapChatFiles.acceptRead}); the record gets the `file_read` line. */
  async acceptChatRead(path: string, record: MapChatTurnRecord | null): Promise<boolean> {
    const accepted = await this.view.chatFiles.acceptRead(path);
    if (!accepted) return false;
    record?.event("file_read", { path: accepted.path, chars: accepted.chars });
    return true;
  }
  /** The title of a card as the chat shows it (the note's title, else its path); null when the card is no longer on the map. */
  chatTopicTitle(id: string): string | null {
    const node = this.view.map?.nodes.find(item => item.id === id);
    return node ? (this.view.notes.get(id)?.title ?? node.path) : null;
  }
  /** The root of the branch a reply made: its first card without a parent, else the first card it made. */
  chatBranchRoot(run: ChatRun): MapNode | undefined {
    const nodes = this.view.map?.nodes ?? [];
    const fresh = run.created.map(id => nodes.find(node => node.id === id)).filter((n): n is MapNode => !!n);
    return fresh.find(node => !node.parentId) ?? fresh[0];
  }
  /**
   * Swaps `new:<ref>` target ids for the cards they became; null when every target was a card that was never created.
   */
  chatResolveTargets(
    action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
    run: ChatRun
  ): { action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }> } | null {
    if (action.kind === "select_topics" && action.all) return { action };
    const ids = action.nodeIds
      .map(id => (id.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) : id))
      .filter((id): id is string => !!id);
    // A target list that lost all its entries must not turn into "the current selection".
    if (action.nodeIds.length && !ids.length) return null;
    if (action.kind === "run_map_action" && action.action === "run_living_card" && ids.length !== action.nodeIds.length)
      return null;
    return { action: { ...action, nodeIds: ids } };
  }
  /** create_map: makes the map, opens it (the conversation goes along) and moves the anchor to it. */
  async chatCreateMap(
    title: string,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const name = sanitizeModelTitle(title).trim();
    if (!name) return skipped("ui.map_chat_skip_unavailable");
    let opened = "";
    const made = { created: false };
    try {
      await this.view.plugin.mutate(async () => {
        if (!same()) return;
        const mapPath = await this.view.plugin.repo.createMap(name);
        made.created = true;
        opened = await this.view.chatPanel.chatSwitchTo(mapPath, anchor);
      });
    } catch (error) {
      return { status: "failed", reason: chatFailureReason(error), created: made.created };
    }
    if (opened) return { status: "done" };
    // A map that was made but is not open is not "the map was changed": say what happened.
    return made.created
      ? { status: "skipped", reason: t("ui.map_chat_skip_map_not_opened"), created: true }
      : skipped("ui.map_chat_skip_map_changed");
  }
  /** rename_map: names the open map (only while it still has its placeholder name) and moves the anchor to the renamed folder. */
  async chatRenameMap(
    title: string,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const name = sanitizeModelTitle(title).trim();
    if (!name) return skipped("ui.map_chat_skip_unavailable");
    let outcome: ChatOutcome = { status: "done" };
    try {
      await this.view.plugin.mutate(async () => {
        if (!same() || !this.view.map) {
          outcome = skipped("ui.map_chat_skip_map_changed");
          return;
        }
        // A name the user chose stays; only the placeholder is replaced.
        if (!isPlaceholderMapTitle(this.view.map.title, PLACEHOLDER_MAP_NAMES)) {
          outcome = skipped("ui.map_chat_skip_map_named");
          return;
        }
        await this.view.history.ownWrites(() => this.view.renameMapTo(name));
        anchor.path = this.view.path;
      });
    } catch (error) {
      return { status: "failed", reason: chatFailureReason(error) };
    }
    return outcome;
  }
  /** The user picked one of several maps the reply named. */
  async chatPickMap(topic: { title: string; mapPath: string }): Promise<void> {
    const chat = this.view.chat;
    if (!chat || this.view.closed || chat.isBusy || this.view.chatApply.chatApplying) return;
    this.view.chatApply.chatApplying = true;
    try {
      // While other AI work runs on this map the picked map opens in a new tab and the conversation stays here.
      const newTab = topic.mapPath !== this.view.path && this.view.chatSend.hasRunningWorkBesideChatTurn();
      let opened = "";
      if (newTab) opened = (await this.view.plugin.openMapInNewTab(topic.mapPath)) ? topic.mapPath : "";
      else
        await this.view.plugin.mutate(async () => {
          if (!this.view.closed)
            opened = await this.view.chatPanel.chatSwitchTo(topic.mapPath, {
              path: this.view.path,
              id: this.view.map?.id
            });
        });
      this.view.chat?.appendLines([
        opened
          ? {
              status: "done",
              text: t(newTab ? "ui.map_chat_open_map_new_tab_0" : "ui.map_chat_choose_opened_0", topic.title)
            }
          : { status: "skipped", text: t("ui.map_chat_skip_map_changed") }
      ]);
    } catch (error) {
      this.view.chat?.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.view.chatApply.chatApplying = false;
    }
    if (!this.view.closed) this.view.flushSteers(true);
  }
  /**
   * Throws {@link MapSourceWriteError} when `path` is one of the map's data sources and a chat write action is running. Every
   * write to a card's note file goes through `noteChange` or a map transaction (both call this), so an action that is added
   * later is covered without a check of its own, and a refused step writes nothing (a transaction checks as steps are queued).
   */
  assertChatWritable(path: string): void {
    const guarded = this.view.chatApply.chatReadOnlyPaths;
    if (guarded && guarded.has((normalizeVaultPath(path) ?? path).toLowerCase())) throw new MapSourceWriteError();
  }
  /** The text of a Markdown file as the user sees it (an open editor first), or null when there is no such file. */
  async chatFileText(path: string): Promise<string | null> {
    return (await this.readChatFile(path))?.text ?? null;
  }
  chatSelect(ids: string[]): void {
    if (this.view.closed || !this.view.map) return;
    this.view.selection.chatSelect(ids);
    this.view.aiTargets = ids;
    if (!this.view.closed) this.view.render();
    this.view.armHighlightFade();
  }
  /** Why a canvas picture cannot be checked at all (the model cannot read pictures), or null. Told before the search: no call was made. */
  chatCanvasLookRefusal(model: string): string | null {
    return this.view.plugin.aiCalls.capabilitiesFor(model).imageInput ? null : t("ui.map_chat_image_look_unsupported");
  }
  /**
   * Expand from the chat: the multi-level outline expansion (the same generator and the same writer as the expansion),
   * with as many topics as the content needs, every topic accepted and no review window. The new topics are
   * written without a research (`research-mode: local`, no task text); only the outline generation may search the web (the AI decides). Like the dialog's run, the card shows running and Stop
   * while the outline is generated.
   */
  async chatExpand(
    parent: MapNode,
    direction: string,
    signal?: AbortSignal,
    steer?: ResearchSteer,
    /** What the map chat's turn attached; they join the map's sources in the outline request (the topic chat sends none). */
    turnGroups: ReferenceGroup[] = []
  ): Promise<ChatExpandOutcome> {
    // A batch that is still reading its sources has marked the parent but not registered yet.
    if (
      this.view.plugin.expansionCoordinator.isRunning(parent.path) ||
      this.view.plugin.quickExpandPending.has(parent.path)
    ) {
      new Notice(t("ui.ai_running_ai"));
      return { status: "failed", reason: t("ui.ai_running_ai") };
    }
    if (signal?.aborted) return { status: "stopped" };
    // The topic runs own the busy mark: refused when the topic has a run, and waiting integrations wake on release.
    const run = this.view.plugin.topicRuns.begin(parent.path, "proposeChildren");
    if (!run) {
      new Notice(t("ui.ai_running_ai"));
      return { status: "failed", reason: t("ui.ai_running_ai") };
    }
    const controller = new AbortController();
    // Stop on a continuation reaches the expansion it started.
    const stopWithOwner = (): void => controller.abort();
    signal?.addEventListener("abort", stopWithOwner, { once: true });
    run.signal.addEventListener("abort", stopWithOwner, { once: true });
    this.view.plugin.quickExpandPending.add(parent.path);
    this.view.plugin.topicRuns.registerTask(parent.path, controller);
    this.view.render();
    try {
      const note = await this.view.plugin.repo.readNote(parent.path, this.view.map ?? undefined);
      if (note.aiLocked) {
        new Notice(t("ui.ai_locked_notice"));
        return { status: "failed", reason: t("ui.ai_locked_notice") };
      }
      const outline = this.view.quickOutline(parent);
      const generated = await outline.generate(
        {
          presetId: DEFAULT_OUTLINE_PRESET_ID,
          requirements: direction,
          language: defaultOutputLanguage(
            this.view.plugin.settings.language,
            note.title,
            existingNoteLanguage(note),
            this.view.outputLanguageMemory().outputLanguage,
            this.view.map?.title
          ),
          byContent: true,
          ...(turnGroups.length ? { chatSources: turnGroups } : {})
        },
        controller.signal,
        steer
      );
      if (controller.signal.aborted || this.view.closed) return { status: "stopped" };
      const items = outlineProposals(generated);
      if (!items.length) {
        new Notice(t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to"));
        return { status: "failed", reason: t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to") };
      }
      if (generated.length >= EXPAND_NEAR_LIMIT) new Notice(t("ui.expand_near_limit", OUTLINE_NODE_LIMIT));
      // The parent may have been removed while the AI worked; the writer then refuses and says so.
      await outline.create(proposalOutline(items), {
        researchMode: "local",
        researchDepth: "normal",
        visualMode: "off",
        outputLanguage: defaultOutputLanguage(
          this.view.plugin.settings.language,
          note.title,
          existingNoteLanguage(note),
          this.view.outputLanguageMemory().outputLanguage,
          this.view.map?.title
        )
      });
      return { status: "succeeded", titles: items.map(item => item.title) };
    } catch (error) {
      if (controller.signal.aborted) return { status: "stopped" };
      new Notice(this.view.plugin.recordFailure(t("log.ai_split_failed"), error));
      return { status: "failed", reason: errorMessage(error) };
    } finally {
      signal?.removeEventListener("abort", stopWithOwner);
      this.view.plugin.topicRuns.releaseTask(parent.path, controller);
      this.view.plugin.quickExpandPending.delete(parent.path);
      run.release();
      if (!this.view.closed) this.view.render();
    }
  }
  /**
   * Integration from the chat, without a dialog: the user's message is the direction and the draft step starts at once (the
   * suggested-directions step is skipped), with the options the dialog would have handed over unchanged. One card: its subtopics
   * are integrated into it (`startSynthesis`, written into that card). Two or more: they are integrated into a new topic, as
   * the selection integration does (`startSelectionSynthesis`). Resolves when the provider has accepted the request (started),
   * or the start failed or was skipped; what happens after that is the task's own (badge, status bar, Notice, undo notice).
   */
  async chatSynthesize(ids: string[], message: string): Promise<ChatOutcome> {
    const map = this.view.map;
    if (!map) return skipped("ui.map_chat_skip_map_changed");
    const nodes = ids
      .filter((id, index) => ids.indexOf(id) === index)
      .map(id => map.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node);
    if (!nodes.length) return skipped("ui.map_chat_skip_unavailable");
    const settings = this.view.plugin.settings;
    const remembered = this.view.outputLanguageMemory().outputLanguage;
    // The same sources as a research this turn starts: the map's own plus what this turn attached (taken now, before any wait).
    const turnGroups = this.view.chatSend.chatTurnReferences;
    if (nodes.length === 1) {
      const node = nodes[0];
      if (!this.view.basisNodes(node.id).length) return skipped("ui.map_chat_skip_no_children");
      const task = this.view.plugin.topicRuns.syntheses(this.view).topics.get(node.path);
      if (
        this.view.plugin.topicRuns.isBusy(node.path) ||
        this.view.plugin.topicRuns.hasTask(node.path) ||
        task?.state === "running" ||
        task?.state === "directions"
      )
        return skipped("ui.map_chat_skip_synthesis_busy");
      const note = await this.view.plugin.repo.readNote(node.path, map);
      const options = chatSynthesisOptions({
        outputLanguage: defaultOutputLanguage(
          settings.language,
          note.title,
          existingNoteLanguage(note),
          remembered,
          map.title
        ),
        referenceGroups: [...(await this.view.readMapSourceGroups(new AbortController().signal)), ...turnGroups]
      });
      return this.view.chatSend.launchChatTask(note.model, (failed, accepted) =>
        this.view.synthesisCtl.startSynthesis(node, options, message, failed, accepted)
      );
    }
    const synthesisState = this.view.plugin.topicRuns.syntheses(this.view);
    const waiting = synthesisState.selection?.mapPath === this.view.path ? synthesisState.selection : null;
    if (synthesisState.selectionStarting || (waiting && waiting.state !== "failed" && waiting.state !== "cancelled"))
      return skipped("ui.map_chat_skip_synthesis_busy");
    const names = nodes.map(node => this.view.notes.get(node.id)?.title ?? node.path);
    const options = chatSynthesisOptions({
      outputLanguage: defaultOutputLanguage(settings.language, "", undefined, remembered),
      synthesisTitle: synthesisDefaultName(resolveMapTextLanguage(map, settings.language), names),
      referenceGroups: [...(await this.view.readMapSourceGroups(new AbortController().signal)), ...turnGroups]
    });
    // The run lives on the selection bar, so the sources are the selection while it runs.
    this.chatSelect(nodes.map(node => node.id));
    const chosen = await this.view.selectionModel(nodes);
    return this.view.chatSend.launchChatTask(chosen.model, (failed, accepted) =>
      this.view.synthesisCtl.startSelectionSynthesis(nodes, options, message, failed, accepted)
    );
  }
  /** The research's canonical Detail step for a card's own style (no Notice, nothing written); identity for "AI suggested". */
  async chatCanonicalDetailOf(node: MapNode): Promise<(detail: string) => string> {
    const note = await this.view.plugin.repo.readNote(node.path, this.view.map ?? undefined);
    await this.view.noteStyles.refresh();
    const language = cardOutputLanguage(
      this.view.map,
      this.view.plugin.settings.language,
      note.title,
      existingNoteLanguage(note)
    );
    const style = this.view.topicStyle(note, undefined, language);
    if (style.aiSections) return detail => detail;
    return detail => canonicalDetail(detail, noteLanguageOf(language), style.template);
  }
}
