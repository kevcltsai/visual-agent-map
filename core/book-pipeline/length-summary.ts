/**
 * What the plan gate shows about the book's length: the time the owner asked for, the shorter one the map can hold (when it is shorter),
 * the expected total, and the cards kept, merged and left out. Pure: the caller hands over the saved run and the map's parents.
 *
 * The expected time is the sum of the kept cards' ceilings. A card that carries text never counts below {@link cardFloor}: when the owner
 * puts cards back beyond the time, each one is held at the floor and the total rises instead of the cards shrinking.
 */
import { type BookPipelineData, effectiveOrder } from "./model";
import {
  PROGRAM_REASON,
  cardCeilings,
  cardFloor,
  leafCards,
  lengthShapeOf,
  lengthTotal,
  minutesOf
} from "./length-plan";
import { bookParentOf, mergeEndOf } from "./structure-edit";

/** Why the program (not the editor, not the owner) left a card out; the screen turns the code into words. */
export type LengthReasonCode = "fit_section" | "fit_chapter";

export interface LengthSummaryKept {
  id: string;
  title: string;
  /** Reading time of the card at its ceiling (at least the floor for a card that carries text). */
  minutes: number;
}
export interface LengthSummaryMerged {
  id: string;
  title: string;
  intoId: string;
  intoTitle: string;
  /** The editor's own words ("" for the program's). */
  reason: string;
  reasonCode?: LengthReasonCode;
  opId: string;
}
export interface LengthSummaryLeftOut {
  id: string;
  title: string;
  /** How many cards below it go with it. */
  sections: number;
  reason: string;
  reasonCode?: LengthReasonCode;
  opId: string;
}
export interface LengthSummary {
  requestedMinutes: number;
  /** Only when the map holds less than was asked. */
  plannedMinutes?: number;
  expectedMinutes: number;
  kept: LengthSummaryKept[];
  merged: LengthSummaryMerged[];
  leftOut: LengthSummaryLeftOut[];
}

const REASON_CODES: Readonly<Record<string, LengthReasonCode>> = {
  [PROGRAM_REASON.section]: "fit_section",
  [PROGRAM_REASON.chapter]: "fit_chapter"
};
const reasonOf = (reason: string): { reason: string; reasonCode?: LengthReasonCode } => {
  const code = REASON_CODES[reason];
  return code ? { reason: "", reasonCode: code } : { reason };
};

/** The summary of a run with a length plan; undefined for a run without one. `parentOf` is the map's own parent of a card. */
export function lengthSummary(
  data: BookPipelineData,
  parentOf: (id: string) => string | null | undefined
): LengthSummary | undefined {
  const plan = data.lengthPlan;
  if (!plan) return undefined;
  const order = effectiveOrder(data);
  const rootId = order[0] ?? "";
  const bookParent = bookParentOf(order, parentOf, rootId);
  const titleOf = (id: string): string => data.chapters?.[id]?.title ?? "";
  const nodes = order.map(id => ({ id, parentId: id === rootId ? null : bookParent(id), title: titleOf(id) }));
  const shape = lengthShapeOf(nodes, rootId);
  const planned = plan.planned !== undefined && plan.planned < plan.minutes ? plan.planned : undefined;
  const ceilings = cardCeilings(
    { total: lengthTotal(planned ?? plan.minutes, plan.unit), unit: plan.unit, weights: plan.weights },
    shape
  );
  const floor = cardFloor(plan.unit);
  for (const id of leafCards(shape)) ceilings[id] = Math.max(ceilings[id] ?? 0, floor);
  const kept = order.map(id => ({ id, title: titleOf(id), minutes: minutesOf(ceilings[id] ?? 0, plan.unit) }));
  const total = order.reduce((sum, id) => sum + (ceilings[id] ?? 0), 0);

  const merged: LengthSummaryMerged[] = [];
  const leftOut: LengthSummaryLeftOut[] = [];
  const undone = new Set(data.structureEdit?.undone ?? []);
  // A card folded into one that was folded away itself (a chain) is listed under the card its subject ended in.
  const endOf = mergeEndOf(data.structureEdit?.applied ?? [], undone);
  for (const applied of data.structureEdit?.applied ?? []) {
    const { op, before } = applied;
    if (undone.has(applied.id) || (op.kind !== "remove" && op.kind !== "merge") || !data.leftOut?.[op.card]) continue;
    const common = { id: op.card, title: before.title, ...reasonOf(op.reason), opId: applied.id };
    if (op.kind === "merge") merged.push({ ...common, intoId: endOf(op.into), intoTitle: titleOf(endOf(op.into)) });
    else leftOut.push({ ...common, sections: before.subtree?.length ?? 0 });
  }
  return {
    requestedMinutes: plan.minutes,
    ...(planned !== undefined ? { plannedMinutes: planned } : {}),
    expectedMinutes: minutesOf(total, plan.unit),
    kept,
    merged,
    leftOut
  };
}
