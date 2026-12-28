import { detailAiHash, isPureAiDetail, matchesAiHash, summaryOwner, writtenBy } from "./detail-ai-hash";
import { childContribution } from "./integration-content";
import { shownChecked, shownCompared, shownOwnCheck } from "./research-checked";
import { shownUnsourced } from "./research-unsourced";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note } from "./repository-note-types";
import { webBasisNow } from "./web-basis";
import { textChange, type TextChange } from "./text-change";

/**
 * 可信度 of a card (3 highest), worked out by the program from what the stored records say, never rated by the AI:
 *  1  not compared with the pages it cites: the AI's own knowledge, a card the user wrote, a research without the web, a quick research
 *     nobody had proofread (search summaries only), a full research with no record of its proofread (older ones have none), or a text of
 *     which the user changed since what it states: a number, a web address, a sentence added (core/text-change.ts; an undo brings the
 *     level back). Other words in a sentence without a number change no level, for a level is about the numbers; in one with a number they
 *     leave at most a 2, for no program can tell whether it still says what the page says. Where the checked text is not known (another
 *     computer), every change drops it.
 *     Also a researched card that shows the 查不到來源 mark (`research-unsourced`: its tagged claims were looked for and no source
 *     confirms them): it states things nothing holds, the same as the AI's own knowledge. The mark is only counted while it shows,
 *     i.e. while the prose is the one the proofread judged; after an edit the card is judged by the other rules.
 *  2  a full research that was compared with its pages and keeps numbers that were not found, nearly always because their page could
 *     not be read; the sentence says so (`research-checked` with "part").
 *  A text with no look-up of its own (`web-basis`: integrated, merged, or a research that found nothing on the web) is as good as the
 *  weakest card it was made from, and never above 2. Texts from before that key are told apart by `lookedUp`.
 *  3  a full research whose proofread found every number that is left on a page it read (`research-checked`), text unchanged since. A
 *     number no page has was taken out (core/unfound-numbers.ts).
 *  A 核對 (core/note-check.ts) compares any card the same way, also one the user wrote: its record alone says 2 or 3.
 */
export type TrustLevel = 1 | 2 | 3;

type TrustNote = Pick<
  Note,
  | "status"
  | "researchMode"
  | "researchOverview"
  | "researchOutline"
  | "summary"
  | "detail"
  | "title"
  | "detailAiHash"
  | "summaryAiHash"
  | "summaryTextHash"
  | "summaryNeverWritten"
  | "researchChecked"
  | "researchUnsourced"
  | "webBasis"
  | "researchRetrievedAt"
  | "checkedText"
>;

/** The text is no longer what the AI last wrote: the user changed the detail or the summary after the research. */
export function editedSinceAi(note: TrustNote): boolean {
  if (note.detailAiHash && writtenBy(note.detailAiHash, detailAiHash(note.detail)) === "user") return true;
  return summaryOwner(note) === "user";
}

/**
 * Signs that a research of the card used the web: its time stamp (since 0.37), or a web address in the text (older cards). A new card
 * is in web mode from the start, so the mode and the finished status alone also fit a card that was only integrated.
 */
const lookedUp = (note: TrustNote): boolean => !!note.researchRetrievedAt || /https?:\/\//.test(note.detail);

/** What was done to the checked text of a note, worked out once per note: the cards are painted often. */
const changes = new WeakMap<object, { summary: string; detail: string; change: TextChange }>();
function changeSinceChecked(note: TrustNote, checked: NonNullable<Note["checkedText"]>): TextChange {
  let known = changes.get(note);
  if (!known || known.summary !== note.summary || known.detail !== note.detail) {
    known = { summary: note.summary, detail: note.detail, change: textChange(checked, note) };
    changes.set(note, known);
  }
  return known.change;
}

/** The level to show: every card has one; undefined only when there is no note. */
export function trustLevel(note: TrustNote | undefined): TrustLevel | undefined {
  if (!note) return undefined;
  const level = levelOfText(note);
  const { checkedText } = note;
  if (level !== 1 || !checkedText) return level;
  // The text is not the checked one any more. What it was worth still holds while the user only chose other words.
  const was = levelOfText({ ...note, ...checkedText, detailAiHash: "", summaryTextHash: "" });
  if (was === 1) return 1;
  const change = changeSinceChecked(note, checkedText);
  return change === "content" ? 1 : change === "sentence" ? 2 : was;
}

/** The level of exactly this text. */
function levelOfText(note: TrustNote): TrustLevel {
  // The user had every sentence of this text compared, their own too: who wrote it and how it was made decide nothing then.
  const own = note.researchOutline ? undefined : shownOwnCheck(note);
  if (own) return own === "all" ? 3 : 2;
  if (note.status !== "completed" || note.researchOutline) return 1; // also a card the user wrote: no web check was ever done
  const basis = webBasisNow(note);
  if (basis === undefined ? editedSinceAi(note) : basis === "edited" || summaryOwner(note) === "user") return 1;
  if (shownUnsourced(note) !== undefined) return 1; // a mark that still shows: claims on the card with no source behind them
  const researched = note.researchMode === "research";
  // A quick research only holds these records when the user had it proofread.
  if (researched && shownChecked(note)) return 3;
  if (researched && shownCompared(note)) return 2;
  return basis === "cards" ? 2 : 1;
}

/** What a book chapter reads of a card linked to it. */
export const linkedCardFacts = (
  note: TrustNote
): { title: string; summary: string; detail: string; trust?: TrustLevel } => ({
  title: note.title,
  summary: note.summary,
  detail: note.detail,
  trust: trustLevel(note)
});

/**
 * Whether the text of a card is backed by the web, also when its latest run failed or is still on: the text is the one from before.
 * It then takes a record of an earlier run: a web address alone may be one the user pasted into a card never researched.
 */
function textLookedUp(card: Note): boolean {
  if (card.status !== "error" && card.status !== "running") return (trustLevel(card) ?? 1) >= 2;
  const ran = !!card.webBasis || !!card.researchRetrievedAt || matchesAiHash(card);
  return ran && (trustLevel({ ...card, status: "completed" }) ?? 1) >= 2;
}

/**
 * Whether no web page stands behind the text as far as the records say. Not the same as level 1: a card that was looked up and then
 * edited, or whose sources did not hold, is a 1 too.
 */
export function noWebSource(note: TrustNote | undefined): boolean {
  if (!note) return false;
  if (note.webBasis) return !note.webBasis.startsWith("cards");
  return note.researchMode !== "research" || !lookedUp(note);
}

/**
 * The `web-basis` of a text put together from cards: "cards" only when every one of them was looked up (one with nothing to give does
 * not count). The card's own old text is one of them whenever the AI or the merge is given it.
 */
export function webBasisOf(cards: readonly Note[]): "cards" | "mixed" {
  const given = cards.filter(card => childContribution(card, true) !== "none");
  return given.length > 0 && given.every(textLookedUp) ? "cards" : "mixed";
}

/** Whether everything an integration is written from was looked up on the web. The user's own source files do not count against it, as in a research. */
export function basisLookedUp(input: {
  /** The card as it was, when its old text is sent. */
  own?: Note;
  /**
   * The whole text is written anew. An earlier integration that nobody edited then does not count: the AI is told to keep of it only
   * what the cards still support. Else a card integrated before its cards were researched could never rise again.
   */
  fresh?: boolean;
  cards: readonly Note[];
  /** Set when it is also written from the look-ups of cards still being written: whether each of those searched the web. */
  staged?: { lookedUp: boolean };
}): boolean {
  if (input.staged && !input.staged.lookedUp) return false;
  const { own } = input;
  const counts = own?.detail.trim() && !(input.fresh && webBasisNow(own) === "mixed" && isPureAiDetail(own));
  const cards = [...(own && counts ? [own] : []), ...input.cards];
  const none = cards.every(card => childContribution(card, true) === "none");
  return none ? !!input.staged : webBasisOf(cards) === "cards";
}

/** Whether a proofread held the text against at least one page it could read; what it found does not matter here. */
export const comparedWithPages = (outcome: Pick<ResearchProofOutcome, "skipped" | "noSources">): boolean =>
  outcome.skipped?.phase !== "proof" && !outcome.noSources;

/** What a proofread's outcome adds for `allMatched`: the number-coverage count of a full research (PR 681's `uncovered`, with `claimsChecked`). */
export type ProofResult = Pick<
  ResearchProofOutcome,
  | "unverified"
  | "unreadable"
  | "unchanged"
  | "noSources"
  | "skipped"
  | "claimsChecked"
  | "uncovered"
  | "open"
  | "openNumbers"
  | "compared"
>;

/**
 * Whether a full research's proofread found everything matched: it ran and was not skipped, every cited page was read and held what
 * was claimed, nothing was left unfixed, and the number check counted none left unheld. A result with no number check
 * (`uncovered` unset) proves nothing about untagged numbers, and one that checked no tagged claim (`claimsChecked` 0 or unset)
 * has nothing a page was held against, so neither is 3.
 * When every sentence was compared with the pages (`compared`), that alone decides: something was compared, and no sentence is left
 * that states a number nobody found (`openNumbers`). A sentence without a number that no page says is listed and changes nothing, but on a
 * card that states no number at all.
 */
export function allMatched(outcome: ProofResult): boolean {
  if (outcome.compared !== undefined)
    return outcome.skipped?.phase !== "proof" && outcome.compared > 0 && !outcome.openNumbers;
  return (
    !outcome.skipped &&
    !outcome.noSources &&
    outcome.unverified === 0 &&
    outcome.unreadable === 0 &&
    outcome.unchanged === 0 &&
    !outcome.open?.length &&
    (outcome.claimsChecked ?? 0) > 0 &&
    outcome.uncovered === 0
  );
}
