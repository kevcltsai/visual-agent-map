/**
 * Two checks of a tree proofread edit that need more than the edit's own card and family: a number the user put in a summary, and a
 * number another card is the source of. Pure, no AI.
 */
import { noteAmounts } from "../../evidence-tokens";
import { roundsTo } from "../../calc-check";
import { proofBody, type NoteText } from "../research-proof/step";

type Change = { old: string; new: string };
const amounts = (text: string): number[] => [...noteAmounts(text)].map(Number);
const holds = (exact: readonly number[], shown: number): boolean => exact.some(value => roundsTo(shown, value));
const without = (a: readonly number[], b: readonly number[]): number[] => a.filter(value => !b.includes(value));

/** The numbers of the summary that its Detail does not have, exact or rounded. */
export function ownNumbers(note: NoteText): number[] {
  const detail = amounts(proofBody(note.detail));
  return amounts(proofBody(note.summary)).filter(value => !holds(detail, value));
}

/**
 * The edit takes a number out of the summary that the Detail does not replace: the summary is what the user changed (its Detail is
 * as the AI wrote it), so a summary number goes only when the Detail had it (`before`) and no longer has it (`now`).
 */
export function dropsOwnNumber(before: NoteText, now: NoteText, edit: Change): boolean {
  if (!proofBody(now.summary).includes(edit.old)) return false;
  const was = amounts(proofBody(before.detail));
  const is = amounts(proofBody(now.detail));
  const mine = amounts(proofBody(before.summary));
  return without(amounts(edit.old), amounts(edit.new)).some(
    value => mine.includes(value) && !(holds(was, value) && !holds(is, value))
  );
}

/** The names the `[[links]]` of the text point at: the last part of the path, without heading or alias. */
export function linkedNames(text: string): Set<string> {
  return new Set(
    [...proofBody(text).matchAll(/\[\[([^\]|#\n]+)/g)].map(match =>
      match[1].trim().split("/").pop()!.replace(/\.md$/, "")
    )
  );
}

/** A card the edited card cites, as it is now; `next` is what the same reply puts in it. */
export interface CitedCard extends NoteText {
  next: readonly string[];
}

/** A number below 100 without decimals (60 guests, 30%) stands in many cards by chance. */
const telling = (value: number): boolean => Math.abs(value) >= 100 || !Number.isInteger(value);

/**
 * The edit takes out a number the cited card has now as its own (not on a line that itself cites a card) and puts in one it does not
 * have. `trusted` are the texts of the cards the user changed: their numbers may replace an older one.
 */
export function leavesCited(edit: Change, cited: readonly CitedCard[], trusted: readonly NoteText[]): boolean {
  const before = amounts(edit.old);
  const after = amounts(edit.new);
  const gone = without(before, after).filter(telling);
  const came = without(after, before);
  if (!gone.length || !came.length) return false;
  const known = trusted.flatMap(note => amounts(`${proofBody(note.summary)}\n${proofBody(note.detail)}`));
  if (came.every(value => holds(known, value))) return false;
  return cited.some(card => {
    const text = `${proofBody(card.summary)}\n${proofBody(card.detail)}`;
    const own = amounts(
      text
        .split("\n")
        .filter(line => !line.includes("[["))
        .join("\n")
    );
    const all = [...amounts(text), ...card.next.flatMap(amounts)];
    return gone.some(value => holds(own, value)) && came.some(value => telling(value) && !holds(all, value));
  });
}

/** The edit changes a number (one that only adds or rewords is not held back with the others). */
export const changesNumber = (edit: Change): boolean => without(amounts(edit.old), amounts(edit.new)).length > 0;
