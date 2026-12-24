import {
  beginRedo,
  closeAiRound,
  endRedo,
  markBookStale,
  rekeyBookProof,
  reopenAiCheck,
  reopenAiRound,
  reopenRedo,
  setSkipped,
  type BookItemRef
} from "../../core/book-pipeline/ai-round";
import { aiProofKey } from "../../core/book-pipeline/ai-proof";
import { mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import { cardRevision, resumeRun, topUpBudget } from "../../core/book-pipeline/machine";
import { MAX_STEP_ATTEMPTS, effectiveOrder, type BookPipelineData } from "../../core/book-pipeline/model";
import { bookProofKey, fixAgainPlan, roundHasWork, type RoundCard } from "../../core/book-pipeline/round-plan";
import { redoFailedChapters } from "./book-fix-again-retry";
import { BookPipelineRunError } from "./book-pipeline-run-error";
import { roundCardOfFile } from "./book-round-cards";
import type { Drive, PipelineCard } from "./book-run-types";

/** What a round needs of the runner. */
export interface FixRoundHost {
  dead(drive: Drive): boolean;
  now(): number;
  readCard(path: string): Promise<PipelineCard>;
  /** The whole-book proofread's chapters: the texts its key is made of. */
  bookTexts(drive: Drive): Promise<readonly string[]>;
  aiBook(drive: Drive, step: "proof" | "fix"): Promise<void>;
  aiChapter(drive: Drive, nodeId: string, step: "proof" | "fix"): Promise<void>;
  /** A failed chapter again: written and checked (`own`: the reader's text, only checked), then its AI proofread. */
  redo(drive: Drive, nodeId: string, own: boolean): Promise<void>;
  proofAfterRedo(drive: Drive, nodeId: string): Promise<void>;
  /** The chapter says again what was wrong with it before the round. */
  giveBack(drive: Drive, nodeId: string, issue: string): Promise<void>;
  /** The closing page and the review notes follow the state. */
  settle(drive: Drive): Promise<void>;
  log(drive: Drive, calls: number): void;
}
/** The most steps one slot takes in a round: a check and its two fix rounds, every call tried three times. */
const MAX_TURNS = 20;

const keyOfBook = async (host: FixRoundHost, drive: Drive): Promise<string | undefined> => {
  const texts = await host.bookTexts(drive).catch(() => undefined);
  return texts && bookProofKey(texts);
};

/** A finished book whose chapter the AI wrote again: the whole-book proofread is listed as still to do when the texts are no longer the ones it read. */
export async function markStaleAfterRerun(host: FixRoundHost, drive: Drive): Promise<void> {
  if (!drive.store.state.bookProof?.done || effectiveOrder(drive.store.state).length < 2) return;
  const key = await keyOfBook(host, drive);
  if (key !== undefined && !host.dead(drive)) await drive.store.commit(state => markBookStale(state, key));
}

/**
 * The failed chapters a round did again: one that ended (checked, or failed again) with its proofread closed is done; one cut short on the
 * way says again what it said before the round, so nothing leaves the list without having been looked at.
 */
export async function settleRedo(host: Pick<FixRoundHost, "giveBack">, drive: Drive): Promise<void> {
  for (const [id, { issue, held, proof }] of Object.entries(drive.store.state.redoing ?? {})) {
    const stage = drive.stages.get(id);
    const slot = drive.store.state.aiProof?.[id];
    // A chapter that was only checked still has the text its old problems are about: a check that did not finish replaces none of them.
    const ended =
      (stage === "checked" || stage === "needs-review") &&
      !!slot?.done &&
      !(held && (slot.incomplete || slot.key === proof?.key));
    if (!ended && drive.cards.has(id)) await host.giveBack(drive, id, issue);
    await drive.store.commit(state => ({ state: endRedo(state, id, !ended), accepted: true }));
  }
}

/** Skips one thing left on a finished book, or takes the skip back; the closing page follows. */
export async function skipItems(
  host: FixRoundHost,
  drive: Drive,
  refs: readonly BookItemRef[],
  on: boolean
): Promise<void> {
  // One change of the book, whatever the number; one that is no longer there does not hold back the others.
  const done = await drive.store.commit(state => {
    let next = { state, accepted: false };
    for (const ref of refs) {
      const step = setSkipped(next.state, ref, on);
      if (step.accepted) next = { state: step.state, accepted: true };
    }
    return next;
  });
  if (!done?.accepted) throw new BookPipelineRunError("nothing");
  await host.settle(drive);
}

/**
 * One more round over a finished book (the "fix again" button), as {@link fixAgainPlan} says: the known problems get one fix and one
 * check; a proofread that never finished, or whose text changed, is done whole again; a chapter that failed its check is written again.
 * The book stays done; the limit is raised to cover the calls when it is short. A round cut short (stop, out of budget, unload) gives
 * every slot back what it listed before, so the counts never move except by a finished step. Refused ("nothing") when nothing can be done.
 */
export async function startFixRound(host: FixRoundHost, drive: Drive, data: BookPipelineData): Promise<void> {
  if (data.phase !== "done") throw new BookPipelineRunError("not_gate");
  const cards = new Map<string, RoundCard>();
  for (const id of effectiveOrder(data)) {
    const info = drive.cards.get(id);
    const card = info ? await host.readCard(info.path).catch(() => undefined) : undefined;
    if (card) cards.set(id, roundCardOfFile(card, drive.stages.get(id)));
  }
  const plan = fixAgainPlan(data, id => cards.get(id));
  if (!roundHasWork(plan)) throw new BookPipelineRunError(plan.locked ? "ai_locked" : "nothing");
  // A step may be tried MAX_STEP_ATTEMPTS times: the limit leaves room for that (a cap, not a spend), so one failed call does not pause the round.
  await drive.store.commit(state => ({
    state: resumeRun(topUpBudget(state, plan.calls * MAX_STEP_ATTEMPTS)) ?? state,
    accepted: true
  }));
  if (drive.store.state.status !== "running") throw new BookPipelineRunError("budget");
  const chapters = [
    ...plan.fix.map(id => ({ id, open: reopenAiRound })),
    ...plan.check.map(id => ({ id, open: reopenAiCheck }))
  ];
  const redone = [...plan.retry, ...plan.recheck];
  drive.job = async () => {
    drive.again = { done: 0, total: chapters.length + redone.length + (plan.book ? 1 : 0) };
    const finished = (): void => {
      if (drive.again) drive.again.done = Math.min(drive.again.total, drive.again.done + 1);
    };
    const live = (): boolean =>
      !host.dead(drive) &&
      !drive.controller.signal.aborted &&
      drive.fatal === undefined &&
      drive.store.state.status === "running";
    const book = async (open: typeof reopenAiRound): Promise<void> => {
      const key = live() ? await keyOfBook(host, drive) : undefined;
      const opened = key !== undefined ? await drive.store.commit(state => open(state, undefined, key)) : undefined;
      for (let turn = 0; opened?.accepted && turn < MAX_TURNS; turn++) {
        const slot = drive.store.state.bookProof;
        if (!slot?.again || slot.done || !live()) break;
        await host.aiBook(drive, slot.step);
      }
      finished();
    };
    // The book key while it is known to be current: it follows the program's own chapter fixes below, never a reader's edit.
    let chaptersKey: string | undefined;
    const follow = async (): Promise<void> => {
      const from = chaptersKey;
      const after = from !== undefined ? await keyOfBook(host, drive) : undefined;
      if (from === undefined || after === undefined || after === from) return;
      const done = await drive.store.commit(state => rekeyBookProof(state, from, after)).catch(() => undefined);
      if (done?.accepted) chaptersKey = after;
    };
    const chapterCard = (id: string): Promise<PipelineCard | undefined> =>
      host.readCard(drive.cards.get(id)?.path ?? "").catch(() => undefined);
    try {
      // Known problems of the book first: its key is current now, and the chapter slots a book fix changes follow it (applyAiFix).
      if (plan.book === "fix") await book(reopenAiRound);
      const before = await keyOfBook(host, drive);
      if (before !== undefined && drive.store.state.bookProof?.key === before) chaptersKey = before;
      for (const { id, open } of chapters) {
        if (!live()) break;
        const now = await chapterCard(id);
        const key =
          now && !now.aiLocked
            ? aiProofKey(cardRevision(drive.store.state, id), roundCardOfFile(now, undefined).body)
            : undefined;
        const opened = key !== undefined ? await drive.store.commit(state => open(state, id, key)) : undefined;
        if (!opened?.accepted) {
          finished();
          continue;
        }
        drive.busy.add(id);
        try {
          for (let turn = 0; turn < MAX_TURNS; turn++) {
            const slot = drive.store.state.aiProof?.[id];
            if (!slot?.again || slot.done || !live()) break;
            await host.aiChapter(drive, id, slot.step);
            // The book key follows the program's own write at once (not only when the round ends), so an unload at any point leaves it
            // current. A chapter whose text is no longer what the program wrote (a reader edit) is left alone.
            const written = chaptersKey !== undefined ? await chapterCard(id) : undefined;
            if (written && mayRewriteRaw(written.raw)) await follow();
          }
        } finally {
          drive.busy.delete(id);
          finished();
        }
      }
      await redoFailedChapters(redone, drive, () => host.now(), live, {
        run: async id => {
          const issue = cards.get(id)?.issue ?? "";
          await drive.store.commit(state => ({
            state: beginRedo(state, id, issue, plan.recheck.includes(id)),
            accepted: true
          }));
          await host.redo(drive, id, plan.recheck.includes(id));
        },
        proof: async id => {
          const now = plan.recheck.includes(id) ? await chapterCard(id) : undefined;
          if (now) {
            const { body } = roundCardOfFile(now, undefined);
            await drive.store.commit(state => reopenRedo(state, id, aiProofKey(cardRevision(state, id), body)));
          }
          await host.proofAfterRedo(drive, id);
        },
        finished
      });
      await settleRedo(host, drive);
      // The whole book is read last, so it reads what this round wrote.
      if (plan.book === "check") await book(reopenAiCheck);
    } finally {
      drive.again = undefined;
      if (!host.dead(drive)) {
        await settleRedo(host, drive).catch(() => undefined);
        await drive.store
          .commit(state => ({
            state: closeAiRound(effectiveOrder(state).reduce((current, id) => closeAiRound(current, id), state)),
            accepted: true
          }))
          .catch(() => undefined);
        await follow();
        await host.settle(drive);
      }
    }
  };
  host.log(drive, plan.calls);
}
