import { bookStructure } from "../../core/book-pipeline/structure";
import { type StepToken } from "../../core/book-pipeline/machine";
import {
  effectiveOrder,
  type BookPipelineData,
  type StructureEditState,
  type BookRole,
  readBookRole,
  type PipelineStep
} from "../../core/book-pipeline/model";
import { replaceBookPlanSection } from "../../core/book-pipeline/note-sections";
import { lengthTotal } from "../../core/book-pipeline/length-plan";
import type { MapDocument } from "../../map-model";
import { type GlobalPlanResult } from "../../core/steps/book-pipeline/global-plan";
import { bookReadingOrder } from "./presentation-order";
import {
  lockedInside,
  simulateStructure,
  withoutPhantoms,
  type AppliedOp,
  type SimulatedStructure,
  type StructureNode,
  type StructureOp
} from "../../core/book-pipeline/structure-edit";
import { arrangeMap, layoutOf } from "../../map-layout";
import type { StructureResult, StructureWork } from "./book-structure-port";
import { mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import { type StructureParts, type CardInfo, type Drive, type PipelineCard, type GuardOptions } from "./book-run-types";
import { closingOp, linkAdded, roomForCards } from "./book-complete";
import { placeLeftOut, researchBesideBook, summaryText, withResearchBack } from "./run-place";

/** What a structure change needs from the runner. `authorize` is asked inside the write queue: nothing here caches it. */
export interface StructureWriteHost {
  authorize(drive: Drive, token: StepToken): () => boolean;
  load(
    drive: Drive,
    map: MapDocument,
    order: readonly string[],
    autoRoles: ReadonlySet<string>,
    lengthRoles?: Readonly<Record<string, BookRole>>
  ): Promise<void>;
  restorePlanned(
    drive: Drive,
    record: NonNullable<BookPipelineData["planWrote"]>,
    cards: readonly { id: string; path: string }[]
  ): Promise<NonNullable<BookPipelineData["planWrote"]>>;
  dropPlanWrote(drive: Drive, ids: readonly string[], failed: Readonly<Record<string, unknown>>): Promise<void>;
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void;
  readCard(path: string): Promise<PipelineCard>;
  readMap(mapPath: string): Promise<MapDocument>;
  mutate(work: () => Promise<void>): Promise<unknown>;
  maxAutoCalls(mapPath: string): number | undefined;
  /** Absent: the structure is only recorded. Read on every use. */
  readonly editBookStructure?: (mapPath: string, work: StructureWork) => Promise<StructureResult>;
  /** The AI writer's guarded raw write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
  /** Takes a left-out card's stage, issue and seam fields off (metadata: written by the runner, never here). */
  clearPipelineFields(path: string): Promise<unknown>;
  /** Takes the program callouts off those notes; undefined when the runner has no callout port. */
  clearNotes(mapPath: string, runId: string, notes: { id: string; path: string }[]): Promise<unknown> | undefined;
}

/** The one write of a structure change (the whole-book plan's, the chat's and the undo's) and the checks before it. */
export class StructureWrite {
  constructor(private readonly host: StructureWriteHost) {}

  /**
   * Keeps what the whole-book plan decided about the length: `planned` only when the editor found less than the request, the total of
   * the time it carries, and the weights it gave (a card it gave none weighs the default). A reply of an older round changes nothing.
   */
  async storeLeftOutRoles(drive: Drive, result: GlobalPlanResult): Promise<void> {
    await drive.store.commit(state => {
      const roles = Object.fromEntries(
        result.cards.flatMap(card =>
          state.leftOut?.[card.id] && readBookRole(card.role) ? [[card.id, card.role]] : []
        )
      );
      if (!Object.keys(roles).length) return { state, accepted: false };
      return {
        state: { ...state, leftOutRoles: { ...state.leftOutRoles, ...roles }, revision: state.revision + 1 },
        accepted: true
      };
    });
  }
  async storeLengthDecision(drive: Drive, round: number, result: GlobalPlanResult): Promise<void> {
    await drive.store.commit(state => {
      const plan = state.lengthPlan;
      if (!plan || plan.round !== round) return { state, accepted: false };
      const planned = result.minutes !== undefined && result.minutes < plan.minutes ? result.minutes : undefined;
      const next = { ...plan };
      delete next.planned;
      return {
        state: {
          ...state,
          lengthPlan: {
            ...next,
            ...(planned === undefined ? {} : { planned }),
            total: lengthTotal(planned ?? plan.minutes, plan.unit),
            weights: Object.fromEntries(
              result.cards.flatMap(card => (card.weight === undefined ? [] : [[card.id, card.weight]]))
            )
          },
          revision: state.revision + 1
        },
        accepted: true
      };
    });
  }

  /**
   * The structure change of this plan round: the editor's proposal, checked on the plain tree as one change. The reading time never
   * leaves a card out (it shrinks the words per card). Once per
   * run and length round: a second reply of the same round changes nothing. A run with a length plan names its ops `r<round>-…`, so a
   * later round never meets an earlier op id.
   */
  proposeStructure(
    drive: Drive,
    result: GlobalPlanResult,
    baseNodes: StructureNode[],
    locked: ReadonlySet<string>
  ): SimulatedStructure | undefined {
    const state = drive.store.state;
    const plan = state.lengthPlan;
    const done = state.structureEdit?.runId === state.runId && (state.structureEdit.round ?? 0) === (plan?.round ?? 0);
    if (done) return undefined;
    const input = { rootId: drive.rootId, nodes: baseNodes };
    const proposed = (result.structure ?? []).map(op => (plan ? { ...op, id: `r${plan.round}-${op.id}` } : op));
    // The length never leaves a card out (owner 2026-12-09): only the editor's own changes are proposed.
    const closers = state.oneStop
      ? new Set(result.cards.flatMap(card => (card.role === "closing" ? [card.id] : [])))
      : undefined;
    const simulated = (ops: StructureOp[]): SimulatedStructure | undefined =>
      withoutPhantoms(ops, list =>
        list.length ? simulateStructure(input, list, locked, closers ? { closers } : {}) : undefined
      );
    const sim = simulated(proposed);
    if (!state.oneStop || sim?.overCap) return sim;
    // A complete book always closes: the program adds that chapter when the editor planned none.
    const closing = closingOp(result, sim, baseNodes, drive.rootId, drive.config.language);
    return closing ? simulated([...proposed, closing]) : sim;
  }

  /** Cards the editor may not remove, merge, move or rename: the owner's hand is in them (and the root). A card that cannot be read now is the owner's too. */
  async lockedCards(drive: Drive, order: readonly string[]): Promise<Set<string>> {
    const locked = new Set<string>([drive.rootId]);
    for (const id of order) {
      const info = drive.cards.get(id) as CardInfo;
      const raw = await this.host.readCard(info.path).then(
        card => {
          // AI locked: nothing is added or moved under it either.
          if (card.aiLocked) locked.add(lockedInside(id));
          return card.aiLocked ? undefined : card.raw;
        },
        () => undefined
      );
      // The text's owner alone: a one-time permit or the card's own rerun opens only that rewrite, never a structure change (the same
      // rule as the chat card's lock).
      if (raw === undefined || !mayRewriteRaw(raw)) locked.add(id);
    }
    return locked;
  }

  /** The title a card has once the proposal is applied (a merged card: its target's; a removed one: none). Without a proposal: as now. */
  titleAfter(drive: Drive, sim: SimulatedStructure | undefined): (id: string) => string | undefined {
    if (!sim) return id => drive.cards.get(id)?.title;
    const into = new Map(sim.applied.flatMap(a => (a.op.kind === "merge" ? [[a.op.card, a.op.into] as const] : [])));
    const titles = new Map(sim.result.map(n => [n.id, n.title]));
    return id => {
      let cur = id;
      for (let i = 0; into.has(cur) && i < 8; i++) cur = into.get(cur) as string;
      return titles.get(cur);
    };
  }

  /**
   * Writes the editor's changes: one transaction for the notes and Map.md (and `bookPipeline`), then the drive reads the new map. Nothing
   * applied: only the record is saved. A failure leaves everything as it was and the run goes on with the old structure; a failed
   * rollback stops the run ("fatal").
   */
  async applyStructure(
    drive: Drive,
    token: StepToken,
    sim: SimulatedStructure,
    baseNodes: StructureNode[],
    materials: readonly { name: string; home: string }[],
    rootPath: string,
    plainSection: string
  ): Promise<"done" | "fatal"> {
    const count = (kind: string): number => sim.applied.filter(a => a.op.kind === kind).length;
    this.host.log(
      drive,
      sim.overCap ? "structure_over_cap" : "structure_edit",
      "-",
      "plan",
      `add:${count("add")},remove:${count("remove")},merge:${count("merge")},move:${count("move")},rename:${count("rename")},rejected:${sim.rejected.length}`
    );
    const runId = drive.store.state.runId;
    const round = drive.store.state.lengthPlan?.round;
    // A later length round adds to the record the run already has (the owner's chat changes and what was undone stay in it).
    const kept = drive.store.state.structureEdit?.runId === runId ? drive.store.state.structureEdit : undefined;
    const record: StructureEditState = {
      ...(kept ?? { before: { rootId: drive.rootId, nodes: baseNodes } }),
      runId,
      applied: kept?.applied ?? [],
      rejected: sim.rejected.map(r => ({ id: r.op.id, code: r.code })),
      ...(sim.overCap ? { overCap: true as const } : {}),
      ...(round !== undefined ? { round } : {})
    };
    if (!sim.overCap) delete record.overCap;
    if (!sim.applied.length) {
      if (record.rejected.length || record.overCap)
        await drive.store.commit(state => ({
          state: { ...state, structureEdit: record, revision: state.revision + 1 },
          accepted: true
        }));
      return "done";
    }
    if (!this.host.editBookStructure) {
      await drive.store.commit(state => ({
        state: { ...state, structureEdit: record, revision: state.revision + 1 },
        accepted: true
      }));
      return "done";
    }
    const { work, next, archived, leftOutNotes } = this.structureWork(
      drive,
      sim,
      baseNodes,
      materials,
      (state, parts) =>
        roomForCards(
          {
            ...state,
            order: parts.order,
            accepted: parts.accepted,
            ...(Object.keys({ ...state.leftOut, ...parts.leftOut }).length
              ? { leftOut: { ...state.leftOut, ...parts.leftOut } }
              : {}),
            chapters: parts.chapters,
            ...(state.trial ? { trial: parts.trial } : {}),
            structureEdit: {
              ...record,
              applied: [...record.applied, ...parts.applied],
              archived: { ...record.archived, ...parts.archived }
            },
            revision: state.revision + 1
          },
          this.host.maxAutoCalls(drive.mapPath),
          parts.order.length
        )
    );
    const outcome = await this.writeStructure(
      drive,
      work,
      next,
      { ...archived, ...leftOutNotes },
      this.host.authorize(drive, token)
    );
    if (!outcome.ok) {
      this.host.log(drive, "structure_failed", "-", "plan", outcome.code);
      if (outcome.rollbackFailed) {
        drive.fatal = new Error("structure_rollback");
        drive.failure = "structure_rollback";
        return "fatal";
      }
      // Nothing was applied (the map is as it was): the materials' homes go back to the cards as they are (the root's plan was written
      // with the merge targets' titles).
      if (sim.applied.some(a => a.op.kind === "merge")) {
        try {
          const now = await this.host.readCard(rootPath);
          await this.host.updateNoteRawGuarded(rootPath, content => replaceBookPlanSection(content, plainSection), {
            rejectAiCard: true,
            expectedContent: now.raw,
            authorize: this.host.authorize(drive, token)
          });
        } catch {
          // the homes keep the merge targets' titles; the plan reads the same
        }
      }
    }
    return "done";
  }

  /**
   * Writes one structure change, the same for the editor's proposal, the chat's change and the undo: the drive is marked structure-busy
   * (a map change it causes is not a reader's), the notes, Map.md and `bookPipeline` go in one transaction in the write queue (`allowed`
   * is asked there), and on success the run state is committed with `next`, the drive reads the new map and the parked notes lose the
   * program's callouts. `parked` is filled by the transaction itself. Returns the transaction's outcome; what a failure means is the
   * caller's.
   */
  async writeStructure(
    drive: Drive,
    work: StructureWork,
    next: (state: BookPipelineData) => BookPipelineData,
    parked: Readonly<Record<string, string>>,
    allowed: () => boolean
  ): Promise<StructureResult> {
    drive.structureBusy = true;
    try {
      let outcome: StructureResult = { ok: false, code: "cancelled" };
      await this.host.mutate(async () => {
        if (!allowed()) return;
        outcome = (await this.host.editBookStructure?.(drive.mapPath, work)) ?? outcome;
      });
      if (!outcome.ok) return outcome;
      const leftBefore = new Set(Object.keys(drive.store.state.leftOut ?? {}));
      await drive.store.commit(state => ({ state: next(state), accepted: true }));
      const map = await this.host.readMap(drive.mapPath);
      drive.cards.clear();
      drive.stages.clear();
      drive.skippedRefreshed = false;
      await this.host.load(
        drive,
        map,
        effectiveOrder(drive.store.state),
        new Set(drive.store.state.autoRoles),
        drive.store.state.lengthPlan ? (drive.store.state.leftOutRoles ?? {}) : undefined
      );
      drive.members = new Set(map.nodes.map(node => node.id));
      const notes = Object.entries(parked).map(([id, path]) => ({ id, path }));
      // The plan's traces on a card left out by this write go first (its Summary, boxes and fields); then the callouts below.
      const record = drive.store.state.planWrote;
      if (record) {
        const out = Object.keys(drive.store.state.leftOut ?? {})
          .filter(id => !leftBefore.has(id) && record[id])
          .flatMap(id => {
            const path = map.nodes.find(node => node.id === id)?.path;
            return path ? [{ id, path }] : [];
          });
        if (out.length)
          await this.host
            .dropPlanWrote(
              drive,
              out.map(c => c.id),
              await this.host.restorePlanned(drive, record, out)
            )
            .catch(() => undefined);
      }
      // A card left out by this write is no longer part of the run: its stage, issue and seam fields and its boxes go (its text, title and the
      // owner's fields stay); put back, it starts fresh and is planned again.
      for (const id of Object.keys(drive.store.state.leftOut ?? {})) {
        if (leftBefore.has(id)) continue;
        const path = map.nodes.find(node => node.id === id)?.path;
        if (!path) continue;
        notes.push({ id, path });
        await this.host.clearPipelineFields(path).catch(() => undefined);
      }
      if (notes.length) await this.host.clearNotes(drive.mapPath, drive.store.state.runId, notes)?.catch(() => false);
      return outcome;
    } finally {
      drive.structureBusy = false;
    }
  }

  /**
   * The one transaction both structure paths write (the notes, Map.md and `bookPipeline`); `compose` makes the new run state from what the
   * edit produced. A card the edit removes or merges is left out of the book, never moved: it keeps its note, its place on the map and its
   * parent, and is only marked in `leftOut` (with everything below it). `leftOutNotes` are those cards' notes, for the program's callouts.
   */
  structureWork(
    drive: Drive,
    sim: SimulatedStructure,
    baseNodes: StructureNode[],
    materials: readonly { name: string; home: string }[],
    compose: (state: BookPipelineData, parts: StructureParts) => BookPipelineData
  ): {
    work: StructureWork;
    next: (state: BookPipelineData) => BookPipelineData;
    archived: Record<string, string>;
    leftOutNotes: Record<string, string>;
  } {
    const finalTitle = new Map(sim.result.map(n => [n.id, n.title]));
    const oldIds = new Set(baseNodes.map(n => n.id));
    const baseParent = new Map(baseNodes.map(n => [n.id, n.parentId]));
    // The refs of cards the editor added and then took out again never become cards.
    const refs = sim.applied.flatMap(a => (a.op.kind === "add" && finalTitle.has(a.op.ref) ? [a.op] : []));
    const idOf = new Map<string, string>();
    const archived: Record<string, string> = {};
    const leftOutNotes: Record<string, string> = {};
    const homesOf = (card: string): string[] => materials.filter(m => m.home === card).map(m => m.name);
    // Left out now: each removed or merged card and everything below it; a merge marks all of them with its target.
    const leftNow: Record<string, { into?: string }> = {};
    for (const a of sim.applied) {
      if (a.op.kind !== "remove" && a.op.kind !== "merge") continue;
      const mark = a.op.kind === "merge" ? { into: a.op.into } : {};
      for (const id of [a.op.card, ...(a.before.subtree ?? []).map(n => n.id)]) if (oldIds.has(id)) leftNow[id] = mark;
    }
    let made: ((state: BookPipelineData) => BookPipelineData) | undefined;
    const work: StructureWork = {
      create: refs.map(op => ({ ref: op.ref, title: finalTitle.get(op.ref) ?? op.title, summary: op.summary })),
      archive: [],
      restore: [],
      rename: baseNodes
        .filter(n => finalTitle.has(n.id) && finalTitle.get(n.id) !== n.title)
        .map(n => ({
          id: n.id,
          path: (drive.cards.get(n.id) as CardInfo).path,
          title: finalTitle.get(n.id) as string
        })),
      edit: (map, tools) => {
        for (const op of refs) idOf.set(op.ref, tools.created(op.ref).id);
        const real = (id: string): string => idOf.get(id) ?? id;
        const byId = new Map(map.nodes.map(node => [node.id, node]));
        const renamed = new Set(
          baseNodes.filter(n => finalTitle.has(n.id) && finalTitle.get(n.id) !== n.title).map(n => n.id)
        );
        const nodes = sim.result.map(item => {
          const id = real(item.id);
          const own = oldIds.has(item.id) ? byId.get(id) : undefined;
          if (oldIds.has(item.id) && !own) throw new Error("card missing from the map");
          const simParent = item.parentId === null ? null : real(item.parentId);
          // A card no op moved keeps its own parent on the map, even when that parent is not in the book (it was read under the
          // nearest card that is).
          const parentId = own && item.parentId === baseParent.get(item.id) ? own.parentId : simParent;
          if (own) return { ...own, parentId, ...(renamed.has(id) ? { path: tools.pathOf(own.path) } : {}) };
          const made = tools.created(item.id);
          return { id: made.id, path: made.path, parentId, x: 0, y: 0, collapsed: false };
        });
        const inBook = new Set(nodes.map(node => node.id));
        // Every other card stays as the map has it. One the run does not know (not accepted, ignored, left out or removed) is a
        // change of the owner's meanwhile: nothing is written.
        const state = drive.store.state;
        const known = new Set([
          ...(state.accepted ?? []),
          ...state.order,
          ...(state.ignored ?? []),
          ...(state.removed ?? []),
          ...Object.keys(state.leftOut ?? {}),
          ...oldIds
        ]);
        // The research trees beside a book tree are not the run's cards: they are neither checked nor touched.
        const beside = researchBesideBook(map);
        const rest = map.nodes.filter(node => !inBook.has(node.id) && !beside.ids.has(node.id));
        if (rest.some(node => !known.has(node.id))) throw new Error("map changed");
        for (const id of Object.keys(leftNow)) {
          const node = byId.get(id);
          if (!node) throw new Error("card missing from the map");
          leftOutNotes[id] = node.path;
        }
        const all = withResearchBack(
          placeLeftOut(nodes, rest, bookReadingOrder(map), new Map(map.nodes.map(node => [node.id, node.parentId]))),
          beside.research,
          map
        );
        if (all.length !== map.nodes.length + refs.length) throw new Error("map changed");
        linkAdded(
          map,
          refs.map(op => ({ id: real(op.ref), from: op.from })),
          beside.ids
        );
        map.nodes = arrangeMap(all, undefined, undefined, layoutOf(map));
        const order = bookReadingOrder(map).filter(id => inBook.has(id));
        if (order.length !== nodes.length) throw new Error("order differs");
        const parentOf = new Map(map.nodes.map(node => [node.id, node.parentId]));
        const chapters = Object.fromEntries(
          map.nodes
            .filter(node => inBook.has(node.id))
            .map(node => [
              node.id,
              { title: finalTitle.get(node.id) ?? drive.cards.get(node.id)?.title ?? "", path: node.path }
            ])
        );
        const fixed = (op: StructureOp): StructureOp => {
          const out: Record<string, unknown> = { ...op };
          for (const key of ["ref", "card", "into", "parent", "after"])
            if (typeof out[key] === "string") out[key] = real(out[key]);
          return out as unknown as StructureOp;
        };
        const applied: AppliedOp[] = sim.applied.map(a => ({
          id: a.id,
          op: fixed(a.op),
          before: {
            parent: a.before.parent === null ? null : real(a.before.parent),
            ...(a.before.after !== undefined ? { after: real(a.before.after) } : {}),
            title: a.before.title,
            ...(a.before.subtree?.length
              ? {
                  subtree: a.before.subtree.map(n => ({
                    id: real(n.id),
                    parentId: n.parentId === null ? null : real(n.parentId),
                    title: n.title
                  }))
                }
              : {}),
            ...(a.op.kind === "merge" ? { summary: summaryText(drive.cards.get(a.op.card)?.summary ?? "") } : {}),
            ...(a.op.kind === "merge" && homesOf(a.op.card).length ? { homes: homesOf(a.op.card) } : {})
          }
        }));
        made = state => {
          const trial = bookStructure(order, id => parentOf.get(id), drive.rootId).trialOf();
          const nodes = sim.result.map(item => ({
            id: real(item.id),
            parentId: item.parentId === null ? null : real(item.parentId),
            title: item.title
          }));
          return compose(state, {
            order,
            chapters,
            trial,
            nodes,
            applied,
            archived,
            accepted: map.nodes.flatMap(node => (beside.ids.has(node.id) ? [] : [node.id])),
            leftOut: leftNow
          });
        };
        const kept = (map.bookPipeline as { gateTrace?: string[] } | undefined)?.gateTrace;
        const done = made(drive.store.state);
        map.bookPipeline = kept ? { ...done, gateTrace: kept } : done;
      }
    };
    return { work, next: state => (made as (s: BookPipelineData) => BookPipelineData)(state), archived, leftOutNotes };
  }
}
