import { summaryLeftByProof } from "../../core/detail-ai-hash";
import type { AiCalls } from "../../core/ai-calls";
import type { FetchPage } from "../../core/argument-map/source-proof";
import {
  asRead,
  openSentences,
  type ProofSkipReason,
  type ResearchProofOutcome
} from "../../core/steps/research-proof/outcome";
import { noteCitations } from "../../core/steps/research-proof/citations";
import {
  applyCrossIssue,
  runCrossProof,
  type CrossIssue,
  type CrossProofRequest
} from "../../core/steps/research-proof/cross";
import { runTreeProof, type TreeProofReply, type TreeProofRequest } from "../../core/steps/tree-proof/step";
import { fetchProofSources, fetchQuotePages, readPage } from "../../core/steps/research-proof/sources";
import {
  applyNoteProof,
  noteSourceText,
  proofBody,
  runNoteFix,
  runNoteProof,
  noteFacts,
  proofRecords
} from "../../core/steps/research-proof/step";
import { type ContentLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import type { DetailTemplate } from "../../ai/detail-templates";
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
  missingSourceQuotes,
  setSourceQuotes,
  type QuoteMissing
} from "../../core/source-quotes";
import { markNumberGaps, NUMBER_CHECK_ENABLED } from "../../core/source-number-check";
import { COVERAGE_REMOVES, dropUncovered, markUnreadSources } from "../../core/number-coverage";
import { CLAIM_CHECK_ENABLED, checkClaims, cutFromSummary, removable, removeClaims } from "../../core/claim-check";
import { allowedUrl } from "../../core/argument-map/source-proof";
import { sourceQuotesWanted } from "../../core/steps/task/prompt-policy";
import { webUrlKey } from "../../core/web-sources";
import { stopWindow, proofReason, type GuardedNoteStore, type ResearchGuard } from "./research-guard";
import { recheckNote } from "./research-recheck";
import type { StagePorts } from "./topic-run-ports";
import { openSources } from "../../core/open-sources";
import { unsourcedCount } from "../../core/research-unsourced";
import { allMatched } from "../../core/card-trust";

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
  /** Its look-up is the one more look at what no page backs; absent or undefined (web research off): there is none. */
  stages?(): StagePorts | undefined;
  repository(): GuardedNoteStore | undefined;
  progress(): ProofProgress | undefined;
  isBusy(path: string): boolean;
  hasTask(path: string): boolean;
  guard(): ResearchGuard;
}

/** The part of the research progress store the proofread's own entry uses. */
export interface ProofProgress {
  begin(path: string, attemptId: string, now: number, model?: string): void;
  stage(path: string, attemptId: string, stage: "proof", now: number): void;
  secondLook?(path: string, now: number): void;
  end(path: string, attemptId?: string): void;
}

/** Whether a proofread's change would wake a picture or tag that the writing guard wrote as text: such a change is never written. */
function wakesMedia(next: { summary: string; detail: string }, saved: { summary: string; detail: string }): boolean {
  const wakes = (text: string, old: string): boolean => guardGivenMedia(text, new Set(), old) !== text;
  return wakes(next.summary, saved.summary) || wakes(next.detail, saved.detail);
}

/** The proofread and fix of a researched note, the cross proofread between the saved notes of a tree, and the tree proofread's one call and write. */
export class ResearchProof {
  constructor(private readonly host: ResearchProofHost) {}
  /** Whether cards researched at this depth are proofread: not Quick, and not on a host without the port. */
  proofreads(depth: TaskContext["researchDepth"]): boolean {
    return !!this.host.proof() && depth !== "fast";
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
    const fixed = applyCrossIssue(saved, input.issue, input.known);
    // The user's own summary is not the batch's text to correct.
    if (fixed && summaryLeftByProof(saved)) fixed.summary = saved.summary;
    if (!fixed || wakesMedia(fixed, saved) || (fixed.summary === saved.summary && fixed.detail === saved.detail))
      return null;
    const wrote = await this.host.guard().write(
      path,
      saved,
      { summary: neutralizeText(fixed.summary), detail: neutralizeText(fixed.detail) },
      { template: undefined, options: { map: input.map, origin: input.origin } },
      signal,
      () => "stopped",
      input.onWritten,
      () => this.host.isBusy(path) || this.host.hasTask(path)
    );
    return typeof wrote === "string" ? null : wrote;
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
    const wrote = await this.host.guard().write(
      path,
      saved,
      {
        // A longer preview of the card is left alone when its summary did not change.
        ...(next.summary === saved.summary ? {} : { summary: neutralizeText(next.summary) }),
        detail: neutralizeText(next.detail),
        previewEdits: (input.edits ?? []).map(edit => ({ old: edit.old, new: neutralizeText(edit.new) }))
      },
      { template: undefined, options: { map: input.map, origin: input.origin } },
      signal,
      () => "stopped",
      input.onWritten,
      () => this.host.isBusy(path) || this.host.hasTask(path)
    );
    return typeof wrote !== "string"
      ? "written"
      : wrote === "locked"
        ? "locked"
        : wrote === "edited"
          ? "edited"
          : "failed";
  }

  /**
   * The one call of the tree proofread (a text-only call, same model, reasoning, language and usage path as the request says).
   * A request that is too long rejects with the step's own over-budget error, unchanged, because the runner splits on it.
   */
  async treeProof(request: TreeProofRequest, signal: AbortSignal): Promise<TreeProofReply> {
    const ports = this.host.proof()!;
    const limit = ports.timeoutMs();
    const own = stopWindow({ signal }, limit);
    try {
      return await own.watch(runTreeProof(ports.aiCalls(), request, { signal: own.signal, timeoutMs: limit + 2000 }));
    } catch (error) {
      throw own.error(error);
    } finally {
      own.end();
    }
  }

  /** 校對中 on cards no run is on; the returned function takes it away (an entry another run replaced stays). */
  showProofreading(paths: readonly string[], model: string): () => void {
    const id = this.host.guard().nextProgressId("proof");
    const progress = this.host.progress();
    const shown = paths.filter(path => !this.host.isBusy(path));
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
    const matched = count === undefined && sourceQuotesWanted(input.context) && allMatched(outcome);
    if ((count === undefined && !matched) || input.controller.signal.aborted) return outcome;
    const marked = await this.host
      .guard()
      .write(
        input.path,
        latest,
        count === undefined ? { researchChecked: true } : { researchUnsourced: { count } },
        { template: input.template, options: input.options },
        input.controller.signal,
        () => "failed",
        undefined
      );
    if (typeof marked !== "string") input.written(marked);
    return outcome;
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
    // What the second look left open, as the note says it (a table row is no sentence that could be looked for again).
    let stillOpen: string[] = [];
    const gone: string[] = [];
    let noteEnd: { summary: string; detail: string } = input.saved;
    let readPageOf: (url: string) => string | undefined = () => undefined;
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
      // What is cited comes from the whole saved note (footnote definitions and the source list included); the new text of top plus the
      // definitions it refers to, wherever they are. Only the body is quoted and edited.
      const citations = noteCitations({
        parts,
        notes: [noteSourceText(saved.summary), noteSourceText(detailText)],
        lookup: [noteSourceText(saved.summary), noteSourceText(saved.detail)],
        documents: documents.map(document => document.path)
      });
      const sources = await watch(
        fetchProofSources({
          parts,
          citations,
          allowed: result.sourceUrls ?? [],
          fetch: ports.pageFetch(own.signal),
          parseHtml: html => ports.parseHtml(html),
          documents,
          signal: own.signal,
          timeoutMs: limit
        })
      );
      // The cited pages the proofreader does not get are fetched meanwhile, for their sentences alone (no model reads them).
      const pageInput = {
        allowed: result.sourceUrls ?? [],
        fetch: ports.pageFetch(own.signal),
        parseHtml: (html: string) => ports.parseHtml(html),
        signal: own.signal,
        timeoutMs: limit
      };
      // Only a run that asked the writer for its sentences (web research, standard or deep) checks every cited page and says which
      // have none; any other run keeps the proofreader's sentences alone, as before.
      const everyPage = sourceQuotesWanted(context);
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
                ...(everyPage && !record
                  ? { facts: noteFacts(parts), records: proofRecords(result.figureRecords ?? [], sources) }
                  : {})
              },
              run()
            )
          )
        : undefined;
      if (proof) {
        outcome.unreadable = proof.unreadable;
        outcome.unverified = proof.unverified;
        if (proof.unverified) console.debug("VAM proofread unverified", { quotes: proof.unverifiedQuotes });
        outcome.unchanged = proof.problems;
        doubted.push(...proof.unverifiedQuotes, ...proof.problemQuotes);
      } else {
        outcome.unreadable = sources.length + citations.unplaced;
        outcome.noSources = true;
      }
      // The page sentences: the proofreader's for the facts it found right, then the writer's for each page it cited; every one is
      // checked against the page the program fetched. A cited page of this run with none gets the line that says why.
      const pageOf = (url: string): string | undefined => {
        const key = webUrlKey(url);
        const source = sources.find(item => item.url && webUrlKey(item.url) === key);
        return source?.page !== undefined ? source.page : pages.get(key);
      };
      readPageOf = pageOf;
      let applied: ReturnType<typeof applyNoteProof> | undefined;
      let edits: Awaited<ReturnType<typeof runNoteFix>> = [];
      if (proof?.targets.length) {
        phase = "fix";
        edits = await watch(runNoteFix(aiCalls, { ...request, parts, targets: proof.targets }, run()));
        applied = applyNoteProof({ summary: saved.summary, detail: saved.detail }, parts, proof, edits);
        // The user's own summary is not the run's text to correct.
        if (summaryLeftByProof(saved)) applied.summary = saved.summary;
        // top: the old text must still be there, piece by piece, after the fix.
        const sound = !record || chartPreserves(record, applied.detail);
        if (!sound || !applied.fixed) {
          outcome.skipped = { phase, reason: "refused" };
          applied = undefined;
        }
      }
      // The extra pages were fetched while the proofreader and the fix ran. A page not in yet when the time is nearly up is left
      // out (no sentence, no line saying why): the proofread work already done is never lost to a slow page.
      await Promise.race([
        morePages.catch(() => undefined),
        new Promise<void>(resolve =>
          window.setTimeout(resolve, Math.max(deadline - Date.now() - QUOTE_WRITE_MARGIN_MS, 0))
        )
      ]);
      const fresh = mergeSourceQuotes(
        proof ? chooseSourceQuotes(proof.quotes, parts) : new Map(),
        chooseWriterQuotes(result.sourceQuotes ?? [], pageOf)
      );
      const missing = everyPage
        ? missingSourceQuotes(sources, fresh, pageInput.allowed, pageOf, result.sourceQuotes ?? [])
        : new Map<string, QuoteMissing>();
      // The quotes go with the fix in one write; without a fix they are a write of their own (one undo step either way).
      let previewOut = result.preview;
      let marked = false;
      let detail = applied?.detail ?? saved.detail;
      // Full research: every tagged statement is held against the page the program fetched; one the page does not hold is looked at
      // once more on a fresh fetch, and one that still does not match is taken out of the note (summary and detail).
      let summaryOut = applied?.summary ?? saved.summary;
      let claimsRemoved = 0;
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
        const failed = verdicts.filter(removable).map(item => item.claim);
        const inDetail = removeClaims(detail, failed);
        gone.push(...failed.map(claim => claim.text));
        // The summary and the preview do not go on stating what the body lost.
        const held = verdicts.filter(item => item.ok).map(item => item.claim);
        const inSummary = cutFromSummary(summaryOut, failed, held);
        const inPreview = cutFromSummary(result.preview ?? "", failed, held);
        claimsRemoved = Math.max(inDetail.removed, inSummary.removed, inPreview.removed);
        if (inDetail.removed) detail = inDetail.text;
        summaryOut = inSummary.text;
        if (result.preview !== undefined && inPreview.removed) previewOut = inPreview.text;
        // One the summary still states (it would have lost more than half) is a number nothing holds: the card is not fully matched.
        const stillStated = new Set([...inSummary.left, ...inPreview.left]).size;
        // The numbers the writer did not tag: counted, not cut. The check has not been run on real notes with their pages yet, so a
        // wrong cut is not risked; the count tells the card its numbers are not all held (see COVERAGE_REMOVES).
        const bare = dropUncovered(detail, claims, claimPage, record ? { only: detailText } : {});
        if (COVERAGE_REMOVES && bare.removed) {
          detail = bare.text;
          claimsRemoved += bare.removed;
        }
        outcome.uncovered = bare.removed + stillStated;
        doubted.push(...bare.dropped);
        // For the live checks: what was counted and the writer's tags, so a check needs no offline rerun.
        if (bare.removed)
          console.debug("VAM number coverage", {
            uncovered: bare.dropped,
            claims: claims.map(claim => ({ ...claim }))
          });
        outcome.claimsRemoved = claimsRemoved;
        outcome.claimsChecked = verdicts.length;
        // What no page backs is looked at once more, at another source, and then has its page, is gone, or is counted open. Not in a
        // note the run only added to: its old text must come back as it was.
        if (!record && !controller.signal.aborted) {
          own.disarm();
          const again = await recheckNote({
            summary: summaryOut,
            detail,
            ...(previewOut === undefined ? {} : { preview: previewOut }),
            verdicts: verdicts.filter(item => item.ok || item.why === "unread"),
            // A sentence the fix put right on the word of a source it read has its answer too, except where every sentence needs a page
            // sentence of its own: nobody compared the new wording with a page, so it is named open.
            checked: [
              ...(proof?.rightQuotes ?? []),
              ...(applied && !proof?.answered
                ? edits.filter(edit => proof?.targets.some(item => item.id === edit.id))
                : []
              ).map(edit => edit.replacement)
            ],
            answered: proof?.answered ?? false,
            doubted: [...(proof?.unverifiedQuotes ?? []), ...bare.dropped],
            pageOf: claimPage,
            read: url => readPage(url, pageInput),
            stages: this.host.stages?.(),
            looking: () => this.host.progress()?.secondLook?.(path, Date.now()),
            title: context.title,
            ...request,
            timeoutMs: limit,
            signal: own.signal
          });
          readPageOf = again.pageOf;
          detail = again.detail;
          summaryOut = again.summary;
          previewOut = again.preview;
          marked = true;
          for (const [url, quotes] of chooseWriterQuotes(again.quotes, again.pageOf)) fresh.set(url, quotes);
          outcome.settled = true;
          if (again.looked) outcome.lookedTwice = true;
          gone.push(...again.gone);
          outcome.claimsRemoved += again.removed;
          stillOpen = again.open;
          outcome.unverified = openSentences(proof?.unverifiedQuotes ?? [], stillOpen.join("\n")).length;
          outcome.uncovered = dropUncovered(detail, claims, again.pageOf).removed + stillStated;
          doubted.splice(0, doubted.length, ...(proof?.problemQuotes ?? []));
        }
      }
      // A sentence that cites a page the program could not read says so, so the reader sees what stands on a source nobody read.
      if (!marked && everyPage && CLAIM_CHECK_ENABLED && !summaryLeftByProof(saved)) {
        const marks = markUnreadSources(detail, pageOf, input.language, record ? { only: detailText } : {});
        if (marks.marked && (!record || chartPreserves(record, marks.text))) detail = marks.text;
      }
      // (Switched off, see NUMBER_CHECK_ENABLED.) The numbers of the note's sentences that stand in none of the page sentences of the sources they cite are named under those sources.
      const quoted =
        everyPage && NUMBER_CHECK_ENABLED
          ? markNumberGaps(setSourceQuotes(detail, fresh, input.language, missing), input.language, pageOf)
          : setSourceQuotes(detail, fresh, input.language, missing);
      if (quoted !== detail && (!record || chartPreserves(record, quoted))) detail = quoted;
      const summaryCut = summaryOut !== (applied?.summary ?? saved.summary);
      const previewCut = previewOut !== result.preview;
      if (!applied && !summaryCut && !previewCut && detail === saved.detail) return outcome;
      // A run that held private documents: a fix may not bring back a picture or tag the writing guard wrote as text (removing the
      // backslash of `\![x](url)`). The saved note is `old` and nothing is newly given, so what was live there stays.
      const guard = (text: string, old: string): string =>
        documents.length ? guardGivenMedia(text, new Set(), old) : text;
      const wrote = await this.host.guard().write(
        path,
        saved,
        applied
          ? {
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
              detail: neutralizeText(guard(detail, saved.detail)),
              ...(summaryCut || previewCut ? { summary: neutralizeText(guard(summaryOut, saved.summary)) } : {}),
              // The longer preview loses the same statements; one that was not looked at stays as it is.
              ...(previewOut !== undefined && previewCut ? { autoPreview: neutralizeText(previewOut) } : {})
            },
        input,
        own.signal,
        why,
        options.onProofWritten
      );
      if (typeof wrote === "string") {
        // A quote that could not be written is no skipped proofread: the note simply has none. A statement that was to go still stands.
        if (applied || outcome.claimsRemoved) outcome.skipped = { phase, reason: wrote };
        return outcome;
      }
      input.written(wrote);
      noteEnd = wrote;
      // Research editor: a figure whose number the fix took out of the note is not handed to the cards that wait for it.
      if (result.figures) {
        const before = noteNumbers(`${saved.summary}\n${saved.detail}`);
        const after = noteNumbers(`${wrote.summary}\n${wrote.detail}`);
        result.figures = result.figures.filter(
          figure => !numberTokens(figure.value).some(number => before.has(number) && !after.has(number))
        );
      }
      if (applied && proof) {
        outcome.fixed = applied.fixed;
        outcome.unchanged = Math.max(proof.problems - applied.fixed, 0);
      }
      return outcome;
    } catch (error) {
      outcome.skipped = { phase, reason: why(error) };
      return outcome;
    } finally {
      const open = [...new Set([...stillOpen, ...openSentences(doubted, `${noteEnd.summary}\n${noteEnd.detail}`)])];
      if (open.length) {
        outcome.open = open;
        outcome.openFrom = openSources(open, noteEnd, readPageOf);
      }
      if (gone.length) outcome.gone = [...new Set(gone.map(asRead))];
      own.end();
    }
  }
}
