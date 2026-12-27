import type { AdmissionContext } from "../../core/admission";
import type { AiBookChapter, AiBookProofRequest, AiProofRun } from "../../core/steps/book-pipeline/ai-proof";
import type { AiFixRequest } from "../../core/steps/book-pipeline/ai-fix";
import type { ChapterReadCard, ChapterReadRequest } from "../../core/steps/book-pipeline/chapter-read";
import { fixesWithBoth } from "../../core/book-pipeline/both-versions";
import { chapterOverlap } from "../../core/book-pipeline/chapter-overlap";
import {
  aiProofBody,
  aiProofKey,
  checkState,
  fixTargetsOf,
  priorOf,
  stillOf,
  type AiProofReview
} from "../../core/book-pipeline/ai-proof";
import {
  applyAiEdits,
  bookFixGuard,
  damageGuard,
  refusedReasons,
  type AiFixRefusal,
  type RawAiEdit
} from "../../core/book-pipeline/ai-fix";
import { chapterReferenceFindings, type ReferenceChapter } from "../../core/book-pipeline/chapter-references";
import { compactChapters, removedChapterRefs } from "../../core/book-pipeline/consistency";
import { directionFindings, numericFindings } from "../../core/book-pipeline/cross-checks";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import {
  advisoryReasonsOf,
  needsReviewMustReasonOf,
  openIssuePictures,
  severityOf,
  type BookOpenIssue
} from "../../core/book-pipeline/open-issues";
import {
  abandonAi,
  keptForLocked,
  applyAiFailure,
  applyAiFix,
  applyAiProof,
  applyAiStopped,
  markReadThrough,
  pauseReadThroughBudget,
  readThroughEntry,
  type ReadThroughChapter,
  beginAiStep,
  isAiCurrent,
  BOOK_PROOF_BUSY,
  endInflight
} from "../../core/book-pipeline/machine";
import { checkUnfinished, closeAiRound, skippedPrior, statusSkipped } from "../../core/book-pipeline/ai-round";
import { effectiveOrder, type AiProofState } from "../../core/book-pipeline/model";
import { chapterBody, detailBlockOf, replaceDetailBlock } from "../../core/book-pipeline/note-sections";
import { parseCardScope } from "../../core/book-pipeline/plan-text";
import { coverIsOff } from "../../core/book-pipeline/cover-block";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import { splitPictureIssue } from "../../core/book-pipeline/image-slots";
import { untilAborted } from "../../core/abort";
import { mayRewriteRaw, programStampRaw } from "../../core/book-pipeline/body-integrity";
import { bookStepBase } from "./book-picture-search";
import {
  appliedIdsOf,
  code,
  replacementMapOf,
  replacementsOf,
  type BookSubStep,
  type Drive,
  type GuardOptions,
  type Outcome,
  type PipelineCard
} from "./book-run-types";
import { leafKindOf, structureOf } from "./run-place";
import { type RunProgress } from "./run-progress";
import { type RunWrites } from "./run-writes";

/** What the whole-book proofread and the read-through need from the runner. `dead` and `stillOnMap` are asked again after every wait: nothing here caches them. */
export interface RunProofHost {
  dead(drive: Drive): boolean;
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  readCard(path: string): Promise<PipelineCard>;
  now(): string;
  log(line: string): void;
  /** Absent: no whole-book proofread. */
  aiBookProof?: (request: AiBookProofRequest, run: AiProofRun) => Promise<AiProofReview>;
  aiFix?: (request: AiFixRequest, run: { signal: AbortSignal; admission?: AdmissionContext }) => Promise<RawAiEdit[]>;
  /** Absent: no read-through. */
  chapterRead?: (
    request: ChapterReadRequest,
    run: { signal: AbortSignal; admission?: AdmissionContext }
  ) => Promise<RawAiEdit[]>;
  /** The AI writer's guarded raw write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
  classify(drive: Drive, error: unknown): Outcome;
  liveJob(drive: Drive, key: string, step: BookSubStep, work: () => Promise<void>): Promise<void>;
  writes(): RunWrites;
  progress(): RunProgress;
}

/** The whole-book proofread and fix, and the read-through of the chapter pages: what they ask of the model and how they write the result. */
export class RunProof {
  constructor(private readonly host: RunProofHost) {}
  /**
   * The chapters with text in reading order, as the whole-book proofread reads them (prose only), with the program's own findings as hints.
   * A chapter with `ai-locked: true` is marked `locked`: it stays in the list (its text keeps the key), but the calls leave it out, and the
   * hints neither quote it nor count it (they number the chapters the call is sent).
   * `withHints: false`: the texts alone (a key, or which chapters are locked), without the program's own checks over the whole book.
   */
  async bookProofInput(
    drive: Drive,
    withHints = true
  ): Promise<{
    chapters: {
      id: string;
      title: string;
      text: string;
      raw: string;
      locked?: true;
      theirs?: PipelineCard["theirs"];
      place?: AiBookChapter["place"];
    }[];
    hints: string[];
  }> {
    const ordered: (ReferenceChapter & {
      raw: string;
      locked?: true;
      theirs?: PipelineCard["theirs"];
      place?: AiBookChapter["place"];
    })[] = [];
    const structure = structureOf(drive, effectiveOrder(drive.store.state));
    for (const id of effectiveOrder(drive.store.state)) {
      const info = drive.cards.get(id);
      if (!info) continue;
      const card = await this.host.readCard(info.path).catch(() => undefined);
      const place = structure.placeOf(id);
      const chapter =
        place?.kind === "chapter"
          ? place.chapter
          : place?.chapterId
            ? structure.placeOf(place.chapterId)?.chapter
            : undefined;
      ordered.push({
        id,
        title: card?.title ?? info.title,
        text: card ? aiProofBody(chapterBody(card.detail)) : "",
        raw: card?.raw ?? "",
        ...(card?.aiLocked ? { locked: true as const } : {}),
        ...(card?.theirs ? { theirs: card.theirs } : {}),
        ...(chapter !== undefined ? { chapter } : {}),
        ...(place?.kind === "section" ? { section: true as const } : {}),
        ...(place
          ? {
              place: {
                kind: place.kind,
                ...(chapter !== undefined ? { chapter } : {}),
                ...(place.kind === "section" && place.sectionIndex ? { section: place.sectionIndex } : {})
              }
            }
          : {})
      });
    }
    const chapters = ordered.filter(chapter => chapter.text);
    if (!withHints) return { chapters, hints: [] };
    const sent = chapters.filter(chapter => !chapter.locked);
    const locked = new Set(chapters.filter(chapter => chapter.locked).map(chapter => chapter.id));
    const number = (id: string): string => {
      const at = sent.findIndex(chapter => chapter.id === id);
      return at < 0 ? "?" : String(at + 1);
    };
    const findings = [
      ...chapterReferenceFindings(ordered),
      ...directionFindings(ordered),
      ...numericFindings(chapters, []),
      ...removedChapterRefs(drive.store.state, chapters)
    ].filter(finding => !locked.has(finding.a) && !locked.has(finding.b));
    const hints = findings.map(
      finding =>
        `item ${number(finding.a)}: "${finding.claimA}"; ${
          finding.kind === "removed" ? "names a removed chapter" : `item ${number(finding.b)}`
        }: "${finding.claimB}"${finding.suggestion ? ` (${finding.suggestion})` : ""}`
    );
    return { chapters, hints };
  }
  /**
   * One step of the whole-book AI proofread: the check (the proof model, text only, over every chapter) or the fix (the author model; the
   * edits are applied chapter by chapter, each chapter written once). Same fences as {@link aiChapter}.
   */
  /** The whole-book AI proofread or fix, shown as a live whole-book job (BOOK_PROOF_BUSY) while it works. */
  async aiBook(drive: Drive, want: "proof" | "fix", again = false): Promise<void> {
    try {
      return await this.host.liveJob(drive, BOOK_PROOF_BUSY, "proof", () => this.aiBookWork(drive, want, again));
    } finally {
      if (!this.host.dead(drive))
        await drive.store.commit(state => ({ state: endInflight(state, "ai:book"), accepted: true }));
    }
  }
  async aiBookWork(drive: Drive, want: "proof" | "fix", again = false): Promise<void> {
    if (!this.host.aiBookProof || !this.host.aiFix) return;
    const signal = drive.controller.signal;
    const input = await this.bookProofInput(drive).catch(() => undefined);
    if (this.host.dead(drive)) return;
    const giveUp = async (): Promise<void> => {
      await drive.store.commit(state =>
        state.status === "running" ? { state: abandonAi(state), accepted: true } : { state, accepted: false }
      );
    };
    if (!input) return giveUp();
    const { chapters, hints } = input;
    // ai-flows AI lock: a locked chapter is left out of both calls (not only refused at the write); the key still covers it, so a lock alone
    // does not start the book over. `shown` maps the check's positions back to the book's chapter numbers.
    const shown = chapters.flatMap((chapter, at) => (chapter.locked ? [] : [at]));
    const isLocked = (number: number | undefined): boolean => !!chapters[(number ?? 1) - 1]?.locked;
    const lockedIds = chapters.filter(chapter => chapter.locked).map(chapter => chapter.id);
    // The known problems of a locked chapter stay open (it is not checked again), as long as their quote is still in its text.
    const squash = (text: string): string => text.replace(/\s+/g, "");
    const kept = (): ReturnType<typeof keptForLocked> =>
      keptForLocked(
        drive.store.state.bookProof,
        item =>
          isLocked(item.chapter) && squash(chapters[(item.chapter ?? 1) - 1]?.text ?? "").includes(squash(item.quote))
      );
    if (!shown.length && chapters.length) {
      this.host.progress().log(drive, "ai_locked_skipped", drive.rootId, "proof", "ai_locked");
      const open = kept();
      await drive.store.commit(state =>
        state.status === "running"
          ? { state: abandonAi(state, undefined, { ids: lockedIds, open }), accepted: true }
          : { state, accepted: false }
      );
      return;
    }
    const joined = (texts: readonly string[]): string => texts.join("\n\u0000\n");
    const key = aiProofKey(0, joined(chapters.map(chapter => chapter.text)));
    const stored = drive.store.state.bookProof;
    if (again && stored?.again && stored.key !== key) {
      // The reader edited a chapter in the middle of the round: it is closed with what was known before, nothing is called or written.
      await drive.store.commit(state => ({ state: closeAiRound(state), accepted: true }));
      return;
    }
    const same = stored?.key === key ? stored : undefined;
    const step = same ? want : "proof";
    const begun = await drive.store.commit(state => {
      const dispatched = beginAiStep(state, again ? { rerun: true } : {}, key, step);
      return dispatched
        ? { state: dispatched.state, accepted: true, token: dispatched.token }
        : { state, accepted: false as const, token: undefined };
    });
    if (!begun?.accepted || !begun.token) return giveUp();
    const token = begun.token;
    const startedAt = Date.parse(this.host.now());
    const report = (result: string, counts: Record<string, number> = {}): void => {
      const attempt = drive.store.state.bookProof?.attempts ?? 0;
      const ms = Math.max(0, Date.parse(this.host.now()) - startedAt || 0);
      this.host.log(
        formatPipelineLog({
          event: step === "fix" ? "ai_fix" : "ai_proof",
          runId: token.runId,
          card: "book",
          step: "proof",
          attempt,
          result,
          ms,
          counts
        })
      );
    };
    const run = { signal, admission: drive.admission };
    try {
      if (step === "proof") {
        const known = [...priorOf(same?.pending ?? []), ...skippedPrior(same)];
        const prior = known.filter(target => !isLocked(target.chapter));
        const carried = kept();
        const reviewed = await untilAborted(
          signal,
          this.host.aiBookProof(
            {
              ...bookStepBase(drive, drive.config.proofModel),
              chapters: compactChapters(shown.map(at => ({ title: chapters[at].title, text: chapters[at].text }))).map(
                (chapter, at) => ({
                  ...chapter,
                  ...(chapters[shown[at]].place ? { place: chapters[shown[at]].place } : {})
                })
              ),
              hints,
              ...(prior.length ? { prior } : {})
            },
            run
          )
        );
        if (this.host.dead(drive)) return;
        const inBook = (number: number): number => (shown[number - 1] ?? number - 1) + 1;
        const review = {
          ...reviewed,
          checks: reviewed.checks.map(check => ({
            ...check,
            ...(check.chapter ? { chapter: inBook(check.chapter) } : {}),
            ...(check.otherChapter ? { otherChapter: inBook(check.otherChapter) } : {})
          }))
        };
        const pending = fixTargetsOf(review.checks);
        const open = review.checks
          .filter(check => checkState(check) === "unfixable")
          .map(check => ({
            id: check.id,
            ...(check.chapter ? { chapter: check.chapter } : {}),
            quote: check.quote,
            problem: check.problem,
            reason: check.why ?? "unfixable"
          }))
          .concat(carried);
        const done = await drive.store.commit(state =>
          applyAiProof(state, token, {
            checked: review.checks.length,
            pending,
            open,
            still: stillOf(review),
            ...(lockedIds.length ? { locked: lockedIds } : {})
          })
        );
        if (!done?.accepted) {
          await drive.store.commit(state => applyAiStopped(state, token, false));
          return report("dropped");
        }
        return report("ok", { checked: review.checks.length, pending: pending.length, open: open.length });
      }
      // A target in a chapter locked after the check is not asked for (it stays unfixed; the next check leaves that chapter out).
      const targets = (same?.pending ?? []).filter(target => !isLocked(target.chapter));
      // Nor is one in a chapter whose text is the reader's: it is refused below without a call.
      const asked = targets.filter(target => mayRewriteRaw(chapters[(target.chapter ?? 1) - 1]?.raw ?? ""));
      const edits = asked.length
        ? await untilAborted(
            signal,
            fixesWithBoth(
              request => this.host.aiFix!(request, run),
              {
                ...bookStepBase(drive, drive.config.authorModel),
                chapters: shown.map(at => ({ number: at + 1, title: chapters[at].title, text: chapters[at].text })),
                targets: asked
              },
              chapters.map(chapter => detailBlockOf(chapter.raw) ?? "")
            )
          )
        : [];
      if (this.host.dead(drive)) return;
      const refused: Record<string, AiFixRefusal> = {};
      const changed: string[] = [];
      const appliedIds: string[] = [];
      const replacements: string[] = [];
      const replacementOf: Record<string, string> = {};
      const cardOf: Record<string, string> = {};
      let applied = 0;
      let discarded = false;
      const owner = new Map(targets.map(target => [target.id, target.chapter ?? 1]));
      for (let at = 0; at < chapters.length; at++) {
        const mine = targets.filter(target => (target.chapter ?? 1) === at + 1);
        if (!mine.length) continue;
        const chapter = chapters[at];
        if (!mayRewriteRaw(chapter.raw)) {
          for (const target of mine) refused[target.id] = "hand_edited";
          continue;
        }
        const own = edits.filter(edit => owner.get(edit.id) === at + 1);
        const result = applyAiEdits(detailBlockOf(chapter.raw) ?? "", mine, own, {
          shown: chapter.text,
          theirs: chapter.theirs,
          length: damageGuard(detailBlockOf(chapter.raw) ?? "", unitForLanguage(drive.config.language)),
          ...bookFixGuard(leafKindOf(drive, chapter.id))
        });
        Object.assign(refused, refusedReasons(result.outcomes));
        if (result.applied === 0) continue;
        const path = await this.host.stillOnMap(drive, chapter.id);
        if (!path) throw new Error("card_removed");
        if (!(await this.host.writes().ensureBackup(drive, chapter.id, path, chapter.raw)))
          throw new Error("backup_failed");
        const next = programStampRaw(chapter.raw, replaceDetailBlock(chapter.raw, result.text));
        const written = await this.host.updateNoteRawGuarded(path, () => next, {
          expectedContent: chapter.raw,
          authorize: () => !this.host.dead(drive) && !signal.aborted && isAiCurrent(drive.store.state, token),
          rejectAiCard: true
        });
        if (written === "discarded") {
          // Chapters written before this one are real: they are recorded (the fix round is spent) instead of being forgotten.
          if (!changed.length) {
            await drive.store.commit(current => applyAiStopped(current, token, false));
            return report("dropped");
          }
          discarded = true;
          break;
        }
        applied += result.applied;
        appliedIds.push(...appliedIdsOf(result.outcomes));
        replacements.push(...replacementsOf(own, appliedIdsOf(result.outcomes)));
        Object.assign(replacementOf, replacementMapOf(own, appliedIdsOf(result.outcomes)));
        for (const id of appliedIdsOf(result.outcomes)) cardOf[id] = chapter.id;
        changed.push(chapter.id);
      }
      let newKey: string | undefined;
      const bodies: Record<string, string> = {};
      if (changed.length) {
        const after = await this.bookProofInput(drive);
        newKey = aiProofKey(0, joined(after.chapters.map(chapter => chapter.text)));
        for (const chapter of after.chapters) if (changed.includes(chapter.id)) bodies[chapter.id] = chapter.text;
      }
      const done = await drive.store.commit(current =>
        applyAiFix(current, token, {
          applied,
          appliedIds,
          replacements,
          replacementOf,
          cardOf,
          refused,
          ...(newKey ? { key: newKey, changed, bodies } : {})
        })
      );
      if (discarded) return report("dropped", { applied, pending: targets.length });
      report(done?.accepted ? "ok" : "dropped", { applied, pending: targets.length });
    } catch (error) {
      if (this.host.dead(drive)) return;
      const outcome = this.host.classify(drive, error);
      if (outcome.kind === "budget" || outcome.kind === "cancelled") {
        await drive.store.commit(current => applyAiStopped(current, token, outcome.kind === "budget"));
        if (outcome.kind === "budget") drive.controller.abort();
        return report(outcome.kind);
      }
      await drive.store.commit(current => applyAiFailure(current, token));
      report(`failed:${code(outcome.kind === "failed" ? outcome.reason : "failed")}`);
    }
  }
  /** The chapter pages that have sections, each with its cards (the page, then its sections). */
  readThroughChapters(drive: Drive): ReadThroughChapter[] {
    const structure = structureOf(drive, effectiveOrder(drive.store.state));
    return structure.chapters.flatMap(id => {
      const sections = structure.sectionsOf(id);
      return sections.length ? [{ id, group: [id, ...sections] }] : [];
    });
  }
  /**
   * The read-through of one chapter page with its sections (one author call, cut-only edits): repetition is cut from the card that does not
   * own the material, or cut down to a pointer. Never a gate: the overlap before and after goes into the log. A stop, a late reply, a
   * changed card or a budget pause writes nothing and leaves the chapter unread, so a resume reads it again.
   */
  async readThroughChapter(drive: Drive, pageId: string): Promise<void> {
    const chapter = this.readThroughChapters(drive).find(each => each.id === pageId);
    const signal = drive.controller.signal;
    if (!chapter || !this.host.chapterRead) return;
    const state = drive.store.state;
    const fence = { runId: state.runId, stopEpoch: state.stopEpoch ?? 0 };
    const expected = readThroughEntry(state, chapter);
    const chapters = this.readThroughChapters(drive);
    const startedAt = Date.parse(this.host.now());
    const report = (result: string, counts: Record<string, number> = {}): void =>
      this.host.log(
        formatPipelineLog({
          event: "chapter_read",
          runId: fence.runId,
          card: pageId,
          step: "proof",
          attempt: 0,
          result,
          ms: Math.max(0, Date.parse(this.host.now()) - startedAt || 0),
          counts
        })
      );
    // Nothing to ask or write: the chapter is marked read (no call), so the proofread is not held up.
    const finish = async (result: string, counts: Record<string, number> = {}): Promise<void> => {
      const done = await drive.store.commit(current =>
        markReadThrough(current, fence, chapters, chapter, expected, {}, true, drive.pageOnly === true)
      );
      report(done?.accepted ? result : "dropped", counts);
    };
    try {
      const cards: ({ id: string; raw: string; card: ChapterReadCard; writable: boolean; prompt: string } & Pick<
        PipelineCard,
        "theirs"
      >)[] = [];
      for (const id of chapter.group) {
        const info = drive.cards.get(id);
        const card = info ? await this.host.readCard(info.path).catch(() => undefined) : undefined;
        if (!card) return finish("skipped:unreadable");
        const scope = parseCardScope(card.prompt) ?? { owns: [], leaves: [] };
        cards.push({
          id,
          raw: card.raw,
          theirs: card.theirs,
          prompt: card.prompt,
          writable: !card.aiLocked && mayRewriteRaw(card.raw) && (!drive.pageOnly || id === pageId),
          card: {
            number: cards.length + 1,
            title: card.title,
            role: id === pageId ? "page" : "section",
            ...scope,
            text: aiProofBody(chapterBody(card.detail))
          }
        });
      }
      if (this.host.dead(drive)) return;
      // An older plan (no scope lines on the page) has nothing to read by; a group nothing of which may be written needs no call.
      if (!parseCardScope(cards[0].prompt)) return finish("skipped:no_scope");
      if (!cards.some(each => each.writable)) return finish("skipped:locked");
      const shown = cards.filter(each => each.card.text);
      if (shown.length < 2 || !cards[0].card.text) return finish("skipped:no_text");
      const sectionTexts = cards.slice(1).map(each => each.card.text);
      const before = chapterOverlap(cards[0].card.text, sectionTexts);
      const edits = (
        await untilAborted(
          signal,
          this.host.chapterRead(
            { ...bookStepBase(drive, drive.config.authorModel), cards: shown.map(each => each.card) },
            { signal, admission: drive.admission }
          )
        )
      ).map((edit, at) => ({ ...edit, id: `R${at + 1}` }));
      if (this.host.dead(drive)) return;
      const alive = (): boolean => {
        const now = drive.store.state;
        return (
          !this.host.dead(drive) &&
          !signal.aborted &&
          now.runId === fence.runId &&
          now.status === "running" &&
          (now.stopEpoch ?? 0) === fence.stopEpoch
        );
      };
      if (!alive()) return report("dropped");
      let applied = 0;
      let refused = 0;
      const changedBodies: Record<string, string> = {};
      let discarded = false;
      for (const each of shown) {
        const mine = edits.filter(edit => edit.chapter === each.card.number);
        if (!mine.length) continue;
        if (!each.writable) {
          refused += mine.length;
          continue;
        }
        const result = applyAiEdits(detailBlockOf(each.raw) ?? "", mine, mine, {
          shown: each.card.text,
          theirs: each.theirs,
          cutOnly: true,
          length: damageGuard(detailBlockOf(each.raw) ?? "", unitForLanguage(drive.config.language)),
          ...bookFixGuard(leafKindOf(drive, each.id))
        });
        refused += result.outcomes.filter(outcome => !outcome.applied).length;
        if (result.applied === 0) continue;
        const path = await this.host.stillOnMap(drive, each.id);
        if (!path) throw new Error("card_removed");
        if (!(await this.host.writes().ensureBackup(drive, each.id, path, each.raw))) throw new Error("backup_failed");
        const next = programStampRaw(each.raw, replaceDetailBlock(each.raw, result.text));
        const written = await this.host.updateNoteRawGuarded(path, () => next, {
          expectedContent: each.raw,
          authorize: alive,
          rejectAiCard: true
        });
        if (written === "discarded") {
          discarded = true;
          break;
        }
        applied += result.applied;
        const after = await this.host.readCard(path).catch(() => undefined);
        changedBodies[each.id] = aiProofBody(chapterBody(after?.detail ?? result.text));
      }
      const afterTexts = cards.map(each => changedBodies[each.id] ?? each.card.text);
      const overlapAfter = chapterOverlap(afterTexts[0], afterTexts.slice(1));
      const done = await drive.store.commit(current =>
        markReadThrough(current, fence, chapters, chapter, expected, changedBodies, !discarded, drive.pageOnly === true)
      );
      report(discarded || !done?.accepted ? "dropped" : "ok", {
        edits: edits.length,
        applied,
        refused,
        overlapBefore: Math.round(before.traceRate * 100),
        overlapAfter: Math.round(overlapAfter.traceRate * 100)
      });
    } catch (error) {
      if (this.host.dead(drive)) return;
      const outcome = this.host.classify(drive, error);
      if (outcome.kind === "budget") {
        await drive.store.commit(current => pauseReadThroughBudget(current, fence));
        drive.controller.abort();
        return report("budget");
      }
      if (outcome.kind === "cancelled") return report("cancelled");
      // The read-through is polish: a failed call marks the chapter read (logged) so the proofread goes on.
      await finish(`failed:${code(outcome.kind === "failed" ? outcome.reason : "failed")}`);
    }
  }
  /** The issues of the closing page, as items: open AI findings, an unfinished proofread, chapters still needing a look. */
  async openIssuesOf(drive: Drive): Promise<{ checked: number; issues: BookOpenIssue[] }> {
    const state = drive.store.state;
    const title = (id: string): string => drive.cards.get(id)?.title ?? "";
    const issues: BookOpenIssue[] = [];
    let checked = 0;
    // What the reader skipped stays on the page, among the notices.
    const skip = (skipped: boolean | undefined): Pick<BookOpenIssue, "severity"> =>
      skipped ? { severity: "advisory" } : {};
    const unfinished = (chapterTitle: string, slot: AiProofState): void => {
      const reason = slot.stale ? "proof_stale" : "proof_incomplete";
      issues.push({ source: "ai-proof", chapterTitle, problem: "", reason, ...skip(slot.skipped) });
    };
    for (const id of effectiveOrder(state)) {
      const proof = state.aiProof?.[id];
      if (!proof) continue;
      checked += proof.checked;
      for (const open of proof.open)
        issues.push({
          source: "ai-proof",
          chapterId: id,
          chapterTitle: title(id),
          problem: open.problem,
          reason: open.reason,
          ...skip(open.skipped)
        });
      if (checkUnfinished(proof)) unfinished(title(id), proof);
    }
    if (state.bookProof) {
      checked += state.bookProof.checked;
      const chapters = state.bookProof.open.some(open => open.chapter !== undefined)
        ? (await this.bookProofInput(drive).catch(() => ({ chapters: [] }))).chapters
        : [];
      for (const open of state.bookProof.open) {
        const chapter = open.chapter === undefined ? undefined : chapters[open.chapter - 1];
        issues.push({
          source: "ai-proof",
          ...(chapter ? { chapterId: chapter.id } : {}),
          chapterTitle: chapter?.title ?? "",
          problem: open.problem,
          reason: open.reason,
          ...skip(open.skipped)
        });
      }
      // Left out because AI-locked: each such chapter is named as skipped (locked), not as unfinished; `locked` is the only reason then.
      const locked = state.bookProof.locked ?? [];
      for (const id of locked)
        issues.push({
          source: "ai-proof",
          chapterId: id,
          chapterTitle: title(id),
          problem: "",
          reason: "proof_locked_skipped"
        });
      if (checkUnfinished(state.bookProof)) unfinished("", state.bookProof);
    }
    for (const id of effectiveOrder(state)) {
      const info = drive.cards.get(id);
      const card = info ? await this.host.readCard(info.path).catch(() => undefined) : undefined;
      // A placed cover that the program's own check found off its ask: one item of its own, whatever the chapter's stage.
      if (card && coverIsOff(card.raw))
        issues.push({ source: "cover", chapterId: id, chapterTitle: title(id), problem: "", reason: "mismatch" });
      // Picture and source notices are advisory items, for a finished chapter and for a needs-review one alike (a picture token is never a must-fix item).
      const notice = String(card?.fields.pipelineIssue ?? "");
      const pushAdvisory = (): void => {
        for (const reason of advisoryReasonsOf(notice))
          issues.push({
            source: "chapter",
            chapterId: id,
            chapterTitle: title(id),
            problem:
              reason === "image_mismatch"
                ? openIssuePictures(
                    drive.config.language,
                    splitPictureIssue(notice).off ??
                      [...notice.matchAll(/image_(\d+)_mismatch/g)].map(m => Number(m[1]))
                  )
                : "",
            reason
          });
      };
      if (drive.stages.get(id) !== "needs-review") {
        pushAdvisory();
        continue;
      }
      // Only the cover, or only picture notices, on the line: the cover item / the advisory items say it, there is no must-fix item.
      const found = needsReviewMustReasonOf(notice);
      if (found === undefined) {
        if (advisoryReasonsOf(notice).length) pushAdvisory();
        continue;
      }
      issues.push({
        source: "chapter",
        chapterId: id,
        chapterTitle: title(id),
        problem: "",
        reason: found,
        // A chapter stored as needs-review (an older run) stays a must-fix item, as the bar counts it.
        severity: statusSkipped(state, id, notice) ? "advisory" : "must"
      });
      pushAdvisory();
    }
    return { checked, issues: issues.map(item => ({ ...item, severity: severityOf(item) })) };
  }
}
