import {
  addWords,
  followCards,
  marksOfBranch,
  placeMarks,
  settleTexts,
  takeMarksOut,
  wordsOf,
  type BranchMark,
  type PlacedMarks,
  type TextPlaces
} from "./branch-marks";
import {
  type AnnotatedImageItem,
  type CanvasItem,
  effectiveSummaryRange,
  type ImageItem,
  isTextItem,
  type Rect,
  removeLinksTo,
  removeSummaryMembers,
  type SummaryItem,
  type TextItem
} from "./canvas-items";
import { estimateTextWidth, type MapLayout, TEXT_NODE_HEIGHT } from "./map-layout";
import { intersects } from "./image-ring";
import { bracketGeometry } from "./summary-bracket-geometry";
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
import { type Action, type MapSession } from "./session/map-session";
import {
  clone,
  descendants,
  type MapDocument,
  type MapNode,
  removeRelationsForTopics,
  relationAllowed,
  setTopicRelations,
  type TopicRelation,
  type TopicRelationKind
} from "../../map-model";
import { History } from "../../map-history";
import { CARD_WIDTH, visibleNodes } from "../../map-graph";
import { DEFAULT_CARD_HEIGHT, layoutOf } from "../../map-layout";
import { arrangeNewTreeWithText } from "../../map-layout-text";
import { type TopicInfo } from "../../repository";
import { type ClipboardPayload } from "./clipboard";
import { canPasteCut, planPaste, resolveCrossSource } from "./clipboard-paste";
import { sessionFor, type ClipRecord } from "./clipboard-session";
import { cutSourceProblem, ledgerFor, type LedgerHandlers, sameApartFromStamps } from "./cross-map-history";
const TEXT_GAP = 24;
/** How far these `boxes` have to go down together until none of them lies on one of `others`. */
function clearBelow(boxes: readonly Rect[], others: readonly Rect[]): number {
  let down = 0;
  for (;;) {
    const steps = boxes.flatMap(box =>
      others
        .filter(other => intersects({ ...box, y: box.y + down }, other))
        .map(other => other.y + other.h + TEXT_GAP - box.y)
    );
    if (!steps.length) return down;
    down = Math.max(...steps);
  }
}
const isBracket = (item: CanvasItem): item is SummaryItem => item.kind === "summary";
/** The words on these brackets, each short and in quotes, for a notice. */
const quoted = (brackets: readonly SummaryItem[]): string =>
  brackets
    .map(({ text }) => {
      const line = [...text.replace(/\s+/g, " ")];
      return t("ui.book_quote_0", line.length > 30 ? `${line.slice(0, 30).join("")}…` : line.join(""));
    })
    .join(t("ui.list_separator"));
const isPicture = (item: CanvasItem): item is ImageItem | AnnotatedImageItem =>
  item.kind === "image" || item.kind === "annotated-image";
/** About how large a text block is before it is drawn. */
const textSize = ({ text, width }: TextItem): { w: number; h: number } => {
  const w = width ?? estimateTextWidth(text);
  const lines = text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(([...line].length * 13) / w)), 0);
  return { w, h: Math.max(TEXT_NODE_HEIGHT, lines * 22) };
};
/** Names the brackets whose words stayed as text blocks. A change that Undo cannot take back (`undo` false) names the other way. */
export function sayLeft(left: readonly SummaryItem[], undo = true): void {
  if (left.length) new Notice(t(undo ? "ui.brackets_left_0" : "ui.brackets_left_again_0", quoted(left)), 12000);
}
/** `CrossMapPaste.carryMarks` for a write no view stands behind: the cards count with the size the arrangement gives them. */
export function carryMarksUnseen(map: MapDocument, was: MapDocument): SummaryItem[] {
  const { left } = followCards(map);
  const cards = visibleNodes(map.nodes).map(({ x, y, height }) => ({
    x,
    y,
    w: CARD_WIDTH,
    h: height ?? DEFAULT_CARD_HEIGHT
  }));
  const items = map.canvasItems ?? [];
  const boxes = [
    ...cards,
    ...items.filter(isPicture).map(({ x, y, w, h }) => ({ x, y, w, h })),
    ...items.filter(isTextItem).map(text => ({ x: text.x, y: text.y, ...textSize(text) }))
  ];
  if (left.length) addWords(map, wordsOf(was, left, map), boxes, textSize);
  return left;
}
/** What a cross-map cut adds to writeNewBranches: its own transaction, the source map's part of it, and the success step. */
interface CrossCut {
  /** Reads what must be put back byte for byte if the commit fails; runs before `begin`. */
  snapshot: () => Promise<void>;
  /** After a failed commit that rolled back cleanly: puts back the exact text of what the rollback only restored in value. */
  restore: () => Promise<void>;
  begin: () => Transaction;
  /** `left`: the brackets that could not go along; their words stay on the source map. */
  join: (tx: Transaction, left: readonly SummaryItem[]) => void;
  finish: (entry: TransactionEntry) => Promise<void>;
}

/** The brackets, frames and text blocks that go with new cards; `create` fills in the new id of every card they name. */
interface CarriedMarks {
  marks: readonly BranchMark[];
  idOf: Map<string, string>;
}
/** The branches of a copy or cut as they stand in the map they come from. */
interface FoundBranch {
  branch: MapNode[];
  roots: MapNode[];
  marks: BranchMark[];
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
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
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
    if (!map.canvasItems) return;
    const gone = new Set(ids);
    // Summary brackets lose these members (and go when empty or when their parent is removed) in the same edit, so one undo restores both.
    map.canvasItems = removeSummaryMembers(removeLinksTo(map.canvasItems, gone), gone);
    if (!map.canvasItems.length) delete map.canvasItems;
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
    if (!this.map || (target && this.host.offTab([target.id]))) return [];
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
    const copied = new Set(roots.flatMap(root => [root.id, ...descendants(before.nodes, root.id)]));
    const carried = { marks: marksOfBranch(before, copied), idOf: replacement };
    const create = async (
      copies: MapNode[],
      pairs: Array<{ from: string; to: string }>,
      relations: TopicRelation[]
    ): Promise<void> => {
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
    };
    return this.writeNewBranches(before, target, create, undefined, undefined, carried);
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
    placeTree?: (nodes: MapNode[], copies: MapNode[], map: MapDocument) => MapNode[],
    carried?: CarriedMarks
  ): Promise<MapNode[]> {
    const viewport = clone(before.viewport);
    const copies: MapNode[] = [],
      pairs: Array<{ from: string; to: string }> = [],
      newRelations: TopicRelation[] = [],
      repo = this.plugin.repo,
      parkFolder = repo.topicFolder(this.path, "Unassigned");
    let entry: TransactionEntry, placed: PlacedMarks;
    try {
      await cross?.snapshot();
      await create(copies, pairs, newRelations);
      placed = placeMarks(carried?.marks ?? [], carried?.idOf ?? new Map(), copies, target?.id ?? null);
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
      cross?.join(tx, placed.left);
      entry = await tx
        .editMap(this.path, map => {
          map.viewport = clone(viewport);
          const found = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !found) throw new Error(t("ui.outline_import_selected_missing"));
          map.nodes.push(...copies);
          if (placed.items.length) map.canvasItems = [...(map.canvasItems ?? []), ...clone(placed.items)];
          if (found) found.collapsed = false;
          this.mapLayout.heights.assume(this.copyHeights(carried, placed), () => {
            if (found) this.mapLayout.arrangeBranch(map, found.id, new Set(copies.map(copy => copy.id)), undefined);
            else if (placeTree) map.nodes = placeTree(map.nodes, copies, map);
            else
              for (const top of copies.filter(copy => copy.parentId === null)) this.arrangeCopiedTree(map, top, copies);
          });
          placed.settle(
            map,
            () =>
              this.boxesOn(
                map,
                new Set(placed.items.filter(item => isTextItem(item) && !item.parentId).map(item => item.id))
              ),
            textSize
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
    this.sayMarks(placed, !!cross);
    return copies.filter(copy => copy.parentId === (target?.id ?? null));
  }
  /** How tall the new cards and text blocks will be, before they are drawn: a card is as tall as the one it was copied from. */
  private copyHeights(carried: CarriedMarks | undefined, placed: PlacedMarks): Map<string, number> {
    const cards = [...(carried?.idOf ?? [])].flatMap(([from, to]) => {
      const height = this.mapLayout.heights.drawnAnywhere(from);
      return height ? [[to, height] as const] : [];
    });
    return new Map([...cards, ...placed.items.filter(isTextItem).map(text => [text.id, textSize(text).h] as const)]);
  }
  /** What a text block may not cover: every shown card, picture and text block but the `moving` ones, which look for a place. */
  private boxesOn(map: MapDocument, moving: ReadonlySet<unknown> = new Set()): Rect[] {
    const texts = (map.canvasItems ?? []).filter(isTextItem).filter(item => !moving.has(item.id));
    return [
      ...visibleNodes(map.nodes).map(node => this.mapLayout.topicBox(node, undefined, map)),
      ...(map.canvasItems ?? []).filter(isPicture).map(({ x, y, w, h }) => ({ x, y, w, h })),
      ...texts.map(text => ({ x: text.x, y: text.y, ...textSize(text) }))
    ];
  }
  private readonly parted = new Map<string, readonly string[]>();
  /** `followCards` for a map of this view, which remembers the cards that left a bracket one at a time. */
  followCards(map: MapDocument, merged?: ReadonlyMap<string, string>): ReturnType<typeof followCards> {
    return followCards(map, merged, this.parted);
  }
  /**
   * After a change to `map` moved, merged or took off cards (`was`: the map before it): brackets, frames and text blocks follow, and
   * the words of a bracket that cannot stay as a text block. Returns those brackets, for `sayLeft` once the change is saved.
   */
  carryMarks(map: MapDocument, was: MapDocument, merged?: ReadonlyMap<string, string>): SummaryItem[] {
    const { left } = this.followCards(map, merged);
    if (left.length) this.keepWords(map, wordsOf(was, left, map));
    return left;
  }
  /** Names the brackets whose words stayed as text blocks. */
  sayLeft(left: readonly SummaryItem[]): void {
    sayLeft(left);
  }
  /** Keeps the words of brackets that could not go along on `map`, once the cards have left (see `wordsOf`). */
  keepWords(map: MapDocument, words: readonly TextItem[]): void {
    addWords(map, words, this.boxesOn(map), textSize);
  }
  /** Puts text blocks that were left behind beside their cards again (see `leftBehind`). */
  bringTexts(map: MapDocument, places: TextPlaces): void {
    settleTexts(map, places, () => this.boxesOn(map, new Set(places.keys())), textSize);
  }
  /** Lays out one pasted tree below the rest, its text blocks with it. */
  private arrangeCopiedTree(map: MapDocument, top: MapNode, copies: MapNode[]): void {
    const cards = new Set([top.id, ...descendants(copies, top.id)]);
    const out = arrangeNewTreeWithText(
      map.nodes,
      map.canvasItems ?? [],
      top.id,
      cards,
      this.mapLayout.cardHeightOf,
      layoutOf(map),
      this.mapLayout.textWidthOf,
      true
    );
    // The arrangement goes below the lowest card and does not know the text blocks of the other trees: the tree goes below those too.
    const boxOf = (text: TextItem): Rect => ({ x: text.x, y: text.y, ...textSize(text) });
    const texts = out.items.filter(isTextItem),
      hangs = (text: TextItem): boolean => cards.has(text.parentId ?? "");
    const down = clearBelow(
      [
        ...out.nodes.filter(node => cards.has(node.id)).map(node => this.mapLayout.topicBox(node, undefined, map)),
        ...texts.filter(hangs).map(boxOf)
      ],
      texts.filter(text => !hangs(text) && !(text.links ?? []).some(id => cards.has(id))).map(boxOf)
    );
    map.nodes = out.nodes.map(node => (cards.has(node.id) ? { ...node, y: node.y + down } : node));
    if (map.canvasItems)
      map.canvasItems = out.items.map(item => (isTextItem(item) && hangs(item) ? { ...item, y: item.y + down } : item));
  }
  /** The brackets that this map's arrangement cannot draw. */
  undrawnBrackets(): SummaryItem[] {
    const map = this.map;
    if (!map) return [];
    const boxOf = (id: string): Rect[] =>
      map.nodes.filter(node => node.id === id).map(node => this.mapLayout.topicBox(node, undefined, map));
    return (map.canvasItems ?? []).filter(isBracket).filter(item => {
      const range = effectiveSummaryRange(item, map.nodes);
      if (!range.length) return false;
      const direction = this.mapLayout.directionOf(map, range[0]);
      return !bracketGeometry(direction, range.flatMap(boxOf), boxOf(item.parentId)[0] ?? null).ok;
    });
  }
  /** Says which brackets could not go along, and which went but cannot be seen in this map's arrangement. */
  sayMarks(placed: Pick<PlacedMarks, "items" | "left">, cut: boolean): void {
    if (placed.left.length)
      new Notice(
        t(cut ? "ui.clipboard_brackets_left_cut_0" : "ui.clipboard_brackets_left_copy_0", quoted(placed.left)),
        12000
      );
    const brackets = new Set(placed.items.filter(isBracket).map(item => item.id));
    const hidden = brackets.size ? this.undrawnBrackets().filter(item => brackets.has(item.id)) : [];
    if (hidden.length) new Notice(t("ui.clipboard_brackets_hidden_0", quoted(hidden)), 12000);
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
    if (target && this.host.offTab([target.id])) return;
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
    if (record?.mode === "cut" && !source && record.sourceMapPath !== this.path) {
      const accepted = await this.acceptCrossCut(payload, record);
      if (!accepted) return;
      tops = await this.copyFromOtherMap(
        accepted,
        target,
        payload,
        record.nodeIds,
        this.crossCutOf(payload, record, accepted)
      );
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
        before = clone(map),
        model = this.plugin.currentModelChoice().model,
        carried = { marks: payload.marks ?? [], idOf: new Map<string, string>() };
      const create = async (copies: MapNode[], _pairs: unknown, relations: TopicRelation[]): Promise<void> => {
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
          carried.idOf.set(item.id, node.id);
        }
        for (const link of plan.relations)
          relations.push({
            kind: link.kind,
            from: copies[link.from].id,
            to: copies[link.to].id,
            ...(link.description !== undefined ? { description: link.description } : {})
          });
      };
      tops = await this.writeNewBranches(before, target, create, undefined, undefined, carried);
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
  ): Promise<FoundBranch | null> {
    try {
      const sourceMap = await this.plugin.repo.readMap(record.sourceMapPath);
      const found = resolveCrossSource(payload, record, sourceMap);
      if (!found || found.branch.some(node => !this.app.vault.getAbstractFileByPath(node.path))) return null;
      return { ...found, marks: marksOfBranch(sourceMap, new Set(record.nodeIds)) };
    } catch {
      return null;
    }
  }
  /**
   * Duplicates topics of another map under `target` (null = new top-level trees) as one transaction of this map. The
   * source notes are only read; links in the copies are rewritten from the source note's place by writeNewBranches.
   */
  private async copyFromOtherMap(
    source: FoundBranch,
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
      cross,
      undefined,
      { marks: source.marks, idOf: replacement }
    );
  }
  /**
   * A cut made in another map: decides, before anything is written, whether its branches can still be cut out of the
   * source map. Returns the branches found there, or null after saying why (the cut mark stays unless the source is
   * gone, so the paste can be retried).
   */
  private async acceptCrossCut(payload: ClipboardPayload, record: ClipRecord): Promise<FoundBranch | null> {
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
    if (found.branch.some(node => this.plugin.topicRuns.noteRuns.holds(node.path, "running")))
      return refuse("ui.merge_locked");
    return { ...found, marks: marksOfBranch(sourceMap, new Set(record.nodeIds)) };
  }
  /** The source side of a cross-map cut: re-check before writing; transfer or park originals. */
  private crossCutOf(payload: ClipboardPayload, record: ClipRecord, { branch, marks }: FoundBranch): CrossCut {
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
          if (branch.some(node => plugin.topicRuns.noteRuns.holds(node.path, "running")))
            throw new Error(t("ui.merge_locked"));
        }),
      join: (tx, left) => {
        const parkFolder = repo.topicFolder(from, "Unassigned");
        for (const node of branch) {
          tx.park(node.path, parkFolder, record.sourceMapId, "unassigned");
        }
        tx.editMap(from, map => {
          // The transaction hands over Map.md as it reads it at commit: a change made since the checks stops here.
          assertSource(map);
          // A bracket, frame or text that changed since it was read would lose that change: nothing is moved then.
          if (JSON.stringify(marksOfBranch(map, removed)) !== JSON.stringify(marks))
            throw new Error(t("ui.clipboard_cut_cross_changed"));
          const words = wordsOf(map, left);
          takeMarksOut(map, marks);
          map.nodes = map.nodes.filter(node => !removed.has(node.id));
          this.keepWords(map, words);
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
          entry: { undo: () => entry.undo(), redo: () => entry.redo(), onBookSave: entry.onBookSave }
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
  beginCrossTransaction(sourcePath: string, verify: () => Promise<void>): Transaction {
    const plugin = this.plugin;
    return beginTransaction({
      repo: plugin.repo,
      rebuildDerivedData: (scoped, touched) => plugin.rebuildDerivedData(touched, scoped),
      refreshNotes: (paths, scoped) => plugin.rebuildDerivedData(paths, scoped),
      onApplied: () => {},
      checkConflict: async mapPath => {
        // The source map is judged first, so a cut that cannot go ahead never opens a conflict window in its view.
        if (mapPath === sourcePath) await verify();
        for (const view of plugin.views())
          if (view.path === mapPath && (await view.mapWrite.resolveMapConflict())) await view.mapWrite.persist();
      }
    });
  }
  /** One undo step for a change over two maps, offered in the views of the maps in `paths`, also after such a view was reopened. */
  pushCrossStep(paths: readonly string[], step: LedgerHandlers & Pick<Action, "undo" | "redo">, label: string): void {
    const id = crypto.randomUUID();
    ledgerFor(this.plugin).push({ id, paths, entry: step, label });
    this.history.push(this.crossMapEntry(id, label));
  }
  /** History proxy of a change that touched two maps: undo and redo go through the plugin's ledger, which runs each once. */
  private crossMapEntry(id: string, label = t("ui.clipboard_cut_cross_history")): Action {
    return {
      label,
      onBookSave: ledgerFor(this.plugin).onBookSave(id),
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
      if (item.status === "applied") this.history.push(this.crossMapEntry(item.id, item.label));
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
