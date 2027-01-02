import { movedPaths } from "../../core/moved-paths";
import { type NewCard, type Transaction } from "./map-transaction";
import { type ChatOutcome, type ChatRun, chatFailureReason } from "./chat-action-writer";
import { type TranslationKey } from "../../i18n";
import { newStagedEdit, type PendingCard } from "./session/staged-edit";
import { clone, type MapDocument } from "../../map-model";
import { type Note } from "../../repository";
import { type MapChatLine } from "./map-chat";
import type { ChatWriteBatch } from "./chat-write-batch";
import type { MapSession } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";
import type { ChatApplyOptions } from "./chat-reply-loop";
import { chatLine } from "./chat-reply-later";

/** One reply being applied: what its four stages share. Data only. */
export interface ChatReply {
  /** The map the reply was asked about. */
  anchor: { path: string; id: string | undefined };
  /** A topic chat's turn, and what it may write. */
  scope: ChatApplyOptions["topicScope"];
  same: () => boolean;
  /** Why the rest is skipped: the user stopped it, or the map is not the one the reply was about. */
  lost: () => ChatOutcome;
  lines: MapChatLine[];
  run: ChatRun;
  touched: Set<string>;
  stage: ReturnType<typeof newStagedEdit> | null;
  staged: { index: number; label: string; ids: string[] }[];
  /** Cards whose title, summary or note this reply changed: their size may have changed. */
  resized: Set<string>;
  batched: boolean;
  wrote: boolean;
  /** A write waited past the batch limit: every later write of the reply fails at once. */
  gaveUp: boolean;
  /** A create_map failed: the rest would land in the map the user is looking at, which is not what was asked. */
  noNewMap: boolean;
  /** ... and why: the map was never made, or it was made but could not be opened here. */
  noNewMapReason: TranslationKey;
  /** The reply stopped before its end (the user's Stop, or the view going away). */
  stopped: boolean;
  layoutDone: boolean;
  /** How many cards existed when the last auto_layout of the reply ran: the ones made after it are only roughly placed. */
  laidOutCount: number;
}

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

/** What the writes of a chat reply need from the map view. */
export interface ChatReplyBatchHost {
  plugin(): Pick<VisualAgentMapPlugin, "repo" | "mutate">;
  session(): MapSession;
  chatBatch(): ChatWriteBatch;
  closed(): boolean;
  adoptSavedMap(saved: MapDocument): void;
  render(): void;
  beginMapTransaction(): Transaction;
  newCard(card: PendingCard, mapId: string, mapPath: string, parkFolder: string): NewCard;
  readMadeNotes(cards: PendingCard[]): Promise<void>;
}

/** The writes of one reply: each waits its turn with a limit, and a reply that adds many cards writes them once. */
export class ChatReplyBatch {
  constructor(private readonly host: ChatReplyBatchHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): ReturnType<ChatReplyBatchHost["plugin"]> {
    return this.host.plugin();
  }
  private get chatBatch(): ChatWriteBatch {
    return this.host.chatBatch();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** One write of this reply. It waits for the queue at most the batch limit; past it the reply gives up (`gaveUp`): the write
   * is dropped if it has not started, every later write of the reply fails at once, and the staged cards are taken back. */
  async queued(reply: ChatReply, work: () => Promise<void>): Promise<void> {
    const { stage } = reply;
    if (reply.gaveUp) throw new Error("batch-timeout");
    const done = this.plugin.mutate(async () => {
      if (!reply.gaveUp) await work();
    });
    done.catch(() => {});
    if (!(await this.chatBatch.waitAtMost(done, this.chatBatch.writeTimeoutMs))) {
      reply.gaveUp = true;
      // A card write already running goes on in the background: it must not write what its line says was not kept.
      if (stage) stage.abandoned = true;
      throw new Error("batch-timeout");
    }
  }
  /** A tidy-up after the writes (a layout, a ring): one more write of the reply, staged like them. A failure only leaves the cards
   * where they landed: they are written already, and the user can lay the map out by hand. */
  async tidy(reply: ChatReply, work: () => Promise<void>): Promise<void> {
    const { stage } = reply;
    try {
      if (stage) stage.on = true;
      await this.queued(reply, () => this.history.ownWrites(work));
    } catch {
      // Nothing to undo: see above.
    } finally {
      if (stage) stage.on = false;
    }
  }
  private dropStaged(reply: ChatReply): void {
    const { stage } = reply;
    if (!stage?.base) return;
    this.host.adoptSavedMap(stage.base);
    for (const card of stage.cards) this.notes.delete(card.node.id);
    stage.base = null;
    stage.created = [];
    stage.cards = [];
    this.host.render();
  }
  /** Writes the staged cards, or says on their lines that they were not kept. */
  async settleStaged(reply: ChatReply): Promise<void> {
    const { lines, run, stage, staged } = reply;
    if (!stage?.base) return;
    try {
      if (reply.gaveUp) {
        this.dropStaged(reply);
        throw new Error("batch-timeout");
      }
      // The wait has a limit: a write queue that is stuck (another write waiting for the user) or a commit that never returns
      // must not leave the reply at "applying". On the limit the cards fail (retry by asking again); a flush that has not
      // started is dropped, one that has started is told to stop at its next check and takes its notes back.
      const write = this.plugin.mutate(() => this.history.ownWrites(() => this.flushChatMapBatch()));
      write.catch(() => {});
      if (!(await this.chatBatch.waitAtMost(write, this.chatBatch.writeTimeoutMs))) {
        reply.gaveUp = true;
        stage.abandoned = true;
        this.dropStaged(reply);
        throw new Error("batch-timeout");
      }
      reply.wrote = true;
    } catch (error) {
      // All or nothing: the cards of the batch were not written, so their lines say so and the run forgets them.
      for (const item of staged) {
        lines[item.index] = chatLine(item.label, { status: "failed", reason: chatFailureReason(error) });
        for (const id of item.ids) {
          const at = run.created.indexOf(id);
          if (at >= 0) run.created.splice(at, 1);
          for (const [ref, made] of run.refs) if (made === id) run.refs.delete(ref);
          this.notes.delete(id);
        }
      }
    }
    staged.length = 0;
  }
  /**
   * Writes what a reply's staged card changes left in memory as one map transaction (one Map.md write, one history entry). The
   * map goes back to its state before the first staged change first, so the transaction's outside-edit check and stale checks
   * compare what is on disk with what the reply started from; a Map.md that is no longer that fails the whole batch (nothing
   * is written and the map is as it was).
   */
  private async flushChatMapBatch(): Promise<void> {
    const batch = this.session.staging;
    const base = batch?.base;
    if (!batch || !base) return;
    const created = batch.created;
    const cards = batch.cards;
    batch.base = null;
    batch.created = [];
    batch.cards = [];
    const forget = (): void => {
      for (const card of cards) this.notes.delete(card.node.id);
    };
    // Another map is open now (or the view is gone): the staged cards belong to the one the reply began on, and the open map
    // is not touched, so the whole batch fails.
    if (!this.map || this.closed || !movedPaths.same(this.path, batch.path) || this.map.id !== batch.mapId) {
      forget();
      throw new Error("changed-target");
    }
    const final = clone(this.map);
    const viewport = clone(this.map.viewport);
    const mapPath = this.path;
    const structure = (doc: MapDocument): string => JSON.stringify({ ...doc, viewport: null });
    try {
      // The map goes back to what is stored (the reply's start, or what another write made of it meanwhile), so the
      // transaction's outside-edit check does not open the conflict window over the staged cards.
      const disk = await this.plugin.repo.readMap(mapPath);
      this.host.adoptSavedMap(disk);
      const tx = this.host.beginMapTransaction();
      const parkFolder = this.plugin.repo.topicFolder(mapPath, "Unassigned");
      for (const path of created) tx.create(path, parkFolder, base.id);
      for (const card of cards) tx.createNote(card.node.id, this.host.newCard(card, base.id, mapPath, parkFolder));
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
      this.history.pushAt(entry, batch.historyAt);
    } catch (error) {
      forget();
      this.host.render();
      throw error;
    }
    await this.host.readMadeNotes(cards);
    this.host.render();
  }
}
