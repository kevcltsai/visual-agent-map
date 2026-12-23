/**
 * The picture book's progress, as every surface shows it (the bar's stage row and explanation line, the three lights on each card,
 * the track and its percentage, the chat's answer to "how far is it"). Pure: the saved run, the cards' stages and the runner's live
 * jobs in; one model out. No surface counts progress by itself, so the numbers agree everywhere.
 */
import { aiChapterDue, BOOK_PROOF_BUSY, PLAN_EDIT_BUSY, PLAN_EDIT_MIN_CARDS } from "./machine";
import { effectiveOrder, MAX_STEP_ATTEMPTS, type BookPipelineData, type PipelineStage } from "./model";

/** Off = not done; run = in work now (blinks, with a clock); on = done; warn = needs a person's look. */
export type LightState = "off" | "run" | "on" | "warn";
export interface Light {
  state: LightState;
  /** When the job behind a running light began (ms since the epoch). */
  startedAt?: number;
}
export interface CardLights {
  nodeId: string;
  plan: Light;
  /** Writing, pictures included: lit only once the pictures are filled (the card's stage is written). */
  write: Light;
  /** The card's proofread, its AI proofread and fixes included. */
  proof: Light;
}
/** A whole-book job: the global plan, the chief editor's read-through, the whole-book AI proofread. */
export interface BookJob {
  lit: boolean;
  /** In work now (ms since the epoch it began); absent otherwise. */
  startedAt?: number;
}
export type StageKey = "plan" | "confirm" | "trial" | "review" | "write" | "proof";
export type StageState = "off" | "run" | "on" | "wait" | "skip" | "warn";
export interface StageCell {
  key: StageKey;
  state: StageState;
  /** Cards in work in this stage now (the blinking lights of its colour). */
  running: number;
  /** Cards finished in this stage (their lights of its colour are lit). */
  done: number;
  /** Cards needing a person's look in this stage (orange lights). */
  warn: number;
  total: number;
  /** Every card is through this stage, its whole-book job (plan: the chief editor's read, proof: the whole-book proofread) is still to come or in work: a full count would read as finished. */
  bookLeft?: true;
}
/** What the explanation line says now; the surface puts it in words. */
export type SayCode =
  | "global"
  | "plan"
  | "chief"
  | "confirm"
  | "trial"
  | "review"
  | "write"
  | "book_proof"
  | "done"
  | "done_review"
  /** The run is over but a must-fix problem is still open: never "finished" (the bar sets it from its must-fix count). */
  | "unfinished"
  /** The run is over and the reader skipped a proofread that did not finish: written, but not "finished". */
  | "unchecked"
  /** A finished book that is at work again: a round of "fix again" (`round`), or anything else (a chapter written again, its proofread). */
  | "fixing"
  | "updating"
  | "stopped";
export interface BookSay {
  code: SayCode;
  /** The owner has something to do now (a gate, cards to look at, a stopped run). */
  act: boolean;
  /** The whole-book job in work, for its live clock. */
  job?: { key: "global" | "chief" | "bookProof"; startedAt: number };
  /** `unfinished` and `fixing`: the must-fix problems still open. */
  open?: number;
  /** `fixing` only: slots finished and slots to work on. */
  round?: { done: number; total: number };
}
export interface BookProgressModel {
  cards: CardLights[];
  jobs: { globalPlan: BookJob; chief: BookJob; bookProof: BookJob };
  stages: StageCell[];
  say: BookSay;
  /** Lit lights by colour: the whole-book plan and the chief editor count as plan, the whole-book proofread as proof. */
  segments: { plan: number; write: number; proof: number };
  lit: number;
  /** Cards × 3 + the 3 whole-book jobs. */
  denominator: number;
  /** The runner's estimate (only once it has a real speed); absent means no number is shown. */
  etaSeconds?: number;
  /** The trial's cards (empty without a trial). */
  trial: string[];
  /** The run stops for the owner once, after the trial: there is no direction to confirm before it. */
  oneStop?: true;
}
export type LiveStep = "plan" | "write" | "images" | "proof";
export interface BookProgressInput {
  data: BookPipelineData;
  /** The phase and status to read (the runner's live ones when it has them); default: the saved ones. */
  phase?: BookPipelineData["phase"];
  status?: BookPipelineData["status"];
  stageOf: (nodeId: string) => PipelineStage | undefined;
  /** A card's `pipeline-issue` (its failing step is read from `plan|write|proof failed`). */
  issueOf?: (nodeId: string) => string | undefined;
  /** The reader ticked this card's review box for the attention it has now: its proofread finding no longer needs a look. */
  resolved?: (nodeId: string) => boolean;
  /** A drive is running the book now. */
  active: boolean;
  /** The runner's jobs in work: a card id, "global", or the whole-book keys (PLAN_EDIT_BUSY, BOOK_PROOF_BUSY). */
  live?: readonly { nodeId: string; step: LiveStep; startedAt: number }[];
  etaSeconds?: number;
}

// Only a whole question about how far the book is ("進度？", "書寫到哪了", "what's the progress?"); a request that merely mentions the
// progress ("把進度表刪掉", "進度條能改顏色嗎", "到哪裡找圖？") goes to the AI.
const ZH_PROGRESS =
  /^(現在|目前|现在)?(這本書|这本书|書|书)?的?(寫|写)?的?(進度|进度)(呢|如何|怎樣|怎样|怎麼樣|怎么样)?[了呢嗎吗？?。!！]*$/;
const ZH_HOW_FAR = /^(現在|目前|现在)?(這本書|这本书|書|书)?(寫|写)?到哪(裡|里)?了?[呢嗎吗？?。!！]*$/;
const EN_PROGRESS = /^(what['’]?s the )?progress\??$|^how far( along)?( is it)?\??$/i;
/** A chat message asking how far the book is; the chat then answers from this model, no AI call. */
export function isBookProgressQuestion(message: string): boolean {
  const text = message.trim();
  return ZH_PROGRESS.test(text) || ZH_HOW_FAR.test(text) || EN_PROGRESS.test(text);
}

/** Which step a needs-review card stopped at: `plan|write|proof failed: …`; any other issue is the proofread's finding. */
export function failedStepOf(issue: string | undefined): "plan" | "write" | "proof" {
  const match = issue ? /^(plan|write|proof) failed/.exec(issue) : null;
  return (match?.[1] as "plan" | "write" | "proof" | undefined) ?? "proof";
}

const off: Light = { state: "off" };
const on: Light = { state: "on" };
const warn: Light = { state: "warn" };

export function bookProgress(input: BookProgressInput): BookProgressModel {
  const phase = input.phase ?? input.data.phase;
  const status = input.status ?? input.data.status;
  const data: BookPipelineData = phase === input.data.phase ? input.data : { ...input.data, phase };
  const order = effectiveOrder(data);
  const live = new Map((input.active ? (input.live ?? []) : []).map(item => [item.nodeId, item]));
  const cards = order.map(nodeId => cardLights(data, nodeId, input, live.get(nodeId)));
  const trial = (data.trial ?? []).filter(id => order.includes(id));
  const runAt = (key: string): { startedAt: number } | undefined => {
    const item = live.get(key);
    return item ? { startedAt: item.startedAt } : undefined;
  };
  // The chief editor reads only a book of at least PLAN_EDIT_MIN_CARDS cards, once, before the plan review; after it (or once it gave up) it is done.
  const pastPlanning = phase !== "planning" || (!!trial.length && !data.planReview);
  const jobs = {
    globalPlan: { lit: data.globalPlanned === true, ...runAt("global") },
    chief: {
      lit:
        data.planEdited === true ||
        order.length < PLAN_EDIT_MIN_CARDS ||
        pastPlanning ||
        (data.planEditAttempts ?? 0) >= MAX_STEP_ATTEMPTS,
      ...runAt(PLAN_EDIT_BUSY)
    },
    bookProof: { lit: data.bookProof?.done === true, ...runAt(BOOK_PROOF_BUSY) }
  };
  const count = (list: CardLights[], light: "plan" | "write" | "proof", state: LightState): number =>
    list.filter(card => card[light].state === state).length;
  const segments = {
    plan: count(cards, "plan", "on") + (jobs.globalPlan.lit ? 1 : 0) + (jobs.chief.lit ? 1 : 0),
    write: count(cards, "write", "on"),
    proof: count(cards, "proof", "on") + (jobs.bookProof.lit ? 1 : 0)
  };
  // Where the run is: the plan review, the trial, the trial's review, the writing, or past it.
  const atConfirm = phase === "gate1" && !!data.planReview;
  const inTrial = phase === "planning" && !!trial.length && !data.planReview;
  const atReview = phase === "gate1" && !data.planReview && !!trial.length;
  // A gate 1 with neither a plan review nor a trial (an older saved run) waits for nobody: it is part of the writing.
  const legacyGate = phase === "gate1" && !data.planReview && !trial.length;
  const writingOn = phase === "writing" || phase === "gate2" || phase === "done" || legacyGate;
  const stopped =
    status === "stopped" ||
    ((phase === "planning" || phase === "writing" || phase === "gate2" || legacyGate) && !input.active);
  const total = cards.length;
  const cell = (
    key: StageKey,
    state: StageState,
    list: CardLights[],
    light: "plan" | "write" | "proof"
  ): StageCell => ({
    key,
    state,
    running: count(list, light, "run"),
    done: count(list, light, "on"),
    warn: count(list, light, "warn"),
    total: list.length
  });
  const planList = cell("plan", "off", cards, "plan");
  const planBusy =
    jobs.globalPlan.startedAt !== undefined || jobs.chief.startedAt !== undefined || planList.running > 0;
  planList.state =
    phase !== "planning" || inTrial
      ? "on"
      : planBusy || (input.active && status === "running")
        ? "run"
        : planList.warn
          ? "warn"
          : "off";
  if (phase === "planning" && !inTrial && total && planList.done === total && !jobs.chief.lit) planList.bookLeft = true;
  const trialCards = cards.filter(card => trial.includes(card.nodeId));
  const trialCell = cell("trial", "off", trialCards, "proof");
  trialCell.running = trialCards.filter(
    c => c.plan.state === "run" || c.write.state === "run" || c.proof.state === "run"
  ).length;
  // No trial (the owner chose to write every card at once): the trial and its review are skipped.
  trialCell.state = !trial.length
    ? "skip"
    : inTrial
      ? input.active
        ? "run"
        : "off"
      : atReview || writingOn
        ? "on"
        : "off";
  // Past the trial's review the trial is finished, all of its cards: a trial card that needs a look later or is written again is
  // counted by the writing and proofread cells, not by the trial's (which would read "1/2" on a finished book).
  if (writingOn && trial.length) Object.assign(trialCell, { running: 0, done: trialCell.total, warn: 0 });
  const flowCell = (key: "write" | "proof"): StageCell => {
    const c = cell(key, "off", cards, key);
    if (!writingOn) {
      c.running = 0;
      return c;
    }
    const jobRun = key === "proof" && jobs.bookProof.startedAt !== undefined;
    const settled = phase === "gate2" || phase === "done" || c.done + c.warn === c.total;
    c.state =
      c.running > 0 || jobRun
        ? "run"
        : c.warn && settled
          ? "warn"
          : c.done === c.total && (key === "write" || jobs.bookProof.lit || phase === "done")
            ? "on"
            : phase === "writing" && input.active
              ? "run"
              : "off";
    const bookDue = phase !== "gate2" && phase !== "done" && !jobs.bookProof.lit;
    if (key === "proof" && c.total && c.done === c.total && (jobRun || bookDue)) c.bookLeft = true;
    return c;
  };
  const stages: StageCell[] = [
    planList,
    {
      key: "confirm",
      state: atConfirm ? "wait" : phase !== "planning" || inTrial ? "on" : "off",
      running: 0,
      done: 0,
      warn: 0,
      total: 0
    },
    trialCell,
    {
      key: "review",
      state: trialCell.state === "skip" ? "skip" : atReview ? "wait" : writingOn ? "on" : "off",
      running: 0,
      done: 0,
      warn: 0,
      total: 0
    },
    flowCell("write"),
    flowCell("proof")
  ];
  const warnCards = cards.filter(c => c.plan.state === "warn" || c.write.state === "warn" || c.proof.state === "warn");
  const job =
    jobs.globalPlan.startedAt !== undefined
      ? { key: "global" as const, startedAt: jobs.globalPlan.startedAt }
      : jobs.chief.startedAt !== undefined
        ? { key: "chief" as const, startedAt: jobs.chief.startedAt }
        : jobs.bookProof.startedAt !== undefined
          ? { key: "bookProof" as const, startedAt: jobs.bookProof.startedAt }
          : undefined;
  const code: SayCode =
    status === "stopped"
      ? "stopped"
      : atConfirm
        ? "confirm"
        : atReview
          ? "review"
          : stopped
            ? "stopped"
            : phase === "done" || phase === "gate2"
              ? warnCards.length
                ? "done_review"
                : job?.key === "bookProof"
                  ? "book_proof"
                  : "done"
              : job
                ? job.key === "global"
                  ? "global"
                  : job.key === "chief"
                    ? "chief"
                    : "book_proof"
                : phase === "planning"
                  ? inTrial
                    ? "trial"
                    : jobs.globalPlan.lit
                      ? "plan"
                      : "global"
                  : "write";
  const act = code === "confirm" || code === "review" || code === "done_review" || code === "stopped";
  return {
    cards,
    jobs,
    stages: data.oneStop ? stages.filter(stage => stage.key !== "confirm") : stages,
    ...(data.oneStop ? { oneStop: true as const } : {}),
    say: { code, act, ...(job && !stopped ? { job } : {}) },
    segments,
    lit: segments.plan + segments.write + segments.proof,
    denominator: total * 3 + 3,
    ...(input.etaSeconds !== undefined && Number.isFinite(input.etaSeconds) && input.etaSeconds >= 0
      ? { etaSeconds: input.etaSeconds }
      : {}),
    trial
  };
}

function cardLights(
  data: BookPipelineData,
  nodeId: string,
  input: BookProgressInput,
  live: { step: LiveStep; startedAt: number } | undefined
): CardLights {
  const stage = input.stageOf(nodeId);
  let plan: Light = stage ? on : off;
  let write: Light = stage === "written" || stage === "checked" ? on : off;
  let proof: Light =
    stage === "checked" && (data.aiProof?.[nodeId]?.done === true || !aiChapterDue(data, nodeId)) ? on : off;
  if (stage === "needs-review") {
    const failed = failedStepOf(input.issueOf?.(nodeId));
    if (failed === "plan") plan = warn;
    else if (failed === "write") write = warn;
    else {
      write = on;
      proof = input.resolved?.(nodeId) ? on : warn;
    }
  }
  if (live) {
    const running: Light = { state: "run", startedAt: live.startedAt };
    if (live.step === "plan") plan = running;
    else if (live.step === "proof") proof = running;
    else write = running;
  }
  return { nodeId, plan, write, proof };
}
