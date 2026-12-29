import { atlasPicturesBroken, damageGuard, figureTokens } from "../../core/book-pipeline/ai-fix";
import { stampRaw } from "../../core/book-pipeline/body-integrity";
import {
  bodyImageUrls,
  convertSourceAnchors,
  expansionUnsafeRule,
  holdProofLines,
  noPicture,
  replaceBodyImages,
  unsafeBody,
  type ExitCheck
} from "../../core/book-pipeline/body-safety";
import { findNotes } from "../../core/book-pipeline/book-notes";
import {
  chapterBody,
  detailBlockOf,
  dropPlaceholderSections,
  dropProcessNotes,
  emptyExpandStats,
  expandChapterDetail,
  extractProofRecords,
  neutralizeDetail,
  normalizeWorkRecords,
  quoteAll,
  replaceDetailBlock,
  type ExpandScope
} from "../../core/book-pipeline/note-sections";
import type { ReadingUnit } from "../../core/book-pipeline/length-plan";
import { chapterLength, fixInstructionText, lengthBody } from "../../core/book-pipeline/settings";
import type { AuthorOutcome, Outcome, PipelineCard } from "./book-run-types";
import { underCover } from "./chapter-put";
import type { leafKindOf } from "./run-place";

const isHttps = (url: string): boolean => /^https:\/\//i.test(url);

/** The chapter's own correction: the answer is change blocks, which the program puts into the chapter as it is. */
export interface ChapterFix {
  /** What was asked for (an answer that only repeats it is no change). */
  requirements: string;
  scope: ExpandScope;
  unit: ReadingUnit;
  /** The most the chapter may hold, when it is asked to be shorter. */
  ceiling?: number;
  leafKind: ReturnType<typeof leafKindOf>;
}

/**
 * Why the author's text was not written. `hand_edited`: the reader changed the chapter (or a note in it) while the author worked;
 * `unsafe`: a check refused it (`rule` names which, for the log); `no_edits`: a correction with nothing usable in it; `lost_text`: a
 * correction that would drop a picture or most of the text; `no_body`: no chapter text.
 */
export type AuthorRefusal =
  { kind: "unsafe"; rule: string } | { kind: "hand_edited" | "no_edits" | "lost_text" | "no_body" };
/** The order in which a refusal is told, when one author call tried to write more than once. */
const ORDER: readonly AuthorRefusal["kind"][] = ["hand_edited", "unsafe", "no_edits", "lost_text", "no_body"];

/**
 * The author's one write of a chapter. The author holds the pen (its port does the guarded write); this says whether the note is still the
 * program's to write (`authorize`), what is saved (`finalize`: cleaned, checked and stamped inside that same write) and, afterwards, why
 * nothing was.
 */
export class AuthorWrite {
  refused?: AuthorRefusal;
  /** What the latest correction did, and by how many characters the chapter text grew. */
  readonly merged = { stats: emptyExpandStats(), net: 0 };
  /** The chapter as it was, when this is a correction of it. */
  private readonly old?: string;
  private readonly oldBody: string;
  private readonly knownLines: ReadonlySet<string>;
  private readonly ownRecords: readonly string[];
  private readonly notes: string;

  constructor(
    /** The chapter as the step began. */
    card: Pick<PipelineCard, "raw" | "detail">,
    private readonly language: string,
    private readonly may: { current(): boolean; overwrite(raw: string): boolean },
    private readonly fix?: ChapterFix,
    /** Told how many sections a correction added over the cap. */
    private readonly capped: (dropped: number) => void = () => undefined,
    private readonly exitCheck: ExitCheck = unsafeBody
  ) {
    this.old = fix ? detailBlockOf(card.raw) : undefined;
    this.oldBody = chapterBody(card.detail);
    this.knownLines = new Set(card.raw.split("\n"));
    this.ownRecords = extractProofRecords(normalizeWorkRecords(card.detail)).map(quoteAll);
    this.notes = notesOf(card.raw);
  }

  /**
   * Asked inside the write, of the note as it is then. A reader's note added (or taken off) since the step began is a change the author's
   * text does not contain, so it refuses the write like a hand edit: the note and the text stay.
   */
  readonly authorize = (current?: string): boolean => {
    if (!this.may.current()) return false;
    if (current === undefined || (this.may.overwrite(current) && notesOf(current) === this.notes)) return true;
    this.refuse({ kind: "hand_edited" });
    return false;
  };

  /** The note as it is saved, or null: only standard https pictures are ever saved, and an unsafe text is refused whole. */
  readonly finalize = (original: string): string | null => underCover(original, bare => this.finished(bare));

  /** The rule that refused the text, for the AI exchange log (empty when none did). */
  readonly refusal = (): string =>
    this.refused?.kind === "unsafe"
      ? this.refused.rule
      : this.refused && this.refused.kind !== "hand_edited"
        ? this.refused.kind
        : "";

  /** `raw` with a "no picture" line for each address of `replacements`; the cover and the stored proof records stay as they are. */
  withoutPictures(raw: string, replacements: ReadonlyMap<string, string>): string {
    return underCover(raw, bare => {
      const held = holdProofLines(bare, this.knownLines);
      return held.restore(replaceBodyImages(held.text, replacements));
    });
  }

  private refuse(refusal: AuthorRefusal): null {
    if (!this.refused || ORDER.indexOf(refusal.kind) <= ORDER.indexOf(this.refused.kind)) this.refused = refusal;
    return null;
  }

  private finished(original: string): string | null {
    // The card's own stored records come back from the card (see carriedDetail), never from what the author kept of them: an exact copy is cut out first.
    const cut = this.ownRecords.reduce((text, record) => text.split(record).join(""), original);
    const { text, restore } = holdProofLines(cut, this.knownLines);
    // R1-6: anchors become markdown links first; the picture scan and the cleaning then run on the final text. Placeholder sections go.
    const anchored = dropPlaceholderSections(convertSourceAnchors(text));
    const content = neutralizeDetail(anchored);
    if (content === null) return this.refuse({ kind: "no_body" });
    const urls = bodyImageUrls(content);
    const https = urls.filter(isHttps);
    const unsafeUrls = new Map(urls.filter(url => !isHttps(url)).map(url => [url, noPicture(this.language, "unsafe")]));
    // A correction is checked before it is changed: what the answer adds to the chapter is refused whole, never cleaned, when it
    // carries a hidden callout or owner marker, a tag, or a picture that is not https.
    const { old } = this;
    const allowed = new Set([...https, ...(old === undefined ? [] : bodyImageUrls(`\n${old}`))]);
    const check = (next: string, base: string, answer: string): string | undefined =>
      expansionUnsafeRule(next, base, new Set(answer.split("\n")), allowed, this.exitCheck);
    if (old !== undefined) {
      const answer = detailBlockOf(anchored) ?? "";
      const rule = unsafeUrls.size ? "picture_not_https" : check(answer, old, answer);
      if (rule) return this.refuse({ kind: "unsafe", rule: `answer_${rule}` });
    }
    const cleaned = replaceBodyImages(content, unsafeUrls);
    if (this.exitCheck(cleaned, new Set(https))) return this.refuse({ kind: "unsafe", rule: "exit_check" });
    // A result whose Detail holds no chapter text (only sources and notes) is refused: the card keeps its text. Chapter text written
    // inside a sources section is not moved back (shape cannot prove ownership).
    const detail = detailBlockOf(cleaned);
    if (detail !== undefined && !chapterBody(detail).trim()) return this.refuse({ kind: "no_body" });
    // The text and its new fingerprint are one write: from here on the chapter counts as "as the program left it".
    if (old === undefined) return stampRaw(restore(cleaned));
    // The cleaned change blocks go into the chapter as it was; the merged text is checked again as it will be saved (the old chapter's
    // records and pictures stay; everything new must come from the cleaned answer).
    const merged = this.corrected(old, restore(cleaned));
    if (merged === null) return null;
    const final = detailBlockOf(merged);
    const rule = final === undefined || neutralizeDetail(merged) === null ? "shape" : check(final, old, detail ?? "");
    return rule ? this.refuse({ kind: "unsafe", rule: `merged_${rule}` }) : stampRaw(merged);
  }

  /** The chapter `old` with the change blocks of `content` in it. */
  private corrected(old: string, content: string): string | null {
    const next = detailBlockOf(content);
    const { fix, oldBody } = this;
    if (!fix || next === undefined) return content;
    const { scope, unit, leafKind } = fix;
    const merged = expandChapterDetail(
      old,
      next,
      this.language,
      fixInstructionText(fix.requirements),
      scope,
      this.merged.stats
    );
    if (!merged) return this.refuse({ kind: "no_edits" });
    if (merged.dropped) this.capped(merged.dropped);
    // A process note the correction left in place (flagged, then copied through) goes now; one that carries a fact stays for the proofread.
    const scrubbed = dropProcessNotes(merged.detail);
    const detail = scrubbed.removed.length ? scrubbed.detail : merged.detail;
    // A correction never drops a picture the chapter had, nor cuts most of the text (the damage guard: at least 60% of what the chapter
    // had; a shortening of an over chapter keeps 80% of the ceiling).
    const body = chapterBody(detail);
    const pictures = new Set(bodyImageUrls(`\n${body}`));
    const over = fix.ceiling === undefined ? undefined : { max: fix.ceiling };
    if (
      bodyImageUrls(`\n${oldBody}`).some(url => !pictures.has(url)) ||
      chapterLength(lengthBody(body, leafKind), unit) < damageGuard(lengthBody(oldBody, leafKind), unit, over).min ||
      (leafKind === "figures" && figureTokens(body) !== figureTokens(oldBody)) ||
      (leafKind === "atlas" && atlasPicturesBroken(oldBody, body))
    )
      return this.refuse({ kind: "lost_text" });
    this.merged.net = Array.from(body).length - Array.from(oldBody).length;
    return replaceDetailBlock(content, detail);
  }
}

/** The reader's notes (==text==%%備註#n：…%%) of a note. */
const notesOf = (raw: string): string =>
  findNotes(raw)
    .map(found => `${found.n}|${found.selected}|${found.note}`)
    .join("\n");

/** How an author call that ended with `outcome` ends the write step; undefined: the text is written and the step goes on. */
export function authorStop(
  refused: AuthorRefusal | undefined,
  done: AuthorOutcome,
  noBody: () => string
): Outcome | undefined {
  const failed = (reason: string): Outcome => ({ kind: "failed", reason, forceReview: true });
  if (refused?.kind === "hand_edited") return failed("hand_edited");
  if (refused?.kind === "unsafe") return failed("unsafe_body");
  if (refused?.kind === "no_edits") return failed("fix_no_edits");
  // A stop or a used-up budget is told before a text that was merely not good enough: the step is asked again.
  if (done.outcome === "budget-exhausted") return { kind: "budget" };
  if (done.outcome === "cancelled") return { kind: "cancelled" };
  if (refused?.kind === "lost_text") return failed("fix_lost_text");
  if (refused?.kind === "no_body") return { kind: "failed", reason: noBody() };
  if (done.outcome === "failed") return { kind: "failed", reason: done.reason };
  return done.outcome === "discarded" ? { kind: "failed", reason: "discarded" } : undefined;
}
