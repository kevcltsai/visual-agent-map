import { movedPaths } from "../../core/moved-paths";
import type { KeptOfUser } from "../../core/user-words-write";
import { type SummaryItem } from "./canvas-items";
import { type CrossMapPaste } from "./cross-map-paste";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import {
  begin as beginTransaction,
  type AttachmentPath,
  type NewCard,
  type Transaction,
  type TransactionEntry
} from "./map-transaction";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { Notice, type App } from "obsidian";
import { type MapSource } from "./map-sources";
import { MapSourcesControl } from "./map-sources-control";
import { createNoteReadContext } from "../../core/note-read-context";
import { changedNotePaths } from "../../core/rebuild-scope";
import { followName } from "./follow-name";
import { type Action, MapSession } from "./session/map-session";
import { type PendingCard } from "./session/staged-edit";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import { History, type FollowingMove } from "../../map-history";
import { type Note, type NotePatch, type Repository, isPlaceholder } from "../../repository";
import { isFolderCopy } from "../../core/folder-copy";
import { justDoneOf } from "./just-done";
import { followingMarks, keepLaterPreview, marksBack, previewBack } from "./note-undo";
import { MapConflictModal } from "./modals";
import { readOrder } from "./note-loading";

/** Puts the cards and canvas items that still stand where `from` has them to where `to` has them. */
function movePlaces(map: MapDocument, from: MapDocument, to: MapDocument): void {
  const was = new Map(from.nodes.map(node => [node.id, node]));
  const goes = new Map(to.nodes.map(node => [node.id, node]));
  for (const node of map.nodes) {
    const [old, next] = [was.get(node.id), goes.get(node.id)];
    if (old && next && node.x === old.x && node.y === old.y) Object.assign(node, { x: next.x, y: next.y });
  }
  const items = new Map((from.canvasItems ?? []).map(item => [item.id, JSON.stringify(item)]));
  const next = new Map((to.canvasItems ?? []).map(item => [item.id, item]));
  if (map.canvasItems)
    map.canvasItems = map.canvasItems.map(item =>
      items.get(item.id) === JSON.stringify(item) ? clone(next.get(item.id) ?? item) : item
    );
}

/** An entry of a map's list without where it stands. */
const still = (item: unknown): unknown =>
  item && typeof item === "object" && "x" in item && "y" in item ? { ...item, x: 0, y: 0 } : item;

/** A move made by {@link MapWrite.followGrowth}: where the cards stood, where it put them, and its part of an undo step. */
export interface GrowthMove {
  before: MapDocument;
  after: MapDocument;
  step: FollowingMove;
}
/** What writing and reading the open map needs from the map view. */
export interface MapWriteHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  treeAlignment(): TreeAlignment;
  mapSourcesControl(): MapSourcesControl;
  cardContext(): CardTaskContext;
  crossMapPaste(): CrossMapPaste;
  app(): App;
  closed(): boolean;
  keptViewport(): MapDocument["viewport"] | null;
  syncHold(): number;
  syncPending(): boolean;
  /** `whole`: a change failed, and what was already shown of it is put back; else only what changed is drawn (step-paint.ts). */
  render(whole?: boolean): void;
  updateHistoryButtons(): void;
  captureViewSession(): () => boolean;
}

/** The note fields that hold the owner's words: an undo or redo of a text edit only writes over the text its step left. */
const NOTE_TEXT_FIELDS = ["title", "summary", "detail", "prompt", "rules", "preview"] as const;

/** The open map's writes and reads: one change as one undo step, the conflict check against Map.md, reading the notes, and note edits. */
export class MapWrite {
  /**
   * Where running batches put their cards. A card that {@link followGrowth} moves from such a place is still where the program
   * put it, so the place follows; a card the user moved is no longer at it.
   */
  readonly batchPlaces = new Set<Map<string, { x: number; y: number }>>();
  constructor(private readonly host: MapWriteHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get mapSourcesControl(): MapSourcesControl {
    return this.host.mapSourcesControl();
  }
  private get app(): App {
    return this.host.app();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get keptViewport(): MapDocument["viewport"] | null {
    return this.host.keptViewport();
  }
  private get syncHold(): number {
    return this.host.syncHold();
  }
  private get syncPending(): boolean {
    return this.host.syncPending();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get notes(): Map<string, Note> {
    return this.session.notes;
  }
  private get history(): History<Action> {
    return this.session.history;
  }
  private render(): void {
    return this.host.render();
  }
  private updateHistoryButtons(): void {
    return this.host.updateHistoryButtons();
  }
  private captureViewSession(): () => boolean {
    return this.host.captureViewSession();
  }
  /** True while the Map.md conflict window of this view is open. */
  conflictOpen = false;
  /** After any map edit: brackets follow their cards in the same transaction (decision #2). Returns those that could not. */
  private carryBrackets(map: MapDocument, was: MapDocument): SummaryItem[] {
    return map.canvasItems?.some(item => item.kind === "summary") ? this.host.crossMapPaste().carryMarks(map, was) : [];
  }
  async persist(): Promise<void> {
    if (!this.map || !this.path) return;
    // One branch shown alone and 逐層看 are view-only: Map.md keeps the camera from before them.
    const map = this.keptViewport ? { ...this.map, viewport: { ...this.keptViewport } } : this.map;
    await this.plugin.repo.saveMap(this.path, map);
  }
  async hydrate(
    isCurrent: () => boolean = () => true,
    onRead?: (index: number, note: Note | undefined) => void,
    meta?: { sources: MapSource[] },
    /** Only the notes at these paths are read; the others stay as they are (a card's note is read from its own file alone). */
    only?: ReadonlyMap<string, unknown>
  ): Promise<{ failedPaths: string[] }> {
    const current = this.captureViewSession();
    const map = this.map;
    const path = this.path;
    const alive = () => current() && this.map === map && isCurrent();
    if (!alive()) return { failedPaths: [] };
    let sources: MapSource[] = [];
    // One context per hydrate: each ancestor note is read once however many notes inherit from it.
    const ctx = createNoteReadContext(map ?? undefined);
    if (meta) {
      // The caller already read Map.md once (synchronize); the sources are not read again.
      if (path && !map?.aim) ({ sources } = meta);
    } else if (path && !map?.aim) {
      try {
        sources = await this.plugin.repo.readMapSources(path);
      } catch {
        /* Unreadable sources are simply not shown. */
      }
    }
    // A first read of each file can take about a second on a slow disk or iCloud vault, and the map stays blank until
    // every note is read, so notes are read a few at a time. Results keep the map's node order.
    if (!alive()) return { failedPaths: [] };
    const nodes = map?.nodes ?? [];
    const read = new Array<Note | undefined>(nodes.length);
    const order = readOrder(nodes);
    let next = 0;
    const worker = async () => {
      while (next < nodes.length && alive()) {
        const index = order[next++];
        if (only && !only.has(nodes[index].path)) {
          read[index] = this.notes.get(nodes[index].id);
          if (read[index]) continue;
        }
        try {
          read[index] = await this.plugin.repo.readNote(nodes[index].path, map ?? undefined, ctx);
        } catch {
          /* A missing note remains visible and removable on the map. */
        }
        if (alive()) onRead?.(index, read[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, nodes.length) }, worker));
    if (!alive()) return { failedPaths: [] };
    const loaded = new Map<string, Note>();
    nodes.forEach((node, index) => {
      const note = read[index];
      if (note) loaded.set(node.id, note);
    });
    this.session.useNotes(loaded);
    this.treeAlignment.takeAlignBaseline(map);
    this.mapSourcesControl?.loadForMap(sources);
    return { failedPaths: Array.from(ctx.failedPaths) };
  }
  newCard(card: PendingCard, mapId: string, mapPath: string, parkFolder: string): NewCard {
    return {
      title: card.title,
      model: card.model,
      map: { id: mapId },
      mapPath,
      modelSource: card.modelSource,
      initial: { ...card.initial, nodeId: card.node.id },
      parkFolder
    };
  }
  /**
   * Whether the note at `path` holds any text a person or the AI wrote (a summary other than the placeholder, a detail, references or
   * findings). A note that cannot be read counts as written: the one asking then leaves it alone.
   */
  async noteHoldsText(path: string): Promise<boolean> {
    try {
      const note = await this.plugin.repo.readNote(path);
      const summary = note.summary.trim();
      return !!(
        (summary && !isPlaceholder(summary)) ||
        note.detail.trim() ||
        note.detailLead?.trim() ||
        note.visualReferences.trim() ||
        note.newFindings.trim()
      );
    } catch {
      return true;
    }
  }
  /** After a step made card notes: the cards' notes are read from the files they were written to (their path is final now). */
  async readMadeNotes(cards: PendingCard[]): Promise<void> {
    // Read together (they are independent reads); each lands only if its card is still on the map.
    await Promise.all(
      cards.map(async card => {
        const node = this.map?.nodes.find(item => item.id === card.node.id);
        if (!node || !this.map) return;
        try {
          const note = await this.plugin.repo.readNote(node.path, this.map);
          if (this.map?.nodes.some(item => item.id === node.id)) this.notes.set(node.id, note);
        } catch {
          // The preview stays until the next read of the map.
        }
      })
    );
  }
  /** Returns the snapshots its history entry restores (taken after any conflict was resolved), or null when nothing ran. */
  async mapChange(change: (map: MapDocument) => void, rebuildDerivedData = true): Promise<void> {
    await this.mapChangeSnapshots(change, rebuildDerivedData);
  }
  /** Changes the map at `path` as it is stored now, without a step in the history: for an undo that also works while another map is open. */
  async changeStored(path: string, change: (map: MapDocument) => void, scope?: Repository): Promise<void> {
    const repo = scope ?? this.plugin.repo;
    const map = await repo.readMap(path);
    change(map);
    await repo.saveMap(path, map, { preserveViewport: true });
    if (movedPaths.same(path, this.path)) this.adoptSavedMap(map);
  }
  private late: { map: MapDocument; start: MapDocument; now: MapDocument; done: boolean } | null = null;
  /**
   * What a drop writes when its tab was closed before the notes were read: the places all drops so far gave, worked out while the cards
   * still stand on the screen, for whatever in the file still stands where they found it. A copy that is only to be read stays as it is.
   */
  laterPlaces(edit: (map: MapDocument) => void): () => Promise<void> {
    const { map, path } = this;
    if (!map) return async () => {};
    if (this.late?.map !== map) this.late = { map, start: clone(map), now: clone(map), done: false };
    const { late } = this;
    edit(late.now);
    return async () => {
      if (late.done) return;
      late.done = true;
      const { repo } = this.plugin;
      const maps = (await repo.readableMaps()).map(item => ({ path: item.file.path, map: item.map }));
      if (isFolderCopy(maps, path, card => !!this.app.vault.getAbstractFileByPath(card))) return;
      await repo.updateMap(path, stored => movePlaces(stored, late.start, late.now));
    };
  }
  /**
   * Moves cards because others grew: no undo step of its own, it goes with the step that made them grow. Going back (or forth)
   * moves only what still stands where this left it, so a card the user moved since stays. `instead`: earlier moves of this
   * kind that are put back first, because what they made room for is gone (a running card's progress and preview).
   */
  async followGrowth(
    change: (map: MapDocument) => void,
    grown: { ids: ReadonlySet<string>; waits: boolean },
    instead: readonly GrowthMove[] = [],
    quiet = false
  ): Promise<GrowthMove | null> {
    if (!this.map) return null;
    const mapPath = this.path;
    let start!: MapDocument, before!: MapDocument, after!: MapDocument;
    await this.beginMapTransaction()
      .editMap(mapPath, map => {
        start = clone(map);
        for (const move of [...instead].reverse()) movePlaces(map, move.after, move.before);
        before = clone(map);
        change(map);
        after = clone(map);
      })
      .commit({ deferRebuild: true });
    this.moveBatchPlaces(start, after);
    const go = async (from: MapDocument, to: MapDocument, scope?: Repository): Promise<void> => {
      const repo = scope ?? this.plugin.repo;
      const map = await repo.readMap(mapPath);
      const was = clone(map);
      movePlaces(map, from, to);
      this.moveBatchPlaces(was, map);
      await repo.saveMap(mapPath, map, { preserveViewport: true });
      if (movedPaths.same(mapPath, this.path)) this.adoptSavedMap(map);
    };
    for (const move of instead) this.history.unfollow(move.step);
    const step = {
      ids: new Set(grown.ids),
      waits: grown.waits,
      undo: (scope?: Repository) => go(after, before, scope),
      redo: (scope?: Repository) => go(before, after, scope)
    };
    if (!quiet) this.history.follow(step);
    this.updateHistoryButtons();
    this.host.render();
    return { before, after, step };
  }
  private moveBatchPlaces(from: MapDocument, to: MapDocument): void {
    const was = new Map(from.nodes.map(node => [node.id, node]));
    for (const places of this.batchPlaces)
      for (const node of to.nodes) {
        const [place, old] = [places.get(node.id), was.get(node.id)];
        if (place && old && place.x === old.x && place.y === old.y) places.set(node.id, { x: node.x, y: node.y });
      }
  }
  /** Compares Map.md on disk with the map in memory; when they differ the conflict window decides and history is cleared. */
  async resolveMapConflict(): Promise<boolean> {
    this.adoptedHeldMap = false;
    if (!this.map) return false;
    const disk = await this.plugin.repo.readMap(this.path);
    const structure = (map: MapDocument): string => JSON.stringify({ ...map, viewport: null });
    // While a reply's cards are only staged, the map on screen is ahead of Map.md by design: what is on disk is compared with
    // the map the batch began from (the flush merges another write in), not with the staged cards.
    const staged = this.session.staging?.base;
    if (structure(disk) === structure(staged ?? this.map)) return false;
    // A view whose re-read is held back by another view's reply batch (ChatWriteBatch) has not read the batch's own Map.md
    // writes yet: the difference is that owed read, not an outside edit. It takes the stored map now, as its synchronize
    // would at the end of the batch; a conflict window here would offer its stale map over the batch's cards.
    if (!staged && this.syncHold > 0 && this.syncPending) {
      this.adoptSavedMap(disk);
      this.history.clear();
      this.adoptedHeldMap = true;
      this.updateHistoryButtons();
      return false;
    }
    // The screen version offered is the map without the staged cards: they have no note file yet, and keeping the screen
    // would write them to Map.md without one. The batch then fails at its flush (its cards are not on the map).
    const local = staged ? { ...clone(staged), viewport: clone(this.map.viewport) } : clone(this.map);
    // A cross-map cut refuses to touch this map while its conflict window is still open.
    this.conflictOpen = true;
    try {
      this.session.adopt(
        await new Promise<MapDocument>(resolve => new MapConflictModal(this.app, local, disk, resolve).open())
      );
    } finally {
      this.conflictOpen = false;
    }
    this.history.clear();
    return true;
  }
  /** Runs `change` on Map.md through MapTransaction; `created` are notes that already exist and are parked by Undo. */
  async mapChangeSnapshots(
    change: (map: MapDocument, attachment: AttachmentPath) => void,
    rebuildDerivedData = true,
    created: string[] = [],
    attachment?: { name: string; data: ArrayBuffer },
    authorize?: () => boolean,
    cards: PendingCard[] = []
  ): Promise<{ before: MapDocument; after: MapDocument } | null> {
    if (!this.map) return null;
    // A long chat reply stages its card writes in memory (session.staging); the lot is written as one transaction at its end.
    const staged =
      !attachment &&
      !authorize &&
      this.session.stage(
        map =>
          change(map, () => {
            throw new Error("no attachment in a staged change");
          }),
        { created, cards },
        {
          tidy: map => this.host.crossMapPaste().sayLeft(this.carryBrackets(map, map)),
          restore: snapshot => {
            this.adoptSavedMap(snapshot);
            this.host.render(true);
          },
          changed: () => this.render()
        }
      );
    if (staged) return null;
    const tx = this.beginMapTransaction();
    const parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned");
    for (const path of created) tx.create(path, parkFolder, this.map.id);
    for (const card of cards) tx.createNote(card.node.id, this.newCard(card, this.map.id, this.path, parkFolder));
    // The file is stored (or an identical one reused) inside this step; a failed step trashes only a file it created.
    if (attachment) tx.createAttachment("image", { ...attachment, sourcePath: this.path });
    let before!: MapDocument, after!: MapDocument;
    let left: SummaryItem[] = [];
    const viewport = clone(this.map.viewport);
    const opened = this.map;
    const mapPath = this.path;
    try {
      const entry = await tx
        .editMap(mapPath, (map, _resolve, attachmentPath, made) => {
          // Map.md on disk may hold an older viewport: the edit starts from the one on screen, as the in-memory edit did.
          map.viewport = clone(viewport);
          before = clone(map);
          // The card the change adds carries the path its note was given at commit.
          for (const card of cards) card.node.path = made(card.node.id).path;
          change(map, attachmentPath);
          left = this.carryBrackets(map, before);
          after = clone(map);
        })
        .commit({ deferRebuild: true, authorize });
      if (authorize && (this.closed || !movedPaths.same(this.path, mapPath) || this.map?.id !== opened.id))
        return { before, after };
      this.history.push(entry);
      if (left.length) this.host.crossMapPaste().sayLeft(left);
      // Commit is asynchronous: the user may have panned meanwhile, so only a viewport the change itself set is applied.
      // A conflict window replaces this.map with another object (possibly the older file version): the viewport on screen wins then.
      if (this.map && (this.map !== opened || JSON.stringify(after.viewport) !== JSON.stringify(viewport)))
        this.map.viewport = clone(after.viewport);
    } catch (error) {
      for (const card of cards) this.notes.delete(card.node.id);
      this.host.render(true);
      throw error;
    }
    await this.readMadeNotes(cards);
    // The change is saved and in history; a failing rebuild is reported but leaves it there (Undo stays available).
    const ownership = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]));
    try {
      // Only the notes whose references the change alters are read: reading every card of the map made an add on a
      // large map wait on each of them.
      if (rebuildDerivedData && (ownership(before) !== ownership(after) || created.length > 0 || cards.length > 0))
        await this.plugin.rebuildDerivedData({
          roots: [],
          paths: [...new Set(changedNotePaths(before, after).concat(created))]
        });
    } catch (error) {
      this.host.render(true);
      throw error;
    }
    this.render();
    return { before, after };
  }
  /** Builds the transaction file-moving methods share: Map.md of the open map is checked for outside edits first and adopted after each apply. */
  beginMapTransaction(scope?: { roots: string[]; paths?: string[] }): Transaction {
    return beginTransaction({
      repo: this.plugin.repo,
      rebuildDerivedData: (scoped, touched) => this.plugin.rebuildDerivedData(scope ?? touched, scoped),
      refreshNotes: (paths, scoped) => this.plugin.rebuildDerivedData(paths, scoped),
      guardPath: path => this.session.assertWritable(path),
      onApplied: (mapPath, map) => {
        if (movedPaths.same(mapPath, this.path)) this.adoptSavedMap(map);
      },
      keptViewport: mapPath => (movedPaths.same(mapPath, this.path) ? this.keptViewport : null),
      checkConflict: async mapPath => {
        if (!movedPaths.same(mapPath, this.path)) return;
        if (await this.resolveMapConflict()) await this.persist();
      }
    });
  }
  /** Takes `saved` (the map as now stored) as the open map, in place: callers and tests hold references to the open map. */
  adoptSavedMap(saved: MapDocument): void {
    const next = clone(saved);
    if (!this.map) {
      this.session.adopt(next);
      return;
    }
    const viewport = this.map.viewport;
    const target = this.map as unknown as Record<string, unknown>;
    const held = { ...target };
    /** A card or an item that says what it said stays the same object: what is drawn on the map holds on to it. */
    const kept = (was: unknown[], now: unknown[]): unknown[] => {
      const known = new Map(was.map(item => [JSON.stringify(still(item)), item]));
      return now.map(item => {
        const key = JSON.stringify(still(item));
        const old = known.get(key);
        known.delete(key);
        return old && item && typeof item === "object" ? Object.assign(old, item) : item;
      });
    };
    // Every field is put back in the stored order: comparisons with the file are by JSON text, and a field that returns (an
    // undone removal) would otherwise land last, read as an outside edit and clear the undo steps.
    for (const key of Object.keys(target)) delete target[key];
    for (const [key, value] of Object.entries(next)) {
      const current = held[key];
      // Arrays keep their identity too (the node list is held by cards and tests).
      if (Array.isArray(current) && Array.isArray(value)) {
        current.splice(0, current.length, ...kept(current, value as unknown[]));
        target[key] = current;
      } else target[key] = value;
    }
    this.map.viewport = clone(viewport);
  }
  /** The change is already saved and in history; a failing reload must not look like the change failed. */
  async refreshAfterSavedChange(): Promise<void> {
    try {
      await this.hydrate();
      this.render();
    } catch {
      this.host.render(true);
      new Notice(t("ui.change_saved_refresh_failed"));
    }
  }
  /**
   * Changes properties of card notes as one undo step, and shows it: `write` writes the note it is given and nothing else, through the
   * repository it is handed. Undo puts the old files back, and refuses when one of them changed since. Of the map only the viewport is
   * kept as it is on the screen, unless `map` changes it in the same step; `undoable` says no when the writes turned out to change nothing.
   */
  async editNotes(
    notes: ReadonlyArray<Pick<MapNode, "path">>,
    write: (path: string, repo: Repository) => Promise<unknown>,
    options: { label: string; map?: (map: MapDocument) => void; undoable?: () => boolean }
  ): Promise<TransactionEntry> {
    const viewport = clone(this.map!.viewport);
    const transaction = this.beginMapTransaction();
    for (const { path } of notes)
      transaction.rewriteNote(path, async (target, _attachment, repo) => void (await write(target, repo)));
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
        options.map?.(map);
      })
      .commit({ deferRebuild: true, label: options.label });
    if (options.undoable?.() !== false) this.history.push(entry);
    await this.refreshAfterSavedChange();
    return entry;
  }
  async noteChange(
    node: MapNode,
    patch: NotePatch,
    /** Where the undo entry goes (default: the history); the picture placement folds its two entries before they reach it. */
    sink: (entry: Action) => void = entry => this.history.push(entry),
    /** Chat writes: the AI-card refusal (true, content) or only the AI lock ("lock", a rename) is checked on the bytes at the write, not on this view's cached note. */
    rejectAiCard: boolean | "lock" = false,
    /** Told what an AI's text kept of the user's sentences. */
    kept?: (kept: KeptOfUser) => void,
    /** What the typed field showed when it opened: words written into the note meanwhile are not covered. */
    seen?: SeenText,
    /** A write behind the screen: the note its patch was made from. Words typed there since are never covered. */
    read?: Note
  ): Promise<"written" | "discarded"> {
    this.session.assertWritable(node.path);
    const current = await this.plugin.repo.readNote(node.path, this.map ?? undefined),
      before: NotePatch = {};
    if (seen) patch = keepNoteWords(current, patch, seen);
    for (const key of Object.keys(patch) as (keyof Note)[]) (before as Record<string, unknown>)[key] = current[key];
    before.tagNames = current.tagNames;
    // A summary can rewrite the preview, so its undo restores the preview text and its bookkeeping too.
    const followsSummary =
      patch.summary !== undefined && patch.preview === undefined && patch.previewSection === undefined;
    if (patch.summary !== undefined) {
      before.summaryTextHash = current.summaryTextHash ?? "";
      before.summaryAiHash = current.summaryAiHash ?? "";
    }
    if (followsSummary) Object.assign(before, previewBack(current));
    if (Object.keys(patch).every(key => current[key as keyof Note] === (patch as Partial<Note>)[key as keyof Note]))
      return "written";
    // A write the guarded commit discarded changed nothing: no undo step, no task stop, no cache update.
    const write = (expectedContent?: string): Promise<"written" | "discarded"> =>
      this.plugin.repo.updateNoteGuarded(node.path, patch, {
        ...(rejectAiCard === "lock" ? { rejectAiLock: true } : { rejectAiCard }),
        ...(kept ? { kept } : {}),
        ...(expectedContent === undefined ? {} : { expectedContent })
      });
    if ((read ? await this.writeOver(node.path, read, write) : await write()) === "discarded") return "discarded";
    const after = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
    const marks = followingMarks(patch, current, after);
    // An AI's text says who wrote the Detail, and an old conclusion of the user's may have gone into it.
    if (patch.aiDetail && (patch.detail !== undefined || after.detail !== current.detail)) {
      before.detail = current.detail;
      before.detailAiHash = current.detailAiHash ?? "";
    }
    // Undo and redo put text back only over the text this step left: words typed in the note since stay, and the step refuses.
    const typed = NOTE_TEXT_FIELDS.filter(key => key in patch || key in before);
    const unchangedSince = async (repo: Repository, from: Note | NotePatch): Promise<Note> => {
      const latest = await repo.readNote(node.path, this.map ?? undefined);
      if (typed.some(key => (latest[key] ?? "") !== ((from as Partial<Note>)[key] ?? "")))
        throw new Error(t("error.map_transaction_stale"));
      return latest;
    };
    // What was asked is another question now, so its answer is of no use; with new words on the card it still may be.
    const asks = ["prompt", "rules", "model", "reasoning", "researchMode", "sourcePaths", "referencePaths"].some(
      key => key in patch
    );
    if (asks || ["title", "summary", "detail"].some(key => key in patch)) {
      const runs = this.plugin.topicRuns;
      // The research of this card ends here with nothing written: told in 「N 件要看」, or the user waits for a result that never comes.
      if ((asks ? runs.stopTask(node.path) : runs.textChanged(node.path)) === "research" && this.map)
        justDoneOf(this.plugin).skipped(this.map.id, node.id, "changed");
    }
    const file = patch.title === undefined ? undefined : await this.followName(node, current.title, after.title);
    sink({
      undo: async (scope?: Repository) => {
        const latest = await unchangedSince(scope ?? this.plugin.repo, after);
        await file?.undo(scope);
        // A mark somebody changed since stays, as a later edit of the preview does.
        const restore = { ...before, ...marksBack(marks, current, after, latest) };
        await (scope ?? this.plugin.repo).updateNote(
          node.path,
          followsSummary ? keepLaterPreview(restore, after, latest) : restore
        );
      },
      redo: async (scope?: Repository) => {
        await unchangedSince(scope ?? this.plugin.repo, before);
        await (scope ?? this.plugin.repo).updateNote(
          node.path,
          { ...patch, tagNames: after.tagNames },
          { byAi: !!rejectAiCard }
        );
        await file?.redo(scope);
      },
      onBookSave: "keep"
    });
    this.notes.set(node.id, after);
    this.render();
    return "written";
  }
  /** Writes only over the file just compared with `read`; a file changed at that very moment is looked at again. */
  private async writeOver(
    path: string,
    read: Note,
    write: (expectedContent: string) => Promise<"written" | "discarded">
  ): Promise<"written" | "discarded"> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { note, content } = await this.plugin.repo.readNoteSnapshot(path, this.map ?? undefined);
      if ((["title", "summary", "detail", "preview"] as const).some(key => note[key] !== read[key])) break;
      if ((await write(content)) === "written") return "written";
    }
    return "discarded";
  }
  /** The file of a renamed card gets the new name too; when it cannot, the card has its name all the same and only the log says so. */
  private async followName(node: MapNode, was: string, title: string): Promise<Action | undefined> {
    const { plugin, path: mapPath } = this;
    const { topicRuns } = plugin;
    if (!mapPath || !this.map?.nodes.includes(node)) return undefined;
    return followName(
      {
        repo: plugin.repo,
        mapPath,
        adopt: saved => {
          if (movedPaths.same(mapPath, this.path)) this.adoptSavedMap(saved);
        },
        busy: path =>
          topicRuns.isRunning(path) ||
          !!topicRuns.taskController(path) ||
          !!plugin.getBookPipelineProgress(mapPath)?.active
      },
      node,
      was,
      title
    ).catch((error: unknown) => {
      plugin.logs.appendLog("warn", `note_name_follow_failed ${error instanceof Error ? error.message : "error"}`);
      return undefined;
    });
  }
  /** Set by resolveMapConflict when a held view took the stored map and dropped its history (not an outside edit). */
  adoptedHeldMap = false;
}

/** The title and summary a field showed when the user began typing in it (blank for a placeholder). */
export type SeenText = Partial<Pick<Note, "title" | "summary">>;

/**
 * A summary written into the note since the field opened stays beside the typed one; a title can hold one name only, so
 * the one it takes the place of is said (undo brings it back).
 */
export function keepNoteWords(current: Note, patch: NotePatch, seen: SeenText): NotePatch {
  const stored = isPlaceholder(current.summary) ? "" : current.summary.trim();
  const { summary, title } = patch;
  if (title !== undefined && seen.title !== undefined && current.title !== seen.title && current.title !== title)
    new Notice(t("ui.note_title_changed_0_1", current.title, title));
  if (summary === undefined || seen.summary === undefined) return patch;
  if (!stored || stored === seen.summary.trim() || summary.includes(stored)) return patch;
  new Notice(t("ui.note_summary_kept_both"));
  return { ...patch, summary: summary ? `${stored}\n${summary}` : stored };
}
