import { errorMessage } from "../../../core/error-message";
import { livingEditorRefusal } from "../../../core/living-node-region";
import { type CanvasItem } from "../canvas-items";
import {
  chatAppearanceChange,
  guardSkipped,
  skipped,
  type ChatOutcome,
  type ChatWriteAction,
  type ChatWriteBaseline,
  type ChatRun,
  chatFailureReason
} from "../chat-action-writer";
import { appendImageEmbed, resolveCoverWithFrame, withCover } from "../card-cover";
import { t, type TranslationKey } from "../../../i18n";
import { Notice, parseYaml, TFile } from "obsidian";
import { type ReferenceGroup } from "../../../ai/reference-materials";
import { rollupOrder, supportOf, type BasisLink } from "../question-plan";
import { clone, type MapDocument, type MapNode } from "../../../map-model";
import { arrangeNewTree, cardsOverlapAny, layoutOf } from "../../../map-layout";
import { ringMemberIds } from "../../../map-layout-text";
import { ringMembers } from "../image-ring";
import { imageRoots } from "../image-root";
import { type TopicAppearanceChange, AiWriterRefusal } from "../../../repository";
import { type PlanNode } from "../subtree-plan";
import { errorNotice } from "../note-style-picker";
import { MapChatPanel, type MapChatImages, type MapChatLine, type MapChatMessage } from "../map-chat";
import { newChatImageBatch } from "../chat-image-finder";
import { chatBasisFor, createdParentsOf } from "../../../core/map-chat-basis";
import { type MapChatContext } from "../../../core/map-chat-context";
import { normalizeVaultPath } from "../../../core/map-chat-guard";
import type { MapChatResult } from "../../../core/map-chat-service";
import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../../core/steps/map-chat/step";
import { type RecordEventKind } from "../../../core/map-chat-records";
import {
  type ChatChainRun,
  type ChatResearchOutcome,
  type ChatRoundWork,
  type ChatWorkTopic
} from "../map-chat-chain-run";
import { judgeTopicScope } from "../topic-chat-scope";
import { MAP_CHAT_AUTO_LAYOUT_MIN_NEW } from "../../../core/map-chat-plan";
import { markChatBatchTopic, summarizeChatBatch, type ChatBatch } from "../../../core/map-chat-batch";
import { isAiCard } from "../prompt-run";
import { Action } from "../view-shared";
import { MapSourceWriteError } from "../view-shared";
import { PendingCard } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/**
 * Puts what a reply's staged card changes did (`base` to `final`) on `target`, a map that others have changed since `base`:
 * new cards are added (a missing parent fails it), and a field a staged change moved is set where the card still has the
 * value it had in `base`. What the others changed stays; a card this reply did not touch that another tab removed stays removed.
 */
function applyStagedDelta(target: MapDocument, base: MapDocument, final: MapDocument): void {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const baseNodes = new Map(base.nodes.map(node => [node.id, node]));
  const nodes = new Map(target.nodes.map(node => [node.id, node]));
  for (const node of final.nodes) {
    const was = baseNodes.get(node.id);
    const now = nodes.get(node.id);
    if (!was) {
      if (now) continue;
      if (node.parentId && !nodes.has(node.parentId)) throw new Error("changed-target");
      const added = clone(node);
      target.nodes.push(added);
      nodes.set(added.id, added);
      continue;
    }
    if (!now) {
      // A card the layout only pushed (x/y) was not touched by the reply.
      if (same({ ...was, x: 0, y: 0 }, { ...node, x: 0, y: 0 })) continue;
      throw new Error("changed-target");
    }
    const fields = now as unknown as Record<string, unknown>;
    const from = was as unknown as Record<string, unknown>;
    const to = node as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[key], to[key])) continue;
      if (!same(fields[key], from[key])) {
        // Layout is not content: a position another tab changed stays, the reply's push does not overwrite it.
        if (key === "x" || key === "y") continue;
        throw new Error("changed-target");
      }
      if (key in to) fields[key] = clone(to[key]);
      else delete fields[key];
    }
  }
  const fields = target as unknown as Record<string, unknown>;
  const from = base as unknown as Record<string, unknown>;
  const to = final as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key === "nodes" || key === "viewport" || same(from[key], to[key])) continue;
    if (!same(fields[key], from[key])) throw new Error("changed-target");
    if (key in to) fields[key] = clone(to[key]);
    else delete fields[key];
  }
}
/** How long a reply's card batch may wait for its write (the queue and the commit) before the reply gives up: the cards fail with a reason the user can retry. */
const CHAT_BATCH_WRITE_TIMEOUT_MS = 60000;
/** How long a reply waits for the queue after its writes (rebuild, re-read) before it stops waiting; that work still runs when the queue frees. */
const CHAT_BATCH_TAIL_TIMEOUT_MS = 10000;
/** What `applyMapChatActions` is given beyond the reply: the context the basis is judged by and where the started work is collected. */
interface ChatApplyOptions {
  context?: Pick<MapChatContext, "basis" | "parents">;
  work?: ChatRoundWork;
  /** An automatic continuation round of a chat message (not the first reply, not a plan of the first round): its picture searches read researched text. */
  continuation?: boolean;
  /** The chain this round belongs to: with auto-apply on, the first write to an existing file in the chain is backed up first. */
  chain?: ChatChainRun | null;
  /**
   * A topic chat's turn: only the subtree of `rootId` may be written (checked here, at the one place replies are applied).
   * `run` carries out a research, expansion or integration the reply asked for; the side panel's selection is not used.
   */
  topicScope?: {
    rootId: string;
    run?: (action: Extract<MapChatAction, { kind: "run_map_action" }>, targets: string[]) => Promise<ChatOutcome>;
  };
}

/** Map chat: applying a reply to the map, batches, writes and their settling. Moved out of view.ts (PR #276). */
export class MapChatApply {
  constructor(private readonly view: VisualAgentMapView) {}

  get chatApplying(): boolean {
    return this.view.mapChatConversation?.applying ?? false;
  }
  set chatApplying(value: boolean) {
    this.view.mapChatConversation.applying = value;
  }
  /** Lower-cased normalised paths of the map's data sources while a chat write action runs; null otherwise. */
  chatReadOnlyPaths: ReadonlySet<string> | null = null;
  /** "Apply this whole conversation automatically" is on: the next chain the user starts (or resumes) is an auto-apply chain. */
  chatAutoApply = false;
  chatBatchWriteTimeoutMs = CHAT_BATCH_WRITE_TIMEOUT_MS;
  chatBatchTailTimeoutMs = CHAT_BATCH_TAIL_TIMEOUT_MS;
  /**
   * Writes what a reply's staged card changes left in memory as one map transaction (one Map.md write, one history entry). The
   * map goes back to its state before the first staged change first, so the transaction's outside-edit check and stale checks
   * compare what is on disk with what the reply started from; a Map.md that is no longer that fails the whole batch (nothing
   * is written and the map is as it was).
   */
  async flushChatMapBatch(): Promise<void> {
    const batch = this.view.chatMapBatch;
    const base = batch?.base;
    if (!batch || !base) return;
    const created = batch.created;
    const cards = batch.cards;
    batch.base = null;
    batch.created = [];
    batch.cards = [];
    const forget = (): void => {
      for (const card of cards) this.view.notes.delete(card.node.id);
    };
    // Another map is open now (or the view is gone): the staged cards belong to the one the reply began on, and the open map
    // is not touched, so the whole batch fails.
    if (!this.view.map || this.view.closed || this.view.path !== batch.path || this.view.map.id !== batch.mapId) {
      forget();
      throw new Error("changed-target");
    }
    const final = clone(this.view.map);
    const viewport = clone(this.view.map.viewport);
    const mapPath = this.view.path;
    const structure = (doc: MapDocument): string => JSON.stringify({ ...doc, viewport: null });
    try {
      // The map goes back to what is stored (the reply's start, or what another write made of it meanwhile), so the
      // transaction's outside-edit check does not open the conflict window over the staged cards.
      const disk = await this.view.plugin.repo.readMap(mapPath);
      this.view.adoptSavedMap(disk);
      const tx = this.view.beginMapTransaction();
      const parkFolder = this.view.plugin.repo.topicFolder(mapPath, "Unassigned");
      for (const path of created) tx.create(path, parkFolder, base.id);
      for (const card of cards) tx.createNote(card.node.id, this.view.newCard(card, base.id, mapPath, parkFolder));
      const entry = await tx
        .editMap(mapPath, (map, _resolve, _attachment, made) => {
          if (structure(map) === structure(base)) {
            const target = map as unknown as Record<string, unknown>;
            for (const key of Object.keys(target)) if (!(key in final)) delete target[key];
            Object.assign(target, final);
          } else applyStagedDelta(map, base, final);
          map.viewport = clone(viewport);
          // Each staged card is on the final map with the path its note was given, and hangs on a card that is there too:
          // a map that lost the parent meanwhile cannot be written (it would not read back).
          for (const card of cards) {
            const node = map.nodes.find(item => item.id === card.node.id);
            if (!node || (node.parentId !== null && !map.nodes.some(item => item.id === node.parentId)))
              throw new Error("changed-target");
            node.path = made(card.node.id).path;
          }
        })
        .commit({ deferRebuild: true, authorize: () => !batch.abandoned });
      this.view.history.pushAt(entry, batch.historyAt);
    } catch (error) {
      forget();
      this.view.render();
      throw error;
    }
    await this.view.readMadeNotes(cards);
    this.view.render();
  }
  /**
   * The cards that already have an answer and may still be rewritten by the chat's roll-up: only what this chain made and what the user
   * agreed to redo. One judgement for the facts, the plan and the listed rewrites; no answer is rewritten upward on its own.
   */
  chatRewritable(extra: Iterable<string> = []): Set<string> {
    const run = this.view.chatMapActions.chatChain;
    return new Set([...(run?.createdIds ?? []), ...(run?.rollupAllowed ?? []), ...extra]);
  }
  /** The cards a roll-up integrates for every final question of the map: bottom-up, each question last, no card twice. */
  chatRollupPlan(changed: ReadonlySet<string>): { cards: { id: string; title: string }[]; finals: string[] } {
    const nodes = this.view.subtreePlanNodes();
    const relations = this.view.basisRelations();
    const finals = this.view.chatSend.chatFinalQuestions().map(question => question.id);
    const ids: string[] = [];
    const rewritable = this.chatRewritable();
    for (const id of finals)
      for (const other of rollupOrder(nodes, relations, id, changed, rewritable))
        if (!ids.includes(other)) ids.push(other);
    return {
      cards: ids.map(id => ({ id, title: this.view.notes.get(id)?.title ?? id })),
      finals: finals.filter(id => ids.includes(id))
    };
  }
  /**
   * The existing cards a roll-up after this reply would integrate again that nobody agreed to: not made by the chain (or this reply),
   * not on a plan the user already applied in it. Only for a final question whose support the reply researches, or that it asks to
   * synthesize. Predicted from the notes as they are now, with the reply's researched cards counted as researched; a card this
   * misses is skipped by the roll-up itself (it writes only the cards the chain made and the cards a plan listed).
   */
  chatRollupRewrites(run: ChatChainRun, actions: readonly MapChatAction[]): { id: string; title: string }[] {
    const finals = this.view.chatSend.chatFinalQuestions().map(question => question.id);
    // A brief that turns an existing root card into a final question makes it one: it is rolled up after Apply, so it is listed.
    for (const action of actions)
      if (action.kind === "set_topic_kind" && action.question)
        for (const id of action.nodeIds)
          if (!finals.includes(id) && this.view.map?.nodes.some(node => node.id === id && node.parentId === null))
            finals.push(id);
    if (!finals.length) return [];
    const selection = run.aiSelection ?? this.view.chatSend.chatSelectionIds();
    const targets = new Set<string>();
    const synthesized = new Set<string>();
    for (const action of actions) {
      if (action.kind !== "run_map_action") continue;
      const ids = action.nodeIds.length ? action.nodeIds : selection;
      if (action.action === "research_standard") for (const id of ids) targets.add(id);
      if (action.action === "synthesize") for (const id of ids) synthesized.add(id);
    }
    // The reply's own new cards, under the parents they name: a parent gains a researched card.
    const added = actions.flatMap((action): PlanNode[] =>
      action.kind === "add_child" && action.ref
        ? [
            {
              id: `${MAP_CHAT_NEW_PREFIX}${action.ref}`,
              parentId: action.parentId || null,
              title: action.title,
              summary: "",
              researched: targets.has(`${MAP_CHAT_NEW_PREFIX}${action.ref}`)
            }
          ]
        : []
    );
    const nodes = [
      ...this.view.subtreePlanNodes().map(node => (targets.has(node.id) ? { ...node, researched: true } : node)),
      ...added
    ];
    // The reply's own links count too: a parent it cites gains a basis the map does not hold yet.
    const relations: BasisLink[] = [
      ...this.view.basisRelations(),
      ...actions.flatMap((action): BasisLink[] =>
        action.kind === "add_relation" ? [{ kind: action.relationKind, from: action.fromId, to: action.toId }] : []
      )
    ];
    const changed = new Set([...run.researched, ...targets]);
    const out: string[] = [];
    // An answer is redone only when this reply asks for it (synthesize, or a brief that makes the card a final question).
    const rewritable = this.chatRewritable([
      ...run.createdIds,
      ...synthesized,
      ...actions.flatMap(action => (action.kind === "set_topic_kind" && action.question ? action.nodeIds : []))
    ]);
    for (const id of finals) {
      const touched =
        synthesized.has(id) ||
        actions.some(action => action.kind === "set_topic_kind" && !!action.question && action.nodeIds.includes(id)) ||
        [...targets, ...added.map(node => node.id)].some(other => supportOf(nodes, relations, id).includes(other));
      if (!touched) continue;
      for (const card of rollupOrder(nodes, relations, id, changed, rewritable))
        if (
          !out.includes(card) &&
          !card.startsWith(MAP_CHAT_NEW_PREFIX) &&
          !run.createdIds.has(card) &&
          !run.rollupAllowed.has(card) &&
          // An AI card is never integrated: listing it as a rewrite would promise what can not be written.
          !isAiCard(this.view.notes.get(card))
        )
          out.push(card);
    }
    return out.map(id => ({ id, title: this.view.notes.get(id)?.title ?? id }));
  }
  /** One card of the roll-up: skipped when it is gone, locked or busy; the map sources are read once per roll-up. */
  readonly rollupSources = new WeakMap<AbortSignal, Promise<ReferenceGroup[]>>();
  async chatRollupCard(id: string, signal: AbortSignal): Promise<"written" | "failed" | "none" | "skipped"> {
    const node = this.view.map?.nodes.find(item => item.id === id);
    if (!node || this.view.aiLockReason("write", [id]) || this.view.topicChat.topicChatBusy(node)) return "skipped";
    let sources = this.rollupSources.get(signal);
    if (!sources) {
      sources = this.view.readMapSourceGroups(signal).catch(() => []);
      this.rollupSources.set(signal, sources);
    }
    const referenceGroups = await sources;
    if (signal.aborted) return "skipped";
    const mapPath = this.view.path;
    const mapId = this.view.map?.id;
    return this.view.integrateOne(
      id,
      signal,
      referenceGroups,
      () => !this.view.closed && this.view.path === mapPath && this.view.map?.id === mapId
    );
  }
  // ---- automatic continuation (the chain) ---------------------------------------------------------------------------------

  /** Turns "apply this whole conversation automatically" on or off for the chains that start (or resume) from now on. */
  setChatAutoApply(on: boolean): void {
    this.chatAutoApply = on;
  }
  /**
   * Holds back every repaint of this view and every re-read of the plugin's views while a long reply is applied: each write
   * would otherwise repaint twice and re-read the whole map, which costs seconds for a hundred cards. {@link releaseChatBatch}
   * lets them happen once.
   */
  holdChatBatch(): void {
    if (this.view.chatSend.heldViews.length) return;
    this.view.chatSend.heldViews = [this.view, ...this.view.plugin.views().filter(view => view !== this.view)];
    this.view.renderHold++;
    for (const view of this.view.chatSend.heldViews) view.syncHold++;
  }
  async releaseChatBatch(): Promise<void> {
    const held = this.view.chatSend.heldViews;
    if (!held.length) return;
    this.view.chatSend.heldViews = [];
    this.view.renderHold = Math.max(0, this.view.renderHold - 1);
    if (this.view.renderHold === 0 && this.view.renderPending) {
      this.view.renderPending = false;
      this.view.render();
    }
    const unhold = (): void => {
      for (const view of held) {
        view.syncHold = Math.max(0, view.syncHold - 1);
        view.syncPending = false;
      }
    };
    if (!held.some(view => view.syncPending)) {
      unhold();
      return;
    }
    try {
      // An empty write: its tail re-reads every view once. The views stay held (with the read owed) until it runs, so a write
      // another view queued before it (a drag released while the batch settled) still sees the batch's Map.md as the owed
      // read, not as an outside edit (resolveMapConflict).
      await this.view.waitAtMost(
        this.view.plugin.mutate(async () => unhold()),
        this.chatBatchTailTimeoutMs
      );
    } catch {
      // mutate() has logged it; the views catch up at their next write.
    }
  }
  /** Rebuilds the derived data once for the cards a reply added, then lets the held repaint and re-read happen. */
  async settleChatBatch(run: ChatRun): Promise<void> {
    if (run.ownershipDirty) {
      run.ownershipDirty = false;
      try {
        // plugin.rebuildDerivedData reports its own failure; the queue only keeps it from running between two writes.
        await this.view.waitAtMost(
          this.view.plugin.mutate(async () => {
            await this.view.plugin.rebuildDerivedData();
          }),
          this.chatBatchTailTimeoutMs
        );
      } catch {
        // mutate() has logged it.
      }
    }
    await this.releaseChatBatch();
  }
  /**
   * Applies what a chat reply asked for, once, in order. Every write is its own `plugin.mutate` (the queue cannot be
   * re-entered, and the task a run action starts uses it too), checked again for staleness inside it and, for Markdown
   * files, by the write guard. The writes leave one undo step together (the same map transactions as the manual edits,
   * folded, see {@link pushChatReplyEntry}); the AI work a run action starts is not part of it. A stale or refused action is
   * skipped; the rest go on.
   * Selecting cards, the run actions and `open_map` come after every write, outside any mutate. Resolves with one line per action.
   *
   * `new:<ref>` ids are swapped for the real card ids as the cards are created; a card whose parent was not created is skipped.
   * `create_map` (always first) opens a new map and the rest of the reply builds in it; if it fails nothing else is written.
   * `anchor` is the map this reply belongs to; a create or open the reply performs moves it, so the rest of the reply and the
   * caller's liveness check follow the conversation to the new map. A reply that adds five cards or more is followed by one
   * automatic layout and a move of the view to the new cards.
   */
  async applyMapChatActions(
    result: Pick<MapChatResult, "actions" | "rejected"> & {
      /** The user's message; an integration in the reply takes it as its direction. */
      message?: string;
    },
    baseline: Pick<
      MapChatContext,
      "mdHashes" | "topicHashes" | "mapSourcePaths" | "bookPlan" | "selectedIds" | "givenMedia"
    >,
    alive: () => boolean = () => true,
    anchor: { path: string; id: string | undefined } = { path: this.view.path, id: this.view.map?.id },
    /** A continuation's round: the context the basis of new cards is judged by, and where the work the reply starts is collected. */
    options: ChatApplyOptions = {}
  ): Promise<MapChatLine[]> {
    // Waits for startup adoption before anything is collected or staged: it could list a staged note whose Map.md write is
    // pending, and an edit made during the wait must not fall into this reply's undo group.
    await this.view.plugin.orphansAdopted;
    const touched = new Set<string>([anchor.path]);
    // The turn this reply belongs to (switch on): undo and redo of its writes are noted in that turn's conversation.
    const scope = options.topicScope;
    // A topic chat's turn leaves the side panel's conversation (its record, its undo step, its selection) alone.
    const record = scope ? null : this.view.chatRecordsCtl.chatLastRecord;
    const verdicts = scope ? judgeTopicScope(result.actions, this.view.map?.nodes ?? [], scope.rootId) : null;
    const same = (): boolean =>
      !this.view.closed && alive() && this.view.path === anchor.path && this.view.map?.id === anchor.id;
    /** Why the rest is skipped: the user stopped it, or the map is not the one the reply was about. */
    const lost = (): ChatOutcome =>
      skipped(!this.view.closed && !alive() ? "ui.map_chat_skip_stopped" : "ui.map_chat_skip_map_changed");
    const lines: MapChatLine[] = [];
    /** The research count lines the topic chat's actions ran (they follow the action lines). */
    const webLines: MapChatLine[] = [];
    const later: number[] = [];
    /** Positions of the actions that get no result line (`read_md_file`). */
    const hidden = new Set<number>();
    if (!scope) this.view.chatFiles.startRound();
    const autoChain = options.chain && (options.chain.state.autoApply || this.chatAutoApply) ? options.chain : null;
    const run: ChatRun = {
      refs: new Map(),
      // Shared with the round's work, which hands the ids to its chain.
      created: options.work?.created ?? [],
      message: result.message,
      notes: new Set(),
      files: new Set(),
      parked: new Set(),
      // An appearance asked for a card the same reply merges goes to the merged card (see chatSetAppearance).
      mergeSourceIds: new Set(
        result.actions.flatMap(action =>
          action.kind === "run_map_action" && action.action === "merge" ? action.nodeIds : []
        )
      ),
      held: []
    };
    // Every entry the writes push is held back, then pushed as the reply's one undo step (a create_map's map switch clears
    // the history, and so what was collected for the old map; the new map's writes are collected from there).
    this.view.history.openGroup();
    let wrote = false;
    // The cards this reply has already started a picture search for (a card is searched once per reply).
    const laterBatch = newChatImageBatch();
    // How many cards existed when the last auto_layout of the reply ran: the ones made after it are only roughly placed.
    let laidOutCount = 0;
    let layoutDone = false;
    /** Cards whose title, summary or note this reply changed: their size may have changed. */
    const resized = new Set<string>();
    // True once the reply stopped before its end (the user's Stop, or the view going away).
    let stopped = false;
    const refTitles = this.view.chatSend.chatRefTitles(result.actions);
    // The cards selected when the message was sent: an action that names no card works on these (a select_topics of the reply
    // replaces them). Never the selection of now: the user may have clicked other cards while the reply or its plan waited.
    const selection = { ids: [...(baseline.selectedIds ?? [])] };
    // True once a create_map failed: the rest would land in the map the user is looking at, which is not what was asked.
    let noNewMap = false;
    // ... and why: the map was never made, or it was made but could not be opened here.
    let noNewMapReason: TranslationKey = "ui.map_chat_skip_map_not_created";
    // The map folder before and after this reply's rename_map, when it moved.
    let movedRoot: { from: string; to: string } | null = null;
    // Copied: the turn's own writes move the baseline along, the request's context stays as it was sent.
    const own = {
      mdHashes: baseline.mdHashes,
      topicHashes: { ...baseline.topicHashes },
      mapSourcePaths: baseline.mapSourcePaths,
      // The picture addresses this turn's request gave: a write keeps a web picture only when its address is here.
      givenMedia: baseline.givenMedia,
      // The plan the proposal was made on (a plan edit is judged by it), not one read again now.
      bookPlan: baseline.bookPlan
    };
    // The copy belongs to the same round: its chip paths are the request's, not the latest message's.
    const chips = this.view.chatChipPaths.get(baseline);
    if (chips) this.view.chatChipPaths.set(own, chips);
    // A reply that adds many cards is laid out as a whole afterwards, so its writes repaint once at the end. One that adds a
    // few cards places each against the cards painted so far, so it keeps repainting after every write.
    const adds = result.actions.filter(action => action.kind === "add_child").length;
    const batched = adds === 0 || adds >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW;
    // A reply that adds many cards writes them to Map.md once: the card writes (and the layout after them) are staged in
    // memory and written as one transaction before anything else writes, or at the end.
    const stage =
      adds > 0 && batched && !scope
        ? {
            on: false,
            base: null,
            created: [],
            cards: [],
            path: "",
            mapId: "",
            historyAt: 0,
            abandoned: false,
            models: new Map<string, string>()
          }
        : null;
    const staged: { index: number; label: string; ids: string[] }[] = [];
    this.view.chatMapBatch = stage;
    // One write of this reply. It waits for the queue at most the batch limit; past it the reply gives up (`gaveUp`): the write
    // is dropped if it has not started, every later write of the reply fails at once, and the staged cards are taken back.
    let gaveUp = false;
    const queued = async (work: () => Promise<void>): Promise<void> => {
      if (gaveUp) throw new Error("batch-timeout");
      const done = this.view.plugin.mutate(async () => {
        if (!gaveUp) await work();
      });
      done.catch(() => {});
      if (!(await this.view.waitAtMost(done, this.chatBatchWriteTimeoutMs))) {
        gaveUp = true;
        // A card write already running goes on in the background: it must not write what its line says was not kept.
        if (stage) stage.abandoned = true;
        throw new Error("batch-timeout");
      }
    };
    const dropStaged = (): void => {
      if (!stage?.base) return;
      this.view.adoptSavedMap(stage.base);
      for (const card of stage.cards as PendingCard[]) this.view.notes.delete(card.node.id);
      stage.base = null;
      stage.created = [];
      stage.cards = [];
      this.view.render();
    };
    const settleStaged = async (): Promise<void> => {
      if (!stage?.base) return;
      try {
        if (gaveUp) {
          dropStaged();
          throw new Error("batch-timeout");
        }
        // The wait has a limit: a write queue that is stuck (another write waiting for the user) or a commit that never returns
        // must not leave the reply at "applying". On the limit the cards fail (retry by asking again); a flush that has not
        // started is dropped, one that has started is told to stop at its next check and takes its notes back.
        const write = this.view.plugin.mutate(() => this.view.history.ownWrites(() => this.flushChatMapBatch()));
        write.catch(() => {});
        if (!(await this.view.waitAtMost(write, this.chatBatchWriteTimeoutMs))) {
          gaveUp = true;
          stage.abandoned = true;
          dropStaged();
          throw new Error("batch-timeout");
        }
        wrote = true;
      } catch (error) {
        // All or nothing: the cards of the batch were not written, so their lines say so and the run forgets them.
        for (const item of staged) {
          lines[item.index] = this.view.chatSend.chatLine(item.label, {
            status: "failed",
            reason: chatFailureReason(error)
          });
          for (const id of item.ids) {
            const at = run.created.indexOf(id);
            if (at >= 0) run.created.splice(at, 1);
            for (const [ref, made] of run.refs) if (made === id) run.refs.delete(ref);
            this.view.notes.delete(id);
          }
        }
      }
      staged.length = 0;
    };
    try {
      if (batched) this.holdChatBatch();
      run.deferRebuild = batched;
      for (const [index, action] of result.actions.entries()) {
        // A read has no result line (decision #2): the next round's context carries the file, and the record notes the read.
        if (action.kind === "read_md_file") {
          hidden.add(index);
          if (!scope && same() && (await this.view.chatMapActions.acceptChatRead(action.path, record)))
            options.work?.reads.add(index);
          continue;
        }
        if (verdicts && verdicts[index] !== "ok") {
          lines[index] = this.view.chatSend.chatLine(
            this.view.chatPanel.chatActionLabel(action, refTitles, selection.ids),
            skipped(verdicts[index] === "out" ? "ui.topic_chat_out_of_scope" : "ui.map_chat_skip_unavailable")
          );
          continue;
        }
        // The picture goes on the canvas after the search (in the background); the chain waits for it through work.canvasImage.
        if (action.kind === "place_image") {
          const label = this.view.chatPanel.chatActionLabel(action, refTitles, selection.ids);
          if (!same()) {
            stopped = true;
            lines[index] = this.view.chatSend.chatLine(label, lost());
            continue;
          }
          await settleStaged();
          lines[index] = this.view.chatSend.chatLine(
            label,
            await this.view.chatImages.chatPlaceCanvasImage(action.direction, options.work, result.message)
          );
          continue;
        }
        if (
          action.kind === "select_topics" ||
          action.kind === "run_map_action" ||
          action.kind === "open_map" ||
          action.kind === "ask_topic_kind"
        ) {
          later.push(index);
          continue;
        }
        const label = this.view.chatPanel.chatActionLabel(action, refTitles, selection.ids);
        if (!same()) {
          stopped = true;
          lines[index] = this.view.chatSend.chatLine(label, lost());
          continue;
        }
        if (noNewMap) {
          lines[index] = this.view.chatSend.chatLine(label, skipped(noNewMapReason));
          continue;
        }
        if (gaveUp) {
          lines[index] = this.view.chatSend.chatLine(label, {
            status: "failed",
            reason: chatFailureReason(new Error("batch-timeout"))
          });
          continue;
        }
        const staging = !!stage && action.kind === "add_child" && !action.livingPrompt;
        if (!staging) await settleStaged();
        if (action.kind === "rename_map") {
          // The folder moves with the name, so the reply's anchor follows the map to its new path.
          const fromRoot = this.view.plugin.repo.topicRoot(anchor.path);
          const outcome = await this.view.chatMapActions.chatRenameMap(action.title, anchor, same);
          if (outcome.status === "done") {
            wrote = true;
            touched.add(anchor.path);
            const toRoot = this.view.plugin.repo.topicRoot(anchor.path);
            if (toRoot !== fromRoot) movedRoot = { from: fromRoot, to: toRoot };
          }
          lines[index] = this.view.chatSend.chatLine(label, outcome);
          continue;
        }
        if (action.kind === "create_map") {
          // The map switch repaints on its own.
          await this.settleChatBatch(run);
          const outcome = await this.view.chatMapActions.chatCreateMap(action.title, anchor, same);
          if (batched) this.holdChatBatch();
          if (outcome.status === "done") {
            wrote = true;
            touched.add(anchor.path);
            // The map file of a map this chain made has nothing to back up.
            autoChain?.createdFiles.add(anchor.path);
            // The old map's baseline means nothing in the new one.
            own.topicHashes = {};
          } else {
            noNewMap = true;
            if ("created" in outcome && outcome.created) noNewMapReason = "ui.map_chat_skip_map_not_opened";
          }
          lines[index] = this.view.chatSend.chatLine(label, outcome);
          continue;
        }
        // A file the reply names under the map's folder from before its own rename_map goes to the folder the map moved to.
        const key = action.kind === "create_md_file" && movedRoot ? normalizeVaultPath(action.path) : null;
        const write =
          key && movedRoot && key.startsWith(`${movedRoot.from}/`)
            ? { ...action, path: `${movedRoot.to}${key.slice(movedRoot.from.length)}` }
            : action;
        const box: { outcome: ChatOutcome } = { outcome: { status: "done" } };
        // The card an add_child made is the first one the run gained during it.
        const made = run.created.length;
        try {
          if (stage) stage.on = staging;
          // Auto-apply: no plan card stood in front of this write, so the file is copied to the backups folder first (once per chain).
          const unsaved = autoChain ? await this.view.backupBeforeAutoWrite(autoChain, write, run) : null;
          if (unsaved) box.outcome = unsaved;
          else if (write.kind === "edit_book_structure")
            // The run's own write takes the mutation queue, so this one must not wait inside it.
            box.outcome = await this.view.history.ownWrites(() => this.applyChatWrite(write, own, same, run));
          else
            await queued(async () => {
              // Only this write's own entries join the reply; what another job pushes between two writes stays its own step.
              box.outcome = await this.view.history.ownWrites(() => this.applyChatWrite(write, own, same, run));
            });
        } catch (error) {
          box.outcome = { status: "failed", reason: chatFailureReason(error) };
        } finally {
          if (stage) stage.on = false;
        }
        if (autoChain && box.outcome.status === "done" && action.kind === "create_md_file") {
          const key = normalizeVaultPath(action.path);
          if (key) autoChain.createdFiles.add(key);
        }
        // A staged card counts as written once the batch is (see settleStaged).
        const heldBack = staging && box.outcome.status === "done";
        if (box.outcome.status !== "skipped" && action.kind !== "focus_topic" && !heldBack) wrote = true;
        if (
          box.outcome.status === "done" &&
          (action.kind === "rename_topic" || action.kind === "update_summary" || action.kind === "edit_topic_note")
        )
          resized.add(action.nodeId);
        if (action.kind === "auto_layout" && box.outcome.status === "done") {
          laidOutCount = run.created.length;
          layoutDone = true;
        }
        lines[index] = this.view.chatSend.chatTargetLine(
          this.view.chatSend.chatLine(label, box.outcome),
          action,
          run,
          made
        );
        if (heldBack) staged.push({ index, label, ids: run.created.slice(made) });
      }
      // Many cards at once land in a rough spot: one layout for the lot, then the view goes to the new branch.
      let arranged = false;
      if (
        !scope &&
        run.created.length >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW &&
        !noNewMap &&
        same() &&
        // Where cards are placed locally the batch is placed like a few cards: every other branch stays where it is.
        !(this.view.map && this.view.placesLocally(this.view.map)) &&
        // A reply that made a ring places the ring and the other new cards below, never the whole map again.
        !run.ringImages?.size &&
        !result.actions.some(action => action.kind === "auto_layout")
      ) {
        try {
          if (stage) stage.on = true;
          await queued(() =>
            this.view.history.ownWrites(async () => {
              if (!same() || !this.view.map) return;
              // The layout measures the cards, so the held repaint comes first.
              this.view.chatPanel.flushChatRender();
              await this.view.mapChange(map => {
                this.view.arrangeAll(map);
              }, false);
              // The view keeps its frame (P2.4): a corner hint says how many cards came and goes to them on request.
              if (!result.actions.some(action => action.kind === "focus_topic"))
                this.view.chatPanel.showChatAddedHint(run.created);
              arranged = true;
            })
          );
        } catch {
          // The cards are written already; only the tidy-up failed, and the user can lay the map out by hand.
        } finally {
          if (stage) stage.on = false;
        }
      }
      // A card that grew (a summary, a longer title) can now cover the one below it: lay out again, only when that happened.
      if (!scope && resized.size && !arranged && !noNewMap && same() && this.view.map) {
        // The layout measures the cards, so the held repaint comes first. Looked at before any mutate is taken: a reply whose
        // cards still fit writes nothing more (one mutate per action).
        this.view.chatPanel.flushChatRender();
        if (
          cardsOverlapAny(this.view.map.nodes, resized, this.view.cardHeightOf, this.view.cardWidthOf) ||
          this.view.ringTidyNeeded(resized)
        ) {
          try {
            if (stage) stage.on = true;
            await queued(() =>
              this.view.history.ownWrites(async () => {
                if (!same() || !this.view.map) return;
                await this.view.mapChange(map => {
                  this.view.tidyAfterResize(map, resized);
                }, false);
              })
            );
          } catch {
            // The writes are done already; only the tidy-up failed, and the user can lay the map out by hand.
          } finally {
            if (stage) stage.on = false;
          }
        }
      }
      if (arranged) lines.push({ status: "done", text: t("ui.map_chat_auto_layout_added") });
      // A stop that lands after the last action is a stop too.
      if (!same()) stopped = true;
      // A stop, or an auto_layout that came before the cards, leaves them at the rough spot of a held batch (unmeasured heights).
      // Only those cards are placed, each branch beside its parent; nothing else moves, and no other action of the reply runs.
      // A reply that made a ring did not lay the whole map out either, so its other new cards are placed the same way.
      const ringed = run.ringImages?.size ? new Set(run.ringImages) : null;
      const local =
        batched &&
        !arranged &&
        !!this.view.map &&
        this.view.placesLocally(this.view.map) &&
        run.created.length >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW &&
        !noNewMap;
      const rough =
        batched && !arranged && (stopped || layoutDone || !!ringed || !!scope || local)
          ? run.created.slice(laidOutCount)
          : [];
      if (
        (rough.length || ringed) &&
        !this.view.closed &&
        this.view.path === anchor.path &&
        this.view.map?.id === anchor.id
      ) {
        try {
          if (stage) stage.on = true;
          await queued(() =>
            this.view.history.ownWrites(async () => {
              if (this.view.closed || this.view.path !== anchor.path || this.view.map?.id !== anchor.id) return;
              this.view.chatPanel.flushChatRender();
              await this.view.mapChange(map => {
                // The ring first: every other new card is then placed beside it.
                if (ringed) {
                  // A picture whose ring existed before the reply keeps its cards (some may have been dragged): only the new
                  // members are placed, one by one. A picture getting its first ring is solved whole.
                  const fresh = new Set<string>();
                  for (const imageId of ringed) {
                    const added = run.ringAdded?.get(imageId);
                    if (added?.hadRing) {
                      const pending = new Set(added.topicIds);
                      for (const topicId of added.topicIds) {
                        pending.delete(topicId);
                        this.view.placeRingMember(map, imageId, topicId, new Set(pending));
                      }
                    } else fresh.add(imageId);
                  }
                  if (fresh.size) this.view.solveRingsIn(map, { imageIds: fresh, enlarge: true });
                }
                if (rough.length) map.nodes = this.placeChatCards(map.nodes, new Set(rough), map.canvasItems ?? []);
              }, false);
              if (
                ringed &&
                !stopped &&
                this.view.map &&
                !result.actions.some(action => action.kind === "focus_topic")
              ) {
                const rings = new Set(ringed);
                const members = new Set(
                  ringMembers(this.view.map.canvasItems ?? [], this.view.map.nodes)
                    .filter(member => rings.has(member.imageId))
                    .map(member => member.topicId)
                );
                // The whole ring: its cards and what grew from them.
                for (let grew = true; grew;) {
                  grew = false;
                  for (const node of this.view.map.nodes)
                    if (node.parentId && members.has(node.parentId) && !members.has(node.id)) {
                      members.add(node.id);
                      grew = true;
                    }
                }
                this.view.fitCards(members);
              }
              // The view keeps its frame here too; the corner hint points to the batch.
              if (local && !stopped && !ringed && !result.actions.some(action => action.kind === "focus_topic"))
                this.view.chatPanel.showChatAddedHint(run.created);
            })
          );
        } catch {
          // The cards are written already; only the tidy-up failed, and the user can lay the map out by hand.
        } finally {
          if (stage) stage.on = false;
        }
      }
      await settleStaged();
    } finally {
      // Whatever ended the loop (done, stopped, closed, thrown), the derived data, the held repaint and the re-read happen once.
      await settleStaged();
      if (this.view.chatMapBatch === stage) this.view.chatMapBatch = null;
      await this.settleChatBatch(run);
      // The writes become one undo step of this view. Each was a map transaction (or a guarded file write) like a manual edit,
      // so undo checks the files instead of writing an old snapshot over them. Another view of the same map keeps no entry
      // that would not know about these writes: its history is cleared, as for any change made outside it.
      const entries = this.view.history.closeGroup();
      if (!scope) this.view.chatRecordsCtl.chatReplyStep = undefined;
      if (wrote) {
        try {
          if (!this.view.closed && this.view.path === anchor.path) {
            const step = await this.view.chatRecordsCtl.pushChatReplyEntry(
              entries,
              anchor.path,
              run.notes ?? new Set(),
              run.files ?? new Set(),
              run.parked ?? new Set(),
              record
            );
            if (!scope) this.view.chatRecordsCtl.chatReplyStep = step;
          }
        } catch {
          // The check could not be read: the writes stay, without an undo step (never a half one).
        }
        for (const view of this.view.plugin.views())
          if (view !== this.view && touched.has(view.path)) view.history.clear();
        this.view.updateHistoryButtons();
      }
    }
    // addNode selects each card it makes, which leaves the last one selected; the reply's new branch root is the better start. Done before the later actions so a select_topics or run_map_action of the same reply keeps its selection.
    // A reply that made a ring selects nothing: a selected card would dim every other line of the picture on first sight.
    const branchRoot = run.ringImages?.size || scope ? undefined : this.view.chatMapActions.chatBranchRoot(run);
    if (scope) {
      // A topic chat does not move the user's selection.
    } else if (run.ringImages?.size) {
      if (same() && !this.view.closed) this.view.applySelectionChange(this.view.selection.clickEmpty());
    } else if (branchRoot && same() && !this.view.closed) {
      // Selecting the reply's branch root must not pan the view to fit its tool row (#56: a finished reply never moves the picture).
      this.view.keepCanvasOnSelect = true;
      try {
        this.view.applySelectionChange(this.view.selection.setSelected(branchRoot.id));
      } finally {
        this.view.keepCanvasOnSelect = false;
      }
    }
    for (const index of later) {
      const action = result.actions[index];
      const label = this.view.chatPanel.chatActionLabel(action, refTitles, selection.ids);
      let outcome: ChatOutcome;
      if (!same()) outcome = lost();
      else if (noNewMap) outcome = skipped(noNewMapReason);
      else {
        try {
          if (scope && action.kind === "run_map_action") {
            // `new:<ref>` names a card this reply made: swap in its real id (a card that was never made is skipped).
            const resolved = this.view.chatMapActions.chatResolveTargets(action, run);
            const ids = resolved?.action.nodeIds ?? [];
            const targets = ids.length ? ids : [scope.rootId];
            outcome = !resolved
              ? skipped("ui.map_chat_skip_parent_missing")
              : scope.run
                ? await scope.run(action, targets)
                : skipped("ui.map_chat_skip_unavailable");
          } else if (action.kind === "open_map") {
            outcome = await this.view.chatPanel.chatOpenMap(action.title, anchor, same);
            if (outcome.status === "done") touched.add(anchor.path);
          } else if (action.kind === "ask_topic_kind") {
            // Cards this reply made are named by their real ids; one that was never made is left out.
            const ids = action.nodeIds
              .map(id => (id.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) : id))
              .filter((id): id is string => !!id && !!this.view.map?.nodes.some(node => node.id === id));
            if (!ids.length) outcome = skipped("ui.map_chat_skip_topic_gone");
            else if (!this.view.relationsEnabled()) outcome = skipped("ui.map_chat_skip_unavailable");
            else {
              this.view.chatSend.offerChatKindChoices(ids, action.topicKind);
              outcome = { status: "done" };
            }
          } else {
            const resolved = this.view.chatMapActions.chatResolveTargets(
              action as Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
              run
            );
            const mergeIds =
              resolved?.action.kind === "run_map_action" && resolved.action.action === "merge"
                ? new Set(resolved.action.nodeIds)
                : undefined;
            const mine = mergeIds ? (run.held ?? []).filter(entry => entry.ids.some(id => mergeIds.has(id))) : [];
            let asked: TopicAppearanceChange | undefined;
            for (const entry of mine) {
              const change = chatAppearanceChange(entry.action);
              asked = {
                ...asked,
                ...change,
                addMarkers: [...(asked?.addMarkers ?? []), ...(change.addMarkers ?? [])],
                removeMarkers: [...(asked?.removeMarkers ?? []), ...(change.removeMarkers ?? [])],
                addStyles: [...(asked?.addStyles ?? []), ...(change.addStyles ?? [])],
                removeStyles: [...(asked?.removeStyles ?? []), ...(change.removeStyles ?? [])]
              };
            }
            outcome = resolved
              ? await this.view.chatSend.runChatSelection(
                  resolved.action,
                  result.message ?? "",
                  laterBatch,
                  asked,
                  options.work,
                  Boolean(options.continuation),
                  selection
                )
              : skipped("ui.map_chat_skip_parent_missing");
            if (
              options.work &&
              outcome.status === "done" &&
              !outcome.rollup &&
              resolved?.action.kind === "run_map_action" &&
              ["synthesize", "merge"].includes(resolved.action.action)
            )
              options.work.otherBackground = true;
            // A merge that did not happen leaves the cards where they are: they get the colour after all.
            if (outcome.status !== "done" && mine.length && same()) {
              const merged = new Set(mine.flatMap(entry => entry.ids));
              run.mergeSourceIds = new Set([...(run.mergeSourceIds ?? [])].filter(id => !merged.has(id)));
              for (const entry of mine) {
                const keep = entry.ids;
                await this.view.plugin.mutate(async () => {
                  await this.view.history.ownWrites(() =>
                    this.view.chatWriter.chatSetAppearance({ ...entry.action, nodeIds: keep }, id => id, run)
                  );
                });
              }
            }
          }
        } catch (error) {
          outcome = { status: "failed", reason: chatFailureReason(error) };
        }
      }
      lines[index] = this.view.chatSend.chatTargetLine(
        this.view.chatSend.chatLine(label, outcome),
        action,
        run,
        run.created.length
      );
      if (outcome.status === "done" && outcome.web)
        webLines.push(...outcome.web.map(text => ({ status: "done" as const, text, tally: true })));
    }
    // What each new card was built from, judged from what this round was shown (never asked of the model).
    if (options.context) {
      const created = createdParentsOf(result.actions);
      for (const [index, action] of result.actions.entries()) {
        const line = lines[index];
        if (action.kind === "add_child" && line?.status === "done")
          line.basis = chatBasisFor(options.context.basis, action.parentId || null, options.context.parents, created);
      }
    }
    // One line per action (a continuation reads them by position); the chat window says the picture searches of the reply once.
    const all = [...lines].filter((_, index) => !hidden.has(index));
    all.push(...webLines);
    // A book code is said in words (once each); the others stay a count.
    const bookWhy = {
      book_busy: "ui.map_chat_rejected_book_busy",
      book_reorder: "ui.map_chat_rejected_book_reorder",
      book_duplicate: "ui.map_chat_rejected_book_duplicate"
    } as const;
    const worded = [
      ...new Set(result.rejected.map(r => r.code).filter(code => code in bookWhy))
    ] as (keyof typeof bookWhy)[];
    for (const code of worded) all.push({ status: "skipped", text: t(bookWhy[code]) });
    const counted = result.rejected.filter(r => !(r.code in bookWhy)).length;
    if (counted) all.push({ status: "skipped", text: t("ui.map_chat_rejected_0", counted) });
    // Undo takes the reply's writes back; the AI work it started records its own steps, so only then is anything said.
    if (later.some(index => result.actions[index].kind === "run_map_action" && lines[index]?.status === "done"))
      all.push({ status: "done", text: t("ui.map_chat_not_undoable") });
    return all;
  }
  /** Places the cards a reply made (and only those): each new branch beside its parent, a new tree below the others. */
  placeChatCards(
    nodes: MapNode[],
    fresh: Set<string>,
    items: CanvasItem[] = this.view.map?.canvasItems ?? []
  ): MapNode[] {
    const subtree = (rootId: string): Set<string> => {
      const ids = new Set([rootId]);
      for (let grew = true; grew;) {
        grew = false;
        for (const node of nodes)
          if (fresh.has(node.id) && node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
            ids.add(node.id);
            grew = true;
          }
      }
      return ids;
    };
    let placed = nodes;
    const ringIds = ringMemberIds(nodes, items);
    // A picture's root stays on its picture.
    const roots = new Set(imageRoots(items, nodes).values());
    const isFresh = (id: string): boolean => fresh.has(id) && !roots.has(id);
    const tops = nodes.filter(node => isFresh(node.id) && !(node.parentId && isFresh(node.parentId)));
    const done = new Set<string>();
    for (const top of tops) {
      if (done.has(top.id)) continue;
      if (ringIds.has(top.id)) {
        // A ring member stays where the ring put it; only what grew from it is placed, growing outward.
        const ids = subtree(top.id);
        ids.delete(top.id);
        if (ids.size) placed = this.view.arrangeBranchNodes(top.id, placed, ids);
        for (const id of subtree(top.id)) done.add(id);
        continue;
      }
      if (!top.parentId) {
        const ids = subtree(top.id);
        placed = arrangeNewTree(placed, top.id, ids, this.view.cardHeightOf, layoutOf(this.view.map));
        for (const id of ids) done.add(id);
        continue;
      }
      // Every new card under the same parent is placed together.
      const siblings = tops.filter(other => other.parentId === top.parentId);
      const ids = new Set<string>();
      for (const sibling of siblings) for (const id of subtree(sibling.id)) ids.add(id);
      placed = this.view.arrangeBranchNodes(top.parentId, placed, ids);
      for (const id of ids) done.add(id);
    }
    return placed;
  }
  /**
   * One write action. Runs inside `plugin.mutate`: it must not queue another one. The map's data sources are read-only for the
   * whole action: a write to one of them (through any card, any descendant of a branch) is refused as "a data source".
   */
  async applyChatWrite(
    action: ChatWriteAction,
    baseline: ChatWriteBaseline,
    same: () => boolean,
    run: ChatRun = { refs: new Map(), created: [] }
  ): Promise<ChatOutcome> {
    const previous = this.chatReadOnlyPaths;
    this.chatReadOnlyPaths = new Set(
      (baseline.mapSourcePaths ?? []).map(path => (normalizeVaultPath(path) ?? path).toLowerCase())
    );
    try {
      return await this.view.chatWriter.write(action, baseline, same, run);
    } catch (error) {
      if (error instanceof MapSourceWriteError) return guardSkipped("map_source");
      // The guarded commit refused the bytes (a Living Node or damaged markers appeared after the gate): skipped, nothing written.
      if (error instanceof AiWriterRefusal) return { status: "skipped", reason: error.message };
      throw error;
    } finally {
      this.chatReadOnlyPaths = previous;
    }
  }
  /**
   * Follows a research batch the chat started (or runs again): the conversation's last answer carries it, the record keeps it
   * (so a reload can still tell it was cut), and the panel tells how it ended. Nothing is shown or written for a conversation
   * that is gone. `rerun`: the batch was already told once, so a start that never happened only ends the rerun.
   */
  watchChatBatch(
    chat: MapChatPanel | null,
    message: MapChatMessage | null,
    batch: NonNullable<MapChatMessage["batch"]>,
    conversation: number,
    rerun: boolean,
    /** The cards this run covers (the record's `research_batch` line lists them; a rerun covers only the ones still to do). */
    listed: ChatBatch["topics"] = batch.topics
  ): { onTopic: (topic: ChatWorkTopic) => void; settled: (result: ChatResearchOutcome) => void } {
    const writer = this.view.chatRecordsCtl.chatRecords;
    const recordId = writer?.conversationId;
    const record = (
      kind: RecordEventKind,
      extra: {
        topics?: { id: string; title: string }[];
        request?: Record<string, unknown>;
        id?: string;
        status?: string;
      } = {}
    ): void => {
      const live = this.view.chatRecordsCtl.chatRecords;
      if (
        !live ||
        live.conversationId !== recordId ||
        this.view.plugin.settings.mapChatRecords !== true ||
        batch.turn <= 0
      )
        return;
      try {
        live.write({ type: "event", turn: batch.turn, kind, ...extra });
      } catch (error) {
        this.view.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      }
    };
    const current = (): boolean => conversation === this.view.chatSend.chatConversation;
    const show = (): void => {
      if (chat && message && current()) chat.refreshBatch(message);
    };
    if (current()) record("research_batch", { topics: listed, request: { ...batch.request } });
    let finished = false;
    return {
      onTopic: topic => {
        if (!current()) return;
        markChatBatchTopic(batch, topic.id, topic.status);
        if (topic.status !== "stopped") record("research_batch_topic", { id: topic.id, status: topic.status });
        // A first run repaints too, so the chat's task line counts each card as it finishes, like the map banner.
        if (batch.running || !batch.ended) show();
      },
      settled: result => {
        if (finished) return;
        finished = true;
        if (!current()) return;
        batch.running = false;
        if (result.kind === "settled") {
          for (const topic of result.topics) markChatBatchTopic(batch, topic.id, topic.status);
          batch.ended = true;
          record("research_batch_end");
        } else if (rerun) {
          batch.ended = true;
          record("research_batch_end");
        } else {
          // Nothing started: no batch to tell about, and a restore drops it too.
          if (message) delete message.batch;
          record("research_batch_end", { status: "not_started" });
        }
        show();
      }
    };
  }
  /** "Run the ones not done again" on a chat batch that stopped: only the cards still on the map, with the request the batch had. */
  async rerunChatBatch(message: MapChatMessage): Promise<void> {
    const batch = message.batch;
    const chat = this.view.chat;
    if (!batch || !chat || !this.view.map || batch.running) return;
    const key = this.view.researchCtl.multiResearchKey();
    if (this.view.plugin.expansionCoordinator.isRunning(key)) {
      new Notice(t("ui.multi_research_already_running"));
      return;
    }
    const summary = summarizeChatBatch(batch, batch.restored === true);
    if (!summary) return;
    const total = batch.topics.length;
    // A card deleted since is not part of the batch any more.
    const onMap = new Set(this.view.map.nodes.map(node => node.id));
    batch.topics = batch.topics.filter(topic => onMap.has(topic.id) || batch.succeeded.includes(topic.id));
    const pending = summary.pending.filter(topic => onMap.has(topic.id));
    if (!pending.length) {
      chat.refreshBatch(message);
      return;
    }
    const conversation = this.view.chatSend.chatConversation;
    const sourceGroups = await this.view.readMapSourceGroups(new AbortController().signal);
    if (conversation !== this.view.chatSend.chatConversation || batch.running) return;
    this.view.chatMapActions.chatSelect(pending.map(topic => topic.id));
    batch.running = true;
    batch.ended = false;
    batch.restored = false;
    const watch = this.watchChatBatch(chat, message, batch, conversation, true, pending);
    chat.refreshBatch(message);
    try {
      await this.view.researchCtl.startMultiResearch(
        {
          ...batch.request,
          imagesRequired: batch.request.imageSearch,
          // The cards left over do what the whole batch did, also when only one is left.
          ...(total >= 2 ? { rewrite: true } : {}),
          ...(sourceGroups.length ? { referenceGroups: sourceGroups } : {})
        },
        undefined,
        undefined,
        result => {
          if (result.kind === "settled" && conversation === this.view.chatSend.chatConversation)
            this.view.chatSend.rememberChatResearched(result.topics);
          watch.settled(result);
        },
        undefined,
        watch.onTopic,
        undefined,
        undefined,
        { userWords: this.view.chatSend.chatUserWords() }
      );
    } catch (error) {
      errorNotice(error);
      watch.settled({ kind: "not_started" });
    }
  }
  /** The card of `block` when it may take a cover picture now (same map, not locked by AIM, not merging), else null. */
  chatCoverTarget(block: MapChatImages): MapNode | null {
    if (this.view.closed || !this.view.map || this.view.path !== block.mapPath || this.view.map.id !== block.mapId)
      return null;
    const node = this.view.map.nodes.find(item => item.id === block.nodeId);
    // Not cardAcceptsImages: that is the drop/panel UI check and is false in multi-select mode, the way to pick several cards.
    return node && !this.view.isMerging(node.id) ? node : null;
  }
  /** A cover set by hand (or `topic-cover: none`, or a link that does not resolve now) is the owner's and stays. */
  chatHasNoCover(node: MapNode): boolean {
    const file = this.view.app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) return false;
    const cache = this.view.app.metadataCache.getFileCache(file);
    const declared: unknown = cache?.frontmatter?.["topic-cover"];
    if (declared !== undefined && declared !== null) return false;
    return (
      resolveCoverWithFrame(cache, link => this.view.app.metadataCache.getFirstLinkpathDest(link, node.path)) === null
    );
  }
  /**
   * Makes the downloaded picture the card's cover: stored beside the note, embedded in `## User Notes` and set as `topic-cover`
   * (one transaction). Runs inside the write of the picture; the card is checked again here, its AI lock too.
   */
  async chatCoverWrite(
    block: MapChatImages,
    cover: { name: string; data: ArrayBuffer },
    alive: () => boolean
  ): Promise<Action | null> {
    const node = this.chatCoverTarget(block);
    if (!node || !this.view.map || !alive() || !this.chatHasNoCover(node)) return null;
    // AI lock: a locked card gets no new file either.
    if ((await this.view.plugin.repo.readNote(node.path, this.view.map)).aiLocked) return null;
    // A Living Node (or damaged markers) gets no embed: checked on the bytes first, and again inside the write below.
    const target = this.view.app.vault.getAbstractFileByPath(node.path);
    if (!(target instanceof TFile) || livingEditorRefusal(await this.view.app.vault.read(target), parseYaml))
      return null;
    const viewport = clone(this.view.map.viewport);
    const entry = await this.view
      .beginMapTransaction()
      .createAttachment("image", { name: cover.name, data: cover.data, sourcePath: node.path })
      .rewriteNote(node.path, async (path, attachment, scoped) => {
        const note = this.view.app.vault.getAbstractFileByPath(path);
        if (!(note instanceof TFile)) throw new Error(path);
        const link = attachment("image");
        await scoped.app.vault.process(note, content => {
          if (livingEditorRefusal(content, parseYaml)) throw new Error(t("ui.living_node_use_run_card"));
          return withCover(appendImageEmbed(content, link), link);
        });
      })
      .editMap(this.view.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover") });
    // The caller folds it with the note's entry and pushes the one step.
    return entry;
  }
}
