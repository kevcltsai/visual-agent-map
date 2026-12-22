import { isPureAiDetail, matchesAiHash, summaryOwner } from "./detail-ai-hash";
import { childContribution } from "./integration-content";
import { shownChecked } from "./research-checked";
import { shownUnsourced } from "./research-unsourced";
import type { ResearchProofOutcome } from "./steps/research-proof/outcome";
import type { Note } from "./repository-note-types";
import { webBasisNow } from "./web-basis";

/**
 * 可信度 of a card (3 highest), worked out by the program from what the stored records say, never rated by the AI:
 *  1  not checked on the web: the AI's own knowledge, a card the user wrote, a research without the web, or text changed since a
 *     research (the level is about the words on the card, so an edit of one word drops a 2 or 3 to 1; an undo brings it back).
 *     Also a researched card that shows the 查不到來源 mark (`research-unsourced`: its tagged claims were looked for and no source
 *     confirms them): it states things nothing holds, the same as the AI's own knowledge. The mark is only counted while it shows,
 *     i.e. while the prose is the one the proofread judged; after an edit the card is judged by the other rules.
 *  2  a quick research (search summaries only), or a full research that still has numbers nothing holds (`uncovered` above 0: a
 *     sentence with a number that no tag, page or sum holds; not the same as the 查不到來源 mark, which is about tagged claims and
 *     gives 1). A card researched before this level existed has no record of its proofread and reads as 2.
 *  A text with no look-up of its own (`web-basis`: integrated, merged, or a research that found nothing on the web) is as good as the
 *  weakest card it was made from, and never above 2. Texts from before that key are told apart by `lookedUp`.
 *  3  a full research whose proofread found every number held by a page it read (`research-checked`), text unchanged since.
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
>;

/** The text is no longer what the AI last wrote: the user changed the detail or the summary after the research. */
export function editedSinceAi(note: TrustNote): boolean {
  if (note.detailAiHash && !matchesAiHash({ detail: note.detail, detailAiHash: note.detailAiHash })) return true;
  return summaryOwner(note) === "user";
}

/**
 * Signs that a research of the card used the web: its time stamp (since 0.37), or a web address in the text (older cards). A new card
 * is in web mode from the start, so the mode and the finished status alone also fit a card that was only integrated.
 */
const lookedUp = (note: TrustNote): boolean => !!note.researchRetrievedAt || /https?:\/\//.test(note.detail);

/** The level to show: every card has one; undefined only when there is no note. */
export function trustLevel(note: TrustNote | undefined): TrustLevel | undefined {
  if (!note) return undefined;
  if (note.status !== "completed" || note.researchOutline) return 1; // also a card the user wrote: no web check was ever done
  const basis = webBasisNow(note);
  if (basis === undefined ? editedSinceAi(note) : basis === "edited" || summaryOwner(note) === "user") return 1;
  if (shownUnsourced(note) !== undefined) return 1; // a mark that still shows: claims on the card with no source behind them
  const researched = note.researchMode === "research";
  if (researched && !note.researchOverview && shownChecked(note)) return 3;
  if (basis) return basis === "cards" ? 2 : 1;
  return researched && lookedUp(note) ? 2 : 1;
}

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
  | "compared"
>;

/**
 * Whether a full research's proofread found everything matched: it ran and was not skipped, every cited page was read and held what
 * was claimed, nothing was left unfixed, and the number check counted none left unheld. A result with no number check
 * (`uncovered` unset) proves nothing about untagged numbers, and one that checked no tagged claim (`claimsChecked` 0 or unset)
 * has nothing a page was held against, so neither is 3.
 * When every sentence was compared with the pages (`compared`), that alone decides: a fact was found and none is open; a remark
 * on wording, or a fix that did not succeed, changes nothing. A page that did
 * not open, such as a picture's, counts only when a sentence rests on it: that sentence is open.
 */
export function allMatched(outcome: ProofResult): boolean {
  if (outcome.compared !== undefined)
    return outcome.skipped?.phase !== "proof" && outcome.compared > 0 && !outcome.open?.length;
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
