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
 * The edit takes a number out of a summary the user changed. It may go when the Detail had it (`before`) and no longer has it (`now`): the
 * Detail went first. `sure` false (an older note: the program cannot tell whether the summary or the Detail is the user's): it may also
 * go for a worked-out number the Detail does not show, since a number changed back stands in the older Detail.
 */
export function dropsOwnNumber(
  before: NoteText,
  now: NoteText,
  edit: Change & { calc: readonly string[] },
  sure: boolean
): boolean {
  if (!proofBody(now.summary).includes(edit.old)) return false;
  const was = amounts(proofBody(before.detail));
  const is = amounts(proofBody(now.detail));
  const mine = sure ? amounts(proofBody(before.summary)) : ownNumbers(before);
  const came = without(amounts(edit.new), amounts(edit.old));
  if (!sure && edit.calc.length && came.length && !came.some(value => holds(is, value))) return false;
  return without(amounts(edit.old), amounts(edit.new)).some(
    value => mine.includes(value) && !(holds(was, value) && !holds(is, value))
  );
}

const sentences = (text: string): string[] => text.split(/(?<=[。！？!?])|\n/);
/** The sentences (or table rows) of the note the passage stands in. */
export function sentenceOf(note: NoteText, old: string): string {
  const text = [note.summary, note.detail].map(proofBody).find(part => part.includes(old)) ?? "";
  const from = text.indexOf(old);
  let at = 0;
  let out = "";
  for (const part of text.split(/(?<=[。！？!?\n])/)) {
    if (at < from + old.length && at + part.length > from) out += part;
    at += part.length;
  }
  return out || old;
}

/** The names the `[[links]]` of the text point at: the last part of the path, without heading or alias. */
export function linkedNames(text: string): Set<string> {
  return new Set(
    [...text.matchAll(/\[\[([^\]|#\n]+)/g)].map(match => match[1].trim().split("/").pop()!.replace(/\.md$/, ""))
  );
}

/** A card the number of the edited passage is cited from, as it is now; `next` is what the same reply puts in it. */
export interface CitedCard extends NoteText {
  next: readonly string[];
}

/** A number below 100 without decimals (60 guests, 30%) stands in many cards by chance. */
const telling = (value: number): boolean => Math.abs(value) >= 100 || !Number.isInteger(value);
const proof = (note: NoteText): string => `${proofBody(note.summary)}\n${proofBody(note.detail)}`;
/** "see [[a card]]": the number is that card's. ("worked out from [[a card]]" is the card's own.) */
const QUOTE = /(?:見|见|\bsee)\s*\[\[/i;

/**
 * The edit takes out a number the cited card has now as its own and puts in one it does not have. `trusted` are the cards the user
 * changed: a number of theirs (not one they cite) may replace an older one.
 */
export function leavesCited(edit: Change, cited: readonly CitedCard[], trusted: readonly NoteText[]): boolean {
  const before = amounts(edit.old);
  const after = amounts(edit.new);
  const gone = without(before, after).filter(telling);
  const came = without(after, before);
  if (!gone.length || !came.length) return false;
  const known = trusted.flatMap(note =>
    sentences(proof(note)).flatMap(part => (part.includes("[[") ? [] : amounts(part)))
  );
  if (came.every(value => holds(known, value))) return false;
  return cited.some(card => {
    const own = sentences(proof(card)).flatMap(part => (QUOTE.test(part) ? [] : amounts(part)));
    const all = [...amounts(proof(card)), ...card.next.flatMap(amounts)];
    return gone.some(value => holds(own, value)) && came.some(value => telling(value) && !holds(all, value));
  });
}

/** The digits of a text's numbers as written ("31.2", "395000"), whatever their unit. */
const digits = (text: string): string[] =>
  (text.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(item => String(Number(item)));

/**
 * The edits of one card that rest on a number `refused` brought in: they bring it in too, or a calculation of the reply that uses it
 * gives their number.
 */
export function restsOn<T extends Change & { calc: readonly string[] }>(
  edits: readonly T[],
  refused: readonly T[]
): T[] {
  const came = (edit: T): string[] => digits(edit.new).filter(item => !digits(edit.old).includes(item));
  const bad = new Set(refused.flatMap(came));
  const calcs = edits.flatMap(edit => edit.calc.map(digits));
  for (let size = -1; size !== bad.size;) {
    size = bad.size;
    for (const calc of calcs)
      if (calc.slice(0, -1).some(item => bad.has(item) && telling(Number(item)))) bad.add(calc[calc.length - 1]);
  }
  return edits.filter(edit => refused.includes(edit) || came(edit).some(item => bad.has(item)));
}
