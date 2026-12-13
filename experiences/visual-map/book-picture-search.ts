// The picture search of one chapter's slots: the finder, the fit test, the probes, the look, Wikimedia Commons, the last resort and the
// diagram calls. It claims and writes nothing and keeps nothing between calls: the gate, the budget and the signal come with the job.
import {
  type ImageSlot,
  MAX_IMAGE_SLOTS,
  type ProbedCandidate,
  type SlotDiagram,
  type SlotFigure,
  choosePictures,
  diagramCaption,
  diagramTitle,
  stripImageLines
} from "../../core/book-pipeline/image-slots";
import {
  type CommonsRejection,
  type CommonsRunBudget,
  type CommonsSlot,
  commonsFileNameOf,
  commonsInfoFor,
  lookupCommonsFiles,
  searchCommons,
  slotCanBeChecked,
  unfitSlot
} from "../../core/book-pipeline/commons-search";
import { parseFigure, stripFigureFences } from "../../core/book-pipeline/figure-spec";
import type { BookPipelinePorts, BookRunConfig, PipelineCard } from "./book-pipeline-run";
import { type DiagramDraft, checkDiagram, checkFigureDraft } from "../../core/steps/book-pipeline/draw-diagrams";
import { type FoundImage, type FoundImages, isDiagramKind } from "../../core/steps/book-pipeline/find-images";
import { COVER_INDEX, coverCandidates } from "../../core/book-pipeline/cover";
import { chapterBody } from "../../core/book-pipeline/note-sections";
import { type AdmissionContext, isBudgetExhausted } from "../../core/admission";
import { askWords, wordHits } from "../../core/book-pipeline/file-fit";
import type { ImageFit } from "../../core/steps/book-pipeline/image-fit-check";
import { type ExitCheck, safeHref } from "../../core/book-pipeline/body-safety";
import type { BookStepBase } from "../../core/steps/book-pipeline/base";
import { imageKey } from "../../core/book-pipeline/image-dedupe";
import { checkFigurePhoneLimits, checkMermaidPhoneLimits } from "../../core/book-pipeline/figure-limits";
import { probeAddresses } from "../../core/image-candidates";
import { LOOKS_PER_CHAPTER } from "../../core/book-pipeline/estimate";
import { untilAborted } from "../../core/abort";

/** Picture probes of one chapter (at most 36 distinct addresses: {@link MAX_IMAGE_SLOTS} slots of 3 candidates) and probes in flight in the whole run. */
export const PROBE_PER_CHAPTER = MAX_IMAGE_SLOTS * 3;
export const PROBE_PARALLEL = 4;
const SEARCH_TEXT_MAX = 400;
/** The part of a drive (or of a refind) one picture search runs with. */
export interface PictureJob {
  mapPath: string;
  controller: AbortController;
  admission: AdmissionContext;
  config: BookRunConfig;
  /** The 429 waits the job spent on Wikimedia Commons, all chapters together (see COMMONS_RUN_BACKOFF_MS). */
  commonsBudget: CommonsRunBudget;
  /** The job-wide gate of picture probes in flight (see {@link PROBE_PARALLEL}). */
  probeGate: { active: number; waiters: Array<() => void> };
}
/** What every AI step of a run is told. */
export const bookStepBase = (run: Pick<PictureJob, "config" | "mapPath">, model: string): BookStepBase => ({
  language: run.config.language,
  model,
  reasoning: run.config.reasoning,
  usageMapPath: run.mapPath
});
const singleLineText = (value: string, max: number): string =>
  Array.from(value.replace(/\s+/g, " ").trim()).slice(0, max).join("");
/** The chapter's search text: its title, summary and (at most five) `《work》` names from the text, one line with no address in it. */
export function imageSearchText(card: PipelineCard): string {
  const works = [...new Set([...chapterBody(card.detail).matchAll(/《([^《》\n]{1,40})》/g)].map(m => m[1]))].slice(
    0,
    5
  );
  return singleLineText(
    [card.title, card.summary, ...works.map(work => `《${work}》`)]
      .filter(Boolean)
      .join(" / ")
      .replace(/\S*:\/\/\S*/g, " "),
    SEARCH_TEXT_MAX
  );
}
/** A candidate on Wikimedia Commons (its file or its page): it keeps the file-page fit test and is never sent to be looked at. */
function isCommonsCandidate(candidate: { imageUrl: string; sourceUrl: string }): boolean {
  return [candidate.imageUrl, candidate.sourceUrl].some(raw => {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      return host === "upload.wikimedia.org" || host === "commons.wikimedia.org";
    } catch {
      return false;
    }
  });
}
/** What the picture search of one chapter found, and its counts for the log. */
export interface PictureSearch {
  perSlot: Map<number, ProbedCandidate[]>;
  hints: Map<number, { subject?: string; search?: string }>;
  /** `${slot}|${url}` of the finder's unfit pictures offered as the last resort. */
  unfitKeys: Set<string>;
  /** `${slot}|${url}` of the pictures the look step said fit. */
  lookedFit: Set<string>;
  drawnDiagrams: Map<number, SlotDiagram>;
  commonsCut: Set<number>;
  commonsAsked: number;
  /**
   * Search calls asked (the finder's and Commons' requests) and how many of them answered: none of several answered is a provider that
   * failed (sign-in, connection), not a search that found nothing. Only the refind reads it; the fill keeps its own handling.
   */
  searchesAsked: number;
  searchesAnswered: number;
  /** The finder's own calls (a web search each; the Commons requests are not in these): asked, and how many answered. */
  finderAsked: number;
  finderAnswered: number;
  commonsLimited: boolean;
  commonsNoHint: number;
  commonsRejected: Partial<Record<CommonsRejection, number>>;
  rounds: (FoundImages | undefined)[];
  finderUnfit: number;
  finderUnchecked: number;
  finderLookups: number;
  looks: number;
  looksUnfit: number;
  looksDropped: number;
  looksUnchecked: Set<string>;
  diagramStats: { asked: number; drawn: number; rejected: Record<string, number> };
}
/**
 * Why a placed picture is recorded as off its text: the finder's unfit picture taken as the last resort, or a file whose title and
 * description (the finder's caption for its own pictures) name none of the words its slot asks for and that no look said fits.
 */
export function offText(
  slot: ImageSlot,
  figure: SlotFigure,
  found: Pick<PictureSearch, "perSlot" | "hints" | "unfitKeys" | "lookedFit">
): "unfit" | "words" | undefined {
  const placed = (found.perSlot.get(slot.index) ?? []).find(item => item.href === figure.href)?.candidate;
  if (!placed) return undefined;
  if (found.unfitKeys.has(`${slot.index}|${placed.imageUrl}`)) return "unfit";
  const about = `${placed.title} ${placed.description ?? placed.caption}`;
  const words = askWords({ explains: slot.explains, terms: slot.search, ...found.hints.get(slot.index) });
  return words.length && !wordHits(words, about) && !found.lookedFit.has(`${slot.index}|${placed.imageUrl}`)
    ? "words"
    : undefined;
}

export class PictureSearcher {
  constructor(
    private readonly ports: BookPipelinePorts,
    private readonly exitCheck: ExitCheck
  ) {}

  /**
   * The fill's picture fallback: one diagram call for the slots that found no picture (the same call, checks and limits as the diagram
   * step of {@link searchPictures}, which only asks for diagram-kind slots). A failed or declined call draws nothing; a budget or Stop
   * error is thrown.
   */
  async drawFallbackDiagrams(
    drive: PictureJob,
    first: PipelineCard,
    want: readonly ImageSlot[],
    phone = false
  ): Promise<Map<number, SlotDiagram>> {
    const drawn = new Map<number, SlotDiagram>();
    if (!want.length || !this.ports.drawDiagrams || !(this.ports.diagramsOn?.() ?? true)) return drawn;
    const signal = drive.controller.signal;
    const language = drive.config.language;
    const text = stripImageLines(chapterBody(first.detail));
    const checkText = stripFigureFences(text);
    let drafts: DiagramDraft[] = [];
    try {
      drafts = await untilAborted(
        signal,
        this.ports.drawDiagrams(
          {
            ...bookStepBase(drive, drive.config.authorModel),
            chapter: text,
            slots: want.map(({ index, kind, explains }) => ({ index, kind, explains }))
          },
          { signal, admission: drive.admission }
        )
      );
    } catch (error) {
      if (isBudgetExhausted(error) || signal.aborted) throw error;
    }
    for (const draft of drafts) {
      const slot = want.find(item => item.index === draft.slot);
      if (!slot || draft.mermaid === undefined) continue;
      const checked = checkDiagram(draft, checkText);
      if (!checked.ok) continue;
      if (phone && !checkMermaidPhoneLimits(checked.mermaid).ok) continue;
      const title = diagramTitle(draft.title, slot.explains, language);
      const lines = ["```mermaid", checked.mermaid, "```", "", diagramCaption(title, language)].join("\n");
      if (this.exitCheck(lines, new Set())) continue;
      if (
        this.ports.mermaidSyntax &&
        (await untilAborted(signal, this.ports.mermaidSyntax(checked.mermaid))) === "invalid"
      )
        continue;
      drawn.set(slot.index, { title, mermaid: checked.mermaid });
    }
    return drawn;
  }

  /**
   * The picture search of one chapter's slots (the fill's, and a refind's of one slot): the finder search (a second one for the slots
   * still lacking), the fit test of its Commons files, the probes, the look at its other pictures, the program's Commons search and the
   * last resort, then the diagram call (off with `draw: false`). Nothing is claimed or written here; a budget or Stop error is thrown.
   * `again` sends the first finder search as a repeat (a refind asks for another picture than the one shown).
   */
  async searchPictures(
    drive: PictureJob,
    first: PipelineCard,
    slots: ImageSlot[],
    marked: ReadonlyMap<number, number>,
    coverSlot: ImageSlot | undefined,
    exclude: string[],
    taken: (key: string) => boolean,
    options: { again?: boolean; draw?: boolean; phone?: boolean } = {}
  ): Promise<PictureSearch> {
    const signal = drive.controller.signal;
    const language = drive.config.language;
    const wanted = slots.filter(slot => marked.has(slot.index));
    // The cover rides in the first search (after the body slots, so the probe limit never takes a body picture's place); it is never asked again.
    const asked = coverSlot ? [...wanted, coverSlot] : wanted;
    // Only Wikimedia upload addresses can be a cover (they are the only ones downloaded): the rest is dropped before anything is probed or chosen.
    const coverOnly = (from: FoundImages | undefined): FoundImages | undefined =>
      from && coverSlot
        ? {
            ...from,
            bySlot: new Map(
              [...from.bySlot].map(([index, list]) => [index, index === COVER_INDEX ? coverCandidates(list) : list])
            )
          }
        : from;
    // One search call for `list`; a failed or timed-out call is an optional gain lost (undefined), never a failure of the chapter.
    const search = async (
      list: ImageSlot[],
      again: boolean,
      avoid: readonly string[]
    ): Promise<FoundImages | undefined> => {
      if (!list.length || !this.ports.findImages) return undefined;
      searchesAsked++;
      finderAsked++;
      try {
        const answer = await untilAborted(
          signal,
          this.ports.findImages(
            {
              ...bookStepBase(drive, drive.config.imageModel),
              chapter: imageSearchText(first),
              slots: list.map(({ index, kind, explains }) => ({ index, kind, explains })),
              exclude: [...avoid],
              ...(again ? { again: true } : {})
            },
            { signal, admission: drive.admission }
          )
        );
        if (answer) {
          searchesAnswered++;
          finderAnswered++;
        }
        return answer;
      } catch (error) {
        if (isBudgetExhausted(error)) throw error;
        if (signal.aborted) throw error;
        return undefined;
      }
    };
    // Probe each distinct safe address once (the first PROBE_PER_CHAPTER in slot order, the limit covers both searches); the gate limits how many run at once.
    // A small Wikimedia thumbnail is tried as its 1280px picture, then the original file, then as given; the first that loads is the candidate's address.
    const probes = new Map<string, Promise<string | undefined>>();
    const loadedHref = new Map<string, string | undefined>();
    const probeFound = async (
      list: ImageSlot[],
      from: FoundImages | undefined
    ): Promise<Map<number, ProbedCandidate[]>> => {
      const listed = list.map(slot => ({
        index: slot.index,
        items: (from?.bySlot.get(slot.index) ?? []).map(candidate => {
          const href = safeHref(candidate.url);
          if (href && !probes.has(href) && probes.size < PROBE_PER_CHAPTER)
            probes.set(href, this.probeFirst(drive, href));
          return { candidate, href };
        })
      }));
      await Promise.all(
        [...probes]
          .filter(([href]) => !loadedHref.has(href))
          .map(async ([href, work]) => loadedHref.set(href, await work))
      );
      return new Map(
        listed.map(({ index, items }) => [
          index,
          items.map(({ candidate, href }) => ({
            candidate: {
              imageUrl: candidate.url,
              sourceUrl: candidate.source,
              title: candidate.title,
              caption: candidate.caption,
              ...(candidate.description !== undefined ? { description: candidate.description } : {}),
              ...(candidate.author ? { author: candidate.author } : {}),
              ...(candidate.license ? { license: candidate.license } : {})
            },
            href: href ? (loadedHref.get(href) ?? href) : href,
            loaded: href ? loadedHref.get(href) !== undefined : false,
            ...(href && !loadedHref.has(href) ? { skipped: true } : {})
          }))
        ])
      );
    };
    const perSlot = new Map<number, ProbedCandidate[]>();
    const hints = new Map<number, { subject?: string; search?: string }>();
    const keepHints = (from: FoundImages | undefined): void => {
      for (const [index, hint] of from?.hints ?? []) hints.set(index, { ...hints.get(index), ...hint });
    };
    let commonsAsked = 0;
    let searchesAsked = 0;
    let searchesAnswered = 0;
    let finderAsked = 0;
    let finderAnswered = 0;
    let commonsLimited = false;
    const commonsCut = new Set<number>();
    let commonsNoHint = 0;
    let commonsRejected: Partial<Record<CommonsRejection, number>> = {};
    const rounds: (FoundImages | undefined)[] = [];
    let finderUnfit = 0;
    let finderUnchecked = 0;
    let finderLookups = 0;
    const unfitKeys = new Set<string>();
    // The finder's body-slot pictures go through the same fit test as the program's own Commons search, on the file page's title,
    // description and categories (one request per chapter and search). An unfit one is not dropped (word matching also refuses correct
    // pictures): it is held back here, so its slot still counts as lacking for the second search and the Commons search, and it is placed
    // only when nothing else turned up, recorded as off its text. What cannot be checked is kept as it was. The cover is not touched.
    const heldUnfit = new Map<number, FoundImage[]>();
    // A diagram-kind slot's picture the look step refused stays held (so the searches skip it) but is not the last resort while the
    // diagram step will be asked for the slot: it stays not found and the step draws it. If no drawing will happen it is placed, off. Keys are `${slot}|${url}`.
    const noLastResort = new Set<string>();
    const drawnDiagrams = new Map<number, SlotDiagram>();
    const diagramStats = { asked: 0, drawn: 0, rejected: {} as Record<string, number> };
    const fitFound = async (from: FoundImages | undefined): Promise<FoundImages | undefined> => {
      const fetchCommons = this.ports.fetchCommons;
      if (!from || !fetchCommons) return from;
      const slotOf = (index: number): CommonsSlot | undefined => {
        const slot = slots.find(item => item.index === index);
        return slot
          ? {
              index,
              kind: slot.kind,
              explains: slot.explains,
              ...(slot.search?.length ? { terms: slot.search } : {}),
              ...hints.get(index)
            }
          : undefined;
      };
      const names = [...from.bySlot]
        .filter(([index]) => index !== COVER_INDEX)
        .flatMap(([index, list]) => (slotOf(index) && slotCanBeChecked(slotOf(index)!) ? list : []))
        .flatMap(item => commonsFileNameOf(item.source) ?? []);
      const found = await lookupCommonsFiles(names, fetchCommons, {
        signal,
        run: drive.commonsBudget,
        now: () => Date.parse(this.ports.now()),
        ...(this.ports.commonsQueue ? { queue: this.ports.commonsQueue } : {})
      });
      finderLookups += found.requests;
      const bySlot = new Map<number, FoundImage[]>();
      for (const [index, list] of from.bySlot) {
        const slot = index === COVER_INDEX ? undefined : slotOf(index);
        const kept: FoundImage[] = [];
        for (const item of list) {
          const name = commonsFileNameOf(item.source);
          const page = slot && slotCanBeChecked(slot) && name ? commonsInfoFor(found.info, name) : undefined;
          if (!page) {
            if (slot) finderUnchecked++;
            kept.push(item);
          } else {
            const checked = {
              ...item,
              description: [page.description, page.categories].filter(Boolean).join(" · ").slice(0, 300)
            };
            if (!unfitSlot(slot!, `${page.title} ${page.description} ${page.categories}`)) kept.push(checked);
            else {
              finderUnfit++;
              const held = heldUnfit.get(index) ?? [];
              if (!held.some(have => have.url === checked.url)) heldUnfit.set(index, [...held, checked]);
            }
          }
        }
        bySlot.set(index, kept);
      }
      return { ...from, bySlot };
    };
    // Each loadable non-Commons body candidate (at most LOOKS_PER_CHAPTER a chapter, over both searches) is downloaded by the program (never saved)
    // and looked at by one AI call: it fits (its caption becomes what the call saw) or it is held back like an unfit Commons file. A picture that
    // cannot be fetched is dropped without a call; a call that fails leaves the candidate unlooked. Beyond the limit a candidate stays unchecked.
    const lookedAt = new Set<string>();
    const lookedFit = new Set<string>();
    let looks = 0;
    let looksUnfit = 0;
    let looksDropped = 0;
    const looksUnchecked = new Set<string>();
    // A slot that already has its pick (a Commons picture ahead, or a candidate the AI said fits) stays settled in later rounds: nothing after it is looked at.
    const settledSlots = new Set<number>();
    const lookRound = async (): Promise<void> => {
      const ports = this.ports;
      if (!ports.lookAtImage || !ports.fetchPicture) return;
      for (const slot of slots) {
        const list = perSlot.get(slot.index);
        if (!list) continue;
        const kept: ProbedCandidate[] = [];
        let settled = settledSlots.has(slot.index);
        for (const item of list) {
          const { candidate, href } = item;
          if (settled || !href || !item.loaded || lookedAt.has(href) || taken(imageKey(href))) {
            kept.push(item);
            continue;
          }
          if (isCommonsCandidate(candidate)) {
            // A Commons picture ahead of the others is the slot's pick: nothing after it is looked at.
            settled = true;
            settledSlots.add(slot.index);
            kept.push(item);
            continue;
          }
          if (looks >= LOOKS_PER_CHAPTER) {
            looksUnchecked.add(href);
            kept.push(item);
            continue;
          }
          lookedAt.add(href);
          const dataUrl = await untilAborted(signal, ports.fetchPicture(href, drive.config.imageModel, signal)).catch(
            (error: unknown) => {
              if (signal.aborted) throw error;
              return undefined;
            }
          );
          if (signal.aborted) throw new Error("aborted");
          if (!dataUrl) {
            looksDropped++;
            continue;
          }
          looks++;
          let fit: ImageFit | undefined;
          try {
            fit = await untilAborted(
              signal,
              ports.lookAtImage(
                {
                  ...bookStepBase(drive, drive.config.imageModel),
                  chapter: imageSearchText(first),
                  kind: slot.kind,
                  explains: slot.explains,
                  imageDataUrl: dataUrl
                },
                { signal, admission: drive.admission }
              )
            );
          } catch (error) {
            if (isBudgetExhausted(error) || signal.aborted) throw error;
          }
          if (signal.aborted) throw new Error("aborted");
          if (!fit) {
            looksUnchecked.add(href);
            kept.push(item);
          } else if (fit.fits) {
            settled = true;
            settledSlots.add(slot.index);
            lookedFit.add(`${slot.index}|${candidate.imageUrl}`);
            kept.push(fit.caption ? { ...item, candidate: { ...candidate, caption: fit.caption } } : item);
          } else {
            looksUnfit++;
            if (isDiagramKind(slot.kind)) noLastResort.add(`${slot.index}|${candidate.imageUrl}`);
            const held = heldUnfit.get(slot.index) ?? [];
            if (!held.some(have => have.url === candidate.imageUrl))
              heldUnfit.set(slot.index, [
                ...held,
                {
                  url: candidate.imageUrl,
                  source: candidate.sourceUrl,
                  title: candidate.title,
                  caption: candidate.caption,
                  ...(candidate.description !== undefined ? { description: candidate.description } : {}),
                  ...(candidate.author ? { author: candidate.author } : {}),
                  ...(candidate.license ? { license: candidate.license } : {})
                }
              ]);
          }
        }
        perSlot.set(slot.index, kept);
      }
    };
    const round1 = await search(asked, options.again ?? false, exclude);
    rounds.push(round1);
    keepHints(round1);
    const fit1 = await fitFound(round1);
    for (const [index, list] of await probeFound(asked, coverOnly(fit1))) perSlot.set(index, list);
    await lookRound();
    // A second search (once) for the slots the first one left without a usable picture: another direction, the tried addresses excluded.
    if (round1) {
      const provisional = choosePictures(slots, perSlot, taken, language);
      const lacking = wanted.filter(slot => !("figure" in (provisional.get(slot.index) ?? {})));
      const tried = [
        ...new Set([
          ...[...perSlot.values()].flatMap(list => list.map(item => imageKey(item.candidate.imageUrl))),
          ...[...heldUnfit.values()].flatMap(list => list.map(item => imageKey(item.url)))
        ])
      ];
      const second = await search(lacking, true, [...tried, ...exclude]);
      rounds.push(second);
      keepHints(second);
      if (second) {
        for (const [index, list] of await probeFound(lacking, await fitFound(second)))
          perSlot.set(index, [...(perSlot.get(index) ?? []), ...list]);
        await lookRound();
      }
    }
    // The program's own search (no model call) for the slots still without a usable picture: Wikimedia Commons, bounded per slot and
    // per chapter; its candidates are probed, deduped and chosen like the finder's.
    if (this.ports.fetchCommons) {
      const provisional = choosePictures(coverSlot ? [coverSlot, ...slots] : slots, perSlot, taken, language);
      // The cover is the last one asked of Commons, so it never takes a body picture's share of the chapter's requests.
      const lacking = asked.filter(slot => !("figure" in (provisional.get(slot.index) ?? {})));
      if (lacking.length) {
        const seen = new Set([
          ...exclude,
          ...[...perSlot.values()].flatMap(list => list.map(item => imageKey(item.candidate.imageUrl))),
          ...[...heldUnfit.values()].flatMap(list => list.map(item => imageKey(item.url)))
        ]);
        const commons = await searchCommons(
          lacking.map(slot => ({
            index: slot.index,
            kind: slot.kind,
            explains: slot.explains,
            ...(slot.search?.length ? { terms: slot.search } : {}),
            ...hints.get(slot.index)
          })),
          this.ports.fetchCommons,
          {
            signal,
            skip: url => seen.has(imageKey(url)) || taken(imageKey(url)),
            run: drive.commonsBudget,
            // The run's clock (a test's fake clock too): the chapter deadline and a Retry-After date are judged on it.
            now: () => Date.parse(this.ports.now()),
            ...(this.ports.commonsQueue ? { queue: this.ports.commonsQueue } : {})
          }
        );
        commonsAsked = commons.requests;
        searchesAsked += commons.requests;
        searchesAnswered += commons.answered;
        commonsLimited = commons.limited;
        commonsRejected = commons.rejected;
        for (const index of commons.cut) commonsCut.add(index);
        // Slots with no English search words (none planned, none from the finder): their Commons queries are the slot line, which rarely matches a file.
        commonsNoHint = lacking.filter(slot => !slot.search?.length && !hints.get(slot.index)?.search).length;
        if (signal.aborted) throw new Error("aborted");
        const asFound: FoundImages = {
          bySlot: commons.bySlot,
          found: [...commons.bySlot.values()].reduce((n, list) => n + list.length, 0),
          offTopic: 0
        };
        for (const [index, list] of await probeFound(lacking, coverOnly(asFound) ?? asFound))
          perSlot.set(index, [...(perSlot.get(index) ?? []), ...list]);
      }
    }
    // Last resort: a slot still without a usable picture takes the finder's unfit one (probed now, placed last, recorded off).
    const canDraw = options.draw !== false && !!this.ports.drawDiagrams && (this.ports.diagramsOn?.() ?? true);
    if (heldUnfit.size) {
      const provisional = choosePictures(slots, perSlot, taken, language);
      const usable = new Map<number, FoundImage[]>();
      for (const [index, list] of heldUnfit) {
        // Held back from the last resort only when the diagram step will really be asked for this slot; otherwise it is placed, off.
        const willDraw = canDraw && marked.has(index) && !commonsCut.has(index);
        const kept = willDraw ? list.filter(item => !noLastResort.has(`${index}|${item.url}`)) : list;
        if (kept.length) usable.set(index, kept);
      }
      const last = slots.filter(slot => usable.has(slot.index) && !("figure" in (provisional.get(slot.index) ?? {})));
      const asHeld: FoundImages = { bySlot: usable, found: 0, offTopic: 0 };
      for (const [index, list] of await probeFound(last, asHeld)) {
        for (const item of usable.get(index) ?? []) unfitKeys.add(`${index}|${item.url}`);
        perSlot.set(index, [...(perSlot.get(index) ?? []), ...list]);
      }
    }
    // Diagram-kind slots still without a picture get one extra call (a chart drawn from the chapter text), never one per slot.
    if (this.ports.drawDiagrams && canDraw) {
      const provisional = choosePictures(slots, perSlot, taken, language);
      const want = slots.filter(slot => {
        const outcome = provisional.get(slot.index);
        return (
          marked.has(slot.index) &&
          !commonsCut.has(slot.index) &&
          isDiagramKind(slot.kind) &&
          !!outcome &&
          "reasonCode" in outcome &&
          outcome.reasonCode === "not_found"
        );
      });
      if (want.length) {
        diagramStats.asked = want.length;
        const text = stripImageLines(chapterBody(first.detail));
        // A figure already in the chapter (maybe hand-edited) is not a source of numbers for the checks.
        const checkText = stripFigureFences(text);
        let drafts: DiagramDraft[] = [];
        try {
          drafts = await untilAborted(
            signal,
            this.ports.drawDiagrams(
              {
                ...bookStepBase(drive, drive.config.authorModel),
                chapter: text,
                slots: want.map(({ index, kind, explains }) => ({ index, kind, explains }))
              },
              { signal, admission: drive.admission }
            )
          );
        } catch (error) {
          if (isBudgetExhausted(error) || signal.aborted) throw error;
        }
        for (const draft of drafts) {
          const slot = want.find(item => item.index === draft.slot);
          if (!slot) continue;
          if (draft.mermaid === undefined) {
            const figure = checkFigureDraft(draft, checkText);
            let figureCode: string | undefined = figure.ok ? undefined : figure.code;
            if (figure.ok && options.phone) {
              const parsed = parseFigure(draft.figure);
              if (parsed.ok && !checkFigurePhoneLimits(parsed.spec).ok) figureCode = "phone_limit";
            }
            const figureTitle = diagramTitle(draft.title, slot.explains, language);
            if (
              figure.ok &&
              this.exitCheck(
                ["```vam-figure", figure.body, "```", "", diagramCaption(figureTitle, language)].join("\n"),
                new Set()
              )
            )
              figureCode = "unsafe";
            if (figureCode || !figure.ok) {
              diagramStats.rejected[figureCode ?? "unsafe"] = (diagramStats.rejected[figureCode ?? "unsafe"] ?? 0) + 1;
              continue;
            }
            drawnDiagrams.set(slot.index, { title: figureTitle, mermaid: figure.body, fence: "vam-figure" });
            continue;
          }
          const checked = checkDiagram(draft, checkText);
          let code: string | undefined = checked.ok ? undefined : checked.code;
          if (checked.ok && options.phone && !checkMermaidPhoneLimits(checked.mermaid).ok) code = "phone_limit";
          let title = "";
          if (checked.ok) {
            title = diagramTitle(draft.title, slot.explains, language);
            const lines = ["```mermaid", checked.mermaid, "```", "", diagramCaption(title, language)].join("\n");
            // The fill's exit check refuses a whole chapter for one such line, so a chart it would refuse is dropped alone here.
            if (this.exitCheck(lines, new Set())) code = "unsafe";
            else if (this.ports.mermaidSyntax) {
              const verdict = await untilAborted(signal, this.ports.mermaidSyntax(checked.mermaid));
              if (verdict === "invalid") code = "syntax";
            }
          }
          if (code || !checked.ok) {
            diagramStats.rejected[code ?? "unsafe"] = (diagramStats.rejected[code ?? "unsafe"] ?? 0) + 1;
            continue;
          }
          drawnDiagrams.set(slot.index, { title, mermaid: checked.mermaid });
        }
        diagramStats.drawn = drawnDiagrams.size;
      }
    }
    return {
      perSlot,
      hints,
      unfitKeys,
      lookedFit,
      drawnDiagrams,
      commonsCut,
      commonsAsked,
      searchesAsked,
      searchesAnswered,
      finderAsked,
      finderAnswered,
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
    };
  }

  /** The first of the addresses worth trying for `href` that loads (one probe unless it is a small Wikimedia thumbnail), or undefined. */
  private async probeFirst(
    drive: Pick<PictureJob, "controller" | "probeGate">,
    href: string
  ): Promise<string | undefined> {
    for (const address of probeAddresses(href)) {
      const safe = address === href ? href : safeHref(address);
      if (safe && (await this.probeGated(drive, safe))) return safe;
    }
    return undefined;
  }

  /** One probe through the run-wide gate: true when the picture loads. A probe that throws (not a Stop) counts as not loaded. */
  private async probeGated(drive: Pick<PictureJob, "controller" | "probeGate">, href: string): Promise<boolean> {
    const signal = drive.controller.signal;
    const gate = drive.probeGate;
    if (signal.aborted) throw new Error("aborted");
    if (gate.active < PROBE_PARALLEL) gate.active++;
    else
      await new Promise<void>((resolve, reject) => {
        const grant = (): void => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = (): void => {
          const at = gate.waiters.indexOf(grant);
          if (at >= 0) gate.waiters.splice(at, 1);
          reject(new Error("aborted"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        gate.waiters.push(grant);
      });
    try {
      const probed = await untilAborted(signal, this.ports.probeImage(href, signal)).catch((error: unknown) => {
        if (signal.aborted) throw error;
        return { ok: false as const };
      });
      return probed.ok;
    } finally {
      const next = gate.waiters.shift();
      if (next) next();
      else gate.active--;
    }
  }
}
