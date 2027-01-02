import { movedPaths } from "../../core/moved-paths";
import { t } from "../../i18n";
import { basisIds, withRootFallback, type BasisLink } from "./question-plan";
import { type MapDocument, type MapNode, relationAllowed, setTopicRelations } from "../../map-model";
import { type Note, type Repository } from "../../repository";
import { type PlanNode } from "./subtree-plan";
import { type KnowledgeRef, visibleKnowledgeRefs } from "./knowledge-refs";
import { isSplitRef } from "./branch-split/split-ref";
import {
  affectedCards,
  alignmentOf,
  baselineOf,
  changedCards,
  changeWhys,
  currentAlignment,
  type ChangeWhy,
  fullAlignment,
  hashOf,
  joinBaseline,
  savedBaseline,
  topCards,
  treeCardsOf
} from "./tree-changes";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import { hintKey, hintsClosed } from "../../core/closed-hints";
import { deepSummaryOf } from "../../core/deep-summary";
import { type ResearchPlanSession } from "../../core/research-plan";
import { supportLinesFor } from "./support-lines";
import type { App } from "obsidian";
import type { Action } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";

/** What the change marks and supports-lines need from the map view. */
export interface TreeAlignmentHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  notes(): Map<string, Note>;
  path(): string;
  closed(): boolean;
  /** Writes the map without rebuilding derived data. */
  mapChange(change: (map: MapDocument) => void): Promise<void>;
  writeHeld(node: MapNode): boolean;
  render(): void;
  runText(path: string): { summary: string; detail: string } | undefined;
  subtreePlanNodes(): PlanNode[];
  basisRelations(): BasisLink[];
  planNodesOf(map: MapDocument, notes: ReadonlyMap<string, Note>): PlanNode[];
  isFinalQuestionOf(map: MapDocument, notes: ReadonlyMap<string, Note>, id: string): boolean;
}

/**
 * The "changed since it was summarised" marks of a map's cards (`aligned-to` and the per-device baseline), and the
 * supports-lines a research run adds before those marks are taken.
 */
export class TreeAlignment {
  /** What an old map's cards (no `aligned-to` stored) looked like when the map was first opened on this device; no note is written. Taken once per map open. */
  private alignBaseline: { key: string; of: Map<string, string[]> } | null = null;
  private treeChangeCache: {
    key: string;
    value: { changed: Set<string>; affected: Set<string>; why: Map<string, ChangeWhy> };
  } | null = null;
  private keysCache: { of: unknown; keys: Map<string, string> } | null = null;
  private readonly noteSerials = new WeakMap<Note, number>();
  private noteSerialNext = 0;
  /** The support lines still being added after a planned batch. */
  private supportLinesPending = new Set<Promise<void>>();
  constructor(private readonly host: TreeAlignmentHost) {}
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get notes(): Map<string, Note> {
    return this.host.notes();
  }
  private get path(): string {
    return this.host.path();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /**
   * After a planned batch: a `supports` line (A -> B, "uses the figure X") for every figure B needed from A that B's saved note really
   * holds (see support-lines.ts). One map change, so one undo step for the batch. No AI call; a tree without a plan adds none.
   * The session is read now, before it ends; the notes are read after.
   */
  queueSupportLines(
    session: ResearchPlanSession | undefined,
    batchMap: { path: string; id: string },
    paths: ReadonlyMap<string, string>
  ): void {
    const uses = session?.neededFigures() ?? [];
    if (!uses.length) return;
    const work = (async () => {
      const texts = new Map<string, string | undefined>();
      for (const id of new Set(uses.map(use => use.to))) {
        const path = paths.get(id);
        const note = path
          ? await this.plugin.repo.readNote(path, this.map ?? undefined).catch(() => undefined)
          : undefined;
        texts.set(id, note && [note.summary, note.detailLead ?? "", note.detail].join("\n"));
      }
      // Another map is on the screen now: nothing is added to it.
      if (this.closed || !this.map || !movedPaths.same(this.path, batchMap.path) || this.map.id !== batchMap.id) return;
      const present = new Set(this.map.nodes.map(node => node.id));
      const parents = new Map(this.map.nodes.map(node => [node.id, node.parentId ?? null]));
      const lines = supportLinesFor({
        uses: uses.filter(use => present.has(use.from) && present.has(use.to)),
        savedText: id => texts.get(id),
        parentOf: id => parents.get(id) ?? null,
        relations: this.map.topicRelations ?? [],
        describe: name => t("ui.support_uses_figure_0", name)
      });
      if (!lines.length) return;
      await this.host.mapChange(map => {
        const list = [...(map.topicRelations ?? [])];
        for (const line of lines) if (relationAllowed(list, line)) list.push(line);
        setTopicRelations(map, list);
      });
    })().catch(error => console.error("Visual Agent Map support lines", error));
    // markAligned waits for the lines: a card's basis includes the cards the lines point from.
    this.supportLinesPending.add(work);
    void work.finally(() => this.supportLinesPending.delete(work));
  }
  /** Each card's key now: its own text and the text of the cards it is built on, so either changing makes the key differ. */
  cardKeys(): Map<string, string> {
    const changes = this.treeChanges();
    if (this.keysCache?.of === changes) return this.keysCache.keys;
    const cards = this.treeCardList();
    const byId = new Map(cards.map(card => [card.id, card]));
    const keys = new Map(cards.map(card => [card.id, `${hashOf(card)}|${currentAlignment(card, byId).join(";")}`]));
    this.keysCache = { of: changes, keys };
    return keys;
  }
  /** Names a card's mark by what it says and the text it is about, so a mark that was put away comes back when either changes. */
  changeHint(id: string, mark: string): string {
    return hintKey("change", id, mark, this.cardKeys().get(id) ?? "");
  }
  /** The changes without the marks the user put away. */
  shownChanges(): { changed: Set<string>; affected: Set<string>; why: Map<string, ChangeWhy> } {
    const all = this.treeChanges();
    if (!this.plugin.settings?.closedHints?.some(key => key.startsWith("change:"))) return all;
    const left = (ids: Set<string>, mark: string): Set<string> =>
      new Set([...ids].filter(id => !hintsClosed(this.plugin, [this.changeHint(id, mark)])));
    return { ...all, changed: left(all.changed, "changed"), affected: left(all.affected, "affected") };
  }
  /**
   * Once per map open: the `aligned-to` an old map's cards would store now. No note is written; it is kept on this device, so an edit
   * is still known after the map is closed and opened again.
   */
  takeAlignBaseline(map: MapDocument | null): void {
    const key = `${this.path}|${map?.id}`;
    if (!map || this.alignBaseline?.key === key) return;
    this.alignBaseline = { key, of: new Map() };
    const cards = this.treeCardList();
    const { storage, slot } = this.baselineStore(map);
    const fresh = baselineOf(cards);
    this.alignBaseline.of = fresh;
    try {
      const saved = savedBaseline(storage.loadLocalStorage?.(slot));
      const of = joinBaseline(saved, fresh);
      this.alignBaseline.of = of;
      const next = cards.flatMap(card => {
        // A note that could not be read now: what was saved stays as it is, and nothing is saved that was taken without it.
        const partly = [card.id, ...card.basisIds].some(id => !this.notes.has(id));
        const list = (partly ? saved : of).get(card.id);
        return list ? [[card.id, list] as const] : [];
      });
      if (JSON.stringify(next) !== JSON.stringify([...saved]))
        storage.saveLocalStorage?.(slot, next.length ? Object.fromEntries(next) : null);
    } catch {
      // Not kept on this device: the marks last until the map is closed.
    }
  }
  /** A value kept on this device under `slot` (null when none, or when the device keeps nothing). */
  loadDeviceValue(slot: string): unknown {
    const storage = this.app as unknown as { loadLocalStorage?(key: string): unknown };
    try {
      return storage.loadLocalStorage?.(slot) ?? null;
    } catch {
      return null;
    }
  }
  /** Keeps a value on this device under `slot`; null removes it. A device that keeps nothing keeps none. */
  saveDeviceValue(slot: string, data: unknown): void {
    const storage = this.app as unknown as { saveLocalStorage?(key: string, data: unknown): void };
    try {
      storage.saveLocalStorage?.(slot, data);
    } catch {
      // Not kept on this device.
    }
  }
  /**
   * Makes the marks of the cards built on these summaries go back and forth with `step`, the undo step that wrote them. `then`: what
   * follows after that, told whether it was a redo.
   */
  followInUndo<T extends Pick<Action, "undo" | "redo">>(
    step: T,
    map: MapDocument,
    changes: ReadonlyArray<{ id: string; before: Note; after: Note }>,
    then?: (redo: boolean) => void
  ): T {
    const { undo, redo } = step;
    const back = changes.map(({ id, before, after }) => ({ id, before: after, after: before }));
    step.undo = async scope => {
      await undo(scope);
      await this.followSummaries(map, back, scope);
      then?.(false);
    };
    step.redo = async scope => {
      await redo(scope);
      await this.followSummaries(map, changes, scope);
      then?.(true);
    };
    return step;
  }
  private baselineStore(map: MapDocument) {
    const storage = this.app as {
      loadLocalStorage?(key: string): unknown;
      saveLocalStorage?(key: string, data: unknown): void;
    };
    return { storage, slot: `vam-align-baseline:${map.id}` };
  }
  /**
   * These cards got another summary of the same note, which is nothing new for the cards built on them: a card that had seen the old
   * text has seen the new one, in its `aligned-to` as in what this device remembers. A card that was behind stays behind.
   */
  async followSummaries(
    map: MapDocument,
    changes: ReadonlyArray<{ id: string; before: Note; after: Note }>,
    repo: Repository = this.plugin.repo
  ): Promise<void> {
    const moved = new Map<string, string>(
      changes.flatMap(({ id, before, after }) => {
        const deep = deepSummaryOf(before.summary);
        // As `treeCardsOf` reads them: an entry from before the card had its points holds too.
        const seen = [before, ...(deep ? [{ summary: deep.lead, detail: before.detail }] : [])];
        return seen.map(text => [`${id}:${hashOf(text)}`, `${id}:${hashOf(after)}`] as const);
      })
    );
    const follow = (list: readonly string[]): string[] => list.map(item => moved.get(item) ?? item);
    const followAll = (of: ReadonlyMap<string, readonly string[]>): Map<string, string[]> =>
      new Map([...of].map(([id, list]) => [id, follow(list)]));
    if (!moved.size) return;
    const behind = (list: readonly string[] | undefined): boolean => !!list?.some(item => moved.has(item));
    const found = await mapPool(map.nodes, NOTE_READS, async node =>
      behind((await repo.readNote(node.path, map).catch(() => undefined))?.alignedTo)
    );
    for (const node of map.nodes.filter((_node, index) => found[index])) {
      try {
        const { alignedTo } = await repo.readNote(node.path, map);
        if (alignedTo && behind(alignedTo))
          await repo.writeAlignedTo(node.path, follow(alignedTo), { authorize: () => !this.host.writeHeld(node) });
      } catch {
        // A mark that could not be stored shows as it was.
      }
    }
    if (this.alignBaseline?.key.endsWith(`|${map.id}`)) this.alignBaseline.of = followAll(this.alignBaseline.of);
    this.treeChangeCache = null;
    try {
      const { storage, slot } = this.baselineStore(map);
      const saved = savedBaseline(storage.loadLocalStorage?.(slot));
      if (saved.size) storage.saveLocalStorage?.(slot, Object.fromEntries(followAll(saved)));
    } catch {
      // Not kept on this device.
    }
  }
  /** The map's nodes as the subtree plan reads them (title and summary from the note; a note not loaded counts as not researched). */
  treeCardList(): ReturnType<typeof treeCardsOf> {
    const cards = treeCardsOf(
      this.host.subtreePlanNodes(),
      this.host.basisRelations(),
      this.notes,
      this.alignBaseline?.of
    );
    // A branch that became a map of its own still says the same: the cards built on one of its cards lost nothing. The map no
    // longer knows which of its cards a relation line came from, so for such a card every basis that left the map counts as split off.
    const split = this.splitRefs();
    if (!split.length || !this.map) return cards;
    const refs = new Set(split.map(ref => ref.id));
    const linked = new Set(
      (this.map.topicRelations ?? []).flatMap(({ from, to }) => (refs.has(from) ? [to] : refs.has(to) ? [from] : []))
    );
    const here = new Set(this.map.nodes.map(node => node.id));
    const top = new Set(split.map(ref => `${ref.parentId}>${ref.nodeId}`));
    return cards.map(card => {
      if (!card.alignedTo) return card;
      const stays = (item: string): boolean => {
        const id = item.slice(0, item.lastIndexOf(":"));
        return !top.has(`${card.id}>${id}`) && (!linked.has(card.id) || here.has(id));
      };
      return { ...card, alignedTo: card.alignedTo.filter(stays) };
    });
  }
  private splitRefs(): KnowledgeRef[] {
    return this.map ? visibleKnowledgeRefs(this.map).filter(ref => isSplitRef(ref.id)) : [];
  }
  /** The cards that changed and the cards affected (never both), from the stored `aligned-to`; the true sets, whether or not a run is going. */
  treeChanges(): { changed: Set<string>; affected: Set<string>; why: Map<string, ChangeWhy> } {
    const relations = this.host.basisRelations();
    const serial = (note: Note | undefined): number => {
      if (!note) return -1;
      let n = this.noteSerials.get(note);
      if (n === undefined) this.noteSerials.set(note, (n = this.noteSerialNext++));
      return n;
    };
    const key = [
      this.alignBaseline?.key ?? "",
      JSON.stringify(relations),
      this.splitRefs()
        .map(ref => `${ref.parentId}>${ref.nodeId}`)
        .join(),
      ...(this.map?.nodes ?? []).map(node => `${node.id}|${node.parentId ?? ""}|${serial(this.notes.get(node.id))}`)
    ].join("\n");
    if (this.treeChangeCache?.key === key) return this.treeChangeCache.value;
    const cards = this.treeCardList();
    const changed = changedCards(cards);
    const affected = affectedCards(cards);
    for (const id of changed) affected.delete(id);
    const value = { changed, affected, why: changeWhys(cards) };
    this.treeChangeCache = { key, value };
    return value;
  }
  /**
   * Stores `aligned-to` on one card: only that key (the body and `updated` stay, no undo step), and never on an AI card, a
   * locked card or a card a run holds. Does not render.
   */
  async writeAlignedTo(id: string, alignedTo: readonly string[]): Promise<"written" | "same" | "skipped"> {
    const map = this.map;
    const node = map?.nodes.find(item => item.id === id);
    const note = this.notes.get(id);
    if (!map || !node || !note || note.aiLocked || this.host.writeHeld(node)) return "skipped";
    const outcome = await this.plugin.repo.writeAlignedTo(node.path, alignedTo, {
      authorize: () => !this.closed && this.map === map && !this.host.writeHeld(node)
    });
    const current = this.notes.get(id);
    if (outcome === "written" && current && this.map === map)
      this.notes.set(id, { ...current, alignedTo: alignedTo.length ? [...alignedTo] : undefined });
    return outcome;
  }
  /**
   * These cards were just integrated or researched on the cards below them: they have now seen what those are. Reads the basis
   * cards from the notes, skips a card with no basis, and renders once at the end. Never throws (it runs inside a batch's callback).
   * `at`: the map the cards are of, when the view may show another one or be closed by now.
   */
  async markAligned(ids: readonly string[], at?: { path: string; id: string }): Promise<void> {
    await Promise.all([...this.supportLinesPending]);
    if (at && (this.closed || this.map?.id !== at.id)) return this.markAlignedAway(ids, at);
    const map = this.map;
    if (!map || this.closed) return;
    try {
      let wrote = false;
      // Writing a mark changes neither the tree nor who is researched, and no text: one look at each is enough for all the cards.
      const nodes = this.host.subtreePlanNodes();
      const relations = this.host.basisRelations();
      const top = topCards(this.treeCardList());
      const read = new Map<string, Promise<Note>>();
      const noteAt = (path: string): Promise<Note> => {
        const known = read.get(path) ?? this.plugin.repo.readNote(path, map);
        read.set(path, known);
        return known;
      };
      for (const id of new Set(ids)) {
        const own = map.nodes.find(item => item.id === id);
        if (!own) continue;
        const basis = basisIds(nodes, relations, id);
        if (!basis.length) continue;
        const seen: Array<{ id: string; summary: string; detail: string }> = [];
        for (const basisId of basis) {
          const node = map.nodes.find(item => item.id === basisId);
          const note = node ? await noteAt(node.path) : undefined;
          if (note && note.status !== "idea" && note.status !== "error")
            seen.push({ id: basisId, ...this.textOfRun(ids, basisId, node!.path, note) });
        }
        const aligned = alignmentOf(seen);
        if (seen.length && top.has(id)) {
          const note = await noteAt(own.path);
          aligned.push(...alignmentOf([{ id, ...this.textOfRun(ids, id, own.path, note) }]));
        }
        if ((await this.writeAlignedTo(id, aligned)) === "written") wrote = true;
      }
      if (wrote && !this.closed && this.map === map) this.host.render();
    } catch {
      // A mark that could not be stored shows as it was; it never touches the run that asked.
    }
  }
  /** What the run wrote of a card it wrote (`ids`); any other card as it is. */
  private textOfRun(ids: readonly string[], id: string, path: string, note: Note): { summary: string; detail: string } {
    const { summary, detail } = (ids.includes(id) && this.host.runText(path)) || note;
    return { summary, detail };
  }
  /** {@link markAligned} for a map this view no longer shows: from the files and what the run wrote. */
  private async markAlignedAway(ids: readonly string[], at: { path: string; id: string }): Promise<void> {
    const repo = this.plugin.repo;
    try {
      const map = await repo.readMap(at.path);
      if (map.id !== at.id) return;
      const notes = new Map<string, Note>();
      const read = await mapPool(map.nodes, NOTE_READS, node => repo.readNote(node.path, map).catch(() => undefined));
      for (const [index, node] of map.nodes.entries()) {
        const note = read[index];
        if (note) notes.set(node.id, { ...note, ...this.textOfRun(ids, node.id, node.path, note) });
      }
      const nodes = this.host.planNodesOf(map, notes);
      let relations: BasisLink[] = [...(map.topicRelations ?? [])];
      for (const node of map.nodes)
        if (this.host.isFinalQuestionOf(map, notes, node.id)) relations = withRootFallback(nodes, relations, node.id);
      const cards = treeCardsOf(nodes, relations, notes);
      for (const id of new Set(ids)) {
        const node = map.nodes.find(item => item.id === id);
        const note = notes.get(id);
        const aligned = fullAlignment(cards, id);
        const readable = cards.find(card => card.id === id)?.basisIds.every(basis => notes.has(basis));
        if (node && note && readable && aligned.length)
          await repo.writeAlignedTo(node.path, aligned, { authorize: () => !this.host.writeHeld(node) });
      }
    } catch {
      // As in markAligned: the cards show as they were.
    }
  }
}
