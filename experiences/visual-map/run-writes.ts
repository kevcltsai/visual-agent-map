import { carryIssue } from "./book-pipeline-reasons";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import { applyReset, autoFixesOf, requestAutoFix } from "../../core/book-pipeline/machine";
import { type PipelineFieldsPatch, type PipelineStage, type PipelineStep } from "../../core/book-pipeline/model";
import {
  chapterBody,
  detailBlockOf,
  replaceDetailBlock,
  replaceProofSection
} from "../../core/book-pipeline/note-sections";
import { composeProofSection, proofSectionHeading, type ProofResult } from "../../core/book-pipeline/proof";
import { lengthBody, lengthToken, type LengthReason } from "../../core/book-pipeline/settings";
import { isKeptRaw, mayRewriteRaw, programStampRaw } from "../../core/book-pipeline/body-integrity";
import { aiProofBody, type AiFixTarget } from "../../core/book-pipeline/ai-proof";
import {
  applyAiEdits,
  bookFixGuard,
  damageGuard,
  refusedReasons,
  type AiFixRefusal,
  type RawAiEdit
} from "../../core/book-pipeline/ai-fix";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import { appliedIdsOf, code, type Drive, type GuardOptions, type PipelineCard } from "./book-run-types";
import { leafKindOf } from "./run-place";
import { putChapter } from "./chapter-put";

/** Failure reasons after which the card's proof-result section is not written (the write never reached the card, or the card is gone). */
const NO_FAILURE_SECTION: ReadonlySet<string> = new Set([
  "discarded",
  "ai_locked",
  "card_removed",
  "backup_failed",
  "missing",
  "hand_edited"
]);

/** What the run's card writes need from the runner. `dead` and `stillOnMap` are asked again after every wait: nothing here caches them. */
export interface RunWritesHost {
  dead(drive: Drive): boolean;
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  readCard(path: string): Promise<PipelineCard>;
  backupNote(path: string, raw: string): Promise<{ ok: true; path: string } | { ok: false }>;
  /** The AI writer's guarded raw write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
  /** The card's pipeline fields (metadata: written by the runner, never here). */
  writeFields(drive: Drive, nodeId: string, patch: PipelineFieldsPatch): Promise<void>;
  lengthOf(drive: Drive, nodeId: string, body: string): Promise<LengthReason | undefined>;
  syncReviewNotes(drive: Drive): void;
  /** The model's display name, or undefined when the runner has no label port. */
  modelLabel(): ((id: string) => string) | undefined;
  log(line: string): void;
  progressed(mapPath: string): void;
}

/** A chapter as it was read before its change was asked for. */
export interface ChapterRead {
  id: string;
  raw: string;
  /** The text the model was shown. */
  text: string;
  theirs?: PipelineCard["theirs"];
}
/** What to change: the model's edits for `targets` (`cutOnly`: they may only take text away), or the whole new text (undefined: none). */
export type ChapterChange =
  | { targets: readonly Pick<AiFixTarget, "id" | "absent">[]; edits: readonly RawAiEdit[]; cutOnly?: true }
  | { detail: string | undefined };
/**
 * `applied`: written, `text` is the chapter as a check reads it now. `refused`: nothing to write (every edit refused, or the text is the
 * reader's). `stale`: the note, the map, the lock or the step changed meanwhile, nothing written. `refused` names the refused edits in all three.
 */
export type ChapterWritten = { appliedIds: string[]; refused: Record<string, AiFixRefusal> } & (
  { kind: "applied"; text: string } | { kind: "refused" } | { kind: "stale" }
);

/** The chapter's new text under the rules every change of a book's chapter goes under; no `text`: nothing may or need be written. */
function changedText(
  drive: Drive,
  read: ChapterRead,
  old: string,
  change: ChapterChange
): { text?: string; appliedIds: string[]; refused: Record<string, AiFixRefusal> } {
  const mayWrite = mayRewriteRaw(read.raw);
  if ("detail" in change) return { text: mayWrite ? change.detail : undefined, appliedIds: [], refused: {} };
  if (!mayWrite)
    return { appliedIds: [], refused: Object.fromEntries(change.targets.map(target => [target.id, "hand_edited"])) };
  const result = applyAiEdits(old, change.targets, change.edits, {
    shown: read.text,
    ...(change.cutOnly ? { cutOnly: true } : {}),
    length: damageGuard(old, unitForLanguage(drive.config.language)),
    ...bookFixGuard(leafKindOf(drive, read.id), read.theirs)
  });
  return {
    ...(result.applied ? { text: result.text } : {}),
    appliedIds: appliedIdsOf(result.outcomes),
    refused: refusedReasons(result.outcomes)
  };
}

/** Where a card's stage, backup, review mark and proof-result section are written, and the one automatic redo that follows a proofread. */
export class RunWrites {
  constructor(private readonly host: RunWritesHost) {}
  async ensureBackup(drive: Drive, nodeId: string, path: string, raw: string): Promise<boolean> {
    if (drive.backedUp.has(nodeId)) return true;
    const saved = await this.host.backupNote(path, raw).catch(() => ({ ok: false as const }));
    if (saved.ok) drive.backedUp.add(nodeId);
    return saved.ok;
  }
  /**
   * The one way a change to a chapter's text gets into its note: may the program change it, the change under the book's rules, is the card
   * still on the map, its backup, the stamp, the guarded write. `read` is the chapter the change was made for (the write expects exactly that
   * note); `current` is asked at the commit itself. Throws `card_removed` or `backup_failed`, with nothing written.
   */
  async rewriteChapter(
    drive: Drive,
    read: ChapterRead,
    change: ChapterChange,
    current: () => boolean
  ): Promise<ChapterWritten> {
    const old = detailBlockOf(read.raw) ?? "";
    const { text, ...said } = changedText(drive, read, old, change);
    if (text === undefined) return { kind: "refused", ...said };
    // Set again by every change of the map file: after the map is read below, only a newer set can say the card has left.
    const members = drive.members;
    const path = await this.host.stillOnMap(drive, read.id);
    if (!path) throw new Error("card_removed");
    if (!(await this.ensureBackup(drive, read.id, path, read.raw))) throw new Error("backup_failed");
    const written = await putChapter(this.host, {
      read: { path, raw: read.raw, detail: old },
      next: { raw: replaceDetailBlock(read.raw, text) },
      // An edit's text is checked by `applyAiEdits`, a whole text by the step that made it.
      adds: "judged",
      current: () =>
        !this.host.dead(drive) &&
        !drive.controller.signal.aborted &&
        current() &&
        (drive.members === members || !drive.members || drive.members.has(read.id))
    });
    if (written !== "written") return { kind: "stale", appliedIds: [], refused: said.refused };
    const after = await this.host.readCard(path).catch(() => undefined);
    return { kind: "applied", ...said, text: aiProofBody(chapterBody(after?.detail ?? text)) };
  }
  async setStage(drive: Drive, nodeId: string, stage: PipelineStage, issue: string | null): Promise<void> {
    drive.stages.set(nodeId, stage);
    await this.host.writeFields(drive, nodeId, { pipelineStage: stage, pipelineIssue: issue });
  }
  /**
   * A card whose one automatic redo was only a shortening (length was its only reason): when the redo fails or is refused it keeps its text
   * as checked with the length hint, never a must-fix. Returns false when this does not apply (another reason, no text), so the caller goes on.
   */
  async keepLengthOnly(drive: Drive, nodeId: string, reason: string, refused = false): Promise<boolean> {
    const state = drive.store.state;
    if (!state.lengthOnlyFixes?.includes(nodeId) || (!refused && autoFixesOf(state, nodeId) < 1)) return false;
    if (["hand_edited", "ai_locked", "card_removed", "missing"].includes(reason)) return false;
    const info = drive.cards.get(nodeId);
    const card = info ? await this.host.readCard(info.path).catch(() => undefined) : undefined;
    if (!card || !chapterBody(card.detail).trim()) return false;
    let issue = drive.fixIssues.get(nodeId) ?? (refused ? card.fields.pipelineIssue : undefined) ?? null;
    if (!issue) {
      // After a reload the in-memory issue is gone: it is derived again from the text that is still there.
      const length = await this.host.lengthOf(
        drive,
        nodeId,
        lengthBody(chapterBody(card.detail), leafKindOf(drive, nodeId))
      );
      issue = length ? `length unmet: ${lengthToken(length)}` : null;
    }
    drive.extra.delete(nodeId);
    drive.avoid.delete(nodeId);
    drive.expand.delete(nodeId);
    drive.fixable.delete(nodeId);
    drive.reasons.delete(nodeId);
    drive.reviewStep.delete(nodeId);
    await this.setStage(drive, nodeId, "checked", issue);
    this.host.syncReviewNotes(drive);
    return true;
  }
  async markReview(drive: Drive, nodeId: string, step: PipelineStep, reason: string): Promise<void> {
    if (step === "write" && (await this.keepLengthOnly(drive, nodeId, reason))) return;
    const failure = `${step} failed: ${code(reason)}`;
    // A failed rewrite of a chapter that still has its text keeps every reason it had (length, pictures, the proof's points) beside
    // the failure, and its latest proof section (live v6: 「寫作失敗」 alone replaced 「只有 2913 字」 and the picture shortfall).
    const issue =
      step === "write" && reason !== "hand_edited"
        ? carryIssue(failure, (await this.issueWithBody(drive, nodeId)) || drive.fixIssues.get(nodeId))
        : failure;
    drive.stages.set(nodeId, "needs-review");
    drive.reviewStep.set(nodeId, step);
    await this.host.writeFields(drive, nodeId, { pipelineStage: "needs-review", pipelineIssue: issue });
    if (step !== "plan" && issue === failure && !NO_FAILURE_SECTION.has(reason))
      await this.writeFailureSection(drive, nodeId, reason);
    this.host.syncReviewNotes(drive);
  }
  /**
   * The one automatic redo (plan 2026 flow v3, E), after that card's own first round: a card whose proofread named unmet points
   * gets its text written again by the author alone (the plan and the checklist stay, attempts are not reset), then proofread once more.
   * The real points go to the author only (never to the proofread). A refused or no longer allowed request leaves the card needs-review.
   * Returns how many cards were sent back; only cards queued by this drive's own proofreads are considered.
   */
  async startFixes(drive: Drive): Promise<number> {
    let started = 0;
    // A card still in a step (its own proofread result is being written) stays queued for the next round of the loop.
    const queued = [...drive.fixable].filter(([nodeId]) => !drive.busy.has(nodeId));
    for (const [nodeId] of queued) drive.fixable.delete(nodeId);
    for (const [nodeId, instruction] of queued) {
      if (this.host.dead(drive) || drive.controller.signal.aborted) break;
      if (drive.stages.get(nodeId) !== "needs-review") continue;
      // A kept chapter is not rewritten by an automatic redo (§8): no auto-fix for it.
      const kept = drive.cards.get(nodeId);
      const keptRaw = kept ? await this.host.readCard(kept.path).catch(() => undefined) : undefined;
      if (keptRaw && isKeptRaw(keptRaw.raw)) continue;
      const done = await drive.store.commit(state => requestAutoFix(state, nodeId));
      if (!done?.accepted) {
        await this.keepLengthOnly(drive, nodeId, "refused", true);
        continue;
      }
      // The rewrite may pick this card's own pictures again (an expansion keeps them).
      const own = drive.cards.get(nodeId);
      const current = own ? await this.host.readCard(own.path).catch(() => undefined) : undefined;
      if (current && !drive.expand.has(nodeId)) drive.pictures.claims.releaseCard(current);
      drive.extra.set(nodeId, instruction);
      drive.avoid.add(nodeId);
      drive.reasons.delete(nodeId);
      drive.reviewStep.delete(nodeId);
      drive.imagesDone.delete(nodeId);
      const before = current?.fields.pipelineIssue;
      if (typeof before === "string" && before.trim()) drive.fixIssues.set(nodeId, before);
      else drive.fixIssues.delete(nodeId);
      drive.stages.set(nodeId, "planned");
      await this.host.writeFields(drive, nodeId, { pipelineStage: "planned", pipelineIssue: null });
      this.host.log(
        formatPipelineLog({
          event: "auto_fix",
          runId: drive.store.state.runId,
          card: nodeId,
          step: "proof",
          attempt: 0,
          result: "unmet",
          ms: 0,
          counts: { round: autoFixesOf(drive.store.state, nodeId) }
        })
      );
      started++;
    }
    if (started) this.host.progressed(drive.mapPath);
    return started;
  }
  /** The proof-result section of a card as `finalize`/`transform` text: the result with the models, or the failure line (never a model). */
  proofSectionOf(
    drive: Drive,
    outcome: { result: ProofResult } | { failure: string },
    models: { model?: string; authorModel?: string },
    imageLine?: string
  ): (content: string) => string {
    const language = drive.config.language;
    const label = this.host.modelLabel();
    return content =>
      replaceProofSection(
        content,
        proofSectionHeading(language),
        composeProofSection(language, outcome, models, label, imageLine)
      );
  }
  /** Best effort: the card's proof-result section says "failed: reason" (no model). Never throws; skipped when nothing is known to be safe to write. */
  /** The card's issue now, when the card still has chapter text (the reasons that text still has); else undefined. */
  async issueWithBody(drive: Drive, nodeId: string): Promise<string | undefined> {
    const info = drive.cards.get(nodeId);
    const card = info ? await this.host.readCard(info.path).catch(() => undefined) : undefined;
    if (!card || !chapterBody(card.detail).trim()) return undefined;
    const issue = card.fields.pipelineIssue;
    return typeof issue === "string" ? issue : undefined;
  }
  async writeFailureSection(drive: Drive, nodeId: string, reason: string): Promise<void> {
    try {
      if (this.host.dead(drive) || drive.controller.signal.aborted) return;
      const path = await this.host.stillOnMap(drive, nodeId);
      if (!path) return;
      const card = await this.host.readCard(path);
      const next = programStampRaw(card.raw, this.proofSectionOf(drive, { failure: code(reason) }, {})(card.raw));
      if (next === card.raw || !(await this.ensureBackup(drive, nodeId, path, card.raw))) return;
      await this.host.updateNoteRawGuarded(path, () => next, {
        expectedContent: card.raw,
        authorize: () => !this.host.dead(drive) && !drive.controller.signal.aborted,
        rejectAiCard: true
      });
    } catch {
      // the card still shows its issue field; the section is only a help for the reader
    }
  }
  async reset(drive: Drive, nodeId: string): Promise<void> {
    drive.stages.set(nodeId, undefined);
    await this.host.writeFields(drive, nodeId, { pipelineStage: null, pipelineIssue: null });
    await drive.store.commit(state => ({ state: applyReset(state, nodeId), accepted: true }));
  }
}
