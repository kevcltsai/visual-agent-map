import { atPresentPath } from "../../core/map-chat-files";
import { movedPaths } from "../../core/moved-paths";
import {
  skipped,
  type ChatOutcome,
  type ChatRun,
  type ChatWriteAction,
  type ChatWriteBaseline,
  chatFailureReason
} from "./chat-action-writer";
import { chatRefTitles } from "./chat-action-label";
import { newStagedEdit } from "./session/staged-edit";
import { type MapDocument } from "../../map-model";
import { type MapChatLine } from "./map-chat";
import { type MapChatContext } from "../../core/map-chat-context";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { MapChatFiles } from "../../core/map-chat-files";
import type { MapChatResult } from "../../core/map-chat-service";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatChainRun, type ChatRoundWork } from "./map-chat-chain-run";
import { judgeTopicScope } from "./topic-chat-scope";
import { MAP_CHAT_AUTO_LAYOUT_MIN_NEW } from "../../core/map-chat-plan";
import type { ChatReplyBatch } from "./chat-reply-batch";
import type { ChatReplyLayout } from "./chat-reply-layout";
import type { ChatReplyLater } from "./chat-reply-later";
import type { ChatImagesStart } from "./chat-images-start";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatTurnState } from "./chat-turn-state";
import type { ChatMapSwitch } from "./chat-map-switch";
import type { ChatWriteBatch } from "./chat-write-batch";
import type { ChatWriteGate } from "./chat-write-gate";
import type { ChatRecords } from "./chat-records";
import type { ChatUndo } from "./chat-undo";
import type { MapSession } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";
import type { ChatReply } from "./chat-reply-batch";
import { chatLine, chatTargetLine } from "./chat-reply-later";

/** What `applyMapChatActions` is given beyond the reply: the context the basis is judged by and where the started work is collected. */
export interface ChatApplyOptions {
  context?: Pick<MapChatContext, "basis" | "parents">;
  work?: ChatRoundWork;
  /** An automatic continuation round of a chat message (not the first reply, not a plan of the first round): its picture searches read researched text. */
  continuation?: boolean;
  /** The chain this round belongs to: with auto-apply on, the first write to an existing file in the chain is backed up first. */
  chain?: ChatChainRun | null;
  /** Something the user took from a finished reply (a name, a relation): its undo is not the undo of that reply, so its record is left alone. */
  aside?: true;
  /**
   * A topic chat's turn: only the subtree of `rootId` may be written (checked here, at the one place replies are applied).
   * `run` carries out a research, expansion or integration the reply asked for; the side panel's selection is not used.
   */
  topicScope?: {
    rootId: string;
    run?: (action: Extract<MapChatAction, { kind: "run_map_action" }>, targets: string[]) => Promise<ChatOutcome>;
  };
}

/** What applying a chat reply needs from the map view. */
export interface ChatReplyLoopHost {
  plugin(): Pick<VisualAgentMapPlugin, "repo" | "orphansAdopted">;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  chatFiles(): MapChatFiles;
  chatBatch(): ChatWriteBatch;
  chatLog(): Pick<ChatRecords, "acceptChatRead">;
  chatReplyLater(): ChatReplyLater;
  chatImageStart(): Pick<ChatImagesStart, "chatPlaceCanvasImage">;
  mapSwitch(): Pick<ChatMapSwitch, "create" | "createInNewTab" | "mapStays" | "rename">;
  chatGate(): ChatWriteGate;
  chatReplyBatch(): ChatReplyBatch;
  chatReplyLayout(): ChatReplyLayout;
  chatHighlight(): Pick<ChatHighlight, "selectReply">;
  closed(): boolean;
  closeReply(
    run: ChatRun,
    path: string,
    touched: Set<string>,
    record: Parameters<ChatUndo["closeReply"]>[3],
    own: boolean,
    wrote: boolean
  ): Promise<void>;
}

/** Applies a chat reply's actions in order. */
export class ChatReplyLoop {
  constructor(private readonly host: ChatReplyLoopHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): ReturnType<ChatReplyLoopHost["plugin"]> {
    return this.host.plugin();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get chatFiles(): MapChatFiles {
    return this.host.chatFiles();
  }
  private get chatBatch(): ChatWriteBatch {
    return this.host.chatBatch();
  }
  private get chatLog(): ReturnType<ChatReplyLoopHost["chatLog"]> {
    return this.host.chatLog();
  }
  private get chatReplyLater(): ChatReplyLater {
    return this.host.chatReplyLater();
  }
  private get chatImageStart(): ReturnType<ChatReplyLoopHost["chatImageStart"]> {
    return this.host.chatImageStart();
  }
  private get mapSwitch(): ReturnType<ChatReplyLoopHost["mapSwitch"]> {
    return this.host.mapSwitch();
  }
  private get chatGate(): ChatWriteGate {
    return this.host.chatGate();
  }
  private get chatReplyBatch(): ChatReplyBatch {
    return this.host.chatReplyBatch();
  }
  private get chatReplyLayout(): ChatReplyLayout {
    return this.host.chatReplyLayout();
  }
  private get chatHighlight(): ReturnType<ChatReplyLoopHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The replies being applied now, and whether each is an aside (the map's name taken on its own, a plan of its own). */
  private readonly atWork = new Map<Promise<unknown>, boolean>();
  /**
   * {@link applyReply}, one after the other where an aside is involved: two at once would share the staged cards and the undo step. The
   * name the AI suggested can be taken while the reply to the next message is being applied.
   */
  applyMapChatActions(...args: Parameters<ChatReplyLoop["applyReply"]>): Promise<MapChatLine[]> {
    const aside = !!args[4]?.aside;
    const before = [...this.atWork].flatMap(([work, other]) => (aside || other ? [work.catch(() => undefined)] : []));
    const work = before.length ? Promise.all(before).then(() => this.applyReply(...args)) : this.applyReply(...args);
    this.atWork.set(work, aside);
    const done = (): void => void this.atWork.delete(work);
    work.then(done, done);
    return work;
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
  private async applyReply(
    result: Pick<MapChatResult, "actions" | "rejected"> & {
      /** The user's message; an integration in the reply takes it as its direction. */
      message?: string;
    },
    baseline: Pick<
      MapChatContext,
      "mdHashes" | "topicHashes" | "mapSourcePaths" | "bookPlan" | "selectedIds" | "givenMedia"
    >,
    alive: () => boolean = () => true,
    anchor: { path: string; id: string | undefined } = { path: this.path, id: this.map?.id },
    /** A continuation's round: the context the basis of new cards is judged by, and where the work the reply starts is collected. */
    options: ChatApplyOptions = {}
  ): Promise<MapChatLine[]> {
    // Waits for startup adoption before anything is collected or staged: it could list a staged note whose Map.md write is
    // pending, and an edit made during the wait must not fall into this reply's undo group.
    await this.plugin.orphansAdopted;
    const touched = new Set<string>([anchor.path]);
    // The turn this reply belongs to (switch on): undo and redo of its writes are noted in that turn's conversation.
    const scope = options.topicScope;
    // A topic chat's turn leaves the side panel's conversation (its record, its undo step, its selection) alone.
    const record = scope || options.aside ? null : this.chatTurn.chatLastRecord;
    const verdicts = scope ? judgeTopicScope(result.actions, this.map?.nodes ?? [], scope.rootId) : null;
    const same = (): boolean =>
      !this.closed && alive() && movedPaths.same(this.path, anchor.path) && this.map?.id === anchor.id;
    /** Why the rest is skipped: the user stopped it, or the map is not the one the reply was about. */
    const lost = (): ChatOutcome =>
      skipped(!this.closed && !alive() ? "ui.map_chat_skip_stopped" : "ui.map_chat_skip_map_changed");
    const [first] = result.actions;
    if (first?.kind === "create_map" && !scope && same() && this.mapSwitch.mapStays)
      return this.buildInNewTab(first, result, baseline, alive, same);
    const lines: MapChatLine[] = [];
    const later: number[] = [];
    /** Positions of the actions that get no result line (`read_md_file`). */
    const hidden = new Set<number>();
    if (!scope) this.chatFiles.startRound();
    const autoChain =
      options.chain && (options.chain.state.autoApply || this.chatTurn.chatAutoApply) ? options.chain : null;
    const run: ChatRun = {
      refs: new Map(),
      // Shared with the round's work, which hands the ids to its chain.
      created: options.work?.created ?? [],
      // A topic chat's turn was started on the original and runs to its end.
      onTab: scope ? new Set() : this.host.chatGate().cardsOnTab(),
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
    this.history.openGroup();
    /** Cards whose title, summary or note this reply changed: their size may have changed. */
    const resized = new Set<string>();
    const refTitles = chatRefTitles(result.actions);
    /** The reply moves the view to a card itself: the "N cards added" hint and the ring fit leave the view alone. */
    const focuses = result.actions.some(action => action.kind === "focus_topic");
    // The cards selected when the message was sent: an action that names no card works on these (a select_topics of the reply
    // replaces them). Never the selection of now: the user may have clicked other cards while the reply or its plan waited.
    const selection = { ids: [...(baseline.selectedIds ?? [])] };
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
    const chips = this.chatTurn.chatChipPaths.get(baseline);
    if (chips) this.chatTurn.chatChipPaths.set(own, chips);
    // A reply that adds many cards is laid out as a whole afterwards, so its writes repaint once at the end. One that adds a
    // few cards places each against the cards painted so far, so it keeps repainting after every write.
    const adds = result.actions.filter(action => action.kind === "add_child").length;
    const batched = adds === 0 || adds >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW;
    // A reply that adds many cards writes them to Map.md once: the card writes (and the layout after them) are staged in
    // memory and written as one transaction before anything else writes, or at the end.
    const stage = adds > 0 && batched && !scope ? newStagedEdit() : null;
    const staged: { index: number; label: string; ids: string[] }[] = [];
    this.session.staging = stage;
    const reply: ChatReply = {
      anchor,
      scope,
      same,
      lost,
      lines,
      run,
      touched,
      stage,
      staged,
      resized,
      batched,
      wrote: false,
      gaveUp: false,
      noNewMap: false,
      noNewMapReason: "ui.map_chat_skip_map_not_created",
      stopped: false,
      layoutDone: false,
      laidOutCount: 0
    };
    try {
      if (batched) this.chatBatch.hold();
      run.deferRebuild = batched;
      for (const [index, action] of result.actions.entries()) {
        // A read has no result line (decision #2): the next round's context carries the file, and the record notes the read.
        if (action.kind === "read_md_file") {
          hidden.add(index);
          if (!scope && same() && (await this.chatLog.acceptChatRead(action.path, record)))
            options.work?.reads.add(index);
          continue;
        }
        if (verdicts && verdicts[index] !== "ok") {
          lines[index] = chatLine(
            this.chatReplyLater.chatActionLabel(action, refTitles, selection.ids),
            skipped(verdicts[index] === "out" ? "ui.topic_chat_out_of_scope" : "ui.map_chat_skip_unavailable")
          );
          continue;
        }
        // The picture goes on the canvas after the search (in the background); the chain waits for it through work.canvasImage.
        if (action.kind === "place_image") {
          const label = this.chatReplyLater.chatActionLabel(action, refTitles, selection.ids);
          if (!same()) {
            reply.stopped = true;
            lines[index] = chatLine(label, lost());
            continue;
          }
          await this.chatReplyBatch.settleStaged(reply);
          lines[index] = chatLine(
            label,
            await this.chatImageStart.chatPlaceCanvasImage(action.direction, options.work, result.message)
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
        const label = this.chatReplyLater.chatActionLabel(action, refTitles, selection.ids);
        if (!same()) {
          reply.stopped = true;
          lines[index] = chatLine(label, lost());
          continue;
        }
        if (reply.noNewMap) {
          lines[index] = chatLine(label, skipped(reply.noNewMapReason));
          continue;
        }
        if (reply.gaveUp) {
          lines[index] = chatLine(label, {
            status: "failed",
            reason: chatFailureReason(new Error("batch-timeout"))
          });
          continue;
        }
        const staging = !!stage && action.kind === "add_child";
        if (!staging) await this.chatReplyBatch.settleStaged(reply);
        if (action.kind === "rename_map" || action.kind === "create_map") {
          movedRoot = (await this.switchMap({ reply, action, index, label, autoChain, own })) ?? movedRoot;
          continue;
        }
        await this.writeOne({ reply, action, index, label, staging, movedRoot, autoChain, own });
      }
      await this.chatReplyLayout.layOut(reply, this.chatReplyBatch, result.actions, focuses);
      await this.chatReplyBatch.settleStaged(reply);
    } finally {
      // Whatever ended the loop (done, stopped, closed, thrown), the derived data, the held repaint and the re-read happen once.
      await this.chatReplyBatch.settleStaged(reply);
      if (this.session.staging === stage) this.session.staging = null;
      await this.chatBatch.settle(run);
      await this.host.closeReply(run, anchor.path, touched, record, !scope, reply.wrote);
    }
    if (!scope) this.chatHighlight.selectReply(run, same);
    return this.chatReplyLater.finishReply(reply, result, options, later, hidden, refTitles, selection);
  }
  /**
   * A reply that starts with create_map while other AI work runs here: the new map and everything the reply builds in it go to a
   * new tab (its own undo step there), and this map, its work and the conversation stay. What the reply starts there is not
   * waited for here: a continuation would go on about this map.
   */
  private async buildInNewTab(
    first: Extract<MapChatAction, { kind: "create_map" }>,
    result: Parameters<ChatReplyLoop["applyMapChatActions"]>[0],
    baseline: Parameters<ChatReplyLoop["applyMapChatActions"]>[1],
    alive: () => boolean,
    same: () => boolean
  ): Promise<MapChatLine[]> {
    const rest = result.actions.slice(1);
    const titles = chatRefTitles(result.actions);
    // This reply writes nothing on this map: "Undo this reply" must not point at the one before it.
    this.chatTurn.chatReplyStep = undefined;
    const { outcome, build, created } = await this.mapSwitch.createInNewTab(
      first.title,
      same,
      this.chatTurn.handOver()
    );
    const line = chatLine(this.chatReplyLater.chatActionLabel(first, titles, []), outcome);
    if (build) return [line, ...(await build({ ...result, actions: rest }, { ...baseline, topicHashes: {} }, alive))];
    const reason = skipped(created ? "ui.map_chat_skip_map_not_opened" : "ui.map_chat_skip_map_not_created");
    return [
      line,
      ...rest
        .filter(action => action.kind !== "read_md_file")
        .map(action => chatLine(this.chatReplyLater.chatActionLabel(action, titles, []), reason))
    ];
  }
  /** A reply's rename_map or create_map. Returns the map folder before and after, when a rename moved it. */
  private async switchMap({
    reply,
    action,
    index,
    label,
    autoChain,
    own
  }: {
    reply: ChatReply;
    action: Extract<MapChatAction, { kind: "rename_map" | "create_map" }>;
    index: number;
    label: string;
    autoChain: ChatChainRun | null;
    own: ChatWriteBaseline;
  }): Promise<{ from: string; to: string } | null> {
    const { anchor, same, lines, run, touched, batched } = reply;
    if (action.kind === "rename_map") {
      let movedRoot: { from: string; to: string } | null = null;
      // The folder moves with the name, so the reply's anchor follows the map to its new path.
      const fromRoot = this.plugin.repo.topicRoot(anchor.path);
      const outcome = await this.mapSwitch.rename(action, anchor, same);
      if (outcome.status === "done") {
        reply.wrote = true;
        touched.add(anchor.path);
        const toRoot = this.plugin.repo.topicRoot(anchor.path);
        if (toRoot !== fromRoot) movedRoot = { from: fromRoot, to: toRoot };
      }
      lines[index] = chatLine(label, outcome);
      return movedRoot;
    }
    // The map switch repaints on its own.
    await this.chatBatch.settle(run);
    const outcome = await this.mapSwitch.create(action.title, anchor, same);
    if (batched) this.chatBatch.hold();
    if (outcome.status === "done") {
      reply.wrote = true;
      touched.add(anchor.path);
      // The map file of a map this chain made has nothing to back up.
      autoChain?.createdFiles.add(anchor.path);
      // The old map's baseline means nothing in the new one.
      own.topicHashes = {};
    } else {
      reply.noNewMap = true;
      if ("created" in outcome && outcome.created) reply.noNewMapReason = "ui.map_chat_skip_map_not_opened";
    }
    lines[index] = chatLine(label, outcome);
    return null;
  }
  /** One write of the reply, with its result line. */
  private async writeOne({
    reply,
    action,
    index,
    label,
    staging,
    movedRoot,
    autoChain,
    own
  }: {
    reply: ChatReply;
    action: ChatWriteAction;
    index: number;
    label: string;
    /** This write is a card held in memory with the reply's other new cards. */
    staging: boolean;
    movedRoot: { from: string; to: string } | null;
    autoChain: ChatChainRun | null;
    own: ChatWriteBaseline;
  }): Promise<void> {
    const { same, lines, run, stage, staged, resized } = reply;
    // A file the reply names under the map's folder from before its own rename_map goes to the folder the map moved to.
    const key = action.kind === "create_md_file" && movedRoot ? normalizeVaultPath(action.path) : null;
    const write =
      key && movedRoot && key.startsWith(`${movedRoot.from}/`)
        ? { ...action, path: `${movedRoot.to}${key.slice(movedRoot.from.length)}` }
        : atPresentPath(this.plugin.repo.app.vault, action);
    const box: { outcome: ChatOutcome } = { outcome: { status: "done" } };
    // The card an add_child made is the first one the run gained during it.
    const made = run.created.length;
    try {
      if (stage) stage.on = staging;
      // Auto-apply: no plan card stood in front of this write, so the file is copied to the backups folder first (once per chain).
      const unsaved = autoChain ? await this.chatGate.backup(autoChain, write, run) : null;
      if (unsaved) box.outcome = unsaved;
      else if (write.kind === "edit_book_structure")
        // The run's own write takes the mutation queue, so this one must not wait inside it.
        box.outcome = await this.history.ownWrites(() => this.chatGate.apply(write, own, same, run));
      else
        await this.chatReplyBatch.queued(reply, async () => {
          // Only this write's own entries join the reply; what another job pushes between two writes stays its own step.
          box.outcome = await this.history.ownWrites(() => this.chatGate.apply(write, own, same, run));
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
    if (box.outcome.status !== "skipped" && action.kind !== "focus_topic" && !heldBack) reply.wrote = true;
    if (
      box.outcome.status === "done" &&
      (action.kind === "rename_topic" || action.kind === "update_summary" || action.kind === "edit_topic_note")
    )
      resized.add(action.nodeId);
    if (action.kind === "auto_layout" && box.outcome.status === "done") {
      reply.laidOutCount = run.created.length;
      reply.layoutDone = true;
    }
    lines[index] = chatTargetLine(chatLine(label, box.outcome), action, run, made);
    if (heldBack) staged.push({ index, label, ids: run.created.slice(made) });
  }
}
