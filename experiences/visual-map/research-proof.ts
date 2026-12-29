import { inUserWords } from "../../core/user-words-write";
import { debugLog } from "../../log-manager";
import { summaryAfterProof } from "../../core/card-points-reply";
import { summaryLeftByProof } from "../../core/detail-ai-hash";
import { pointsFromText } from "../../core/points-from";
import type { AiCalls } from "../../core/ai-calls";
import type { FetchPage } from "../../core/argument-map/source-proof";
import {
  asRead,
  openSentences,
  squeezed,
  type OpenReason,
  type ProofSkipReason,
  type ResearchProofOutcome
} from "../../core/steps/research-proof/outcome";
import type { NoteRuns } from "./card-runs";
import { pagesAndSentences } from "../../core/steps/research-proof/compare";
import {
  applyCrossIssue,
  runCrossProof,
  type CrossIssue,
  type CrossProofRequest
} from "../../core/steps/research-proof/cross";
import { runRefit, type RefitEdit, type RefitRequest } from "../../core/steps/branch-refit/step";
import { previewNumberEdits } from "../../core/old-numbers";
import { proofreadPreview } from "../../core/repository-note-body";
import { oldPreview } from "../../core/steps/tree-proof/guards";
import { runTreeProof, type TreeProofReply, type TreeProofRequest } from "../../core/steps/tree-proof/step";
import { fetchQuotePages, readPage } from "../../core/steps/research-proof/sources";
import {
  applyNoteProof,
  noteSourceText,
  proofBody,
  runNoteFix,
  runNoteProof,
  type NoteRun
} from "../../core/steps/research-proof/step";
import { noteLanguageOf, translateNote, type ContentLanguage } from "../../i18n";
import { checksAfterWriting, type AiResult, type ReasoningLevel, type TaskContext } from "../../ai/types";
import { standardTemplate, type DetailTemplate } from "../../ai/detail-templates";
import { numberSources, numbersWanted } from "../../core/numbered-sources";
import { quietSources } from "../../core/quiet-sources";
import { guardGivenMedia } from "../../ai/markdown-neutralize";
import { noteNumbers, numberTokens } from "../../core/evidence-tokens";
import { type Note } from "../../repository";
import { chartPreserves, type WritebackRecord } from "../../ai/note-writeback";
import type { MapDocument } from "../../map-model";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import {
  chooseSourceQuotes,
  chooseWriterQuotes,
  mergeSourceQuotes,
  setSourceQuotes,
  shownPassages
} from "../../core/source-quotes";
import { markNumberGaps, NUMBER_CHECK_ENABLED } from "../../core/source-number-check";
import { COVERAGE_REMOVES, dropUncovered, markUnreadSources, statedText } from "../../core/number-coverage";
import { CLAIM_CHECK_ENABLED, checkClaims, cutFromSummary, removable, removeClaims } from "../../core/claim-check";
import { allowedUrl } from "../../core/argument-map/source-proof";
import { sourceQuotesWanted } from "../../core/steps/task/prompt-policy";
import { webUrlKey } from "../../core/web-sources";
import type { AiNoteWriter, GuardedNoteStore } from "./ai-note-write";
import { PASSAGES_MS, withPassages } from "./research-passages";
import { followUpWrite, proofReason, stopWindow, writeSkipped, FollowUpProgressIds } from "./research-guard";
import {
  backedBy,
  CITED_MAX,
  linkPassages,
  namedAs,
  openReasons,
  reworded,
  wasRead,
  type Backed,
  type CitedSentence,
  type SourceAnswer
} from "../../core/source-check";
import { runRecheck } from "../../core/steps/research-proof/recheck";
import { unsourcedCount } from "../../core/research-unsourced";
import { allMatched, comparedWithPages } from "../../core/card-trust";
import {
  emptyTableFor,
  logRemoved,
  markSentences,
  measuresOf,
  owesSource,
  removeUnfound,
  saysNothing,
  stillStating,
  statesNumber,
  unfoundNumbers,
  withoutAmounts,
  withoutStaleCharts,
  type Removed,
  type Unfound
} from "../../core/unfound-numbers";
import { localDate } from "../../core/map-chat-transcript";

/** The time kept back for the write when the wait for the extra pages is cut short. */
const QUOTE_WRITE_MARGIN_MS = 15_000;

/** The proofread's own calls: the AI, the page transport (closed by `signal`), the HTML reader and the one time limit it shares with the fix. */
export interface ProofPorts {
  aiCalls(): AiCalls;
  pageFetch(signal: AbortSignal): FetchPage;
  parseHtml(html: string): string;
  timeoutMs(): number;
}

/** What the proofread reads from the research run's options. */
export interface ProofOptions {
  map?: MapDocument;
  origin?: unknown;
  usageMapPath?: string;
  onProofWritten?: (change: { before: Note; after: Note }) => void;
}

/** What the proofread needs from the run registry. */
export interface ResearchProofHost {
  /** Read on every use; absent: no proofread (a host without it runs exactly the writing call). */
  proof(): ProofPorts | undefined;
  repository(): GuardedNoteStore | undefined;
  progress(): ProofProgress | undefined;
  readonly noteRuns: Pick<NoteRuns, "holds">;
  writer(): AiNoteWriter;
}

/** The part of the research progress store the proofread's own entry uses. */
export interface ProofProgress {
  begin(path: string, attemptId: string, now: number, model?: string): void;
  stage(path: string, attemptId: string, stage: "proof", now: number): void;
  end(path: string, attemptId?: string): void;
}

/** Whether a proofread's change would wake a picture or tag that the writing guard wrote as text: such a change is never written. */
function wakesMedia(next: { summary: string; detail: string }, saved: { summary: string; detail: string }): boolean {
  const wakes = (text: string, old: string): boolean => guardGivenMedia(text, new Set(), old) !== text;
  return wakes(next.summary, saved.summary) || wakes(next.detail, saved.detail);
}

/** The proofread and fix of a researched note, the cross proofread between the saved notes of a tree, and the tree proofread's one call and write. */
export class ResearchProof {
  /** The ids of the progress entries of the proofread and of the picture search beside it. */
  readonly progressIds = new FollowUpProgressIds();
  constructor(private readonly host: ResearchProofHost) {}
  /** Whether the cards of this run are proofread; never on a host without the port. */
  proofreads(run: Pick<TaskContext, "researchDepth" | "switches">): boolean {
    return !!this.host.proof() && checksAfterWriting(run);
  }

  /** The one call of the proofread between the saved notes of a tree, never sent again; a reason string when it brought nothing. */
  async crossProof(request: CrossProofRequest, signal: AbortSignal): Promise<CrossIssue[] | ProofSkipReason> {
    const ports = this.host.proof()!;
    const limit = ports.timeoutMs();
    const own = stopWindow({ signal }, limit);
    try {
      if (own.signal.aborted) return "stopped";
      // A little longer than the limit, so this window's own timer is the one that fires.
      return await own.watch(runCrossProof(ports.aiCalls(), request, { signal: own.signal, timeoutMs: limit + 2000 }));
    } catch (error) {
      return proofReason(own, error);
    } finally {
      own.end();
    }
  }

  /** Writes one fix of the cross proofread into a note that is still as the batch left it (`saved`); null: nothing was written. */
  async applyCrossFix(input: {
    path: string;
    saved: Note;
    issue: CrossIssue;
    known: Parameters<typeof applyCrossIssue>[2];
    map: MapDocument | undefined;
    origin: unknown;
    signal: AbortSignal;
    onWritten: (change: { before: Note; after: Note }) => void;
  }): Promise<Note | null> {
    const { path, saved, signal } = input;
    const fixed = applyCrossIssue(saved, input.issue, { ...input.known, theirs: inUserWords(saved) });
    // The user's own summary is not the batch's text to correct.
    if (fixed) fixed.summary = summaryAfterProof(saved, fixed.summary);
    if (!fixed || wakesMedia(fixed, saved) || (fixed.summary === saved.summary && fixed.detail === saved.detail))
      return null;
    const wrote = await this.host.writer().write(
      followUpWrite({
        path,
        saved,
        patch: { summary: neutralizeText(fixed.summary), detail: neutralizeText(fixed.detail) },
        options: { map: input.map, origin: input.origin },
        signal,
        busy: () => this.host.noteRuns.holds(path, "followUp"),
        written: input.onWritten
      })
    );
    return wrote.answer === "written" ? wrote.after : null;
  }

  /**
   * Writes `next` to a card only while it still holds `read` (what the tree proofread read), through the guarded write of the other
   * proofreads: the card's lock, a run on it, a note the user changed since. The preview keeps what it has beyond the summary and takes
   * the same `edits`. "edited": the card is no longer as read. `onWritten` gets the note before and after (the undo step).
   */
  async writeTreeCard(input: {
    path: string;
    read: { summary: string; detail: string };
    next: { summary: string; detail: string };
    edits?: ReadonlyArray<{ old: string; new: string }>;
    /** A preview that would still show an old number beside the new ones stays as it is. */
    wholePreview?: boolean;
    map: MapDocument | undefined;
    origin: unknown;
    signal: AbortSignal;
    onWritten: (change: { before: Note; after: Note }) => void;
  }): Promise<"written" | "edited" | "locked" | "failed"> {
    const { path, read, next, signal } = input;
    const repo = this.host.repository();
    if (!repo) return "failed";
    let saved: Note;
    try {
      saved = await repo.readNote(path, input.map);
    } catch {
      return "failed";
    }
    if (saved.aiLocked === true) return "locked";
    if (saved.summary !== read.summary || saved.detail !== read.detail) return "edited";
    if (wakesMedia(next, saved)) return "failed";
    let previewEdits = (input.edits ?? []).map(edit => ({ old: edit.old, new: neutralizeText(edit.new) }));
    const followed = (edits: typeof previewEdits): ReturnType<typeof proofreadPreview> =>
      proofreadPreview(saved.previewSection ?? "", saved.previewAutoHash ?? "", saved.summary, next.summary, edits);
    let preview = followed(previewEdits);
    const isHalf = (): boolean => !!input.wholePreview && !!preview && oldPreview(saved, next, preview.preview);
    if (preview && isHalf()) {
      // Its own words for the same numbers: they follow where it is certain.
      previewEdits = [...previewEdits, ...previewNumberEdits(preview.preview, previewEdits, next)];
      preview = followed(previewEdits);
    }
    const half = isHalf();
    const { answer } = await this.host.writer().write(
      followUpWrite({
        path,
        saved,
        patch: {
          // A longer preview of the card is left alone when its summary did not change.
          ...(next.summary === saved.summary ? {} : { summary: neutralizeText(next.summary) }),
          detail: neutralizeText(next.detail),
          ...(half ? { previewSection: saved.previewSection } : { previewEdits })
        },
        options: { map: input.map, origin: input.origin },
        signal,
        busy: () => this.host.noteRuns.holds(path, "followUp"),
        written: input.onWritten
      })
    );
    return answer === "written" || answer === "edited" || answer === "locked" ? answer : "failed";
  }

  /**
   * The one call of the tree proofread (a text-only call, same model, reasoning, language and usage path as the request says).
   * A request that is too long rejects with the step's own over-budget error, unchanged, because the runner splits on it.
   */
  treeProof(request: TreeProofRequest, signal: AbortSignal): Promise<TreeProofReply> {
    return this.timed(signal, (aiCalls, run) => runTreeProof(aiCalls, request, run));
  }
  /** The one call that fits the texts of a moved branch to its new place. */
  refit(request: RefitRequest, signal: AbortSignal): Promise<RefitEdit[]> {
    return this.timed(signal, (aiCalls, run) => runRefit(aiCalls, request, run));
  }
  private async timed<T>(signal: AbortSignal, call: (aiCalls: AiCalls, run: NoteRun) => Promise<T>): Promise<T> {
    const ports = this.host.proof()!;
    const limit = ports.timeoutMs();
    const own = stopWindow({ signal }, limit);
    try {
      return await own.watch(call(ports.aiCalls(), { signal: own.signal, timeoutMs: limit + 2000 }));
    } catch (error) {
      throw own.error(error);
    } finally {
      own.end();
    }
  }

  /** 校對中 on cards no run is on; the returned function takes it away (an entry another run replaced stays). */
  showProofreading(paths: readonly string[], model: string): () => void {
    const id = this.progressIds.next("proof");
    const progress = this.host.progress();
    const shown = paths.filter(path => !this.host.noteRuns.holds(path, "running"));
    for (const path of shown) {
      progress?.begin(path, id, Date.now(), model);
      progress?.stage(path, id, "proof", Date.now());
    }
    return () => shown.forEach(path => progress?.end(path, id));
  }

  /**
   * The proofread and fix of a note the research just wrote (Standard and Deep): one proofread call, and a fix call only when it found
   * fixable problems. It never fails the research: whatever goes wrong leaves the written note as it is and is the `skipped` reason.
   * The proofread and the fix share one time limit (the AI task limit); Stop and the limit end them, and a late reply is dropped.
   * The long calls are not in the mutation queue; only the final write is.
   */
  async proofread(input: Parameters<ResearchProof["check"]>[0]): Promise<ResearchProofOutcome> {
    let latest = input.saved;
    const outcome = await this.check({ ...input, written: after => input.written((latest = after)) });
    // 查不到來源: the card says so while its text is what the proofread judged. A clean result writes no such mark: an older mark is about
    // older text, and an undo of this research brings that text, and so its mark, back.
    const count = unsourcedCount(outcome);
    // 可信度 3: only a full web research whose proofread found every number matched (core/card-trust.ts); the record is the saved prose's hash.
    const web = count === undefined && sourceQuotesWanted(input.context);
    const matched = web && allMatched(outcome);
    // 可信度 2: it was compared with its pages, and numbers were left that nobody could read the source of.
    const compared = web && comparedWithPages(outcome);
    if ((count === undefined && !matched && !compared) || input.controller.signal.aborted) return outcome;
    const marked = await this.host.writer().write(
      followUpWrite({
        path: input.path,
        saved: latest,
        patch: count === undefined ? { researchChecked: matched || "part" } : { researchUnsourced: { count } },
        options: input.options,
        template: input.template,
        signal: input.controller.signal
      })
    );
    if (marked.answer === "written") input.written(marked.after);
    return outcome;
  }

  /**
   * The page's own sentence under the sources of a note a full research just wrote, which is not compared with its pages: no call of
   * the AI (research-passages.ts). It never fails the research; without it the sources stand with their titles alone.
   */
  async addPassages(
    input: Pick<
      Parameters<ResearchProof["check"]>[0],
      "path" | "saved" | "result" | "context" | "language" | "template" | "record" | "controller" | "ports" | "written"
    > & { options: ProofOptions & { onPassages: ProofOptions["onProofWritten"] } }
  ): Promise<void> {
    const { path, saved, controller, ports, options } = input;
    if (!sourceQuotesWanted(input.context)) return;
    const own = stopWindow(controller, PASSAGES_MS);
    try {
      const detail = await withPassages({
        ...input,
        fetch: ports.pageFetch(own.signal),
        parseHtml: html => ports.parseHtml(html),
        signal: own.signal,
        watch: own.watch
      });
      if (detail === null || controller.signal.aborted) return;
      const wrote = await this.host.writer().write(
        followUpWrite({
          path,
          saved,
          patch: { detail: neutralizeText(detail) },
          options,
          template: input.template,
          signal: controller.signal,
          written: options.onPassages
        })
      );
      if (wrote.answer === "written") input.written(wrote.after);
    } catch (error) {
      console.debug("VAM page sentences not added", error);
    } finally {
      own.end();
    }
  }

  private async check(input: {
    path: string;
    saved: Note;
    result: AiResult;
    context: TaskContext;
    model: string;
    reasoning: ReasoningLevel;
    language: ContentLanguage;
    template: DetailTemplate | undefined;
    /** top: the inserts of this run; the old text is not proofread and must come back byte for byte. */
    record: WritebackRecord | undefined;
    options: ProofOptions;
    controller: AbortController;
    ports: ProofPorts;
    /** Called with the note as it is after the proofread wrote. */
    written: (after: Note) => void;
  }): Promise<ResearchProofOutcome> {
    const { path, saved, result, context, options, controller, ports, record } = input;
    const outcome: ResearchProofOutcome = { fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false };
    const doubted: string[] = [];
    const gone: string[] = [];
    let reasonsOf: ((open: string[]) => OpenReason[]) | undefined;
    // Without the update log, which repeats the summary as the run wrote it: a sentence since corrected is not still there.
    const proseOf = (note: Pick<Note, "summary" | "detail">): string =>
      `${proofBody(note.summary)}\n${proofBody(note.detail)}`;
    let noteNow = proseOf(input.saved);
    const limit = ports.timeoutMs();
    const deadline = Date.now() + limit;
    const own = stopWindow(controller, limit);
    const watch = own.watch;
    const why = (caught: unknown): ProofSkipReason => proofReason(own, caught);
    // A little longer than what is left, so this run's own timer is the one that fires.
    const run = (): { signal: AbortSignal; admission: typeof context.admission; timeoutMs: number } => ({
      signal: own.signal,
      admission: context.admission,
      timeoutMs: Math.max(deadline - Date.now(), 1) + 2000
    });
    const base = { usageMapPath: options.usageMapPath ?? context.usageMapPath, language: input.language };
    const request = { ...base, model: input.model, reasoning: input.reasoning };
    let phase: "proof" | "fix" = "proof";
    try {
      if (own.signal.aborted) throw new Error("aborted");
      // What the proofreader reads: both parts; for top only the new text of this run (the old text is never touched).
      const detailText = record ? record.inserts.map(insert => insert.text).join("\n\n") : saved.detail;
      const parts = [proofBody(saved.summary), proofBody(detailText)] as const;
      if (!parts[0] && !parts[1]) return outcome;
      const aiCalls = ports.aiCalls();
      const documents = (context.referenceGroups ?? []).flatMap(group => group.documents);
      const unreadWhy = new Map<string, string>();
      const onUnread = (url: string, reason: string): void => {
        if (unreadWhy.get(url) === reason) return;
        unreadWhy.set(url, reason);
        // The log can go into a problem report: the reason without the address, which only the console gets.
        debugLog.appendLog("info", `Research page not read: ${reason}`);
        console.debug("VAM page not read", { host: new URL(url).host, reason });
      };
      // Only a run that asked the writer for its sentences (web research, standard or deep) checks every cited page and says which
      // have none; any other run keeps the proofreader's sentences alone, as before.
      const everyPage = sourceQuotesWanted(context);
      const theirs = inUserWords(saved);
      // What is cited comes from the whole saved note (footnote definitions and the source list included); the new text of top plus the
      // definitions it refers to, wherever they are. Only the body is quoted and edited.
      // A full research: every sentence and table row of the note is compared with its sources (core/source-check.ts); what the user wrote
      // needs no page to hold it.
      const { citations, sources, cited, unread } = await watch(
        pagesAndSentences({
          parts,
          notes: [noteSourceText(saved.summary), noteSourceText(detailText)],
          lookup: [noteSourceText(saved.summary), noteSourceText(saved.detail)],
          documents,
          allowed: result.sourceUrls ?? [],
          fetch: ports.pageFetch(own.signal),
          parseHtml: html => ports.parseHtml(html),
          signal: own.signal,
          timeoutMs: limit,
          onUnread,
          everySentence: everyPage && !record,
          leave: sentence => sentence.chapter !== 1 && theirs(sentence.raw)
        })
      );
      // The cited pages the proofreader does not get are fetched meanwhile, for their sentences alone (no model reads them).
      const pageInput = {
        allowed: result.sourceUrls ?? [],
        fetch: ports.pageFetch(own.signal),
        parseHtml: (html: string) => ports.parseHtml(html),
        signal: own.signal,
        timeoutMs: limit,
        onUnread
      };
      const pages = new Map<string, string>();
      const morePages = everyPage ? fetchQuotePages(sources, pageInput, pages) : Promise.resolve(pages);
      // Nothing cited was read: a proofreader could only smooth the wording, so no call is made (the sentences are still checked).
      const proof = sources.some(source => source.status === "read")
        ? await watch(
            runNoteProof(
              aiCalls,
              {
                ...request,
                parts,
                sources,
                citations,
                ...(everyPage && !record ? { cited: cited.slice(0, CITED_MAX) } : {})
              },
              run()
            )
          )
        : undefined;
      /** The sentences the fix rewrote and nothing confirmed since. */
      const changed: { sentence: CitedSentence; answer?: SourceAnswer }[] = [];
      /** Of the sentences still open, the ones whose number stands on a page nobody read, with that page when its table came empty. */
      const unreadNumbers = new Map<CitedSentence, string | undefined>();
      if (proof?.compared) {
        const { backed: held, open: unheld } = proof.compared;
        // One whose pages were not read is named too: nobody could compare it.
        doubted.push(...unread.map(sentence => namedAs(sentence.raw)));
        reasonsOf = open =>
          openReasons(
            open,
            sources,
            [...changed.map(item => item.sentence), ...cited, ...unread],
            [...changed, ...unheld],
            unreadNumbers
          );
        outcome.compared = held.length + unheld.length;
        // A fact with no source beside it that no page read holds.
        outcome.uncovered = unheld.filter(
          item => !item.sentence.sources.length && item.answer?.verdict !== "found"
        ).length;
      }
      if (proof) {
        outcome.unreadable = proof.unreadable;
        outcome.unverified = proof.unverified;
        if (proof.unverified) console.debug("VAM proofread unverified", { quotes: proof.unverifiedQuotes });
        outcome.unchanged = proof.problems;
        doubted.push(...proof.unverifiedQuotes, ...(proof.compared ? proof.factQuotes : proof.problemQuotes));
      } else {
        outcome.unreadable = sources.length + citations.unplaced;
        outcome.noSources = true;
      }
      // The page sentences: the proofreader's for the facts it found right, then the writer's for each page it cited; every one is
      // checked against the page the program fetched.
      const pageOf = (url: string): string | undefined => {
        const key = webUrlKey(url);
        const source = sources.find(item => item.url && webUrlKey(item.url) === key);
        return source?.page !== undefined ? source.page : pages.get(key);
      };
      let applied: ReturnType<typeof applyNoteProof> | undefined;
      let edits: Awaited<ReturnType<typeof runNoteFix>> = [];
      if (proof?.targets.length) {
        phase = "fix";
        try {
          edits = await watch(runNoteFix(aiCalls, { ...request, parts, targets: proof.targets }, run()));
        } catch (error) {
          // What was compared stands without the fix: its passages are still written.
          if (!proof.compared || own.signal.aborted) throw error;
          outcome.skipped = { phase, reason: why(error) };
        }
        applied = applyNoteProof({ summary: saved.summary, detail: saved.detail }, parts, proof, edits, theirs);
        // The user's own summary is not the run's text to correct.
        applied.summary = summaryAfterProof(saved, applied.summary);
        // top: the old text must still be there, piece by piece, after the fix.
        const sound = !record || chartPreserves(record, applied.detail);
        if (!sound || !applied.fixed) {
          outcome.skipped ??= { phase, reason: "refused" };
          applied = undefined;
        }
      }
      // The extra pages were fetched while the proofreader and the fix ran. A page not in yet when the time is nearly up is left
      // out (no sentence): the proofread work already done is never lost to a slow page.
      await Promise.race([
        morePages.catch(() => undefined),
        new Promise<void>(resolve =>
          window.setTimeout(resolve, Math.max(deadline - Date.now() - QUOTE_WRITE_MARGIN_MS, 0))
        )
      ]);
      let backed: Backed[] = proof?.compared?.backed ?? [];
      /** The sentences nothing confirmed, as they stand in the note after the fix. */
      let openNow = proof?.compared?.open ?? [];
      if (proof?.compared && applied) {
        // The words of a sentence the fix rewrote were never compared: they are held against the passages already copied for it.
        const { summary, detail: body } = applied;
        const text = `${summary}\n${body}`;
        const again = [...proof.compared.backed, ...proof.compared.open].flatMap(({ sentence, answer }) => {
          const next = reworded(sentence, answer, edits, sources);
          return next && text.includes(next.sentence.raw) ? [{ ...next, answer, before: sentence }] : [];
        });
        const items = again
          .filter(item => item.passages.length)
          .map(({ sentence, passages }) => ({ id: sentence.id, text: sentence.text, passages }));
        let same = new Set<string>();
        try {
          if (items.length) same = await watch(runRecheck(aiCalls, { ...request, items }, run()));
        } catch (error) {
          if (own.signal.aborted) throw error;
        }
        backed = backed.filter(item => !again.some(({ before }) => before === item.sentence));
        openNow = openNow.filter(item => !again.some(({ before }) => before === item.sentence));
        for (const { sentence, answer } of again) {
          // Other words for what was rightly not found need no passage.
          const verdict = answer?.verdict === "nothing" ? "nothing" : same.has(sentence.id) ? "same" : "";
          const held = answer && backedBy(sentence, { ...answer, verdict }, sources);
          if (held) backed.push(held);
          else {
            changed.push({ sentence, ...(answer ? { answer } : {}) });
            doubted.push(namedAs(sentence.raw));
          }
        }
        openNow = [...openNow, ...changed];
      }
      doubted.push(...cited.slice(CITED_MAX).map(sentence => namedAs(sentence.raw)));
      const fresh = mergeSourceQuotes(
        proof?.compared ? shownPassages(backed) : proof ? chooseSourceQuotes(proof.quotes, parts) : new Map(),
        chooseWriterQuotes(result.sourceQuotes ?? [], pageOf)
      );
      // The quotes go with the fix in one write; without a fix they are a write of their own (one undo step either way).
      let previewOut = result.preview;
      let detail = applied?.detail ?? saved.detail;
      // Full research: every tagged statement is held against the page the program fetched; one the page does not hold is looked at
      // once more on a fresh fetch, and one that still does not match is taken out of the note (summary and detail).
      let summaryOut = applied?.summary ?? saved.summary;
      let claimsRemoved = 0;
      let problemsGone = 0;
      /** Numbers the summary goes on stating although the body lost them. */
      let stated = 0;
      const removed: Removed[] = [];
      if (everyPage && CLAIM_CHECK_ENABLED && result.claims?.length && !summaryLeftByProof(saved)) {
        const claims = result.claims;
        const reread = new Map<string, string>();
        const claimPage = (url: string): string | undefined => reread.get(webUrlKey(url)) ?? pageOf(url);
        let verdicts = checkClaims(claims, claimPage);
        const retry = [
          ...new Set(verdicts.filter(item => !item.ok && item.claim.url).map(item => item.claim.url))
        ].filter(
          url =>
            url.startsWith("https://") &&
            !!allowedUrl(url) &&
            pageInput.allowed.some(known => webUrlKey(known) === webUrlKey(url))
        );
        if (retry.length && !own.signal.aborted) {
          await Promise.all(
            retry.slice(0, 20).map(async url => {
              try {
                const text = await readPage(url, pageInput);
                if (text) reread.set(webUrlKey(url), text);
              } catch {
                // The page stays as it was.
              }
            })
          );
          verdicts = checkClaims(claims, claimPage);
        }
        // A statement whose sentence was just found on its page stays: the numbers may stand there in another unit or form.
        const heldNow = backed.map(item => squeezed(item.sentence.raw));
        // One with a page is judged with its sentence below when the proofread compared that. A page whose table came without values
        // was not read; what is worked out from a page nobody read may be right.
        const judged = openNow.filter(item => item.answer).map(item => squeezed(item.sentence.raw));
        const allRead = sources.every(
          item => item.status === "read" && !claims.some(claim => emptyTableFor(item.text, claim.text))
        );
        const failed = verdicts
          .filter(removable)
          .map(item => item.claim)
          .filter(claim => !heldNow.some(raw => raw.includes(squeezed(claim.text))))
          .filter(claim =>
            claim.url
              ? !judged.some(raw => raw.includes(squeezed(claim.text))) &&
                !emptyTableFor(claimPage(claim.url) ?? "", claim.text)
              : allRead
          );
        const inDetail = removeClaims(detail, failed, undefined, theirs);
        gone.push(...failed.map(claim => claim.text));
        removed.push(...failed.map(claim => ({ text: claim.text, cell: true as const })));
        // The summary and the preview do not go on stating what the body lost.
        const unheld = translateNote(input.language, "note.sentence_unsourced");
        const body = statedText(inDetail.text);
        const inSummary = cutFromSummary(summaryOut, failed, body, unheld);
        const inPreview = cutFromSummary(result.preview ?? "", failed, body, unheld);
        claimsRemoved = Math.max(inDetail.removed, inSummary.removed, inPreview.removed);
        if (inDetail.removed) detail = inDetail.text;
        summaryOut = inSummary.text;
        if (result.preview !== undefined) previewOut = inPreview.text;
        // One the summary still states (marked there) is a number nothing holds: the card is not fully matched.
        const stillStated = new Set([...inSummary.left, ...inPreview.left]).size;
        // A full comparison had every sentence; else the numbers the writer did not tag are counted, not cut (see COVERAGE_REMOVES).
        if (!proof?.compared) {
          const loose = dropUncovered(detail, claims, claimPage, record ? { only: detailText } : {});
          if (COVERAGE_REMOVES && loose.removed) {
            detail = loose.text;
            claimsRemoved += loose.removed;
          }
          outcome.uncovered = loose.dropped.length + stillStated;
          doubted.push(...loose.dropped);
          if (loose.removed) console.debug("VAM number coverage", { uncovered: loose.dropped });
        }
        outcome.claimsRemoved = claimsRemoved;
        outcome.claimsChecked = verdicts.length;
        stated = stillStated;
      }
      let unfound: Unfound[] = [];
      const marks = (
        [
          "note.sentence_source_unread",
          "note.sentence_source_too_long",
          "note.sentence_unsourced",
          "note.sentence_compare"
        ] as const
      ).map(key => translateNote(input.language, key));
      /** Sentences that keep a number nobody found, so that the card is not left empty or a line broken. */
      const kept: Unfound[] = [];
      if (proof?.compared) {
        unfound = unfoundNumbers({
          open: openNow,
          sources,
          more: [...pages.values()].filter(Boolean),
          named: sentence => {
            const raw = squeezed(sentence.raw);
            const url = result.claims?.find(claim => claim.url && raw.includes(squeezed(claim.text)))?.url;
            return url ? sources.find(item => item.url && webUrlKey(item.url) === webUrlKey(url)) : undefined;
          }
        });
        for (const item of unfound) if (item.fate === "unread") unreadNumbers.set(item.sentence, item.emptyPage);
        const cut = (text: string, chapter: 1 | 2, list: readonly Unfound[] = unfound): string => {
          const mine = list.filter(item => item.fate === "gone" && item.sentence.chapter === chapter);
          // The user's own summary is not the run's text to cut.
          if (!mine.length || (chapter === 1 && summaryLeftByProof(saved))) {
            kept.push(...mine);
            return text;
          }
          const next = removeUnfound(text, chapter, mine, marks);
          if (next.removed.length && saysNothing(next.text)) {
            kept.push(...mine);
            return text;
          }
          kept.push(...next.left);
          removed.push(...next.removed);
          return next.text;
        };
        const before = removed.length;
        summaryOut = cut(summaryOut, 1);
        detail = cut(detail, 2);
        const bodyStates = new Set(measuresOf(proofBody(detail)).map(item => item.amount));
        // One confirmed although it states a number that just went is open after all; in the summary it goes too, unless the body has it.
        const half = stillStating(
          backed,
          unfound.filter(item => item.fate === "gone" && !kept.includes(item)).flatMap(item => item.numbers),
          [...sources.filter(wasRead).map(item => item.text), ...pages.values()].filter(Boolean)
        );
        if (half.length) {
          const reopened = half.map(({ sentence }) => ({
            sentence,
            answer: { id: sentence.id, verdict: "absent" as const, proofs: [], year: "" }
          }));
          backed = backed.filter(item => !half.some(({ sentence }) => sentence === item.sentence));
          openNow = [...openNow, ...reopened];
          changed.push(...reopened);
          doubted.push(...reopened.map(item => namedAs(item.sentence.raw)));
          const also = half
            .filter(item => item.sentence.chapter === 1 && item.numbers.some(number => !bodyStates.has(number.amount)))
            .map((item): Unfound => ({ ...item, fate: "gone" }));
          unfound.push(...also);
          summaryOut = cut(summaryOut, 1, also);
        }
        const cutNow = removed.slice(before);
        gone.push(...cutNow.map(item => item.text));
        claimsRemoved += cutNow.length;
        if (cutNow.length) {
          outcome.claimsRemoved = claimsRemoved;
          const lost = unfound.filter(item => item.fate === "gone" && !kept.includes(item));
          const numbers = lost.flatMap(item => item.numbers);
          detail = withoutStaleCharts(detail, numbers);
          const nowhere = new Set(numbers.map(item => item.amount).filter(amount => !bodyStates.has(amount)));
          if (previewOut !== undefined) previewOut = withoutAmounts(previewOut, nowhere) ?? summaryOut;
          const raws = lost.map(item => item.sentence.raw);
          const inLost = (quote: string): boolean => raws.some(raw => raw.includes(quote));
          outcome.unverified =
            proof.unverifiedQuotes.filter(quote => !inLost(quote)).length +
            half.filter(({ sentence }) => !raws.includes(sentence.raw)).length;
          problemsGone = proof.problemQuotes.filter(inLost).length;
          outcome.unchanged = Math.max(proof.problems - problemsGone, 0);
        }
      }
      // A sentence that cites a page the program could not read says so, so the reader sees what stands on a source nobody read.
      if (everyPage && CLAIM_CHECK_ENABLED) {
        // A page too long to be sent whole was not read either.
        const cut = new Set(sources.flatMap(item => (item.status === "cut" && item.url ? [webUrlKey(item.url)] : [])));
        const readPageOf = (url: string): string | undefined => (cut.has(webUrlKey(url)) ? undefined : pageOf(url));
        const unreadMarks = markUnreadSources(detail, readPageOf, input.language, {
          ...(record ? { only: detailText } : {}),
          tooLong: url => cut.has(webUrlKey(url))
        });
        if (unreadMarks.marked && (!record || chartPreserves(record, unreadMarks.text))) detail = unreadMarks.text;
      }
      // The source beside a sentence opens the page at the passage; a year from elsewhere on the page, or from nowhere, is said.
      const linked = linkPassages(detail, backed, input.language);
      const sourceAdded = linked !== detail;
      detail = linked;
      if (proof?.compared) {
        const lost = new Set(unfound.filter(item => item.fate === "gone" && !kept.includes(item)));
        const stays = openNow.filter(
          item => ![...lost].some(({ sentence }) => sentence === item.sentence) && item.answer?.verdict !== "found"
        );
        // A card that states no number at all: a sentence no page says, and that was not put right, holds it at 中.
        const numbered = cited.some(
          item => ![...lost].some(({ sentence }) => sentence.id === item.id) && statesNumber(item.text)
        );
        const notFound = numbered ? 0 : [...openNow, ...unread].length - lost.size;
        // Every sentence that holds the card at 中 says so in the note, where the reader still finds it later.
        const compare: { sentence: CitedSentence; answer?: SourceAnswer }[] = [
          ...(numbered ? stays.filter(item => owesSource(item.sentence.text)) : openNow),
          ...cited.slice(CITED_MAX).flatMap(sentence => (owesSource(sentence.text) ? [{ sentence }] : []))
        ];
        const nowhere = compare.filter(
          item => !numbered && item.answer?.verdict === "absent" && !item.sentence.sources.length
        );
        const mark = (text: string, chapter: 1 | 2): string => {
          const put = (into: string, list: readonly { sentence: CitedSentence }[], said: string): string =>
            markSentences(
              into,
              chapter,
              list.map(item => item.sentence),
              said,
              marks,
              true
            );
          const wait = markSentences(text, chapter, [...unreadNumbers.keys()], marks[0], marks);
          const others = compare.filter(item => !unreadNumbers.has(item.sentence));
          return put(put(wait, [...kept, ...nowhere], marks[2]), others, marks[3]);
        };
        detail = mark(detail, 2);
        if (!summaryLeftByProof(saved)) {
          summaryOut = mark(summaryOut, 1);
          if (previewOut !== undefined) previewOut = mark(previewOut, 1);
        }
        outcome.openNumbers =
          notFound +
          [...stays.map(item => item.sentence), ...unread, ...cited.slice(CITED_MAX)].filter(item =>
            owesSource(item.text)
          ).length +
          stated;
      }
      // A source added beside a sentence gets its number like the writer's, before the page sentences are written under the numbers.
      if (sourceAdded && numbersWanted(context))
        detail = numberSources(detail, {
          language: input.language,
          template: input.template ?? standardTemplate(noteLanguageOf(input.language)),
          own: context.detail
        });
      // (Switched off, see NUMBER_CHECK_ENABLED.) The numbers of the note's sentences that stand in none of the page sentences of the sources they cite are named under those sources.
      const sentences =
        everyPage && NUMBER_CHECK_ENABLED
          ? markNumberGaps(setSourceQuotes(detail, fresh, input.language), input.language, pageOf)
          : setSourceQuotes(detail, fresh, input.language);
      // Last of all: what a reader is shown of the passages.
      const compared = new Map(
        [...fresh.values()]
          .flat()
          .flatMap(item => (typeof item !== "string" && item.said ? [[item.shown, item.said] as const] : []))
      );
      const quoted = quietSources(sentences, input.language, {
        compared,
        ...(record ? { untouched: record.kept.join("\n") } : {})
      });
      if (quoted !== detail && (!record || chartPreserves(record, quoted))) detail = quoted;
      if (removed.length && !record) detail = logRemoved(detail, removed, input.language, localDate(new Date()));
      const summaryCut = summaryOut !== (applied?.summary ?? saved.summary);
      const previewCut = previewOut !== result.preview;
      if (!applied && !summaryCut && !previewCut && detail === saved.detail) return outcome;
      // A run that held private documents: a fix may not bring back a picture or tag the writing guard wrote as text (removing the
      // backslash of `\![x](url)`). The saved note is `old` and nothing is newly given, so what was live there stays.
      const guard = (text: string, old: string): string =>
        documents.length ? guardGivenMedia(text, new Set(), old) : text;
      // What was taken out of the text may still stand in points under a sentence of the user's, which is not cut: they are read again.
      const readAgain = removed.length && summaryLeftByProof(saved) && pointsFromText(saved);
      const mark = readAgain ? { pointsFrom: saved.pointsFrom } : {};
      const wrote = await this.host.writer().write(
        followUpWrite({
          path,
          saved,
          patch: applied
            ? {
                ...mark,
                summary: neutralizeText(guard(summaryOut, saved.summary)),
                detail: neutralizeText(guard(detail, saved.detail)),
                // The AI's longer preview stays when no fact changed and the summary is as the run wrote it. The proofreader did not read
                // it, so after a fact fix it could still say the old fact, and after a reworded summary it would put the old wording back
                // as a second paragraph: the corrected summary takes its place.
                ...(result.preview &&
                summaryOut === saved.summary &&
                edits.every(edit => proof?.wording.includes(edit.id))
                  ? { autoPreview: neutralizeText(previewOut ?? result.preview) }
                  : {})
              }
            : // Only the quotes (and a statement taken out of the summary): its preview stays as it is.
              {
                ...mark,
                detail: neutralizeText(guard(detail, saved.detail)),
                ...(summaryCut || previewCut ? { summary: neutralizeText(guard(summaryOut, saved.summary)) } : {}),
                // The longer preview loses the same statements; one that made none goes along too, or the new summary would take its place.
                ...(previewOut !== undefined && (summaryCut || previewCut)
                  ? { autoPreview: neutralizeText(previewOut) }
                  : {})
              },
          options,
          template: input.template,
          signal: own.signal,
          written: options.onProofWritten
        })
      );
      if (wrote.answer !== "written") {
        // A quote that could not be written is no skipped proofread: the note simply has none. A statement that was to go still stands.
        if (applied || outcome.claimsRemoved)
          outcome.skipped = { phase, reason: writeSkipped(wrote.answer, () => why(undefined)) };
        if (outcome.openNumbers !== undefined) outcome.openNumbers += removed.length;
        return outcome;
      }
      input.written(wrote.after);
      noteNow = proseOf(wrote.after);
      // Research editor: a figure whose number the fix took out of the note is not handed to the cards that wait for it.
      if (result.figures) {
        const before = noteNumbers(`${saved.summary}\n${saved.detail}`);
        const after = noteNumbers(`${wrote.after.summary}\n${wrote.after.detail}`);
        result.figures = result.figures.filter(
          figure => !numberTokens(figure.value).some(number => before.has(number) && !after.has(number))
        );
      }
      if (applied && proof) {
        outcome.fixed = applied.fixed;
        outcome.unchanged = Math.max(proof.problems - applied.fixed - problemsGone, 0);
      }
      return outcome;
    } catch (error) {
      outcome.skipped = { phase, reason: why(error) };
      return outcome;
    } finally {
      // The words the program put into the note stand between its own.
      const marks = [
        "note.sentence_source_unread",
        "note.sentence_source_too_long",
        "note.year_not_given",
        "note.sentence_unsourced",
        "note.sentence_compare"
      ] as const;
      const asWritten = marks.reduce((text, key) => text.split(translateNote(input.language, key)).join(""), noteNow);
      const open = openSentences(doubted, asWritten);
      if (open.length) outcome.open = open;
      if (open.length && reasonsOf) outcome.openFrom = reasonsOf(open);
      if (gone.length) outcome.gone = [...new Set(gone.map(asRead))];
      own.end();
    }
  }
}
