/**
 * Two checks of a tree proofread edit that need more than the edit's own card and family: a number the user put in a summary, and a
 * number another card is the source of. Pure, no AI.
 */
import { amountsIn, noteAmounts } from "../../evidence-tokens";
import { CALC_CONSTANTS, roundsTo } from "../../calc-check";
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

/** Whose summary it is: `all` its numbers are the user's (a hash says so), or only those the Detail lacks; `calc`: one may go for a worked-out number. */
export interface UserSummary {
  all: boolean;
  calc: boolean;
}

/**
 * The edit takes a number out of a summary the user changed. It may go when the Detail had it (`before`) and no longer has it (`now`): the
 * Detail went first. With `calc` it may also go for a worked-out number the Detail does not show, since a number changed back stands in the
 * older Detail.
 */
export function dropsOwnNumber(
  before: NoteText,
  now: NoteText,
  edit: Change & { calc: readonly string[] },
  whose: UserSummary
): boolean {
  if (!proofBody(now.summary).includes(edit.old)) return false;
  const was = amounts(proofBody(before.detail));
  const is = amounts(proofBody(now.detail));
  const mine = whose.all ? amounts(proofBody(before.summary)) : ownNumbers(before);
  const came = without(amounts(edit.new), amounts(edit.old));
  if (whose.calc && edit.calc.length && came.length && !came.some(value => holds(is, value))) return false;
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

/**
 * The footnotes of the note that are only a link to a card ("[^2]: [[Rent]]"), as marker → name; any other text in one is an outside
 * source. `cardOf` gives the name of the card at the link's target (or with the node id the footnote keeps), or nothing.
 */
export function cardNotes(
  note: NoteText,
  cardOf: (target: string, nodeId: string | undefined) => string | undefined
): Record<string, string> {
  const found = new Map<string, string>();
  // The lines right under a definition are part of it, and so are indented ones after a blank line.
  const definitions =
    /^ {0,3}\[(\^[^\]\n]+)\]:[ \t]*(.*(?:\n(?! {0,3}(?:\[\^[^\]\n]+\]:|#))[ \t]*\S.*|\n\n+(?! {0,3}\[\^[^\]\n]+\]:)[ \t]+\S.*)*)/gm;
  for (const [, mark, body] of `${note.summary}\n\n${note.detail}`.replace(/\r\n?/g, "\n").matchAll(definitions)) {
    const link = /^\[\[([^[\]|#\n]+)(?:[|#][^[\]\n]*)?\]\](?:%%vam-src:([^:%\n]+):[^%\n]*%%)?$/.exec(body.trim());
    found.set(mark, (link && !found.has(mark) && cardOf(link[1].trim().replace(/\.md$/, ""), link[2])) || "");
  }
  return Object.fromEntries([...found].filter(([, name]) => name));
}

/** The text with each card footnote as `see` writes it; the others stay. */
export const withCardNotes = (text: string, notes: Record<string, string>, see: (name: string) => string): string =>
  text.replace(/\[(\^[^\]\n]+)\](?!:)/g, (all, mark: string) => (Object.hasOwn(notes, mark) ? see(notes[mark]) : all));

/** A card the number of the edited passage is cited from, as it is now; `next` is what the same reply puts in it. */
export interface CitedCard extends NoteText {
  next: readonly string[];
}

/** The text with every number as one sign. */
const shape = (text: string): string => text.replace(/\d[\d,]*(?:\.\d+)?/g, "#");
/** A number below 100 without decimals (60 guests, 30%) stands in many cards by chance. */
const telling = (value: number): boolean => Math.abs(value) >= 100 || !Number.isInteger(value);
/** "this page's own estimate": the number is the card's, whatever cards the sentence links to. "The rent this page uses" is quoted. */
const OWN_NUMBER =
  /(?:本[頁页卡文]|[這这](?:一)?[頁页]|[這这][張张]卡|\bthis (?:page|card|note)(?:'s)?)[^。；;，,|[\]\d]{0,6}(?:[試试推估][算計计]|estimates?|calculat\w+|work(?:s|ed) out)[^。；;，,|[\]\d]{0,6}\d[\d,.]*(?:\s*[-–—~～至到]\s*\d[\d,.]*)?\s*(?:[百千]?[萬万億亿]|千)?/gi;
const proof = (note: NoteText): string => `${proofBody(note.summary)}\n${proofBody(note.detail)}`;
/** "see [[a card]]": the number is that card's. ("worked out from [[a card]]" is the card's own.) */
const QUOTE = /(?:見|见|\bsee)\s*\[\[/i;

/** `read` once per note object (a changed note is a new object): every edit of a reply asks the same cards again. */
export function oncePerNote<T>(read: (note: NoteText) => T): (note: NoteText) => T {
  const known = new WeakMap<NoteText, { value: T }>();
  return note => {
    let found = known.get(note);
    if (!found) known.set(note, (found = { value: read(note) }));
    return found.value;
  };
}
const amountSentences = oncePerNote(note => sentences(proof(note)).map(text => ({ text, has: amounts(text) })));
/** All the numbers of a card, and its own: not those of a sentence that says "see [[a card]]". */
const shownAmounts = oncePerNote((note): readonly number[] => amounts(proof(note)));
const ownAmounts = oncePerNote((note): readonly number[] =>
  amountSentences(note).flatMap(part => (QUOTE.test(part.text) ? [] : part.has))
);

/**
 * The edit takes out a number the cited card has now as its own and puts in one it does not have. `trusted` are the cards the user
 * changed: a number of theirs (not one they cite) may replace an older one. What is worked out from the card's numbers of now is its too.
 */
export function leavesCited(
  edit: Change & { calc?: readonly string[] },
  cited: readonly CitedCard[],
  trusted: readonly NoteText[]
): boolean {
  const before = amounts(edit.old);
  const after = amounts(edit.new);
  const own = (edit.old.match(OWN_NUMBER) ?? []).flatMap(amounts);
  const gone = without(before, after).filter(value => telling(value) && !own.includes(value));
  const came = without(after, before);
  if (!gone.length || !came.length) return false;
  const known = trusted.flatMap(note =>
    amountSentences(note).flatMap(part => (part.text.includes("[[") ? [] : part.has))
  );
  if (came.every(value => holds(known, value))) return false;
  return cited.some(card => {
    const own = ownAmounts(card);
    const all = [...shownAmounts(card), ...card.next.flatMap(amounts)];
    for (const calc of edit.calc ?? []) {
      const at = calc.lastIndexOf("=");
      const from = amounts(calc.slice(0, Math.max(at, 0))).filter(value => !CALC_CONSTANTS.includes(value));
      if (from.length && from.every(value => holds(all, value))) all.push(...amounts(calc.slice(at + 1)));
    }
    const wrong = (value: number): boolean => came.includes(value) && telling(value) && !holds(all, value);
    const mine = (value: number): boolean => gone.includes(value) && holds(own, value);
    // Number by number where only the numbers differ: beside the card's figure a row has others (a middle, a share).
    const [was, is] = [edit.old, edit.new].map(text => amountsIn(text).map(Number));
    if (shape(edit.old) === shape(edit.new) && was.length === is.length)
      return was.some((value, at) => mine(value) && wrong(is[at]));
    return gone.some(mine) && came.some(wrong);
  });
}

/**
 * The edit takes out a number that card X has now as its own, and what it puts in (or works it out from) stands in the family only in
 * sentences that link to X, while X no longer has it: an old quote of X, wherever the edited card names X. What a calculation of the reply
 * (`calcs`, of the whole card) gives is no quote: the numbers it starts from are looked at instead. A number it only starts from and that
 * the edited card (`mine`) had already in a sentence that does not link to X is the card's own.
 */
export function takesOldQuote(
  edit: Change & { calc: readonly string[] },
  family: readonly NoteText[],
  cardsIn: (sentence: string) => readonly CitedCard[],
  calcs: ReadonlyArray<readonly string[]> = [edit.calc],
  mine: NoteText = { summary: "", detail: "" }
): boolean {
  const gone = without(amounts(edit.old), amounts(edit.new)).filter(telling);
  const came = without(amounts(edit.new), amounts(edit.old));
  if (!gone.length || !came.some(telling)) return false;
  const parts = family.flatMap(amountSentences);
  const results = calcs.flat().flatMap(calc => amounts(calc.slice(calc.lastIndexOf("=") + 1)));
  const from = without([...came, ...amounts(edit.calc.join("\n"))].filter(telling), results);
  return from.some(value => {
    const where = parts.filter(part => holds(part.has, value) || part.has.includes(value));
    if (!where.length || !where.every(part => part.text.includes("[["))) return false;
    const has = came.includes(value) ? [] : amountSentences(mine).filter(part => part.has.includes(value));
    return [...new Set(where.flatMap(part => cardsIn(part.text)))].some(card => {
      const all = [...shownAmounts(card), ...card.next.flatMap(amounts)];
      const own = ownAmounts(card);
      if (has.some(part => !cardsIn(part.text).includes(card))) return false;
      return (
        !holds(all, value) && gone.some(old => holds(own, old)) && came.some(next => telling(next) && !holds(all, next))
      );
    });
  });
}

/** The sentence without the links that are no "see [[a card]]" (a comparison with a card is not where the number is from). */
export const quotesOnly = (sentence: string): string =>
  sentence.replace(
    /(?:((?:見|见|依|依據|依据|根據|根据|引用|\b(?:see|from|per))\s*)|(?<!\[))\[\[[^\]\n]*\]\]/gi,
    (all, see?: string) => (see ? all : "")
  );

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

/** The preview shows a number that the note had before the proofread and no longer has, exact or rounded. */
export function oldPreview(before: NoteText, now: NoteText, preview: string): boolean {
  const [was, is] = [before, now].map(note => amounts(proof(note)));
  return amounts(preview).some(value => holds(was, value) && !holds(is, value));
}
