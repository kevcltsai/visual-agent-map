import { bookKindProfile } from "../../core/book-pipeline/book-kind";
import { autoFixesOf, cardRevision, type StepToken } from "../../core/book-pipeline/machine";
import { type PipelineStep } from "../../core/book-pipeline/model";
import { projectProofBody } from "../../core/book-pipeline/book-notes";
import {
  findStoredProof,
  findStoredProofModels,
  replaceResearchRecord,
  chapterBody,
  readerCallouts
} from "../../core/book-pipeline/note-sections";
import { parseBookPlanDecisions, parseCardPoints, parseChecklist } from "../../core/book-pipeline/plan-text";
import {
  composeProofRecord,
  relabelProofRecord,
  failedProofKey,
  isProofFailure,
  proofKey,
  proofVerdict,
  type ProofResult
} from "../../core/book-pipeline/proof";
import {
  type AuthorGroup,
  effectiveSettings,
  imageCountRange,
  lengthBody,
  lengthToken,
  type LengthReason
} from "../../core/book-pipeline/settings";
import { coverOffToken } from "../../core/book-pipeline/cover";
import { coverIsOff } from "../../core/book-pipeline/cover-block";
import type { NotePatch } from "../../repository";
import {
  checkImageText,
  composeImageTextLine,
  imageIssueTokens,
  latestSlotsRecord,
  pictureShortfallToken,
  captionLatinIssue,
  pictureMismatchToken,
  PICTURE_LIMITED_TOKEN,
  PICTURE_ORDER_TOKEN,
  placedOrderWrong,
  stripImageLines,
  type ImageSlot
} from "../../core/book-pipeline/image-slots";
import { bookChecksFor, researchVoiceSentences } from "../../core/book-pipeline/prose-checks";
import { untilAborted } from "../../core/abort";
import { proofFixInstruction } from "./book-pipeline-rerun";
import { isKeptRaw, programStampRaw } from "../../core/book-pipeline/body-integrity";
import { bookStepBase } from "./book-picture-search";
import { type Outcome, type Drive, type GuardOptions } from "./book-run-types";
import { leafKindOf, structuralKindOf } from "./run-place";
import { RunWrites } from "./run-writes";
import { code } from "./book-run-types";
import type { BookPipelinePorts } from "./book-pipeline-run";

import type { RunProgress } from "./run-progress";
/** The ids a needs-review proof names: its unmet fact points, else its unmet structure points, else the empty text. */
function unmetIds(items: readonly { id: string; type: string; status: string }[]): string {
  const unmet = items.filter(item => item.status === "unmet");
  const pick = unmet.filter(item => item.type === "fact");
  return (pick.length ? pick : unmet).map(item => code(item.id)).join(" ") || "no_body";
}

/** What the proofread step of one card needs from the runner. `authorize` is asked inside the write queue: nothing here caches it. */
export interface ProofStepHost {
  aiLockedStep(drive: Drive, nodeId: string, step: PipelineStep): Outcome;
  authorGroupOf(drive: Drive, nodeId: string, prompt: string): Promise<AuthorGroup | undefined>;
  authorize(drive: Drive, token: StepToken): () => boolean;
  lengthOf(drive: Drive, nodeId: string, body: string): Promise<LengthReason | undefined>;
  plannedSlots(prompt: string, always?: boolean): ImageSlot[] | undefined;
  proofChapters(
    drive: Drive,
    nodeId: string,
    card: { title: string; prompt: string }
  ): Promise<{ title: string; covers: string; entry?: string }[]>;
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  setStage: RunWrites["setStage"];
  ensureBackup: RunWrites["ensureBackup"];
  proofSectionOf: RunWrites["proofSectionOf"];
  logProofCounts: RunProgress["logProofCounts"];
  readCard: BookPipelinePorts["readCard"];
  runProofread: BookPipelinePorts["runProofread"];
  /** The AI writer's guarded writes; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteGuarded(
    path: string,
    patch: NotePatch,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
}

/** The proofread step of one card, its record in the research notes and its section in the note. */
export class ProofStep {
  constructor(private readonly host: ProofStepHost) {}

  async execProof(drive: Drive, token: StepToken, nodeId: string): Promise<Outcome> {
    const signal = drive.controller.signal;
    const info = drive.cards.get(nodeId);
    if (!info) return { kind: "failed", reason: "missing" };
    const card = await this.host.readCard(info.path);
    // "Keep my version" for this very text: the reader's answer is final, no proofread call; the chapter is done.
    if (isKeptRaw(card.raw)) return { kind: "ok", after: () => this.host.setStage(drive, nodeId, "checked", null) };
    if (card.aiLocked) return this.host.aiLockedStep(drive, nodeId, "proof");
    const checklist = parseChecklist(card.prompt);
    const chapter = chapterBody(card.detail);
    const body = projectProofBody(stripImageLines(chapter));
    const imageCheck = checkImageText(
      chapter,
      this.host.plannedSlots(card.prompt, structuralKindOf(drive, nodeId) !== undefined),
      latestSlotsRecord(card.detail)
    );
    const imageLine = composeImageTextLine(drive.config.language, imageCheck);
    if (!checklist.length) return { kind: "failed", reason: "empty_list" };
    if (!body.trim()) return { kind: "failed", reason: "no_body" };
    const key = proofKey({
      runId: token.runId,
      nodeId,
      revision: cardRevision(drive.store.state, nodeId),
      body,
      checklist
    });
    // The length rule: a third reason beside the facts and the structure. It never lowers another failure; with nothing else wrong it
    // still makes the chapter need a look, and it stays so once the one automatic redo is spent (no silent "checked").
    const length = await this.host.lengthOf(drive, nodeId, lengthBody(chapter, leafKindOf(drive, nodeId)));
    const lengthIssue = length ? lengthToken(length) : "";
    // Fewer pictures than the owner's minimum, and any placed picture off its text, are reasons to look (never a rewrite of the
    // text): see pictureShortfallToken and pictureMismatchToken.
    const minimum = await this.pictureMinimum(drive, nodeId);
    const limited = imageCheck.issues.some(issue => issue.code === "rate_limited");
    const offIndexes = imageCheck.issues.flatMap(issue =>
      issue.code === "mismatch" && issue.index !== undefined ? [issue.index] : []
    );
    const pictureIssue = [
      ...(minimum !== undefined && imageCheck.placed + imageCheck.diagrams < minimum
        ? [pictureShortfallToken(imageCheck.placed + imageCheck.diagrams, minimum)]
        : // A figure book's chapter without a drawn figure needs a look; photos do not count as the figure.
          leafKindOf(drive, nodeId) === "figures" && imageCheck.diagrams < bookKindProfile("figures").fewestUsable
          ? [pictureShortfallToken(imageCheck.diagrams, bookKindProfile("figures").fewestUsable)]
          : []),
      ...(limited ? [PICTURE_LIMITED_TOKEN] : []),
      ...(leafKindOf(drive, nodeId) === "atlas" && placedOrderWrong(chapter, latestSlotsRecord(card.detail))
        ? [PICTURE_ORDER_TOKEN]
        : []),
      ...(offIndexes.length ? [pictureMismatchToken(offIndexes)] : []),
      // The cover is not a counted picture, but a cover the block itself says may not fit is a reason to look too.
      ...(coverIsOff(card.raw) ? [coverOffToken] : []),
      // So is a lowercase English word left in a Chinese caption (live v5: 「果實long在藤上」).
      ...[captionLatinIssue(chapter, drive.config.language)].filter(Boolean)
    ].join(" ");
    // The proof line says 「已校」 only when no length or picture reason is left beside a clean proof.
    const unresolved = !!lengthIssue || !!pictureIssue;
    let result: ProofResult | undefined = findStoredProof(card.detail, key);
    if (!result) {
      // A whole-card failure keeps the judgments already made (the structure items) in the research notes; the card still needs a human.
      const group = await this.host.authorGroupOf(drive, nodeId, card.prompt);
      const call = this.host
        .runProofread(
          {
            ...bookStepBase(drive, drive.config.authorModel),
            body,
            checklist: [
              ...checklist,
              ...bookChecksFor(parseCardPoints(card.prompt), nodeId === drive.rootId, leafKindOf(drive, nodeId))
            ],
            title: card.title,
            role: drive.cards.get(nodeId)?.role,
            chapters: await this.host.proofChapters(drive, nodeId, card),
            readerNotes: readerCallouts(card.detail),
            ...(group ? { group } : {})
          },
          { signal, admission: drive.admission }
        )
        .catch(async (error: unknown) => {
          if (isProofFailure(error) && error.counts)
            this.host.logProofCounts(drive, token.runId, nodeId, error.counts, "failed");
          if (isProofFailure(error) && error.partial && !signal.aborted)
            await this.keepPartialProof(
              drive,
              token,
              nodeId,
              card,
              composeProofRecord(failedProofKey(key), error.partial, error.code)
            );
          throw error;
        });
      result = await untilAborted(signal, call);
      if (result.counts) this.host.logProofCounts(drive, token.runId, nodeId, result.counts, "ok");
      const path = await this.host.stillOnMap(drive, nodeId);
      if (!path) return { kind: "failed", reason: "card_removed" };
      if (!(await this.host.ensureBackup(drive, nodeId, path, card.raw)))
        return { kind: "failed", reason: "backup_failed", forceReview: true };
      const models = { model: drive.config.authorModel, authorModel: drive.authorModels.get(nodeId) };
      const written = await this.host.updateNoteGuarded(
        path,
        { detail: replaceResearchRecord(card.detail, composeProofRecord(key, result, undefined, models, unresolved)) },
        {
          expectedContent: card.raw,
          rejectAiCard: true,
          authorize: this.host.authorize(drive, token),
          finalize: this.host.proofSectionOf(drive, { result }, models, imageLine)
        }
      );
      if (written === "discarded") return { kind: "failed", reason: "discarded" };
    } else {
      // R1-5: a stored result is reused, and the section still follows it: the model shown is the one stored with the result (never
      // today's setting); a record from before models were kept shows "not recorded".
      const stored = findStoredProofModels(card.detail, key);
      const models = {
        ...(stored?.model ? { model: stored.model } : {}),
        authorModel: drive.authorModels.get(nodeId) ?? stored?.authorModel
      };
      const judged: ProofResult = { ...result, aggregate: proofVerdict(result, false) };
      const relabeled = relabelProofRecord(card.raw, unresolved);
      const next = programStampRaw(
        relabeled,
        this.host.proofSectionOf(drive, { result: judged }, models, imageLine)(relabeled)
      );
      if (next !== card.raw) {
        const path = await this.host.stillOnMap(drive, nodeId);
        if (!path) return { kind: "failed", reason: "card_removed" };
        if (!(await this.host.ensureBackup(drive, nodeId, path, card.raw)))
          return { kind: "failed", reason: "backup_failed", forceReview: true };
        const written = await this.host.updateNoteRawGuarded(path, () => next, {
          expectedContent: card.raw,
          rejectAiCard: true,
          authorize: this.host.authorize(drive, token)
        });
        if (written === "discarded") return { kind: "failed", reason: "discarded" };
      }
    }
    // The same reducer judges a fresh and a stored proof; a stored "checked" with every structure point unmet is needs-review.
    const verdict: ProofResult = { ...result, aggregate: proofVerdict(result, !body.trim()) };
    // Some unmet structure items do not stop the card: it stays checked, and the count is kept in its issue field for the card's small note.
    const structureUnmet = verdict.items
      .filter(item => item.type !== "fact" && item.status === "unmet")
      .map(item => code(item.id));
    const noticed = [...structureUnmet, ...imageIssueTokens(imageCheck)];
    return {
      kind: "ok",
      after: async () => {
        // A short chapter is never a reason (an empty one or one that leaves a planned point out is the proofread's needs-review). Over
        // 1.2x its ceiling in a run with a length plan gets one automatic shortening, inside the single redo; after it, and in a run
        // without a length plan, too long is only a hint on a checked chapter.
        const shorten =
          length?.kind === "over" &&
          drive.store.state.lengthPlan !== undefined &&
          !drive.job &&
          autoFixesOf(drive.store.state, nodeId) === 0;
        const rewrite = verdict.aggregate === "needs-review" || shorten;
        const lengthOnly = shorten && verdict.aggregate !== "needs-review";
        if (!drive.job && autoFixesOf(drive.store.state, nodeId) === 0) {
          // Saved with the run, so a stop or reload in the middle of the redo still knows length was its only reason.
          await drive.store.commit(state => {
            const had = state.lengthOnlyFixes?.includes(nodeId) ?? false;
            if (had === lengthOnly) return { state, accepted: true };
            const ids = (state.lengthOnlyFixes ?? []).filter(id => id !== nodeId);
            const { lengthOnlyFixes: _old, ...rest } = state;
            return {
              state:
                ids.length || lengthOnly ? { ...rest, lengthOnlyFixes: lengthOnly ? [...ids, nodeId] : ids } : rest,
              accepted: true
            };
          });
        }
        // A picture problem is an advisory notice, never needs-review: the chapter is checked and keeps the notice in its issue field.
        const stage = rewrite ? "needs-review" : "checked";
        if (rewrite && !drive.job && autoFixesOf(drive.store.state, nodeId) === 0) {
          drive.fixable.set(
            nodeId,
            proofFixInstruction(
              verdict.items,
              [
                ...checklist,
                ...bookChecksFor(parseCardPoints(card.prompt), nodeId === drive.rootId, leafKindOf(drive, nodeId))
              ],
              length,
              researchVoiceSentences(chapter)
            )
          );
          drive.expand.add(nodeId);
        } else if (!drive.job) {
          drive.extra.delete(nodeId);
          drive.avoid.delete(nodeId);
          drive.expand.delete(nodeId);
        }
        const issueText =
          verdict.aggregate === "needs-review"
            ? `${verdict.factsUnverified ? "proof unmet: facts_unverified" : `proof unmet: ${unmetIds(verdict.items)}`}${lengthIssue ? ` ${lengthIssue}` : ""}${pictureIssue ? ` ${pictureIssue}` : ""}`
            : lengthIssue
              ? `length unmet: ${[lengthIssue, ...(pictureIssue ? [pictureIssue] : []), ...noticed].join(" ")}`
              : verdict.factsUnverified
                ? `source notice: facts_unverified${[...(pictureIssue ? [pictureIssue] : []), ...noticed].map(token => ` ${token}`).join("")}`
                : pictureIssue
                  ? `images unmet: ${[pictureIssue, ...noticed].join(" ")}`
                  : structureUnmet.length
                    ? `structure unmet: ${noticed.join(" ")}`
                    : noticed.length
                      ? `image notice: ${noticed.join(" ")}`
                      : null;
        // One advisory notice per chapter whose missing photos were drawn as diagrams.
        const drawn = stage === "checked" && imageCheck.diagrams > 0 ? "images:drawn" : "";
        await this.host.setStage(
          drive,
          nodeId,
          stage,
          drawn ? (issueText ? `${issueText} ${drawn}` : `image notice: ${drawn}`) : issueText
        );
      }
    };
  }

  /** Best effort: replaces the proof records in the research notes with the failed proof's partial record (its own key), under the same guards as every card write. Never throws. */
  private async keepPartialProof(
    drive: Drive,
    token: StepToken,
    nodeId: string,
    card: { raw: string; detail: string },
    record: string
  ): Promise<void> {
    try {
      const path = await this.host.stillOnMap(drive, nodeId);
      if (!path || !(await this.host.ensureBackup(drive, nodeId, path, card.raw))) return;
      await this.host.updateNoteGuarded(
        path,
        { detail: replaceResearchRecord(card.detail, record) },
        { expectedContent: card.raw, rejectAiCard: true, authorize: this.host.authorize(drive, token) }
      );
    } catch {
      // The failure itself is still reported; the partial record is only a help for the reader.
    }
  }

  /** The owner's minimum pictures per chapter (whole-book settings, see imageCountRange), or undefined without a picture setting. */
  private async pictureMinimum(drive: Drive, nodeId?: string): Promise<number | undefined> {
    const rootInfo = drive.cards.get(drive.rootId);
    if (!rootInfo) return undefined;
    const root = await this.host.readCard(rootInfo.path);
    const own = imageCountRange(effectiveSettings(root.settings, parseBookPlanDecisions(root.raw)))?.min;
    // An atlas chapter with no count of the owner's is short of pictures below the number the sheet keeps at least.
    return (
      own ??
      (nodeId && structuralKindOf(drive, nodeId) === "atlas"
        ? (bookKindProfile("atlas").pictures as { keepMin: number }).keepMin
        : undefined)
    );
  }
}
