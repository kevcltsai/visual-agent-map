import { removeLinksTo, removeSummaryMembers } from "./canvas-items";
import { type MapLayout } from "./map-layout";
import { type MapWrite } from "./map-write";
import { type RunAvailability } from "./run-availability";
import {
  begin as beginTransaction,
  isTransactionError,
  type Transaction,
  type TransactionEntry
} from "./map-transaction";
import { type TopicSelection } from "./topic-selection";
import type VisualAgentMapPlugin from "../../main";
import { t, type TranslationKey } from "../../i18n";
import { type App, Notice, TFile } from "obsidian";
import { livingCoordinator, validateLivingStructure, livingCrossCut } from "./living-node-runtime";
import { type Action, type MapSession } from "./session/map-session";
import {
  clone,
  descendants,
  inheritModel,
  type MapDocument,
  type MapNode,
  removeRelationsForTopics,
  relationAllowed,
  setTopicRelations,
  type TopicRelation,
  type TopicRelationKind
} from "../../map-model";
import { History } from "../../map-history";
import { arrangeNewTree, layoutOf } from "../../map-layout";
import { type Note, type TopicInfo } from "../../repository";
import { type ClipboardPayload } from "./clipboard";
import { canPasteCut, planPaste, resolveCrossSource } from "./clipboard-paste";
import { sessionFor, type ClipRecord } from "./clipboard-session";
import { cutSourceProblem, ledgerFor, sameApartFromStamps } from "./cross-map-history";
/** What a cross-map cut adds to writeNewBranches: its own transaction, the source map's part of it, and the success step. */
interface CrossCut {
  /** Reads what must be put back byte for byte if the commit fails; runs before `begin`. */
  snapshot: () => Promise<void>;
  /** After a failed commit that rolled back cleanly: puts back the exact text of what the rollback only restored in value. */
  restore: () => Promise<void>;
  begin: () => Transaction;
  join: (tx: Transaction) => void;
  finish: (entry: TransactionEntry) => Promise<void>;
}

/** What another open map view offers to a change that crosses two maps. */
export interface CrossMapPeer {
  readonly path: string;
  readonly mapWrite: MapWrite;
  readonly mapCamera: { flushPendingViewport(): Promise<void> };
  paintCutMarks(): void;
}

/** What copying, moving and pasting topics between maps needs from the map view. */
export interface CrossMapPasteHost {
  session(): MapSession;
  plugin: VisualAgentMapPlugin;
  app(): App;
  selection(): TopicSelection;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  clipboardReadOnly(): boolean;
  render(): void;
  focusNode(node: MapNode, persist?: boolean): void;
  moveBranches(roots: MapNode[], target: MapNode | null): Promise<unknown>;
  paintCutMarks(): void;
  /** This view, to tell it apart from the other open views of the plugin. */
  self(): CrossMapPeer;
  otherViews(): CrossMapPeer[];
}

/** Writes topics into this map from a paste or copy, or from another map or topic, each as one undo step. */
export class CrossMapPaste {
  constructor(private readonly host: CrossMapPasteHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin;
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  /** Drops the links of every free text block to the removed cards, in the same map edit (decision #2); no `canvasItems` appears out of nothing. */
  dropTextLinks(map: MapDocument, ids: Iterable<string>): void {
    if (!map.canvasItems?.length) return;
    const gone = new Set(ids);
    // Summary brackets lose these members (and go when empty or when their parent is removed) in the same edit, so one undo restores both.
    map.canvasItems = removeSummaryMembers(removeLinksTo(map.canvasItems, gone), gone);
    if (!map.canvasItems.length) delete map.canvasItems;
  }
  noticeLivingRemoval(consumers: readonly string[]): void {
    if (!consumers.length) return;
    const names = consumers
      .slice(0, 5)
      .map(id => this.notes.get(id)?.title ?? id)
      .join(", ");
    const remaining = consumers.length > 5 ? ` (+${consumers.length - 5})` : "";
    new Notice(t("ui.living_node_removed_source_0", names + remaining));
  }
  /**
   * Duplicates the branches under `roots` below `target` (null = as new top-level trees), as one transaction. Copy to…
   * gives each copy the "copy" suffix; a paste keeps the title (`keepTitle`) and may add relations between copied
   * topics, given by the original ids. Returns the new top topics.
   */
  async copyBranches(
    roots: MapNode[],
    target: MapNode | null,
    options: {
      keepTitle?: boolean;
      relations?: readonly { kind: TopicRelationKind; from: string; to: string; description?: string }[];
    }
  ): Promise<MapNode[]> {
    if (!this.map) return [];
    const before = clone(this.map);
    if (
      !this.runAvailability.mergeUnlocked([
        ...(target ? [target.id] : []),
        ...roots.flatMap(root => [root.id, ...descendants(before.nodes, root.id)])
      ])
    )
      return [];
    const repo = this.plugin.repo,
      replacement = new Map<string, string>();
    return this.writeNewBranches(before, target, async (copies, pairs, relations) => {
      for (const root of roots) {
        const branch: MapNode[] = [];
        const append = (node: MapNode): void => {
          branch.push(node);
          for (const child of before.nodes.filter(item => item.parentId === node.id)) append(child);
        };
        append(root);
        for (const original of branch) {
          const copy = await repo.duplicateNote(
            original.path,
            before,
            this.path,
            options.keepTitle ? { keepTitle: true } : {}
          );
          replacement.set(original.id, copy.id);
          copy.parentId =
            original.id === root.id
              ? (target?.id ?? null)
              : (replacement.get(original.parentId!) ?? target?.id ?? null);
          copy.x = (target ? target.x + 340 : 80) + (original.x - root.x);
          copy.y = (target ? target.y : 80) + roots.indexOf(root) * 220 + (original.y - root.y);
          copies.push(copy);
          pairs.push({ from: original.path, to: copy.path });
        }
      }
      for (const link of options.relations ?? []) {
        const from = replacement.get(link.from),
          to = replacement.get(link.to);
        if (from && to)
          relations.push({
            kind: link.kind,
            from,
            to,
            ...(link.description !== undefined ? { description: link.description } : {})
          });
      }
    });
  }
  /**
   * Writes new notes (made by `create`, which pushes each one into `copies` as soon as it exists) together with the
   * Map.md edit as one transaction and one history step. A failure parks the notes in Unassigned (never deletes them).
   */
  async writeNewBranches(
    before: MapDocument,
    target: MapNode | null,
    create: (
      copies: MapNode[],
      pairs: Array<{ from: string; to: string }>,
      relations: TopicRelation[]
    ) => Promise<void>,
    cross?: CrossCut,
    /** Places new top-level trees itself (an analysis tree grows down from its root); the default arranges them by the map's layout. */
    placeTree?: (nodes: MapNode[], copies: MapNode[], map: MapDocument) => MapNode[]
  ): Promise<MapNode[]> {
    const viewport = clone(before.viewport);
    const copies: MapNode[] = [],
      pairs: Array<{ from: string; to: string }> = [],
      newRelations: TopicRelation[] = [],
      repo = this.plugin.repo,
      parkFolder = repo.topicFolder(this.path, "Unassigned");
    let entry: TransactionEntry;
    try {
      await cross?.snapshot();
      await create(copies, pairs, newRelations);
      // Only the new copies are written, before the transaction; a failure parks them like any other.
      if (pairs.length) await repo.rewriteCopiedNoteLinks(pairs);
      // The rebuild after the paste covers the new copies and the target parent (its child list) only: no other note of
      // the map or the vault is rewritten (B27; storage-data: a note without a reason to change stays byte-identical).
      const tx = cross
        ? cross.begin()
        : this.mapWrite.beginMapTransaction({
            roots: [],
            paths: [...copies.map(copy => copy.path), ...(target ? [target.path] : [])]
          });
      for (const copy of copies) tx.create(copy.path, parkFolder, before.id);
      cross?.join(tx);
      entry = await tx
        .editMap(this.path, map => {
          map.viewport = clone(viewport);
          const found = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !found) throw new Error(t("ui.outline_import_selected_missing"));
          map.nodes.push(...copies);
          if (found) {
            found.collapsed = false;
            this.mapLayout.arrangeBranch(map, found.id, new Set(copies.map(copy => copy.id)), undefined);
          } else if (placeTree) map.nodes = placeTree(map.nodes, copies, map);
          else
            for (const top of copies.filter(copy => copy.parentId === null))
              map.nodes = arrangeNewTree(
                map.nodes,
                top.id,
                new Set([top.id, ...descendants(copies, top.id)]),
                this.mapLayout.cardHeightOf,
                layoutOf(map)
              );
          for (const link of newRelations) {
            if (!relationAllowed(map.topicRelations ?? [], link)) continue;
            setTopicRelations(map, [...(map.topicRelations ?? []), link]);
          }
        })
        .commit();
    } catch (error) {
      this.host.render();
      // A rollback that did not fail is complete in value; the source notes also get their exact bytes back. A failure
      // here loses nothing (the values are already back), so it is not reported as a failed rollback.
      if (cross && !isTransactionError(error, "rollback-failed")) await cross.restore().catch(() => {});
      // The copies are created outside the transaction: park them (never delete them) and rebuild.
      let parkFailure: { error: unknown } | undefined;
      try {
        const parkedPaths: string[] = [];
        for (const copy of copies) {
          if (!this.app.vault.getAbstractFileByPath(copy.path)) continue;
          const parked = await repo.moveUnique(copy.path, parkFolder);
          parkedPaths.push(parked);
          await repo.setLifecycle(parked, before.id, "", "unassigned");
        }
        // Only the parked copies are rebuilt: a failed write must not rewrite any other note.
        if (parkedPaths.length) await this.plugin.rebuildDerivedData({ roots: [], paths: parkedPaths });
      } catch (parkError) {
        parkFailure = { error: parkError };
      }
      if (parkFailure || isTransactionError(error, "rollback-failed")) {
        const earlier: unknown[] = isTransactionError(error, "rollback-failed")
          ? ((error as Partial<AggregateError>).errors ?? [error])
          : [error];
        throw Object.assign(
          new AggregateError(
            parkFailure ? [...earlier, parkFailure.error] : earlier,
            t("error.batch_copy_rollback_failed")
          ),
          { kind: "rollback-failed" as const }
        );
      }
      throw error;
    }
    if (cross) await cross.finish(entry);
    else this.history.push(this.copyEntry(entry));
    this.selection.afterPaste();
    await this.mapWrite.refreshAfterSavedChange();
    return copies.filter(copy => copy.parentId === (target?.id ?? null));
  }
  /**
   * Pastes under the selected topic (or as new top-level trees). When the clipboard string is exactly what this plugin
   * wrote and its source is still this map, the source notes are duplicated (D2); otherwise only the payload's
   * whitelisted fields make new notes.
   */
  async pasteBranches(payload: ClipboardPayload, raw: string): Promise<void> {
    const map = this.map;
    if (!map || this.host.clipboardReadOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    const target = map.nodes.find(node => node.id === this.selection.state.selected) ?? null;
    const record = sessionFor(this.plugin).match(raw);
    let tops: MapNode[] = [];
    const source = record && record.sourceMapPath === this.path && record.sourceMapId === map.id ? record : null;
    const nodeIds = source?.nodeIds ?? [];
    const ids = new Set(nodeIds);
    const byId = new Map(map.nodes.map(node => [node.id, node] as const));
    // The source must still be the same tree: every copied topic exists and keeps the parent the payload recorded.
    const intact =
      source !== null &&
      nodeIds.length === payload.nodes.length &&
      payload.nodes.every((clip, index) => {
        const node = byId.get(nodeIds[index]);
        if (!node) return false;
        if (clip.parent === null) return !node.parentId || !ids.has(node.parentId);
        return node.parentId === nodeIds[payload.nodes.findIndex(item => item.id === clip.parent)];
      });
    if (record?.mode === "cut" && source && !intact) {
      // The source changed after the cut: it is not moved, and the mark goes away; the payload is pasted as a copy.
      sessionFor(this.plugin).cancelCut();
      this.refreshCutMarks();
    }
    // A Living Node cut transfers the original files and IDs. Ordinary unrelated cuts keep the existing D8 behavior.
    if (record?.mode === "cut" && !source && record.sourceMapPath !== this.path) {
      const accepted = await this.acceptCrossCut(payload, record);
      if (!accepted) return;
      const sourceMap = await this.plugin.repo.readMap(record.sourceMapPath);
      const living = await livingCrossCut(
        this.app,
        this.plugin.repo,
        sourceMap,
        map,
        new Set(record.nodeIds),
        target?.id
      );
      if (living.preserveIdentity) {
        tops = await this.moveLivingAcrossMaps(accepted, target, payload, record);
        if (tops.length) this.noticeLivingRemoval(living.affected);
      } else {
        tops = await this.copyFromOtherMap(
          accepted,
          target,
          payload,
          record.nodeIds,
          this.crossCutOf(payload, record, accepted.branch, undefined, target?.id)
        );
      }
      const landed = this.map?.nodes.find(node => node.id === tops[0]?.id);
      if (landed) {
        this.selection.setSelected(landed.id);
        this.host.render();
        this.host.focusNode(landed, false);
      }
      return;
    }
    // A copy made in another map: its notes are duplicated into this one, the source map is only read (D2, D3).
    const cross =
      record?.mode === "copy" && !source && record.sourceMapPath !== this.path
        ? await this.crossSourceOf(payload, record)
        : null;
    if (cross && record) {
      tops = await this.copyFromOtherMap(cross, target, payload, record.nodeIds);
    } else if (source && intact) {
      const roots = payload.nodes
        .map((clip, index) => (clip.parent === null ? byId.get(nodeIds[index]) : undefined))
        .filter((node): node is MapNode => !!node);
      if (record?.mode === "cut") {
        const check = canPasteCut(
          map.nodes,
          roots.map(root => root.id),
          target?.id ?? null
        );
        if (!check.ok) {
          new Notice(t(check.reason === "into-own-branch" ? "ui.clipboard_cut_into_own" : "ui.clipboard_cut_missing"));
          // A refused paste is a failed cut check: the pending cut and its dashed marks go with the refusal (FLOWS).
          sessionFor(this.plugin).cancelCut();
          this.refreshCutMarks();
          return;
        }
        await this.host.moveBranches(roots, target);
        sessionFor(this.plugin).cancelCut();
        this.refreshCutMarks();
        const moved = this.map?.nodes.find(node => node.id === roots[0].id);
        if (moved) {
          this.selection.setSelected(moved.id);
          this.host.render();
          this.host.focusNode(moved, false);
        }
        return;
      }
      const original = (clipId: string): string => nodeIds[payload.nodes.findIndex(item => item.id === clipId)];
      tops = await this.copyBranches(roots, target, {
        keepTitle: true,
        relations: payload.relations.map(link => ({
          kind: link.kind,
          from: original(link.from),
          to: original(link.to),
          ...(link.description !== undefined ? { description: link.description } : {})
        }))
      });
    } else {
      const plan = planPaste(payload);
      if (!plan.ok) {
        new Notice(t("ui.clipboard_paste_invalid"));
        return;
      }
      const repo = this.plugin.repo,
        settings = this.plugin.settings,
        before = clone(map),
        model = target
          ? inheritModel((await repo.readNote(target.path, map)).model, settings.cliModel)
          : settings.cliModel;
      tops = await this.writeNewBranches(before, target, async (copies, _pairs, relations) => {
        for (const item of plan.items) {
          const node = await repo.createNote(
            item.title,
            model,
            before,
            this.path,
            target || item.parent !== null ? "inherited" : "workspace",
            {
              topicKind: item.kind,
              detail: item.body,
              ...(item.kind === "hypothesis"
                ? {
                    ...(item.leaning ? { hypothesisLeaning: item.leaning } : {}),
                    ...(item.strength ? { hypothesisStrength: item.strength } : {})
                  }
                : {})
            }
          );
          node.parentId = item.parent === null ? (target?.id ?? null) : copies[item.parent].id;
          copies.push(node);
        }
        for (const link of plan.relations)
          relations.push({
            kind: link.kind,
            from: copies[link.from].id,
            to: copies[link.to].id,
            ...(link.description !== undefined ? { description: link.description } : {})
          });
      });
    }
    const placed = this.map?.nodes.find(node => node.id === tops[0]?.id);
    if (placed) {
      this.selection.setSelected(placed.id);
      this.host.render();
      this.host.focusNode(placed, false);
    }
  }
  /** The recorded source of a copy made in another map, when that map still holds exactly those topics and notes; else null. */
  private async crossSourceOf(
    payload: ClipboardPayload,
    record: { sourceMapPath: string; sourceMapId: string; nodeIds: readonly string[]; notePaths: readonly string[] }
  ): Promise<{ branch: MapNode[]; roots: MapNode[] } | null> {
    try {
      const sourceMap = await this.plugin.repo.readMap(record.sourceMapPath);
      const found = resolveCrossSource(payload, record, sourceMap);
      if (!found || found.branch.some(node => !this.app.vault.getAbstractFileByPath(node.path))) return null;
      return found;
    } catch {
      return null;
    }
  }
  /**
   * Duplicates topics of another map under `target` (null = new top-level trees) as one transaction of this map. The
   * source notes are only read; links in the copies are rewritten from the source note's place by writeNewBranches.
   */
  private async copyFromOtherMap(
    source: { branch: MapNode[]; roots: MapNode[] },
    target: MapNode | null,
    payload: ClipboardPayload,
    nodeIds: readonly string[],
    cross?: CrossCut
  ): Promise<MapNode[]> {
    if (!this.map) return [];
    const before = clone(this.map);
    if (!this.runAvailability.mergeUnlocked(target ? [target.id] : [])) return [];
    const repo = this.plugin.repo,
      replacement = new Map<string, string>(),
      rootOf = new Map<string, MapNode>();
    return this.writeNewBranches(
      before,
      target,
      async (copies, pairs, relations) => {
        for (const original of source.branch) {
          const root = source.roots.includes(original) ? original : (rootOf.get(original.parentId!) ?? original);
          rootOf.set(original.id, root);
          const copy = await repo.duplicateNote(original.path, before, this.path, { keepTitle: true });
          replacement.set(original.id, copy.id);
          copy.parentId = source.roots.includes(original)
            ? (target?.id ?? null)
            : (replacement.get(original.parentId!) ?? target?.id ?? null);
          copy.x = (target ? target.x + 340 : 80) + (original.x - root.x);
          copy.y = (target ? target.y : 80) + source.roots.indexOf(root) * 220 + (original.y - root.y);
          copies.push(copy);
          pairs.push({ from: original.path, to: copy.path });
        }
        for (const link of payload.relations) {
          const from = replacement.get(nodeIds[payload.nodes.findIndex(item => item.id === link.from)]),
            to = replacement.get(nodeIds[payload.nodes.findIndex(item => item.id === link.to)]);
          if (from && to)
            relations.push({
              kind: link.kind,
              from,
              to,
              ...(link.description !== undefined ? { description: link.description } : {})
            });
        }
      },
      cross
    );
  }
  /**
   * A cut made in another map: decides, before anything is written, whether its branches can still be cut out of the
   * source map. Returns the branches found there, or null after saying why (the cut mark stays unless the source is
   * gone, so the paste can be retried).
   */
  private async acceptCrossCut(
    payload: ClipboardPayload,
    record: ClipRecord
  ): Promise<{ branch: MapNode[]; roots: MapNode[] } | null> {
    const session = sessionFor(this.plugin),
      from = record.sourceMapPath;
    const refuse = (key: TranslationKey, drop = false): null => {
      if (drop && session.cancelCut()) this.refreshCutMarks();
      new Notice(t(key));
      return null;
    };
    if (!this.app.vault.getAbstractFileByPath(from)) return refuse("ui.clipboard_cut_missing", true);
    // The source map may be open in another view: its pending save goes out first, and an open conflict window stops the cut.
    for (const view of this.plugin.views()) {
      if (view === this.host.self() || view.path !== from) continue;
      if (view.mapWrite.conflictOpen) return refuse("ui.clipboard_cut_cross_busy");
      await view.mapCamera.flushPendingViewport();
    }
    let sourceMap: MapDocument;
    try {
      sourceMap = await this.plugin.repo.readMap(from);
    } catch {
      return refuse("ui.clipboard_cut_missing", true);
    }
    const found = resolveCrossSource(payload, record, sourceMap);
    const problem = cutSourceProblem(sourceMap, record, found);
    if (problem === "gone") return refuse("ui.clipboard_cut_missing", true);
    if (problem === "changed" || !found) return refuse("ui.clipboard_cut_cross_changed");
    if (
      found.branch.some(
        node => this.plugin.topicRuns.isBusy(node.path) || livingCoordinator(this.plugin).busy(node.path)
      )
    )
      return refuse("ui.merge_locked");
    return found;
  }
  /** Move original notes as one cross-map transaction, so Undo/Redo can restore
   * the exact stable node IDs and content rather than a duplicated snapshot. */
  private async moveLivingAcrossMaps(
    source: { branch: MapNode[]; roots: MapNode[] },
    target: MapNode | null,
    payload: ClipboardPayload,
    record: ClipRecord
  ): Promise<MapNode[]> {
    if (!this.map || !this.runAvailability.mergeUnlocked(target ? [target.id] : [])) return [];
    const destination = clone(this.map);
    const graph = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]));
    const ids = new Set(source.branch.map(node => node.id));
    const roots = new Set(source.roots.map(node => node.id));
    const cross = this.crossCutOf(payload, record, source.branch, destination.id, target?.id);
    await cross.snapshot();
    const tx = cross.begin();
    cross.join(tx);
    const tops: MapNode[] = [];
    try {
      const entry = await tx
        .editMap(this.path, (map, resolve) => {
          if (
            map.id !== destination.id ||
            graph(map) !== graph(destination) ||
            map.nodes.some(node => ids.has(node.id))
          )
            throw new Error("ambiguous-card-identity");
          const parent = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !parent) throw new Error(t("ui.outline_import_selected_missing"));
          const moved = source.branch.map(original => {
            const node = { ...clone(original), path: resolve(original.path) };
            if (roots.has(node.id)) node.parentId = parent?.id ?? null;
            delete node.afterTextId;
            return node;
          });
          tops.splice(0, tops.length, ...moved.filter(node => roots.has(node.id)));
          map.nodes.push(...moved);
          for (const relation of payload.relations) {
            const from = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.from)];
            const to = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.to)];
            if (!ids.has(from) || !ids.has(to)) continue;
            const link: TopicRelation = {
              kind: relation.kind,
              from,
              to,
              ...(relation.description !== undefined ? { description: relation.description } : {})
            };
            if (relationAllowed(map.topicRelations ?? [], link))
              setTopicRelations(map, [...(map.topicRelations ?? []), link]);
          }
          if (parent) {
            parent.collapsed = false;
            this.mapLayout.arrangeBranch(map, parent.id, ids, undefined);
          } else {
            for (const top of tops)
              map.nodes = arrangeNewTree(
                map.nodes,
                top.id,
                new Set([top.id, ...descendants(moved, top.id)]),
                this.mapLayout.cardHeightOf,
                layoutOf(map)
              );
          }
        })
        .commit();
      await cross.finish(entry);
    } catch (error) {
      if (!isTransactionError(error, "rollback-failed")) await cross.restore().catch(() => {});
      throw error;
    }
    this.selection.afterPaste();
    await this.mapWrite.refreshAfterSavedChange();
    return tops;
  }
  /** The source side of a cross-map cut: re-check before writing; transfer or park originals. */
  private crossCutOf(
    payload: ClipboardPayload,
    record: ClipRecord,
    branch: MapNode[],
    destinationId?: string,
    destinationParentId?: string
  ): CrossCut {
    const plugin = this.plugin,
      repo = plugin.repo,
      from = record.sourceMapPath,
      into = this.path,
      id = crypto.randomUUID(),
      removed = new Set(branch.map(node => node.id)),
      texts = new Map<string, string>();
    // Set by the source map's edit; a retried edit overwrites it, so the Notice counts one run.
    let droppedImageRelations = 0;
    const assertSource = (sourceMap: MapDocument): void => {
      const problem = cutSourceProblem(sourceMap, record, resolveCrossSource(payload, record, sourceMap));
      if (problem)
        throw new Error(t(problem === "gone" ? "ui.clipboard_cut_missing" : "ui.clipboard_cut_cross_changed"));
    };
    return {
      snapshot: async () => {
        for (const node of branch) texts.set(node.path, await this.app.vault.read(repo.file(node.path)));
      },
      restore: async () => {
        for (const [path, text] of texts) {
          if (!this.app.vault.getAbstractFileByPath(path)) continue;
          // Putting a parked note back rewrites its `updated:` stamp and front matter order; anything else is left alone.
          // The check runs on the text `process` hands over, so an edit made after any earlier read is never overwritten.
          await this.plugin.repo.app.vault.process(repo.file(path), current =>
            current !== text && sameApartFromStamps(current, text) ? text : current
          );
        }
      },
      begin: () =>
        this.beginCrossTransaction(from, async () => {
          const sourceMap = await repo.readMap(from);
          assertSource(sourceMap);
          if (branch.some(node => plugin.topicRuns.isBusy(node.path) || livingCoordinator(plugin).busy(node.path)))
            throw new Error(t("ui.merge_locked"));
          const destination = await repo.readMap(into);
          if (destinationId && destination.id !== destinationId) throw new Error("changed-target-identity");
          const checked = await livingCrossCut(this.app, repo, sourceMap, destination, removed, destinationParentId);
          if (checked.preserveIdentity !== Boolean(destinationId)) throw new Error("changed-source-identity");
        }),
      join: tx => {
        const parkFolder = repo.topicFolder(from, "Unassigned");
        for (const node of branch) {
          if (destinationId) tx.unpark(node.path, repo.topicFolder(into, "Notes"), destinationId, destinationId);
          else tx.park(node.path, parkFolder, record.sourceMapId, "unassigned");
        }
        tx.editMap(from, map => {
          // The transaction hands over Map.md as it reads it at commit: a change made since the checks stops here.
          assertSource(map);
          map.nodes = map.nodes.filter(node => !removed.has(node.id));
          droppedImageRelations = removeRelationsForTopics(map, removed).droppedAnchorRelations;
          this.dropTextLinks(map, removed);
        });
      },
      finish: async entry => {
        if (droppedImageRelations > 0)
          new Notice(t("ui.cross_cut_dropped_image_relations_0", String(droppedImageRelations)));
        ledgerFor(plugin).push({
          id,
          paths: [from, into],
          entry: { undo: () => entry.undo(), redo: () => entry.redo() }
        });
        this.history.push(this.crossMapEntry(id));
        if (sessionFor(plugin).cancelCut()) this.refreshCutMarks();
        try {
          this.mapWrite.adoptSavedMap(await repo.readMap(into));
        } catch {
          /* The saved change is reloaded by refreshAfterSavedChange. */
        }
      }
    };
  }
  /**
   * A transaction over two maps that holds no view: the entry outlives the views, so every view of a map is found
   * through the plugin when it is needed. `verify` runs on the source map after its open view settled any conflict and
   * before anything is written.
   */
  private beginCrossTransaction(sourcePath: string, verify: () => Promise<void>): Transaction {
    const plugin = this.plugin;
    return beginTransaction({
      repo: plugin.repo,
      rebuildDerivedData: scoped => plugin.rebuildDerivedData(undefined, scoped),
      refreshNotes: (paths, scoped) => plugin.rebuildDerivedData(paths, scoped),
      validateStructure: (before, after) => validateLivingStructure(plugin.repo.app, plugin.repo, before, after),
      onApplied: () => {},
      checkConflict: async mapPath => {
        // The source map is judged first, so a cut that cannot go ahead never opens a conflict window in its view.
        if (mapPath === sourcePath) await verify();
        for (const view of plugin.views())
          if (view.path === mapPath && (await view.mapWrite.resolveMapConflict())) await view.mapWrite.persist();
      }
    });
  }
  /** History proxy of a change that touched two maps: undo and redo go through the plugin's ledger, which runs each once. */
  private crossMapEntry(id: string): Action {
    return {
      label: t("ui.clipboard_cut_cross_history"),
      undo: () => this.runCrossMap(id, "undo"),
      redo: () => this.runCrossMap(id, "redo")
    };
  }
  private async runCrossMap(id: string, direction: "undo" | "redo"): Promise<void> {
    const result = await ledgerFor(this.plugin).run(id, direction);
    if (result.ran) {
      // The other map's view reloads when the write queue ends; this view adopts its own map now.
      if (this.path) this.mapWrite.adoptSavedMap(await this.plugin.repo.readMap(this.path));
      return;
    }
    if (result.reason === "failed" || result.reason === "broken") {
      if (result.error === undefined) throw new Error(t("ui.cross_map_undo_broken"));
      if (isTransactionError(result.error, "stale") || isTransactionError(result.error, "guard"))
        throw new Error(t("ui.cross_map_undo_refused"));
      // Thrown as it is: a failed rollback keeps its `rollback-failed` kind and its messages (errors cross realms in tests).
      throw result.error as Error;
    }
    // Another view already ran it (or it is gone): nothing to do, and this view's proxy goes away. `travel` has already
    // moved the proxy to the other stack; take it out of that one too, so it cannot be pressed again.
    if (result.reason === "wrong-state" || result.reason === "unknown") {
      const mark = this.history.mark();
      if (direction === "undo") {
        this.history.redo();
        this.history.discardSince(mark);
      } else {
        this.history.discardSince({ ...mark, length: mark.length - 1 });
      }
    }
  }
  /** After this view's history was cleared: puts back a proxy for each cross-map change of this map that is still applied. */
  restoreCrossProxies(): void {
    if (!this.path) return;
    for (const item of ledgerFor(this.plugin).entriesFor(this.path))
      if (item.status === "applied") this.history.push(this.crossMapEntry(item.id));
  }
  /** One history step for a copy: the commit's entry, with its own message when undo cannot be fully restored. */
  private copyEntry(entry: TransactionEntry): TransactionEntry {
    return {
      ...entry,
      undo: async scope => {
        try {
          await entry.undo(scope);
        } catch (error) {
          if (isTransactionError(error, "rollback-failed"))
            throw Object.assign(
              new AggregateError(
                (error as Partial<AggregateError>).errors ?? [error],
                t("error.copy_rollback_restore_failed")
              ),
              { kind: "rollback-failed" as const }
            );
          throw error;
        }
      }
    };
  }
  async transferToTopic(file: TFile, topic: TopicInfo): Promise<void> {
    const entry = await this.mapWrite.beginMapTransaction().transfer(file.path, topic, "unassigned").commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  async transferAndAdd(file: TFile, topic: TopicInfo): Promise<void> {
    const original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .transfer(original, topic, "add")
      .editMap(topic.mapPath, (map, resolve) => {
        map.nodes.push({
          id: crypto.randomUUID(),
          path: resolve(original),
          parentId: null,
          x: 80,
          y: Math.max(-100, ...map.nodes.map(item => item.y)) + 240,
          collapsed: false
        });
      })
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Repaints the cut marks of this view and of every other map view, in the main window and in popout windows. */
  refreshCutMarks(): void {
    this.host.paintCutMarks();
    for (const view of this.host.otherViews()) view.paintCutMarks();
  }
}
