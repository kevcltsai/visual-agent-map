import { bookStructure } from "../../core/book-pipeline/structure";
import { bookKindOf } from "../../core/book-pipeline/book-kind";
import {
  dropStruck,
  undoStructure,
  restructureAtReview,
  samePlanReview,
  struckAdds
} from "../../core/book-pipeline/machine";
import {
  effectiveOrder,
  type BookPipelineData,
  type StructureEditState,
  type PipelineStep
} from "../../core/book-pipeline/model";
import { replaceBookPlanSection } from "../../core/book-pipeline/note-sections";
import {
  composeBookPlan,
  parseBookPlanBody,
  parseBookPlanDecisions,
  parseBookPlanSourceLines
} from "../../core/book-pipeline/plan-text";
import { bookAutoTokenLimit, bookCallCap } from "../../core/book-pipeline/estimate";
import { BookPipelineRunError } from "./book-pipeline-run-error";
import { bookReadingOrder } from "./presentation-order";
import {
  structureAfterUndo,
  simulateStructure,
  undoClosure,
  withoutPhantoms,
  undoAffected,
  reviewAffected,
  bookParentOf,
  type SimulatedStructure,
  type StructureNode,
  type StructureOp
} from "../../core/book-pipeline/structure-edit";
import { arrangeMap, layoutOf } from "../../map-layout";
import type { StructureWork } from "./book-structure-port";
import { type CardInfo, type Drive, type GuardOptions } from "./book-run-types";
import { placeLeftOut, researchBesideBook, withResearchBack } from "./run-place";
import { StructureWrite } from "./structure-write";
import type { BookPipelinePorts } from "./book-pipeline-run";

/** What editing and undoing the structure at the plan review needs from the runner. `dead` is asked again after every wait. */
export interface StructureUndoHost {
  dead(drive: Drive): boolean;
  gateEnter(action: string, mapPath: string, setup: (drive: Drive) => Promise<void>, early?: boolean): Promise<void>;
  openSaved(drive: Drive, mapPath: string): Promise<BookPipelineData>;
  canEditStructure(): boolean;
  config: BookPipelinePorts["config"];
  now: BookPipelinePorts["now"];
  readCard: BookPipelinePorts["readCard"];
  readMap: BookPipelinePorts["readMap"];
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void;
  readonly structure: Pick<StructureWrite, "lockedCards" | "structureWork" | "writeStructure">;
  /** The AI writer's guarded raw write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
}

/** The structure changes at the plan review: the owner's edits from chat, and their undo. */
export class StructureUndo {
  constructor(private readonly host: StructureUndoHost) {}

  /**
   * At gate 1: undoes the editor's structure changes (`opIds`, plus the later ones that lean on them, or "all"). One transaction puts the
   * parked notes back in Notes (their text untouched), parks the cards the editor added, and restores places and titles; then the run goes
   * back to planning and re-plans the cards whose neighbours or identity changed. Any parked note missing: nothing is changed. Refused
   * (not_gate1) outside a running gate 1; "busy" while a drive of the map runs. Neighbour lines and chapter numbers of the other cards are
   * rewritten by the program (no AI call). An id that was already undone, or none: no change.
   */
  async undoStructureEdit(mapPath: string, opIds: readonly string[] | "all"): Promise<void> {
    return this.host.gateEnter("undoStructure", mapPath, async drive => {
      const data = await this.host.openSaved(drive, mapPath);
      const edit = data.structureEdit;
      if (data.phase !== "gate1" || data.status !== "running" || !edit) throw new BookPipelineRunError("not_gate1");
      const undone = new Set(edit.undone ?? []);
      const ids = [
        ...undoClosure(edit.applied, opIds === "all" ? edit.applied.map(a => a.id) : opIds, edit.before.rootId)
      ].filter(id => !undone.has(id));
      if (!ids.length) return;
      if (!this.host.canEditStructure()) throw new BookPipelineRunError("missing");
      await this.undoOps(drive, data, edit, ids);
    });
  }

  /** The trial's gate, inside the owner's "go on writing": takes the struck chapters out and begins the writing. False when none is struck. */
  async dropStruckChapters(drive: Drive, data: BookPipelineData): Promise<boolean> {
    const edit = data.structureEdit;
    const struck = struckAdds(data);
    if (!edit || !struck.length || data.phase !== "gate1" || data.planReview) return false;
    if (!this.host.canEditStructure()) throw new BookPipelineRunError("missing");
    const undone = new Set(edit.undone ?? []);
    const ids = [...undoClosure(edit.applied, struck, edit.before.rootId)].filter(id => !undone.has(id));
    await this.undoOps(drive, data, edit, ids, dropStruck);
    return true;
  }

  /**
   * Cards put back make a longer book: the call cap is raised to the new size and an automatic token limit with it
   * (`tokenAuto`); the owner's own limit is never changed, whatever its value, and nothing is lowered. Only for a run with a length plan.
   */
  private roomForCards(state: BookPipelineData, mapPath: string, cards: number): BookPipelineData {
    if (!state.lengthPlan) return state;
    const config = this.host.config(mapPath);
    const budget = { ...state.budget };
    budget.limit = Math.max(
      budget.limit,
      budget.used + bookCallCap(cards, config.maxAutoCalls, bookKindOf(state.kind))
    );
    if (budget.tokenLimit !== undefined && budget.tokenAuto)
      budget.tokenLimit = Math.max(
        budget.tokenLimit,
        (budget.tokensUsed ?? 0) + bookAutoTokenLimit(cards, bookKindOf(state.kind))
      );
    return { ...state, budget };
  }

  /**
   * The one undo transaction, for the owner's 還原: puts the cards of the undone ops back (`ids` is already closed over their
   * dependants), then commits the plain undo (back to planning, the touched cards planned again), or what `settle` makes of it.
   */
  private async undoOps(
    drive: Drive,
    data: BookPipelineData,
    edit: StructureEditState,
    ids: readonly string[],
    settle: typeof undoStructure = undoStructure
  ): Promise<void> {
    const undone = new Set(edit.undone ?? []);
    const picked = new Set(ids);
    const order = effectiveOrder(data);
    const bookParent = bookParentOf(order, id => drive.parents.get(id), drive.rootId);
    const current: StructureNode[] = order.map(id => ({
      id,
      parentId: id === drive.rootId ? null : bookParent(id),
      title: drive.cards.get(id)?.title ?? ""
    }));
    let nodes = structureAfterUndo({ rootId: drive.rootId, nodes: current }, edit.before, edit.applied, picked, undone);
    const nowIds = new Set(order);
    const newIds = new Set(nodes.map(n => n.id));
    const restored = nodes.map(n => n.id).filter(id => !nowIds.has(id));
    const dropped = order.filter(id => !newIds.has(id));
    // Only cards the editor added may vanish in an undo; anything else disappearing means the inverse is unsafe.
    const added = new Set(
      edit.applied.filter(a => picked.has(a.id) && a.op.kind === "add").map(a => (a.op as { ref: string }).ref)
    );
    if (dropped.some(id => !added.has(id))) throw new BookPipelineRunError("unsafe");
    const parkedAt = edit.archived ?? {};
    // A card the editor left out is still on the map (its note and place untouched); only an older run's removed card was parked.
    const leftBack = new Set(restored.filter(id => data.leftOut?.[id]));
    for (const id of leftBack) if (!drive.parents.has(id)) throw new BookPipelineRunError("missing");
    // Every parked note must still be there, or nothing is changed.
    for (const id of restored) {
      if (leftBack.has(id)) continue;
      const at = parkedAt[id];
      if (
        !at ||
        !(await this.host.readCard(at).then(
          () => true,
          () => false
        ))
      )
        throw new BookPipelineRunError("missing");
    }
    const titleOf = new Map(nodes.map(n => [n.id, n.title]));
    // The cards whose own plan no longer fits: the put-back ones, the merge targets, those that changed between chapter and section.
    const affected = undoAffected(drive.rootId, current, nodes, edit.applied, picked);
    // The title and note of each card now on the map, the left-out ones read from their notes: whichever differs from the title the
    // undo works out is renamed (a card renamed first and left out later gets its first title back, and the other way round).
    const here = new Map<string, { path: string; title: string }>();
    const mapNodes = leftBack.size ? (await this.host.readMap(drive.mapPath)).nodes : [];
    for (const n of nodes) {
      if (nowIds.has(n.id)) {
        const own = drive.cards.get(n.id);
        if (own) here.set(n.id, { path: own.path, title: own.title });
      } else if (leftBack.has(n.id)) {
        const path = mapNodes.find(node => node.id === n.id)?.path;
        const title =
          path === undefined
            ? undefined
            : await this.host.readCard(path).then(
                card => card.title,
                () => undefined
              );
        if (path === undefined || title === undefined) throw new BookPipelineRunError("missing");
        here.set(n.id, { path, title });
      }
    }
    const renamed = nodes.filter(n => here.has(n.id) && here.get(n.id)?.title !== n.title);
    const parkedNow: Record<string, string> = {};
    let next: ((state: BookPipelineData) => BookPipelineData) | undefined;
    const work: StructureWork = {
      create: [],
      archive: dropped.map(id => ({ id, path: (drive.cards.get(id) as CardInfo).path })),
      restore: restored.filter(id => !leftBack.has(id)).map(id => ({ id, path: parkedAt[id] })),
      rename: renamed.map(n => ({ id: n.id, path: (here.get(n.id) as { path: string }).path, title: n.title })),
      edit: (map, tools) => {
        const byId = new Map(map.nodes.map(node => [node.id, node]));
        const renamedIds = new Set(renamed.map(n => n.id));
        const currentParent = new Map(current.map(n => [n.id, n.parentId]));
        const projected = bookParentOf(
          nodes.map(n => n.id),
          id => drive.parents.get(id),
          drive.rootId
        );
        const placed = nodes.map(item => {
          if (!nowIds.has(item.id) && !leftBack.has(item.id))
            return {
              id: item.id,
              path: tools.pathOf(parkedAt[item.id]),
              parentId: item.parentId,
              x: 0,
              y: 0,
              collapsed: false
            };
          const own = byId.get(item.id);
          if (!own) throw new Error("card missing from the map");
          // A card the undo did not move keeps its own parent on the map (it may hang under a card that is not in the book). A card put
          // back from the left-out ones goes to the parent the undo worked out, unless its own parent is still out of the book and the
          // nearest card that is in it is that parent.
          const keep = leftBack.has(item.id)
            ? item.parentId === projected(item.id)
            : item.parentId === currentParent.get(item.id);
          return {
            ...own,
            parentId: keep ? own.parentId : item.parentId,
            ...(renamedIds.has(item.id) ? { path: tools.pathOf(own.path) } : {})
          };
        });
        for (const id of dropped) {
          const node = byId.get(id);
          if (!node) throw new Error("card missing from the map");
          parkedNow[id] = tools.pathOf(node.path);
        }
        const survivors = new Set(placed.map(node => node.id));
        const droppedSet = new Set(dropped);
        const state = drive.store.state;
        const known = new Set([
          ...(state.accepted ?? []),
          ...state.order,
          ...(state.ignored ?? []),
          ...(state.removed ?? []),
          ...Object.keys(state.leftOut ?? {})
        ]);
        const beside = researchBesideBook(map);
        const rest = map.nodes.filter(
          node => !survivors.has(node.id) && !droppedSet.has(node.id) && !beside.ids.has(node.id)
        );
        if (rest.some(node => !known.has(node.id))) throw new Error("map changed");
        const all = withResearchBack(
          placeLeftOut(placed, rest, bookReadingOrder(map), new Map(map.nodes.map(node => [node.id, node.parentId]))),
          beside.research,
          map
        );
        if (all.length !== map.nodes.length - dropped.length + restored.filter(id => !leftBack.has(id)).length)
          throw new Error("map changed");
        map.nodes = arrangeMap(all, undefined, undefined, layoutOf(map));
        const reading = bookReadingOrder(map).filter(id => survivors.has(id));
        if (reading.length !== placed.length) throw new Error("order differs");
        const parentOf = new Map(map.nodes.map(node => [node.id, node.parentId]));
        const chapters = Object.fromEntries(
          map.nodes
            .filter(node => survivors.has(node.id))
            .map(node => [node.id, { title: titleOf.get(node.id) ?? "", path: node.path }])
        );
        next = state => {
          const trial = bookStructure(reading, id => parentOf.get(id), drive.rootId).trialOf();
          const kept = Object.fromEntries(Object.entries(parkedAt).filter(([id]) => !restored.includes(id)));
          const noLeft = { ...state };
          delete noLeft.leftOut;
          const stay = Object.entries(state.leftOut ?? {}).filter(([id]) => !leftBack.has(id));
          const leftNext = stay.length ? Object.fromEntries(stay) : undefined;
          const moved: BookPipelineData = {
            ...noLeft,
            order: reading,
            accepted: map.nodes.flatMap(node => (beside.ids.has(node.id) ? [] : [node.id])),
            chapters,
            ...(state.trial ? { trial } : {}),
            structureEdit: { ...(state.structureEdit as StructureEditState), archived: { ...kept, ...parkedNow } },
            ...(leftNext ? { leftOut: leftNext } : {})
          };
          return this.roomForCards(
            settle(moved, [...ids], this.host.now(), [...affected]),
            drive.mapPath,
            reading.length
          );
        };
        const keptTrace = (map.bookPipeline as { gateTrace?: string[] } | undefined)?.gateTrace;
        const made = next(drive.store.state);
        map.bookPipeline = keptTrace ? { ...made, gateTrace: keptTrace } : made;
      }
    };
    const outcome = await this.host.structure.writeStructure(
      drive,
      work,
      state => (next as (s: BookPipelineData) => BookPipelineData)(state),
      parkedNow,
      () => !this.host.dead(drive)
    );
    if (!outcome.ok) {
      this.host.log(drive, "structure_undo_failed", "-", "plan", outcome.code);
      if (outcome.rollbackFailed) throw new Error("structure_rollback");
      throw new BookPipelineRunError(this.host.dead(drive) ? "disposed" : "stale");
    }
    await this.pointHomesBack(drive, edit, picked);
    // The other cards' neighbour lines and numbers follow the restored order (a program rewrite; the loop's first round does it).
    for (const id of effectiveOrder(drive.store.state))
      if (id !== drive.rootId && !affected.has(id)) drive.planSkipped.add(id);
    this.host.log(drive, "gate1", "-", "plan", `undo_structure:${ids.length}`);
  }

  /**
   * At the plan review (gate 1, before the trial): applies the structure ops the owner asked for in chat. `expect` is the run and tree the
   * proposal was made on; a different run or phase start is refused "not_gate1", a different tree "stale", and a drive of the map "busy"; a
   * refusal writes nothing. Removed notes are parked in Archive. The ops are appended to the gate's list (so 還原 works on them), only the
   * cards they touched are planned again (the editor's pass does not run), and the run returns to gate 1. Resolves with what was applied
   * as soon as the change is written (the re-plan goes on in the background; its failure is the run's own, shown by the bar).
   * `opening` is the chief editor's return line, or a function of the number of cards planned again.
   */
  async editStructureAtReview(
    mapPath: string,
    ops: readonly StructureOp[],
    expect: { runId: string; phaseStartedAt: string; nodes: readonly StructureNode[] },
    opening: string | ((affected: number) => string)
  ): Promise<{ applied: string[]; refused: { id: string; code: string }[]; affected: number }> {
    const result = { applied: [] as string[], refused: [] as { id: string; code: string }[], affected: 0 };
    await this.host.gateEnter(
      "editStructure",
      mapPath,
      async drive => {
        const data = await this.host.openSaved(drive, mapPath);
        if (!samePlanReview(data, expect)) throw new BookPipelineRunError("not_gate1");
        if (!this.host.canEditStructure()) throw new BookPipelineRunError("missing");
        const order = effectiveOrder(data);
        const bookParent = bookParentOf(order, id => drive.parents.get(id), drive.rootId);
        const baseNodes: StructureNode[] = order.map(id => ({
          id,
          parentId: id === drive.rootId ? null : bookParent(id),
          title: drive.cards.get(id)?.title ?? ""
        }));
        if (JSON.stringify(baseNodes) !== JSON.stringify(expect.nodes)) throw new BookPipelineRunError("stale");
        const locked = await this.host.structure.lockedCards(drive, order);
        const sim = withoutPhantoms(ops, list =>
          simulateStructure({ rootId: drive.rootId, nodes: baseNodes }, list, locked)
        ) as SimulatedStructure;
        result.refused = sim.rejected.map(r => ({ id: r.op.id, code: r.code }));
        if (!sim.applied.length) return;
        let affected: string[] = [];
        const { work, next, archived, leftOutNotes } = this.host.structure.structureWork(
          drive,
          sim,
          baseNodes,
          [],
          (state, parts) => {
            const old = state.structureEdit;
            affected = [...reviewAffected(drive.rootId, baseNodes, parts.nodes, parts.applied)];
            const left = { ...state.leftOut, ...parts.leftOut };
            return restructureAtReview(
              {
                ...state,
                order: parts.order,
                accepted: parts.accepted,
                ...(Object.keys(left).length ? { leftOut: left } : {}),
                chapters: parts.chapters,
                ...(state.trial ? { trial: parts.trial } : {}),
                structureEdit: {
                  ...(old ?? { runId: state.runId, rejected: [], before: { rootId: drive.rootId, nodes: baseNodes } }),
                  applied: [...(old?.applied ?? []), ...parts.applied],
                  archived: { ...old?.archived, ...parts.archived }
                }
              },
              this.host.now(),
              affected,
              typeof opening === "function" ? opening(affected.length) : opening
            );
          }
        );
        const outcome = await this.host.structure.writeStructure(
          drive,
          work,
          next,
          { ...archived, ...leftOutNotes },
          () => !this.host.dead(drive)
        );
        if (!outcome.ok) {
          this.host.log(drive, "structure_chat_failed", "-", "plan", outcome.code);
          if (outcome.rollbackFailed) throw new Error("structure_rollback");
          throw new BookPipelineRunError(this.host.dead(drive) ? "disposed" : "stale");
        }
        // The other cards' neighbour lines and numbers follow the new order (a program rewrite; the loop's first round does it).
        for (const id of effectiveOrder(drive.store.state))
          if (id !== drive.rootId && !affected.includes(id)) drive.planSkipped.add(id);
        result.applied = sim.applied.map(a => a.id);
        result.affected = affected.length;
        this.host.log(drive, "gate1", "-", "plan", `edit_structure:${sim.applied.length}`);
      },
      true
    );
    return result;
  }

  /** After an undo: the materials that were homed on a merged card (recorded at the merge) point at it again, and a home that names a card by the title of an undone rename names it by the old one. Best effort; a changed line is left. */
  private async pointHomesBack(drive: Drive, edit: StructureEditState, picked: ReadonlySet<string>): Promise<void> {
    try {
      const root = drive.cards.get(drive.rootId);
      if (!root) return;
      const card = await this.host.readCard(root.path);
      const book = parseBookPlanBody(card.raw);
      let changed = false;
      const materials = book.materials.map(material => ({ ...material }));
      for (const a of edit.applied) {
        if (!picked.has(a.id) || a.op.kind !== "merge" || !a.before.homes?.length) continue;
        const target = drive.cards.get(a.op.into)?.title;
        for (const material of materials)
          if (target && material.home !== a.before.title && a.before.homes.includes(material.name)) {
            material.home = a.before.title;
            changed = true;
          }
      }
      // A card whose rename was undone: the homes that named it by the new title name it by the old one.
      for (const a of edit.applied)
        if (picked.has(a.id) && a.op.kind === "rename")
          for (const material of materials)
            if (material.home === a.op.title && material.home !== a.before.title) {
              material.home = a.before.title;
              changed = true;
            }
      if (!changed) return;
      const section = composeBookPlan(
        {
          thread: book.thread,
          decisions: parseBookPlanDecisions(card.raw),
          materials,
          sourceLines: parseBookPlanSourceLines(card.raw)
        },
        drive.config.language
      ).replace(/^## .*\n\n?/, "");
      await this.host.updateNoteRawGuarded(root.path, content => replaceBookPlanSection(content, section), {
        rejectAiCard: true,
        expectedContent: card.raw,
        authorize: () => !this.host.dead(drive)
      });
    } catch {
      // the homes keep the target's title; the plan reads the same
    }
  }
}
