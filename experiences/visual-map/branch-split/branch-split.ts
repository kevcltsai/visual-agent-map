/**
 * 「拆成另一張心智圖」: a card and everything below it become a map of their own. The notes themselves move (nothing is copied), a
 * reference stays where the branch stood, and one undo puts all of it back. The user stays on the map they were on.
 */
import { sayCited } from "../cited-notice";
import { Notice, TFile, TFolder, type TAbstractFile } from "obsidian";
import { t } from "../../../i18n";
import { uniqueDefaultName } from "../../../core/default-names";
import { debugLog } from "../../../log-manager";
import { topicChatPath } from "../../../core/topic-chat-records";
import type VisualAgentMapPlugin from "../../../main";
import { clone, descendants, type MapDocument, type MapNode } from "../../../map-model";
import type { TransactionEntry } from "../map-transaction";
import type { CrossMapPaste } from "../cross-map-paste";
import type { NoteWriteRecord } from "../note-write-record";
import type { MapSession } from "../session/map-session";
import { withSlowNotice } from "../slow-notice";
import type { TopicSelection } from "../topic-selection";
import type { MapWrite } from "../map-write";
import type { RunAvailability } from "../run-availability";
import { marksOfBranch, TOP, wordsOf } from "../branch-marks";
import { type SummaryItem } from "../canvas-items";
import { fillSplitMap, leaveSplitBranch, planSplit } from "./split-maps";

/** Long enough to read where the cards went and to press Undo. */
const NOTICE_MS = 12000;
const shownWhileMoving = <T>(cards: number, work: () => Promise<T>): Promise<T> =>
  withSlowNotice(t("ui.split_moving_0", cards), work);

export interface BranchSplitHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapWrite(): MapWrite;
  runAvailability(): RunAvailability;
  crossMapPaste(): CrossMapPaste;
  noteRecord(): NoteWriteRecord;
  selection(): TopicSelection;
  enqueue(work: () => Promise<void>): void;
  /** Goes to the card a reference on this map stands for. */
  follow(refId: string): void;
}

export class BranchSplit {
  constructor(private readonly host: BranchSplitHost) {}

  /** The cards of a book follow the book's own plan: they are not taken apart here. */
  offered(card: MapNode): boolean {
    const { map } = this.host.session();
    return (
      !!map &&
      !map.aim &&
      !!card.parentId &&
      map.nodes.some(node => node.parentId === card.id) &&
      !this.host.runAvailability().hasBookPipelineFor(card.id)
    );
  }
  start(card: MapNode): void {
    const { path } = this.host.session();
    this.host.enqueue(async () => {
      if (this.host.session().path === path) await this.split(card.id);
    });
  }

  private async split(rootId: string): Promise<void> {
    const { map, path, notes, history } = this.host.session();
    const plugin = this.host.plugin(),
      repo = plugin.repo;
    const root = map?.nodes.find(node => node.id === rootId);
    if (!map || !root || !this.offered(root)) return;
    const ids = [rootId, ...descendants(map.nodes, rootId)];
    if (!this.host.runAvailability().mergeUnlocked(ids)) return;
    // The menu asked before this ran: AI work that started since would write into a note that is on its way.
    if (map.nodes.some(node => ids.includes(node.id) && plugin.topicRuns.noteRuns.holds(node.path, "running")))
      return void new Notice(t("ui.split_busy"));
    const taken = (await repo.topics()).map(topic => topic.title);
    const title = uniqueDefaultName(notes.get(rootId)?.title ?? t("ui.untitled_mind_map"), taken);
    const into = await repo.createMap(title, [], map.id);
    const empty = await repo.readMap(into);
    let lost = 0,
      cards: MapNode[] = [],
      left: SummaryItem[] = [];
    let entry: TransactionEntry;
    try {
      const was = await repo.readMap(path);
      const plan = planSplit(was, rootId, { mapPath: path }, { mapId: empty.id, mapPath: into });
      if (!plan) throw new Error(t("ui.split_changed"));
      cards = plan.nodes;
      const tx = this.host.crossMapPaste().beginCrossTransaction(path, async () => {
        // Written since it was read above, for instance by a window that was still open: nothing has moved yet.
        if (shape(await repo.readMap(path)) !== shape(was)) throw new Error(t("ui.split_changed"));
      });
      for (const node of cards) tx.transfer(node.path, { id: empty.id, root: repo.topicRoot(into) }, "add");
      tx.editMap(into, (next, pathOf) => fillSplitMap(next, was, plan, pathOf)).editMap(path, next => {
        const ids = new Set(cards.map(node => node.id));
        // A bracket over the branch's own top card: that card stands alone at the top of the new map, so the words stay here.
        left = marksOfBranch(next, ids).flatMap(({ item }) =>
          item.kind === "summary" && item.parentId === TOP ? [item] : []
        );
        const words = wordsOf(next, left);
        lost = leaveSplitBranch(next, plan);
        this.host.crossMapPaste().keepWords(next, words);
      });
      entry = await shownWhileMoving(cards.length, () => tx.commit());
    } catch (error) {
      await this.dropMap(into);
      throw error;
    }
    const nodeIds = cards.map(node => node.id);
    await this.moveChats(path, into, nodeIds);
    const previous = history.undoEntry;
    const step = {
      undo: async () => {
        await this.assertIdle(into, nodeIds);
        await shownWhileMoving(nodeIds.length, () => entry.undo());
        await this.moveChats(into, path, nodeIds);
        await this.dropMap(into);
      },
      redo: async () => {
        await this.assertIdle(path, nodeIds);
        await repo.reserveMapFolder(repo.topicRoot(into));
        await repo.publishMap(repo.topicRoot(into), clone(empty), [], { fromMapId: map.id });
        try {
          await shownWhileMoving(nodeIds.length, () => entry.redo());
        } catch (error) {
          await this.dropMap(into);
          throw error;
        }
        await this.moveChats(path, into, nodeIds);
      },
      onBookSave: entry.onBookSave
    };
    const titles = cards.map((node): [string, string] => [node.id, notes.get(node.id)?.title ?? node.path]);
    this.host.crossMapPaste().pushCrossStep([path], step, t("ui.split_action"));
    this.host.selection().afterRemove();
    if (this.host.session().path === path) this.host.mapWrite().adoptSavedMap(await repo.readMap(path));
    await this.host.mapWrite().refreshAfterSavedChange();
    this.host.crossMapPaste().sayLeft(left);
    const said = t("ui.split_done_0_1", nodeIds.length, title);
    const there = splitRefTo(await repo.readMap(path), empty.id);
    this.host
      .noteRecord()
      .undoNotice(lost ? `${said}${t("ui.split_lost_0", lost)}` : said, previous, NOTICE_MS, [
        { label: t("ui.split_open"), open: () => there && this.host.follow(there) }
      ]);
    sayCited(plugin, { id: map.id, path }, new Map(titles), step);
  }

  /** AI work on one of the cards would go on writing at the place its note has just left. */
  private async assertIdle(mapPath: string, ids: readonly string[]): Promise<void> {
    const { repo, topicRuns } = this.host.plugin();
    const { nodes } = await repo.readMap(mapPath);
    if (nodes.some(node => ids.includes(node.id) && topicRuns.noteRuns.holds(node.path, "running")))
      throw new Error(t("ui.split_busy"));
  }
  /** The conversations the user had about the cards stand in the folder of their map: they go with the cards. */
  private async moveChats(from: string, into: string, ids: readonly string[]): Promise<void> {
    const { app, repo } = this.host.plugin();
    const { adapter } = app.vault;
    for (const id of ids) {
      try {
        const old = topicChatPath(repo.topicRoot(from), id, app.vault.configDir);
        if (!(await adapter.exists(old))) continue;
        const next = topicChatPath(repo.topicRoot(into), id, app.vault.configDir);
        const folder = next.slice(0, next.lastIndexOf("/"));
        if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
        await adapter.write(next, await adapter.read(old));
        await adapter.remove(old);
      } catch (error) {
        // The cards moved all the same; a conversation that could not follow stays where it was.
        debugLog.appendLog("error", `A card's conversation did not move: ${String(error)}`);
      }
    }
  }
  /** Trashes the folder of a map nothing is left in. A file the user put there keeps it. */
  private async dropMap(mapPath: string): Promise<void> {
    const { app, repo } = this.host.plugin();
    const folder = app.vault.getAbstractFileByPath(repo.topicRoot(mapPath));
    if (!(folder instanceof TFolder)) return;
    const files = (item: TAbstractFile): TFile[] =>
      item instanceof TFolder ? item.children.flatMap(files) : item instanceof TFile ? [item] : [];
    if (files(folder).every(file => file.path === mapPath)) await app.fileManager.trashFile(folder);
  }
}

/** What a split takes from a map; the camera is not part of it. */
const shape = (map: MapDocument): string => JSON.stringify({ ...map, viewport: null });
const splitRefTo = (map: MapDocument, mapId: string): string | undefined =>
  (Array.isArray(map.knowledgeRefs) ? (map.knowledgeRefs as { id: string; mapId: string }[]) : []).find(
    ref => ref?.mapId === mapId
  )?.id;
