// The pictures of a run's chapters: an atlas chapter's arranged set, the fill of a written chapter's slots, its cover, and the claims
// that keep one picture and one work to one place in the book. One instance per drive owns that state; the run asks it for pictures.
import { formatPipelineLog } from "../../core/book-pipeline/log";
import { effectiveSettings, imageCountRange } from "../../core/book-pipeline/settings";
import {
  type CoverRecordValue,
  commonsFilePage,
  coverDeclaredTarget,
  coverLinkOf,
  coverOwnership,
  coverSourceKey,
  placeCover,
  readCoverRecord,
  removeCoverCredit
} from "../../core/book-pipeline/cover-block";
import { workKey } from "../../core/book-pipeline/image-quality";
import type { FoundImages } from "../../core/steps/book-pipeline/find-images";
import {
  type FillResult,
  type ImageSlot,
  type ProbedCandidate,
  type SlotDiagram,
  type SlotFigure,
  type SlotOutcome,
  captionLatinIssue,
  choosePictures,
  composeSlotsRecord,
  fillSlotMarkers,
  latestSlotsRecord,
  residualMarkerLines,
  scanSlotMarkers,
  stripImageLines,
  verifyFill
} from "../../core/book-pipeline/image-slots";
import type { BookPipelinePorts, BookRunConfig, PipelineCard } from "./book-pipeline-run";
import {
  parseBookPlanDecisions,
  parseCardCover,
  parseCardPoints,
  parseImageSlots,
  replaceImageSlots
} from "../../core/book-pipeline/plan-text";
import { pictureLabel } from "../../core/steps/book-pipeline/arrange-pictures";
import {
  type PictureJob,
  type PictureSearch,
  PictureSearcher,
  bookStepBase,
  imageSearchText,
  offText
} from "./book-picture-search";
import {
  type CommonsRunBudget,
  commonsQueue,
  commonsRendering,
  needsRendering
} from "../../core/book-pipeline/commons-search";
import { type AdmissionContext, isBudgetExhausted } from "../../core/admission";
import { programStamp } from "../../core/book-pipeline/body-integrity";
import { askWords, wordHits } from "../../core/book-pipeline/file-fit";
import { COVER_INDEX, captionIsFileName, coverAsSlot, coverFolderName } from "../../core/book-pipeline/cover";
import { type ExitCheck, bodyImageUrls } from "../../core/book-pipeline/body-safety";
import { imageKey } from "../../core/book-pipeline/image-dedupe";
import { PictureClaims } from "../../core/book-pipeline/picture-claims";
import { addPictureSources, replaceResearchRecord } from "../../core/book-pipeline/note-sections";
import { type FigureVerdict } from "../../core/steps/book-pipeline/check-figures";
import { splitDraft } from "../../core/steps/book-pipeline/compose-figures";
import { stripFigureFences } from "../../core/book-pipeline/figure-spec";
import { chapterBody } from "../../core/book-pipeline/note-sections";
import { unescapeMarkdownText } from "../../core/book-pipeline/text";
import { bookKindProfile } from "../../core/book-pipeline/book-kind";
import { untilAborted } from "../../core/abort";

/** The run the pictures belong to, as it is now (read at each use: the run replaces its admission and settings when it opens). */
export interface PictureRun {
  readonly mapPath: string;
  readonly controller: AbortController;
  readonly admission: AdmissionContext;
  readonly config: BookRunConfig;
  readonly rootId: string;
  readonly cards: ReadonlyMap<string, { path: string }>;
}
/** The step a picture request is made in (for its log lines). */
export interface PictureStep {
  runId: string;
  attempt: number;
}
export type PictureFailure = { kind: "failed"; reason: string } | { kind: "budget" };

/**
 * An atlas chapter's pictures before it is written: the slots as arranged (numbered 1..n, `explains` = what is visible), the candidate of
 * each (its caption already the visible line), and the address and work keys the chapter claimed for them.
 */
export interface AtlasReservation {
  slots: ImageSlot[];
  perSlot: Map<number, ProbedCandidate[]>;
  /** `${slot}|${url}` of the pictures the sheet looked at: they fit their line, so none is recorded as off its text. */
  lookedFit: Set<string>;
  keys: string[];
  works: string[];
  /** The Prompt's image plan this was made from: a reservation is reused only while the card still has this plan. */
  source: ImageSlot[];
  /** Original slot indexes Commons' request limit kept from being searched. */
  cut: number[];
  /** Fewer pictures were found than an atlas needs: the chapter is written as an illustrated chapter with the pictures that were found. */
  plain: boolean;
}
/** A written atlas chapter that was not arranged (too few pictures found): its slot record exists but its Prompt still has the planner's lines, not the arranged "in the given order" ones. */
export const shortAtlasCard = (card: Pick<PipelineCard, "prompt" | "detail">): boolean => {
  const slots = parseImageSlots(card.prompt);
  return (
    !!slots?.length &&
    !!latestSlotsRecord(card.detail) &&
    !slots.every(slot => slot.anchor === "依序" || slot.anchor === "in the given order")
  );
};
/** The same image plan (slot by slot, every field). */
const sameSlots = (a: readonly ImageSlot[] | undefined, b: readonly ImageSlot[] | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** What one fill writes for the card's cover: its record, `topic-cover`'s link and its Sources entry; `held` is set when the owner took the cover over meanwhile. */
interface CoverWrite {
  record: CoverRecordValue;
  link?: string;
  source?: { href: string; entry: string };
  held?: boolean;
}

export class ChapterPictures {
  /** What the book's chapters hold (see {@link PictureClaims}). */
  readonly claims = new PictureClaims<AtlasReservation>();
  /** Atlas chapters whose pictures were too few to be arranged: they are made and checked as illustrated chapters. */
  private readonly short = new Set<string>();
  private readonly commonsBudget: CommonsRunBudget = { waited: 0, spent: false };
  private readonly probeGate: PictureJob["probeGate"] = { active: 0, waiters: [] };
  /** The one gate of the contact sheet's downloads: one picture at a time in the whole run (each waiter chains on the one before). */
  private fetchChain: Promise<void> = Promise.resolve();
  private readonly searcher: PictureSearcher;

  constructor(
    private readonly ports: BookPipelinePorts,
    private readonly run: PictureRun,
    private readonly exitCheck: ExitCheck,
    /** The card's current path when it is still on the map, else undefined. */
    private readonly stillOnMap: (nodeId: string) => Promise<string | undefined>
  ) {
    this.searcher = new PictureSearcher(ports, exitCheck);
  }

  isShort(nodeId: string): boolean {
    return this.short.has(nodeId);
  }
  markShort(nodeId: string): void {
    this.short.add(nodeId);
  }

  /**
   * The pictures of an atlas chapter about to be written: the reservation a retry in the same run left, else searched, claimed and
   * arranged now. A reservation is reused only while it is still this card's: the same plan, and every claim still its own.
   */
  async reserveAtlas(
    step: PictureStep,
    nodeId: string,
    card: PipelineCard,
    slots: ImageSlot[]
  ): Promise<{ atlas: AtlasReservation } | { outcome: PictureFailure }> {
    let atlas = this.claims.reservation(nodeId);
    if (atlas && !(sameSlots(atlas.source, slots) && this.claims.holds(nodeId))) {
      this.claims.releaseReservation(nodeId);
      atlas = undefined;
    }
    if (!atlas) {
      const made = await this.arrangeAtlas(step, nodeId, card, slots);
      if ("outcome" in made) return made;
      atlas = made.atlas;
    }
    if (atlas.plain) this.short.add(nodeId);
    else this.short.delete(nodeId);
    return { atlas };
  }

  /** The finder calls started while their chapter is being written, by card id; the fill takes them. A budget or Stop error is kept for it. */
  private readonly early = new Map<
    string,
    { slots: ImageSlot[]; search: Promise<{ found?: FoundImages; error?: unknown }> }
  >();

  /**
   * Starts the chapter's finder call beside the author: every planned slot and the cover (which slots end up with a marker is not known
   * yet; the fill uses only those). One call per chapter write: a repeated write of the same plan reuses it.
   */
  startSearch(nodeId: string, path: string, slots: ImageSlot[]): void {
    const held = this.early.get(nodeId);
    if (held && sameSlots(held.slots, slots)) return;
    const search = (async (): Promise<{ found?: FoundImages; error?: unknown }> => {
      try {
        const first = await this.ports.readCard(path);
        const coverPlan = parseCardCover(first.prompt);
        const asked =
          coverPlan && coverOwnership(first.raw) !== "owner" ? [...slots, coverAsSlot(coverPlan)] : [...slots];
        if (!asked.length) return {};
        const exclude = [...new Set([...this.claims.images, ...(await this.otherPictureKeys(path))])];
        return { found: await this.searcher.find(this.job(), first, asked, exclude) };
      } catch (error) {
        return { error };
      }
    })();
    this.early.set(nodeId, { slots: [...slots], search });
  }

  /**
   * The picture slots of one written card. No picture plan in the Prompt (`slots` undefined, #12): no search, no record, only a stray
   * marker line is deleted. With a plan: scan the markers, one search call for the slots that have a marker (an optional gain: a
   * failed or empty search leaves those slots `not_found`), probe the candidates (at most {@link PROBE_PER_CHAPTER} a chapter, at most
   * {@link PROBE_PARALLEL} in flight in the run), re-read the card, choose and claim the pictures in one synchronous turn, swap the
   * markers, verify, and write the text and the `book-slots:v1` record in one guarded write. Returns an outcome only when the step
   * ends (budget, a refused or discarded write); undefined means the markers are settled and the card may advance to written.
   */
  async fill(
    step: PictureStep,
    nodeId: string,
    path: string,
    slots: ImageSlot[],
    authorize: () => boolean,
    /** A figure book's drawn figures and charts must be readable on a phone, whichever way a slot is drawn. */
    figuresKind: boolean,
    reserved?: AtlasReservation,
    /**
     * A figure book's figures, already drawn and checked: these slots are not searched. A map at all (even an empty one) means the compose ran for
     * this chapter: the other slots are searched and drawn as usual, but a chart drawn for one is written only after the proof model's check.
     */
    composed?: ReadonlyMap<number, SlotDiagram>
  ): Promise<PictureFailure | undefined> {
    const drive = this.run;
    const language = drive.config.language;
    const { runId, attempt } = step;
    const first = await this.ports.readCard(path);
    const marked = slots.length ? scanSlotMarkers(first.detail, slots).found : new Map<number, number>();
    // The cover ask (plan 2026-11-21-book-cover-image): only a card whose Prompt has the cover line (an older book has none), and only
    // while the cover is not the owner's (a replaced, switched-off or edited cover is never searched for again).
    const coverPlan = parseCardCover(first.prompt);
    const coverHeld = !!coverPlan && coverOwnership(first.raw) === "owner";
    const coverSlot = coverPlan && !coverHeld ? coverAsSlot(coverPlan) : undefined;
    if (coverHeld)
      this.ports.log(
        formatPipelineLog({
          event: "cover_owner_kept",
          runId,
          card: nodeId,
          step: "write",
          attempt,
          result: "ok",
          ms: 0
        })
      );
    // What the other chapters already show (not this card's own old pictures: a rerun may pick again).
    const others = slots.length || coverSlot ? await this.otherPictureKeys(path) : new Set<string>();
    const exclude = [...new Set([...this.claims.images, ...others])];
    // The pictures an atlas chapter reserved are this chapter's own, though claimed.
    const own = new Set([...(reserved?.keys ?? []), ...(reserved?.works ?? [])]);
    // A work key another chapter of this run claimed is taken; this chapter's own (a rerun) is not.
    const taken = (key: string): boolean => !own.has(key) && this.claims.taken(key, nodeId, others);
    let unfitPlaced = 0;
    const held = this.early.get(nodeId);
    this.early.delete(nodeId);
    const early =
      held && !reserved
        ? held.search.then(result => {
            if (result.error !== undefined) throw result.error;
            return result.found;
          })
        : undefined;
    let found: PictureSearch;
    try {
      // An atlas chapter's pictures are already found: only its cover is searched now.
      found = await this.searcher.searchPictures(
        this.job(),
        first,
        reserved ? [] : composed ? slots.filter(slot => !composed.has(slot.index)) : slots,
        marked,
        coverSlot,
        exclude,
        taken,
        { phone: figuresKind, ...(early ? { early } : {}) }
      );
      if (composed) for (const [index, diagram] of composed) found.drawnDiagrams.set(index, diagram);
      if (reserved) {
        // The cover never takes one of the chapter's own reserved pictures.
        // A plain atlas chapter keeps its whole plan: the slots Commons' limit kept from being searched are among them.
        if (reserved.plain) for (const index of reserved.cut) found.commonsCut.add(index);
        const cover = found.perSlot.get(COVER_INDEX);
        if (cover)
          found.perSlot.set(
            COVER_INDEX,
            cover.filter(item => {
              if (!item.href) return true;
              const work = workKey(item.href, item.candidate.author);
              return !own.has(imageKey(item.href)) && !(work && own.has(work));
            })
          );
        for (const [index, list] of reserved.perSlot) found.perSlot.set(index, list);
        for (const key of reserved.lookedFit) found.lookedFit.add(key);
      }
    } catch (error) {
      if (isBudgetExhausted(error)) return { kind: "budget" };
      throw error;
    }
    const {
      perSlot,
      hints,
      drawnDiagrams,
      commonsCut,
      commonsAsked,
      commonsLimited,
      commonsNoHint,
      commonsRejected,
      rounds,
      finderUnfit,
      finderUnchecked,
      finderLookups,
      looks,
      looksUnfit,
      looksDropped,
      looksUnchecked,
      diagramStats
    } = found;
    // Re-read the latest text: the search and the probes took time, and the owner may have edited the card.
    let latest = await this.ports.readCard(path);
    // The card may have left the map while the search and the probes ran: nothing is claimed or written for it.
    if (!(await this.stillOnMap(nodeId))) return { kind: "failed", reason: "card_removed" };
    // Addresses or works refused because this book already shows them (counted for the log).
    const refusedTaken = new Set<string>();
    // The cover is slot 0 and decided first, so it takes its picture before any body slot can; its key is claimed with the rest.
    const outcomes = choosePictures(
      coverSlot ? [coverSlot, ...slots] : slots,
      perSlot,
      key => {
        const used = taken(key);
        if (used) refusedTaken.add(key);
        return used;
      },
      language
    );
    // A slot still without a picture gets the diagram path once (skipped when the search already made its one diagram call: a fill
    // never asks twice, so the estimate holds); a slot
    // that gets nothing either way is dropped with its marker by the fill (no empty frame). Neither outcome is an issue.
    try {
      const lacking = diagramStats.asked
        ? []
        : slots.filter(slot => {
            const outcome = outcomes.get(slot.index);
            return (
              marked.has(slot.index) &&
              !commonsCut.has(slot.index) &&
              !drawnDiagrams.has(slot.index) &&
              !!outcome &&
              "reasonCode" in outcome &&
              outcome.reasonCode === "not_found"
            );
          });
      for (const [index, diagram] of await this.searcher.drawFallbackDiagrams(this.job(), first, lacking, figuresKind))
        drawnDiagrams.set(index, diagram);
    } catch (error) {
      if (isBudgetExhausted(error)) return { kind: "budget" };
      throw error;
    }
    // In a composed chapter every figure is checked by the proof model: a chart drawn here must pass the same check or it is not written
    // (a figure the check refused must not come back through the drawing).
    if (composed) {
      try {
        await this.keepSupportedDiagrams(first, drawnDiagrams, composed);
      } catch (error) {
        if (isBudgetExhausted(error)) return { kind: "budget" };
        throw error;
      }
    }
    // A slot still not found whose chart passed the checks is filled by the chart (the guarded write refuses a card edited meanwhile).
    for (const [index, diagram] of drawnDiagrams) {
      const outcome = outcomes.get(index);
      if (outcome && "reasonCode" in outcome && outcome.reasonCode === "not_found") outcomes.set(index, { diagram });
    }
    // A slot Commons' request limit kept from being searched says so (the shortfall reason then names the limit), not "not found".
    for (const index of commonsCut) {
      const outcome = outcomes.get(index);
      if (outcome && "reasonCode" in outcome && outcome.reasonCode === "not_found")
        outcomes.set(index, { reasonCode: "rate_limited" });
    }
    // Claim in the same synchronous turn as the choice: chapters run side by side, so the exclude list alone cannot stop a repeat.
    const claimed = [...outcomes.values()].flatMap(outcome =>
      "figure" in outcome ? [imageKey(outcome.figure.href)] : []
    );
    const works = this.claims.claim(
      nodeId,
      claimed,
      [...outcomes.values()].flatMap(outcome =>
        "figure" in outcome && outcome.figure.work ? [outcome.figure.work] : []
      )
    );
    // A placed file whose title and description (the finder's caption for its own pictures) name none of the words its slot asks
    // for is recorded as off its text: the proof then reports it as a mismatch without asking a model.
    const off = new Set<number>();
    for (const slot of slots) {
      const outcome = outcomes.get(slot.index);
      if (!outcome || !("figure" in outcome)) continue;
      const why = offText(slot, outcome.figure, found);
      if (why) off.add(slot.index);
      if (why === "unfit") unfitPlaced++;
    }
    // A chapter's reserved pictures stay claimed through a failed fill (its retry places them); they go back only with the reservation.
    const release = (): void =>
      this.claims.release(
        claimed.filter(key => !own.has(key)),
        works.filter(key => !own.has(key))
      );
    // The cover: download and save its file, then re-read the card (the download took time) before the one write that carries it.
    const coverOutcome = coverSlot ? outcomes.get(COVER_INDEX) : undefined;
    const coverFigure = coverOutcome && "figure" in coverOutcome ? coverOutcome.figure : undefined;
    const coverKey = coverFigure ? imageKey(coverFigure.href) : undefined;
    // A cover claim that ends up on no card is given back so another card may use that picture.
    const releaseCover = (): void =>
      this.claims.release(
        coverKey ? [coverKey] : [],
        coverFigure?.work && works.includes(coverFigure.work) ? [coverFigure.work] : []
      );
    let coverWrite: CoverWrite | undefined;
    let coverResult: "placed" | "missing" | "download_failed" | "owner_kept" | undefined;
    if (coverSlot) {
      try {
        const placed = coverFigure
          ? (perSlot.get(COVER_INDEX) ?? []).find(item => item.href === coverFigure.href)?.candidate
          : undefined;
        const words = askWords({ explains: coverSlot.explains, terms: coverSlot.search, ...hints.get(COVER_INDEX) });
        const coverOff =
          !!placed && words.length > 0 && !wordHits(words, `${placed.title} ${placed.description ?? placed.caption}`);
        const prepared = await this.prepareCover(latest.title, coverFigure, coverOff);
        if (!(await this.stillOnMap(nodeId))) {
          release();
          return { kind: "failed", reason: "card_removed" };
        }
        latest = await this.ports.readCard(path);
        const ownership = coverOwnership(latest.raw);
        if (ownership === "owner") {
          coverResult = "owner_kept";
          releaseCover();
        } else if (prepared.kind === "placed") {
          coverResult = "placed";
          coverWrite = { record: prepared.record, link: prepared.link, source: prepared.source };
        } else {
          coverResult = prepared.kind === "failed" ? "download_failed" : "missing";
          releaseCover();
          // A cover the program placed earlier stays when this run finds none (a flaky search must not take a good cover away).
          if (ownership === "none") coverWrite = { record: { missing: 1 } };
        }
      } catch (error) {
        release();
        throw error;
      }
    }
    try {
      // An atlas chapter's Prompt gets the arranged plan in this same write, from the Prompt as it is now; a plan the owner changed meanwhile is never overwritten.
      let prompt: string | undefined;
      if (reserved) {
        const next = sameSlots(parseImageSlots(latest.prompt), reserved.source)
          ? replaceImageSlots(latest.prompt, reserved.slots)
          : undefined;
        if (next === undefined) {
          release();
          releaseCover();
          return { kind: "failed", reason: "discarded" };
        }
        if (next !== latest.prompt && !reserved.plain) prompt = next;
      }
      const bodyOutcomes = new Map([...outcomes].filter(([index]) => index !== COVER_INDEX));
      const result = await this.writeFilled(
        latest,
        slots,
        bodyOutcomes,
        language,
        authorize,
        off,
        coverWrite,
        prompt,
        // The slots Commons' request limit kept the atlas search from asking are not in the arranged plan: the record still says so (the notice is images:limited).
        reserved && !reserved.plain ? reserved.cut.map((_, at) => slots.length + at + 1) : undefined
      );
      if (typeof result === "string") {
        release();
        releaseCover();
        return { kind: "failed", reason: result };
      }
      // The reserved pictures the fill did not place (a marker the author left out) go back to the book.
      if (reserved) {
        const placedKeys = new Set(result.placed.map(item => imageKey(item.href)));
        this.claims.returnImages(
          nodeId,
          reserved.keys.filter(key => !placedKeys.has(key))
        );
        // The works of those pictures too, unless a placed picture is of the same work (only the claims this chapter still holds).
        const placedWorks = new Set<string>();
        for (const list of perSlot.values())
          for (const item of list) {
            const work = item.href ? workKey(item.href, item.candidate.author) : undefined;
            if (work && item.href && placedKeys.has(imageKey(item.href))) placedWorks.add(work);
          }
        this.claims.returnWorks(
          nodeId,
          reserved.works.filter(work => !placedWorks.has(work))
        );
      }
      // The owner took the cover over between the re-read and the write: nothing was written for it, so its claim is given back.
      if (coverWrite?.held) {
        coverResult = "owner_kept";
        releaseCover();
      }
      if (coverResult)
        this.ports.log(
          formatPipelineLog({
            event: `cover_${coverResult}`,
            runId,
            card: nodeId,
            step: "write",
            attempt,
            result: "ok",
            ms: 0
          })
        );
      this.ports.log(
        formatPipelineLog({
          event: "slots",
          runId,
          card: nodeId,
          step: "write",
          attempt,
          result: "ok",
          ms: 0,
          counts: {
            placed: result.placed.length,
            missing: result.missing.length,
            ...(commonsAsked ? { commons: commonsAsked } : {}),
            ...(commonsLimited ? { commons_limited: 1 } : {}),
            ...(commonsNoHint ? { commons_nohint: commonsNoHint } : {}),
            ...(finderLookups ? { finder_lookup: finderLookups } : {}),
            ...(finderUnfit ? { finder_unfit: finderUnfit } : {}),
            ...(unfitPlaced ? { finder_unfit_placed: unfitPlaced } : {}),
            ...(finderUnchecked ? { finder_unchecked: finderUnchecked } : {}),
            ...(looks ? { look: looks } : {}),
            ...(looksUnfit ? { look_unfit: looksUnfit } : {}),
            ...(looksDropped ? { look_dropped: looksDropped } : {}),
            ...(looksUnchecked.size ? { look_unchecked: looksUnchecked.size } : {}),
            ...Object.fromEntries(
              rounds.flatMap((round, i) =>
                round
                  ? [
                      [`r${i + 1}_found`, round.found],
                      [`r${i + 1}_offTopic`, round.offTopic]
                    ]
                  : []
              )
            ),
            ...(refusedTaken.size ? { taken: refusedTaken.size } : {}),
            ...(diagramStats.asked
              ? {
                  diagram_asked: diagramStats.asked,
                  diagram_drawn: result.diagrams?.length ?? 0,
                  diagram_declined:
                    diagramStats.asked -
                    drawnDiagrams.size -
                    Object.values(diagramStats.rejected).reduce((a, b) => a + b, 0)
                }
              : {}),
            ...Object.fromEntries(Object.entries(diagramStats.rejected).map(([code, n]) => [`diagram_rej_${code}`, n])),
            ...Object.fromEntries(Object.entries(commonsRejected).map(([rule, n]) => [`commons_rej_${rule}`, n]))
          },
          hosts: { name: "reason", list: [...new Set(result.missing.map(item => item.reasonCode))] }
        })
      );
      return undefined;
    } catch (error) {
      release();
      throw error;
    }
  }

  /**
   * The proof model's check of the charts drawn for a composed chapter's leftover positions (the compose step's own blocks were checked
   * there): each against the draft section its marker stands in. Only a single "supported" verdict keeps a chart; no check port or a
   * failed call keeps none. A budget or Stop error is thrown.
   */
  private async keepSupportedDiagrams(
    first: PipelineCard,
    drawn: Map<number, SlotDiagram>,
    composed: ReadonlyMap<number, SlotDiagram>
  ): Promise<void> {
    const open = [...drawn].filter(([index]) => !composed.has(index));
    if (!open.length) return;
    const drive = this.job();
    const signal = drive.controller.signal;
    const body = chapterBody(first.detail);
    const sections = splitDraft(body);
    const blocks = open.map(([index, diagram], at) => {
      const section = sections.find(item => new RegExp(`〔圖位\\s*${index}(?!\\d)`).test(item.raw));
      return {
        id: at + 1,
        draft: stripFigureFences(stripImageLines(section?.raw ?? body)).replace(/〔圖位[^〕]*〕/g, ""),
        title: diagram.title,
        body: diagram.mermaid,
        ...(diagram.fence ? { fence: diagram.fence } : {}),
        text: ""
      };
    });
    let verdicts: FigureVerdict[] = [];
    try {
      if (this.ports.checkFigures)
        verdicts = await untilAborted(
          signal,
          this.ports.checkFigures(
            { ...bookStepBase(drive, drive.config.proofModel), chapter: first.title, mustKeep: [], blocks },
            { signal, admission: drive.admission }
          )
        );
    } catch (error) {
      if (isBudgetExhausted(error) || signal.aborted) throw error;
    }
    open.forEach(([index], at) => {
      const named = verdicts.filter(verdict => verdict.id === at + 1);
      if (named.length !== 1 || !named[0].supported) drawn.delete(index);
    });
  }

  /** An old Prompt has no picture plan: nothing is searched or recorded; a marker line the author left anyway is deleted (the card's own pictures stay). */
  async settleStrayMarkers(path: string, authorize: () => boolean): Promise<PictureFailure | undefined> {
    const latest = await this.ports.readCard(path);
    if (!residualMarkerLines(latest.detail).length) return undefined;
    const result = await this.writeFilled(latest, [], new Map(), "", authorize);
    return typeof result === "string" ? { kind: "failed", reason: result } : undefined;
  }

  private job(): PictureJob {
    const { mapPath, controller, admission, config } = this.run;
    return { mapPath, controller, admission, config, commonsBudget: this.commonsBudget, probeGate: this.probeGate };
  }

  /** Runs one download behind the drive's gate (see {@link ChapterPictures.fetchChain}); the gate is passed on when the work ends or a stop ends the wait. */
  private async fetchGated<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const before = this.fetchChain;
    let pass!: () => void;
    this.fetchChain = new Promise<void>(resolve => (pass = resolve));
    let held = false;
    try {
      await untilAborted(signal, before);
      held = true;
      return await work();
    } finally {
      if (held) pass();
      else void before.then(pass);
    }
  }

  /** What the other chapters already show (address keys of their pictures and covers); not this card's own (a rerun may pick again). A card deleted meanwhile is skipped. */
  private async otherPictureKeys(path: string): Promise<Set<string>> {
    const others = new Set<string>();
    for (const info of this.run.cards.values())
      if (info.path !== path) {
        const other = await this.ports.readCard(info.path).catch(() => undefined);
        if (other) {
          for (const url of bodyImageUrls(other.detail)) others.add(imageKey(url));
          const cover = coverSourceKey(other.raw);
          if (cover) others.add(cover);
        }
      }
    return others;
  }

  /**
   * An atlas chapter, before the author: search the planned slots (no drawing), choose and claim the pictures in one synchronous turn, look at
   * them together on one numbered contact sheet and keep the ones the model puts in order. Every failure keeps the chapter going in the plan's
   * order: a sheet or call that fails, fewer than the fewest usable kept (while that many were found) and a download that fails each fall back
   * to the plan order with the file's own description; fewer than the fewest found writes the chapter with what was found when every search call answered (never pads); when one failed it is the step's failure (`images_search_failed`, nothing claimed).
   * The result is reserved on the drive (a retry in the same run reuses it); the Prompt is rewritten only in the fill's own write.
   */
  private async arrangeAtlas(
    step: PictureStep,
    nodeId: string,
    card: PipelineCard,
    slots: ImageSlot[]
  ): Promise<{ atlas: AtlasReservation } | { outcome: PictureFailure }> {
    const drive = this.run;
    const signal = drive.controller.signal;
    const language = drive.config.language;
    const { runId, attempt } = step;
    const profile = bookKindProfile("atlas");
    const range = profile.pictures as { keepMin: number; keepMax: number };
    const rootInfo = drive.cards.get(drive.rootId);
    const root = rootInfo ? await this.ports.readCard(rootInfo.path) : undefined;
    const owner = root
      ? imageCountRange(effectiveSettings(root.settings, parseBookPlanDecisions(root.raw)))
      : undefined;
    const keepMin = owner?.min ?? range.keepMin;
    const keepMax = owner?.max ?? range.keepMax;
    // A plan of one or two pictures is still an atlas: the fewest usable is the planned count when that is smaller.
    const fewest = Math.min(profile.fewestUsable, slots.length);
    const log = (result: string, counts: Record<string, number>): void =>
      this.ports.log(
        formatPipelineLog({
          event: "atlas_arranged",
          runId,
          card: nodeId,
          step: "write",
          attempt,
          result,
          ms: 0,
          counts
        })
      );
    const others = await this.otherPictureKeys(card.path);
    const exclude = [...new Set([...this.claims.images, ...others])];
    const taken = (key: string): boolean => this.claims.taken(key, nodeId, others);
    let found: PictureSearch;
    try {
      found = await this.searcher.searchPictures(
        this.job(),
        card,
        slots,
        new Map(slots.map(slot => [slot.index, 0])),
        undefined,
        exclude,
        taken,
        { draw: false }
      );
    } catch (error) {
      if (isBudgetExhausted(error)) return { outcome: { kind: "budget" } };
      throw error;
    }
    if (!(await this.stillOnMap(nodeId))) return { outcome: { kind: "failed", reason: "card_removed" } };
    // Choose and claim in the same synchronous turn: chapters run side by side, so the exclude list alone cannot stop a repeat.
    const outcomes = choosePictures(slots, found.perSlot, taken, language);
    const picks: { slot: ImageSlot; item: ProbedCandidate; work?: string }[] = [];
    for (const slot of slots) {
      const outcome = outcomes.get(slot.index);
      if (!outcome || !("figure" in outcome)) continue;
      const item = (found.perSlot.get(slot.index) ?? []).find(one => one.href === outcome.figure.href);
      if (item) picks.push({ slot, item, ...(outcome.figure.work ? { work: outcome.figure.work } : {}) });
    }
    // Too few found and a finder call failed (a timeout, an error): the search is tried again with the step's own retry, and its third
    // failure is the card's needs-review notice. Nothing is claimed yet, so a failure leaves no picture or work behind. When every call
    // answered (little exists) the chapter becomes an illustrated one below.
    if (picks.length < fewest && found.finderAsked > found.finderAnswered)
      return { outcome: { kind: "failed", reason: "images_search_failed" } };
    const keyOf = (pick: { item: ProbedCandidate }): string => imageKey(pick.item.href as string);
    const held: AtlasReservation = {
      slots: [],
      perSlot: new Map(),
      lookedFit: new Set(),
      keys: picks.map(keyOf),
      works: picks.flatMap(pick => (pick.work && !this.claims.works.has(pick.work) ? [pick.work] : [])),
      source: slots,
      cut: [...found.commonsCut],
      plain: false
    };
    this.claims.reserve(nodeId, held);
    type Kept = { slot: ImageSlot; item: ProbedCandidate; work?: string; shows?: string };
    let kept: Kept[] = picks;
    let looked = false;
    // The plan's order with the file's own description, unless too few were found to look at.
    let describe = false;
    let why = picks.length < fewest ? "few_found" : "";
    if (!why) {
      describe = true;
      const urls: (string | undefined)[] = [];
      // One download at a time, all chapters together (the host is shared); a stop leaves the gate to the next in line only when its holder is done.
      for (const pick of picks) {
        // A Wikimedia original the transport refuses (an SVG) or fails on (over the size cap) is looked at through its scaled rendering.
        const href = pick.item.href as string;
        const rendering = commonsRendering(href);
        const tries = rendering ? (needsRendering(href) ? [rendering] : [href, rendering]) : [href];
        let got: string | undefined;
        for (const url of tries) {
          got = await this.fetchGated(signal, () =>
            untilAborted(
              signal,
              this.ports.fetchPicture?.(url, drive.config.imageModel, signal) ?? Promise.resolve(undefined)
            ).catch((error: unknown) => {
              if (signal.aborted) throw error;
              return undefined;
            })
          );
          if (got) break;
        }
        urls.push(got);
      }
      const shown = picks.flatMap((pick, at) => (urls[at] ? [{ pick, url: urls[at] }] : []));
      if (shown.length < fewest || !this.ports.contactSheet || !this.ports.arrangePictures) {
        why = "no_sheet";
      } else {
        try {
          const sheet = await untilAborted(
            signal,
            this.ports.contactSheet(
              shown.map(one => one.url),
              signal
            )
          );
          const arranged = await untilAborted(
            signal,
            this.ports.arrangePictures(
              {
                ...bookStepBase(drive, drive.config.imageModel),
                chapter: imageSearchText(card),
                points: parseCardPoints(card.prompt) ?? [],
                count: shown.length,
                titles: shown.map(one => pictureLabel(one.pick.item.candidate.title, one.pick.item.candidate.imageUrl)),
                keepMin,
                keepMax,
                imageDataUrl: sheet
              },
              { signal, admission: drive.admission }
            )
          );
          const list: Kept[] = arranged.pictures.map(one => ({ ...shown[one.n - 1].pick, shows: one.shows }));
          if (!arranged.pictures.length) {
            // Every picture was looked at and none fits: none is used, and the chapter is written as an illustrated one.
            why = "none_fit";
            kept = [];
          } else if (list.length < fewest) why = "kept_few";
          else {
            kept = list;
            looked = true;
            describe = false;
          }
        } catch (error) {
          if (isBudgetExhausted(error)) return { outcome: { kind: "budget" } };
          if (signal.aborted) throw error;
          why = "sheet_failed";
        }
      }
    }
    // The fallback keeps the plan's order, and no more pictures than the chapter may have.
    if (describe) kept = kept.slice(0, keepMax);
    // The pictures not kept go back to the book.
    const keptKeys = new Set(kept.map(keyOf));
    const keptWorks = new Set(kept.flatMap(pick => (pick.work ? [pick.work] : [])));
    this.claims.narrow(held, keptKeys, keptWorks);
    // One plain line, no marker brackets or markup that could read as a link or fence (it is escaped again when written into a note).
    const plain = (value: string): string =>
      value
        .replace(/[〔〕<>[\]`|]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
    const inOrder = /^zh/i.test(language) ? "依序" : "in the given order";
    // Too few to arrange: the chapter is written and checked as an illustrated chapter (the pictures found, in the plan's order).
    held.plain = why === "few_found" || why === "none_fit";
    // Too few pictures: the owner's whole image plan stays (every slot, its own number and line); a slot without a picture shows the same notice as in an illustrated book.
    if (held.plain) {
      held.slots = [...slots];
      for (const pick of kept) held.perSlot.set(pick.slot.index, [pick.item]);
      kept = [];
    }
    kept.forEach((pick, at) => {
      const index = at + 1;
      const own = pick.shows ?? (describe ? plain(pick.item.candidate.caption || pick.item.candidate.title) : "");
      const explains = own || pick.slot.explains;
      held.slots.push({ ...pick.slot, index, explains, anchor: inOrder });
      held.perSlot.set(index, [
        pick.shows ? { ...pick.item, candidate: { ...pick.item.candidate, caption: pick.shows } } : pick.item
      ]);
      if (looked) held.lookedFit.add(`${index}|${pick.item.candidate.imageUrl}`);
    });
    log(why || "ok", { found: picks.length, kept: why === "few_found" ? picks.length : kept.length });
    return { atlas: held };
  }

  /**
   * Downloads the chosen cover (one at a time through the Commons queue, so Wikimedia sees one request a second at most), saves its file in
   * the book's cover folder and builds its record and credit. `missing`: nothing was chosen; `failed`: the picture could not be downloaded or saved;
   * a stop or timeout of the run throws like any other step. Nothing is written to the note here.
   */
  private async prepareCover(
    title: string,
    figure: SlotFigure | undefined,
    off: boolean
  ): Promise<
    | { kind: "placed"; record: CoverRecordValue; link: string; source: { href: string; entry: string } }
    | { kind: "missing" }
    | { kind: "failed" }
  > {
    if (!figure) return { kind: "missing" };
    const drive = this.run;
    const signal = drive.controller.signal;
    const ports = this.ports;
    if (!ports.fetchCoverImage || !ports.saveCover) return { kind: "failed" };
    const queue = this.ports.commonsQueue ?? commonsQueue;
    const download = await untilAborted(
      signal,
      queue.turn(
        () => signal.aborted,
        async () => ports.fetchCoverImage?.(figure.href, signal)
      )
    ).catch((error: unknown) => {
      if (signal.aborted) throw error;
      return undefined;
    });
    if (signal.aborted || (download && !download.ok && download.reason === "aborted")) throw new Error("aborted");
    if (!download?.ok) return { kind: "failed" };
    const root = drive.cards.get(drive.rootId);
    const book = root && root.path.includes("/") ? root.path.slice(0, root.path.lastIndexOf("/")) : "";
    const folder = [book, coverFolderName(drive.config.language)].filter(Boolean).join("/");
    const saved = await untilAborted(
      signal,
      ports.saveCover?.(folder, title, figure.href, download, signal) ?? Promise.resolve(undefined)
    ).catch((error: unknown) => {
      if (signal.aborted) throw error;
      return undefined;
    });
    if (signal.aborted || (saved && !saved.ok && saved.reason === "aborted")) throw new Error("aborted");
    if (!saved?.ok) return { kind: "failed" };
    // The caption is the finder's own plain sentence: one that only names the file, or is in another script than the book, is left out.
    let caption = unescapeMarkdownText(figure.caption);
    const wrongScript = /^zh/i.test(drive.config.language) && !/[\u3400-\u9fff]/.test(caption);
    if (
      wrongScript ||
      captionIsFileName(caption, figure.href) ||
      captionLatinIssue(`![](x)\n${caption}`, drive.config.language)
    )
      caption = "";
    // Only a Commons file page can be the cover's credit; a picture without one is treated as not found.
    const href = commonsFilePage(figure.source?.href ?? "");
    const entry = figure.source?.coverEntry;
    const file = coverLinkOf(saved.path);
    if (!href || !entry || !file) return { kind: "missing" };
    return {
      kind: "placed",
      record: {
        file,
        key: imageKey(figure.href),
        ...(caption ? { caption: caption.slice(0, 200) } : {}),
        source: href,
        ...(off ? { off: 1 } : {})
      },
      link: file,
      source: { href, entry }
    };
  }

  /**
   * Swaps the markers of `latest` for the chosen pictures and writes text plus record in one guarded write (the write is refused when
   * the card changed since `latest`, or a marker is left outside fences and quotes). Returns the fill result, or a failure reason
   * (nothing was written): the three checks, the exit check, or a discarded write.
   */
  private async writeFilled(
    latest: PipelineCard,
    slots: readonly ImageSlot[],
    outcomes: ReadonlyMap<number, SlotOutcome>,
    language: string,
    authorize: () => boolean,
    off?: ReadonlySet<number>,
    cover?: CoverWrite,
    /** An atlas chapter's arranged image plan, written with the fill. */
    prompt?: string,
    /** Slot numbers (beyond the plan) recorded as missing for the request limit. */
    limitedExtra?: readonly number[]
  ): Promise<FillResult | string> {
    const result = fillSlotMarkers(latest.detail, slots, outcomes, language);
    const bad = verifyFill(latest.detail, result, slots);
    if (bad) return `slots_${bad}`;
    // The exit check: nothing but the placed addresses may be an image in what this write adds.
    if (this.exitCheck(result.added.join("\n"), new Set(result.placed.map(item => item.href)))) return "slots_unsafe";
    // A new cover replaces the credit line of the one it replaces (the card's cover has one credit).
    const oldSource = cover?.source ? readCoverRecord(latest.raw)?.source : undefined;
    const withSources = addPictureSources(
      oldSource && oldSource !== cover?.source?.href
        ? removeCoverCredit(result.text, oldSource, language)
        : result.text,
      cover?.source ? [...result.sources, cover.source] : result.sources,
      language
    );
    const recorded = limitedExtra?.length
      ? {
          ...result,
          missing: [...result.missing, ...limitedExtra.map(index => ({ index, reasonCode: "rate_limited" as const }))]
        }
      : result;
    const slotted =
      slots.length || limitedExtra?.length
        ? replaceResearchRecord(withSources, composeSlotsRecord(recorded, off))
        : withSources;
    // The slot fill is the program's own change of the text: its fingerprint follows only if the text it started from still had it.
    const detail = programStamp(latest.detail, slotted);
    if (detail === latest.detail && !cover && prompt === undefined) return result;
    const outside = residualMarkerLines(latest.raw).length - residualMarkerLines(latest.detail).length;
    const outcome = await this.ports.updateNoteGuarded(
      latest.path,
      { detail, ...(prompt !== undefined ? { prompt } : {}) },
      {
        expectedContent: latest.raw,
        authorize,
        finalize: content => {
          if (residualMarkerLines(content).length > Math.max(0, outside)) return null;
          // The cover record, its credit and `topic-cover` go in the same write; a cover the owner took over meanwhile is left alone.
          if (!cover) return content;
          if (coverOwnership(content) === "owner") {
            cover.held = true;
            return content;
          }
          const placed = placeCover(content, cover.record);
          // `topic-cover` that already links this file is left as it is, so the owner's frame, size and position settings are kept.
          return cover.link && coverDeclaredTarget(placed) !== cover.link && this.ports.setCoverLink
            ? this.ports.setCoverLink(placed, cover.link)
            : placed;
        }
      }
    );
    return outcome === "discarded" ? "discarded" : result;
  }
}
