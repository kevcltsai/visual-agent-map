/**
 * One more round over a finished AI proofread (a chapter's or the whole book's): opening it, closing it when it was cut short, and the
 * reader's "skip" of what is left. Pure, like the machine it serves (`machine.ts` runs the steps of the round).
 */
import type { AiPriorIssue } from "./ai-proof";
import {
  MAX_AI_FIX_ROUNDS,
  effectiveOrder,
  type AiProofOpen,
  type AiProofPending,
  type AiProofState,
  type BookPipelineData
} from "./model";

/** A reducer's answer: the new state, and whether anything was accepted (the same shape as the machine's). */
interface Committed {
  state: BookPipelineData;
  accepted: boolean;
}
const clone = (data: BookPipelineData): BookPipelineData => JSON.parse(JSON.stringify(data)) as BookPipelineData;
export const aiSlot = (data: BookPipelineData, nodeId?: string): AiProofState | undefined =>
  nodeId === undefined ? data.bookProof : data.aiProof?.[nodeId];
export function setAiSlot(next: BookPipelineData, nodeId: string | undefined, state: AiProofState): void {
  if (nodeId === undefined) next.bookProof = state;
  else next.aiProof = { ...(next.aiProof ?? {}), [nodeId]: state };
}
export const squash = (text: string): string => text.replace(/\s+/g, "");
/** What an item says about its fix (give two versions, or take the claim out), for the copy of it. An older save's `sources_conflict` had only its reason. */
export const bothOf = (item: {
  both?: true;
  otherChapter?: number;
  absent?: true;
  reason?: string;
}): { both?: true; otherChapter?: number; absent?: true } =>
  item.both || item.reason === "sources_conflict"
    ? { both: true, ...(item.otherChapter ? { otherChapter: item.otherChapter } : {}) }
    : item.absent
      ? { absent: true }
      : {};
/** An unwritten second version is told as that; a fix that was blocked keeps what blocked it. */
const openReason = (item: { both?: true }, reason: string): string =>
  item.both && ["not_fixed", "not_fixed_in_time"].includes(reason) ? "sources_conflict" : reason;
type Spot = { quote: string; chapter?: number };
/** The same passage of the same chapter: ids are renumbered by every check, so problems are matched by this. */
export const sameSpot = (a: Spot, b: Spot): boolean =>
  squash(a.quote) === squash(b.quote) && (a.chapter ?? 1) === (b.chapter ?? 1);
/** The open problems no edit can fix: one more fix round never sends them (the AI judged so, no source can be read, or the text is the reader's). */
export const AI_AGAIN_EXCLUDED: readonly string[] = ["unfixable", "source_unreachable", "hand_edited"];
/** Every item under an id of its own (a kept one and one of the new check may both be "P1"): a skip names its item by it. */
export const withOwnIds = (open: readonly AiProofOpen[]): AiProofOpen[] => {
  const used = new Set<string>();
  return open.map(item => {
    let id = item.id;
    for (let n = 2; used.has(id); n++) id = `${item.id}-${n}`;
    used.add(id);
    return id === item.id ? item : { ...item, id };
  });
};
export const withOpen = (
  open: readonly AiProofOpen[],
  pending: readonly AiProofPending[],
  reasonOf: (id: string) => string
): AiProofOpen[] => [
  ...open.filter(item => AI_AGAIN_EXCLUDED.includes(item.reason) || !pending.some(tried => tried.id === item.id)),
  ...pending.map(item => ({
    id: item.id,
    ...(item.chapter ? { chapter: item.chapter } : {}),
    quote: item.quote,
    problem: item.problem,
    reason: openReason(item, reasonOf(item.id)),
    ...bothOf(item)
  }))
];
/** A finished proofread one more round may take: complete, or incomplete only because the book left AI-locked chapters out. */
const settled = (slot: AiProofState | undefined): slot is AiProofState =>
  !!slot?.done && (!slot.incomplete || !!slot.locked?.length);
/** A problem one more round sends to the fix: not one no edit can fix, nor one the reader skipped. */
export const fixable = (item: AiProofOpen): boolean => !item.skipped && !AI_AGAIN_EXCLUDED.includes(item.reason);
const againTargets = (slot: AiProofState | undefined, key: string): AiProofOpen[] =>
  settled(slot) && slot.key === key ? slot.open.filter(fixable) : [];
/**
 * One more fix-and-check round over a finished AI proofread (the book's `nodeId` is undefined): the slot goes back to the last round's
 * fix with the fixable open problems as its targets (no suggestion: the fix reads the problem and the quote). `open` stays as it is, so
 * the counts do not move while it works; the next `applyAiFix` and `applyAiProof` finish it. Not accepted (nothing changes) when the slot is
 * not finished, was `incomplete`, was made for another text (`key`: a hand edit), or has no fixable problem.
 */
export function reopenAiRound(data: BookPipelineData, nodeId: string | undefined, key: string): Committed {
  if (nodeId !== undefined && !effectiveOrder(data).includes(nodeId)) return { state: data, accepted: false };
  const found = aiSlot(data, nodeId);
  const targets = againTargets(found, key);
  if (!found || !targets.length) return { state: data, accepted: false };
  const next = clone(data);
  const slot: AiProofState = {
    ...found,
    step: "fix",
    round: MAX_AI_FIX_ROUNDS - 1,
    attempts: 0,
    again: true,
    pending: targets.map(item => ({
      id: item.id,
      ...(item.chapter ? { chapter: item.chapter } : {}),
      quote: item.quote,
      problem: item.problem,
      suggestion: "",
      ...bothOf(item)
    }))
  };
  delete slot.done;
  delete slot.refused;
  setAiSlot(next, nodeId, slot);
  next.revision++;
  return { state: next, accepted: true };
}
/**
 * One more whole check over a finished proofread: its check never finished, a chapter was written again after it, or its text changed
 * while problems were open. The slot starts over for the text of `key` (check, then the usual fix rounds) and keeps what it said until
 * now in `before`: a round cut short gives that back, and the bar shows it meanwhile.
 */
export function reopenAiCheck(data: BookPipelineData, nodeId: string | undefined, key: string): Committed {
  if (nodeId !== undefined && !effectiveOrder(data).includes(nodeId)) return { state: data, accepted: false };
  const found = aiSlot(data, nodeId);
  if (!found?.done) return { state: data, accepted: false };
  const next = clone(data);
  const { open, incomplete, stale, skipped, locked } = found;
  const slot: AiProofState = {
    ...found,
    key,
    step: "proof",
    round: 0,
    attempts: 0,
    again: true,
    before: {
      key: found.key,
      open,
      ...(incomplete ? { incomplete } : {}),
      ...(stale ? { stale } : {}),
      ...(skipped ? { skipped } : {}),
      ...(locked ? { locked } : {})
    },
    open: [],
    // The check is told what was open, so it says of each whether the text as it is now still has it.
    pending: open.filter(fixable).map(item => ({
      id: item.id,
      ...(item.chapter ? { chapter: item.chapter } : {}),
      quote: item.quote,
      problem: item.problem,
      suggestion: "",
      ...bothOf(item)
    }))
  };
  for (const field of ["done", "incomplete", "stale", "skipped", "locked", "refused"] as const) delete slot[field];
  setAiSlot(next, nodeId, slot);
  next.revision++;
  return { state: next, accepted: true };
}
/** What the slot says to the reader now: a whole check in progress still shows what was known before it. */
export const shownProof = (slot: AiProofState): AiProofState => (slot.before ? { ...slot, ...slot.before } : slot);
/** The id a skipped problem is told to the next check under: apart from the ids of the problems still open. */
const skipId = (id: string): string => `S-${id}`;
const skipsOf = (slot: Pick<AiProofState, "open" | "before">): AiProofOpen[] =>
  (slot.before ?? slot).open.filter(item => item.skipped);
/** What the reader skipped, for the check that follows: it says of each whether the text still has it (its own words for a problem change every time). */
export const skippedPrior = (slot: AiProofState | undefined): AiPriorIssue[] =>
  (slot ? skipsOf(slot) : []).map(item => ({
    id: skipId(item.id),
    ...(item.chapter ? { chapter: item.chapter } : {}),
    quote: item.quote,
    problem: item.problem
  }));
/** How much two sentences share, by their letter pairs (0..1). */
function alike(a: string, b: string): number {
  const pairs = (text: string): Set<string> => new Set([...squash(text)].map((c, at, all) => c + (all[at + 1] ?? "")));
  const [x, y] = [pairs(a), pairs(b)];
  return (2 * [...x].filter(pair => y.has(pair)).length) / Math.max(1, x.size + y.size);
}
/**
 * Which findings are problems the reader skipped: on the same sentence, and either in the same words or the one closest to it when the
 * check said (`still`) that the skipped problem is still there. Any other finding on that sentence is a new one: listed, never hidden.
 */
export function skippedAgain<T extends Spot & { problem: string }>(
  found: readonly T[],
  slot: AiProofState,
  still: readonly string[]
): { hits: Map<T, AiProofOpen>; touches: (item: T) => boolean } {
  const skips = skipsOf(slot);
  const hits = new Map<T, AiProofOpen>();
  for (const skip of skips) {
    const near = found.filter(item => !hits.has(item) && sameSpot(item, skip));
    const same = near.find(item => squash(item.problem) === squash(skip.problem));
    const best = still.includes(skipId(skip.id))
      ? [...near].sort((a, b) => alike(b.problem, skip.problem) - alike(a.problem, skip.problem))[0]
      : undefined;
    const hit = same ?? best;
    if (hit) hits.set(hit, skip);
  }
  return { hits, touches: item => skips.some(skip => sameSpot(item, skip)) };
}
/** A round of {@link reopenAiRound} that did not finish (stopped, out of budget, closed with the map): the slot is closed again with the problems it had before. */
export function closeAiRound(data: BookPipelineData, nodeId?: string): BookPipelineData {
  const found = aiSlot(data, nodeId);
  if (!found?.again || found.done) return data;
  const next = clone(data);
  const slot: AiProofState = { ...shownProof(found), done: true, attempts: 0 };
  delete slot.before;
  delete slot.pending;
  delete slot.again;
  delete slot.refused;
  setAiSlot(next, nodeId, slot);
  next.revision++;
  return next;
}
/** The finished whole-book proofread follows the text the program's own chapter fixes left (a round of "fix again" wrote chapters): a hand edit is never told apart here, so the caller passes the key it knew was current before. */
export function rekeyBookProof(data: BookPipelineData, from: string, to: string): Committed {
  if (!data.bookProof?.done || data.bookProof.stale || data.bookProof.key !== from || from === to)
    return { state: data, accepted: false };
  const next = clone(data);
  next.bookProof = { ...data.bookProof, key: to };
  next.revision++;
  return { state: next, accepted: true };
}
/** A finished book's chapter was written again by the AI: the whole-book proofread read the old text, so it is listed as still to do (a skip of it no longer holds). */
export function markBookStale(data: BookPipelineData, key: string): Committed {
  const found = data.bookProof;
  if (!found?.done || found.key === key || (found.stale && !found.skipped)) return { state: data, accepted: false };
  const next = clone(data);
  next.bookProof = { ...found, stale: true };
  delete next.bookProof.skipped;
  next.revision++;
  return { state: next, accepted: true };
}

/** One thing left on a finished book, as the reader skips it: an open problem of a proofread, a proofread that did not finish, or a chapter's own status. */
export type BookItemRef =
  | { kind: "open"; nodeId?: string; id: string; quote: string }
  | { kind: "check"; nodeId?: string }
  | { kind: "status"; nodeId: string; issue: string };
/** Whether the reader skipped this chapter's status as it is now (another issue is a new one). */
export const statusSkipped = (data: BookPipelineData, nodeId: string, issue: string): boolean =>
  data.skippedStatus?.[nodeId] === issue;
/**
 * Whether the proofread did not see the text as it is: it failed, or a chapter was written again after it. Chapters the whole-book one left
 * out as locked are named one by one instead (each "skipped (locked)", not open), so with any of them the unfinished flag adds no item.
 * The bar's count, the closing page and the round all use it.
 */
export const checkUnfinished = (slot: Pick<AiProofState, "incomplete" | "locked" | "stale">): boolean =>
  !!slot.stale || (!!slot.incomplete && !slot.locked?.length);
/** Skips one thing left, or takes the skip back. Not accepted when it is not there any more. */
export function setSkipped(data: BookPipelineData, ref: BookItemRef, on: boolean): Committed {
  const refused = { state: data, accepted: false };
  if (data.phase !== "done") return refused;
  const next = clone(data);
  if (ref.kind === "status") {
    if (!effectiveOrder(data).includes(ref.nodeId)) return refused;
    const skipped = { ...(next.skippedStatus ?? {}) };
    if (on) skipped[ref.nodeId] = ref.issue;
    else delete skipped[ref.nodeId];
    next.skippedStatus = skipped;
  } else {
    const slot = aiSlot(next, ref.nodeId);
    if (!slot?.done) return refused;
    const target: { skipped?: true } | undefined =
      ref.kind === "open"
        ? slot.open.find(item => item.id === ref.id && item.quote === ref.quote)
        : checkUnfinished(slot)
          ? slot
          : undefined;
    if (!target) return refused;
    if (on) target.skipped = true;
    else delete target.skipped;
  }
  next.revision++;
  return { state: next, accepted: true };
}
/** A failed chapter is done again (`held`: only checked): what it says now is kept until {@link endRedo}, so a round cut short never loses it. */
export function beginRedo(data: BookPipelineData, nodeId: string, issue: string, held: boolean): BookPipelineData {
  const next = clone(data);
  const proof = next.aiProof?.[nodeId];
  next.redoing = {
    ...(next.redoing ?? {}),
    [nodeId]: { issue, ...(proof ? { proof } : {}), ...(held ? { held } : {}) }
  };
  next.revision++;
  return next;
}
/** A chapter that is only checked again: its proofread goes on from the saved one ({@link reopenAiCheck}), so what the reader skipped there stays skipped. */
export function reopenRedo(data: BookPipelineData, nodeId: string, key: string): Committed {
  const saved = data.redoing?.[nodeId]?.proof;
  if (!saved?.done) return { state: data, accepted: false };
  return reopenAiCheck({ ...data, aiProof: { ...(data.aiProof ?? {}), [nodeId]: saved } }, nodeId, key);
}
/** The chapter was done again, or (`undo`) was not: its proofread as it was comes back. */
export function endRedo(data: BookPipelineData, nodeId: string, undo: boolean): BookPipelineData {
  if (!data.redoing?.[nodeId]) return data;
  const next = clone(data);
  const proof = next.redoing?.[nodeId].proof;
  if (undo && proof) setAiSlot(next, nodeId, proof);
  delete next.redoing?.[nodeId];
  if (!Object.keys(next.redoing ?? {}).length) delete next.redoing;
  next.revision++;
  return next;
}
