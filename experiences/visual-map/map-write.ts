import { cardOutputLanguage } from "../../core/content-language";
import { pruneSummaries } from "./canvas-items";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import { LivingRunControl } from "./living-run";
import { RunAvailability } from "./run-availability";
import { begin as beginTransaction, type AttachmentPath, type NewCard, type Transaction } from "./map-transaction";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { Notice, type App } from "obsidian";
import { inspectLivingValidity, validateLivingStructure } from "./living-node-runtime";
import { type LivingDependencyGraph } from "./living-node-map";
import { type MapSource } from "./map-sources";
import { MapSourcesControl } from "./map-sources-control";
import { createNoteReadContext } from "../../core/note-read-context";
import { type Action, MapSession } from "./session/map-session";
import { type PendingCard } from "./session/staged-edit";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import { History } from "../../map-history";
import { type Note, type NotePatch, type Repository } from "../../repository";
import { isAiCard } from "./prompt-run";
import { MapConflictModal } from "./modals";

/** What writing and reading the open map needs from the map view. */
export interface MapWriteHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  treeAlignment(): TreeAlignment;
  mapSourcesControl(): MapSourcesControl;
  cardContext(): CardTaskContext;
  livingRun(): LivingRunControl;
  runAvailability(): RunAvailability;
  app(): App;
  closed(): boolean;
  branchFocus(): { viewport: MapDocument["viewport"] } | null;
  syncHold(): number;
  syncPending(): boolean;
  render(): void;
  updateHistoryButtons(): void;
  captureViewSession(): () => boolean;
}

/** The open map's writes and reads: one change as one undo step, the conflict check against Map.md, reading the notes, and note edits. */
export class MapWrite {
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
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get livingRun(): LivingRunControl {
    return this.host.livingRun();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get app(): App {
    return this.host.app();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get branchFocus(): { viewport: MapDocument["viewport"] } | null {
    return this.host.branchFocus();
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
  /** After any map edit: brackets whose members were moved to another parent or removed are cleaned in the same transaction (decision #2). */
  private pruneSummariesIn(map: MapDocument): void {
    if (!map.canvasItems?.some(item => item.kind === "summary")) return;
    map.canvasItems = pruneSummaries(map.canvasItems, map.nodes);
    if (!map.canvasItems.length) delete map.canvasItems;
  }
  async persist(): Promise<void> {
    if (!this.map || !this.path) return;
    // One branch shown alone is view-only: Map.md keeps the camera from before the focus.
    const map = this.branchFocus ? { ...this.map, viewport: { ...this.branchFocus.viewport } } : this.map;
    await this.plugin.repo.saveMap(this.path, map);
  }
  async hydrate(
    isCurrent: () => boolean = () => true,
    onRead?: (index: number, note: Note | undefined) => void,
    meta?: { sources: MapSource[] }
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
    let next = 0;
    const worker = async () => {
      while (next < nodes.length && alive()) {
        const index = next++;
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
    this.livingRun.livingValidity.clear();
    this.livingRun.livingGraph = undefined;
    if (map && path && [...loaded.values()].some(isAiCard) && !this.runAvailability.promptRunning()) {
      try {
        let graph: LivingDependencyGraph | undefined;
        const validity = await inspectLivingValidity({
          app: this.app,
          repo: this.plugin.repo,
          calls: this.plugin.aiCalls,
          mapPath: path,
          viewSession: "validity",
          signal: new AbortController().signal,
          current: alive,
          noteReads: ctx,
          language: (live, note) => cardOutputLanguage(live, this.plugin.settings.language, note.title),
          mapSources: signal => this.cardContext.readLivingMapSourceReport(signal),
          onDependencies: dependencies => (graph = dependencies)
        });
        if (alive()) {
          this.livingRun.livingValidity = validity;
          this.livingRun.livingGraph = graph;
        }
      } catch {
        // Unknown validity never pretends to be a fresh result.
      }
    }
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
          tidy: map => this.pruneSummariesIn(map),
          restore: snapshot => {
            this.adoptSavedMap(snapshot);
            this.render();
          },
          structureChanged: () => (this.livingRun.livingGraph = undefined),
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
          this.pruneSummariesIn(map);
          after = clone(map);
        })
        .commit({ deferRebuild: true, authorize });
      if (authorize && (this.closed || this.path !== mapPath || this.map?.id !== opened.id)) return { before, after };
      this.history.push(entry);
      // Commit is asynchronous: the user may have panned meanwhile, so only a viewport the change itself set is applied.
      // A conflict window replaces this.map with another object (possibly the older file version): the viewport on screen wins then.
      if (this.map && (this.map !== opened || JSON.stringify(after.viewport) !== JSON.stringify(viewport)))
        this.map.viewport = clone(after.viewport);
    } catch (error) {
      for (const card of cards) this.notes.delete(card.node.id);
      this.render();
      throw error;
    }
    await this.readMadeNotes(cards);
    // The change is saved and in history; a failing rebuild is reported but leaves it there (Undo stays available).
    const ownership = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]));
    // The dependency graph comes from the cards, paths and parents (not their order or place); after a change to those it is
    // stale and highlights nothing until the next hydrate brings it back.
    const planned = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]).sort());
    if (planned(before) !== planned(after)) this.livingRun.livingGraph = undefined;
    try {
      // Only this map's notes can change: its folder plus every card path before and after (a card kept elsewhere, a
      // card taken off). Rebuilding the whole vault made each add or move wait on every note (500+ ms on a large vault).
      if (rebuildDerivedData && (ownership(before) !== ownership(after) || created.length > 0 || cards.length > 0))
        await this.plugin.rebuildDerivedData({
          roots: [this.plugin.repo.topicRoot(mapPath)],
          paths: [...new Set([...before.nodes, ...after.nodes].map(node => node.path).concat(created))]
        });
    } catch (error) {
      this.render();
      throw error;
    }
    this.render();
    return { before, after };
  }
  /** Builds the transaction file-moving methods share: Map.md of the open map is checked for outside edits first and adopted after each apply. */
  beginMapTransaction(scope?: { roots: string[]; paths?: string[] }): Transaction {
    return beginTransaction({
      repo: this.plugin.repo,
      rebuildDerivedData: scoped => this.plugin.rebuildDerivedData(scope, scoped),
      refreshNotes: (paths, scoped) => this.plugin.rebuildDerivedData(paths, scoped),
      guardPath: path => this.session.assertWritable(path),
      validateStructure: (before, after) => validateLivingStructure(this.app, this.plugin.repo, before, after),
      onApplied: (mapPath, map) => {
        if (mapPath === this.path) this.adoptSavedMap(map);
      },
      checkConflict: async mapPath => {
        if (mapPath !== this.path) return;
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
    for (const key of Object.keys(target)) if (!(key in next)) delete target[key];
    for (const [key, value] of Object.entries(next)) {
      const current = target[key];
      // Arrays keep their identity too (the node list is held by cards and tests).
      if (Array.isArray(current) && Array.isArray(value)) current.splice(0, current.length, ...(value as unknown[]));
      else target[key] = value;
    }
    this.map.viewport = clone(viewport);
  }
  /** The change is already saved and in history; a failing reload must not look like the change failed. */
  async refreshAfterSavedChange(): Promise<void> {
    try {
      await this.hydrate();
      this.render();
    } catch {
      this.render();
      new Notice(t("ui.change_saved_refresh_failed"));
    }
  }
  async noteChange(
    node: MapNode,
    patch: NotePatch,
    /** Where the undo entry goes (default: the history); the picture placement folds its two entries before they reach it. */
    sink: (entry: Action) => void = entry => this.history.push(entry),
    /** Chat writes: the AI-card refusal (true, content) or only the AI lock ("lock", a rename) is checked on the bytes at the write, not on this view's cached note. */
    rejectAiCard: boolean | "lock" = false
  ): Promise<"written" | "discarded"> {
    this.session.assertWritable(node.path);
    const current = await this.plugin.repo.readNote(node.path, this.map ?? undefined),
      before: NotePatch = {};
    for (const key of Object.keys(patch) as (keyof Note)[]) (before as Record<string, unknown>)[key] = current[key];
    // A summary can rewrite the preview, so its undo restores the preview text and its bookkeeping too. The text is the
    // merged preview (callout plus any unmerged legacy User Notes), since the write folds that section into the callout.
    const followsSummary =
      patch.summary !== undefined && patch.preview === undefined && patch.previewSection === undefined;
    if (followsSummary) {
      before.previewSection = current.preview;
      before.previewInitialized = current.previewInitialized;
      before.previewAutoHash = current.previewAutoHash;
    }
    if (Object.keys(patch).every(key => current[key as keyof Note] === patch[key as keyof Note])) return "written";
    // A write the guarded commit discarded changed nothing: no undo step, no task stop, no cache update.
    if (
      (await this.plugin.repo.updateNoteGuarded(
        node.path,
        patch,
        rejectAiCard === "lock" ? { rejectAiLock: true } : { rejectAiCard }
      )) === "discarded"
    )
      return "discarded";
    const written = followsSummary ? await this.plugin.repo.readNote(node.path, this.map ?? undefined) : null;
    if (patch.referencePaths !== undefined) {
      this.plugin.topicRuns.dropPending(node.path);
      this.plugin.pendingResearchOptions.delete(node.path);
      await this.plugin.topicRuns.flushPending();
    }
    if (
      [
        "title",
        "summary",
        "prompt",
        "rules",
        "detail",
        "model",
        "reasoning",
        "researchMode",
        "sourcePaths",
        "referencePaths"
      ].some(key => key in patch)
    )
      this.plugin.topicRuns.stopTask(node.path);
    sink({
      undo: async (scope?: Repository) => {
        let restore = before;
        if (written) {
          // The preview is put back only while it is still exactly what this change wrote; a later edit of it stays.
          const latest = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
          if (latest.preview !== written.preview || latest.previewAutoHash !== written.previewAutoHash) {
            restore = { ...before };
            delete restore.previewSection;
            delete restore.previewInitialized;
            delete restore.previewAutoHash;
          }
        }
        await (scope ?? this.plugin.repo).updateNote(node.path, restore);
      },
      redo: (scope?: Repository) => (scope ?? this.plugin.repo).updateNote(node.path, patch)
    });
    this.notes.set(node.id, await this.plugin.repo.readNote(node.path, this.map ?? undefined));
    this.render();
    return "written";
  }
  /** Set by resolveMapConflict when a held view took the stored map and dropped its history (not an outside edit). */
  adoptedHeldMap = false;
}
