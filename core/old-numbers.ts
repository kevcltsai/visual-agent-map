/**
 * Cards that still quote a number another card no longer has. A card's text changed (`before` is what it was); a sentence elsewhere that
 * links to it and still shows one of the numbers that went is behind. Pure, no AI: what the sentence should say now is not decided here.
 */
import { translateNote } from "../i18n";
import { amountsIn, noteAmounts } from "./evidence-tokens";
import { oncePerNote, withCardNotes } from "./steps/tree-proof/guards";
import { cardCiter, type CitableCard } from "./steps/tree-proof/judge";
import { proofBody, type NoteText } from "./steps/research-proof/step";

export type NumberCard = CitableCard & NoteText;

export interface OldQuote {
  /** The card that still shows the number, and the card it is from. */
  card: string;
  source: string;
  sentence: string;
  /** The numbers that went, as plain amounts. */
  amounts: number[];
}

const body = oncePerNote(note => `${proofBody(note.summary)}\n${proofBody(note.detail)}`);
const amountsOf = (text: string): number[] => [...noteAmounts(text)].map(Number);
const ownAmounts = oncePerNote((note): ReadonlySet<number> => new Set(amountsOf(body(note))));
/** A whole number below 100 (60 guests, 30%) stands in many cards by chance: it does not tell that a sentence is behind. */
const telling = (value: number): boolean => Math.abs(value) >= 100 || !Number.isInteger(value);
const SENTENCES = /(?<=[。！？!?])|\n/;

/** The telling numbers that stood in the card's text and do not any more. */
export const goneNumbers = (before: NoteText, now: NoteText): number[] =>
  [...ownAmounts(before)].filter(value => telling(value) && !ownAmounts(now).has(value));

/** The parts of a sentence between its links, each with the links right after it (those before it, when none follow). */
function linkedPlaces(sentence: string): Array<{ text: string; links: string }> {
  const parts = sentence.split(/((?:(?<!\[)\[\[[^\]\n]*\]\][\s、,，和及與与]*)+)/);
  return parts.flatMap((text, at) => (at % 2 ? [] : [{ text, links: parts[at + 1] ?? parts[at - 1] ?? "" }]));
}

/** What each card may still be quoted with: the changed ones, and those a run wrote; of a card that is both, all of it. */
export function saidBefore(
  changed: ReadonlyMap<string, readonly NoteText[]>,
  written: ReadonlyMap<string, readonly NoteText[]>
): Map<string, readonly NoteText[]> {
  const before = new Map(changed);
  for (const [id, was] of written) before.set(id, [...(before.get(id) ?? []), ...was]);
  return before;
}

/** `before`: the texts each changed card had when the cards that quote it were written. `only`: the one card to look in. */
export function oldQuotes(
  cards: readonly NumberCard[],
  before: ReadonlyMap<string, readonly NoteText[]>,
  only?: string
): OldQuote[] {
  const sources = cards.flatMap(card => {
    const gone = (before.get(card.id) ?? []).flatMap(was => goneNumbers(was, card));
    return gone.length ? [{ card, gone: new Set(gone) }] : [];
  });
  if (!sources.length) return [];
  const { citedIn, notesOf } = cardCiter(cards);
  const byId = new Map(cards.map(card => [card.id, card]));
  /** The card has the number in a sentence that does not take it from `source`. */
  const hasOwn = (id: string, value: number, source: string): boolean => {
    const card = byId.get(id);
    if (!card || !ownAmounts(card).has(value)) return false;
    const notes = notesOf(card);
    return body(card)
      .split(SENTENCES)
      .some(
        sentence =>
          amountsOf(sentence).includes(value) &&
          !citedIn(withCardNotes(sentence, notes, name => `[[${name}]]`)).includes(source)
      );
  };
  return cards.flatMap(card => {
    if (!card.researched || (only !== undefined && card.id !== only)) return [];
    const text = `${card.summary}\n${card.detail}`;
    // Reading the sentences of every card takes long on a big map; a card that never names a source needs none of it.
    const named = sources.filter(
      ({ card: source }) =>
        source.id !== card.id && [source.title, source.file].some(name => name && text.includes(name))
    );
    if (!named.length) return [];
    const notes = notesOf(card);
    return body(card)
      .split(SENTENCES)
      .flatMap(sentence => {
        const has = amountsOf(sentence);
        const old = named.filter(({ gone }) => has.some(value => gone.has(value)));
        if (!old.length) return [];
        const linked = withCardNotes(sentence, notes, name => `[[${name}]]`);
        const cited = new Set(citedIn(linked));
        /** Every time the number stands here it is that of another card, by the link next to it, and that card has it now as its own. */
        const others = (source: string, value: number): boolean => {
          const places = linkedPlaces(linked).filter(place => amountsIn(place.text).map(Number).includes(value));
          return (
            places.length > 0 &&
            places.every(place =>
              citedIn(place.links).some(id => id !== source && id !== card.id && hasOwn(id, value, source))
            )
          );
        };
        return old
          .filter(({ card: source }) => cited.has(source.id))
          .map(({ card: source, gone }) => ({
            card: card.id,
            source: source.id,
            sentence: sentence.trim(),
            amounts: has.filter(value => gone.has(value) && !others(source.id, value))
          }))
          .filter(quote => quote.amounts.length);
      });
  });
}

/** A number as written in a card, and what stands in its place now (nothing when no number there clearly follows it). */
export interface NumberChange {
  was: string;
  now?: string;
}

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
const SCALE = String.raw`(?:[百千]?[萬万億亿]|千)?`;
const UNIT = String.raw`(?:元|[%％]|人次|人|杯|坪|個月|个月|年|倍|天|小時|小时)?`;
const WRITTEN = new RegExp(
  String.raw`${NUMBER}\s*${SCALE}\s*${UNIT}(?:\s*[-–—~～至到]\s*${NUMBER}\s*${SCALE}\s*${UNIT})?`,
  "g"
);

interface Written {
  text: string;
  amounts: number[];
  /** What it counts: the signs after its last digit. */
  unit: string;
  range: boolean;
  /** The words around it, in pairs of letters. */
  words: Set<string>;
}
const written = oncePerNote((note): Written[] =>
  body(note)
    .split("\n")
    .flatMap(line => {
      const plain = line.replace(/\[\^[^\]]*\]|(?<!\[)\[\[[^\]]*\]\]|https?:\/\/\S+/g, " ");
      return [...plain.matchAll(WRITTEN)].map(match => {
        const text = match[0].trim();
        const around = `${plain.slice(Math.max(0, match.index - 16), match.index)} ${plain.slice(match.index + match[0].length, match.index + match[0].length + 6)}`;
        const letters = [...around.toLowerCase().replace(/[\d\s\p{P}\p{S}]+/gu, "")];
        return {
          text,
          amounts: amountsIn(text).map(Number),
          unit: /(?<![^\d])[^\d]*$/.exec(text)![0].replace(/\s/g, ""),
          range: /\d[^\d.,]*[-–—~～至到]\s*\d/.test(text),
          words: new Set(letters.slice(1).map((letter, at) => letters[at] + letter))
        };
      });
    })
);
/** One number of a text; `off`: how far a rounded one ("0.24萬" for 2,380) may be from what it stands for. */
interface Single {
  value: number;
  unit: string;
  off: number;
}
/** What it counts, without 萬 and 億; "4.8萬" alone is money. */
const counts = ({ unit }: Written): string =>
  unit.replace(/[百千萬万億亿]/g, "") || (/[萬万億亿]/.test(unit) ? "元" : "");
const singles = (item: Written): Single[] => {
  const last = /(?<!\d,*)(\d[\d,]*(?:\.(\d+))?)\s*[百千]?[萬万億亿]\D*$/.exec(item.text);
  const shown = last ? Number(last[1].replace(/,/g, "")) : 0;
  // In one card a small number says enough when it counts the same thing: 23 cups in the text and in the summary.
  return item.amounts
    .filter(value => telling(value) || counts(item))
    .map(value => {
      const off =
        last && shown ? (0.5 * 10 ** -(last[2] ?? "").length * item.amounts[item.amounts.length - 1]) / shown : 0;
      // One that may be off by more says too little.
      return { value, unit: counts(item), off: off <= value * 0.05 ? off : 0 };
    });
};
const alikeUnits = (a: Single, b: Single): boolean =>
  a.unit === b.unit || (telling(a.value) && telling(b.value) && (!a.unit || !b.unit));
const sameNumber = (a: Single, b: Single, off = 0): boolean =>
  alikeUnits(a, b) && Math.abs(a.value - b.value) <= off + 1e-9 * Math.abs(a.value);

/**
 * The sentences a changed card left alone that show a number it took out of another one. Two numbers that are the same are not always the
 * same thing (the rent, and what a second shop would cost), so this only tells where to look; it never decides about the card. Another
 * way to write it ("0.24萬" for 2,380) counts only in the summary, which says what the text says. `held`: the sentence quotes a card that
 * has this number now. `quoted`: the old numbers of other cards it had, which may also stand in a new sentence ("less than the 354,000 of before").
 */
export function maybeOld(
  was: NoteText,
  now: NoteText,
  held: (sentence: string, amounts: number[]) => boolean,
  quoted: ReadonlySet<number> = new Set()
): { summary: string[]; detail: string[] } {
  const sentences = (text: string): string[] => proofBody(text).split(SENTENCES).filter(Boolean);
  const numbers = (list: string[]): Single[] =>
    list.flatMap(sentence => written({ summary: "", detail: sentence }).flatMap(singles));
  const all = (note: NoteText): string[] => [...sentences(note.summary), ...sentences(note.detail)];
  const [before, after] = [was, now].map(all);
  const [had, has] = [new Set(before), new Set(after)];
  const fresh = numbers(after.filter(sentence => !had.has(sentence)));
  const old = numbers(before.filter(sentence => !has.has(sentence)));
  const gone = old.filter(item => !fresh.some(other => sameNumber(item, other)));
  // Taken out with nothing in its place: a shorter text, no other number.
  const came = fresh.filter(item => !old.some(other => sameNumber(item, other)));
  const replaced = [
    ...gone.filter(item => came.some(other => alikeUnits(item, other))),
    ...old.filter(item => quoted.has(item.value))
  ];
  const left = (text: string, rounded: boolean): string[] =>
    sentences(text).filter(
      sentence =>
        had.has(sentence) &&
        numbers([sentence]).some(
          item =>
            replaced.some(other => sameNumber(other, item, rounded ? item.off : 0)) && !held(sentence, [item.value])
        )
    );
  return { summary: left(now.summary, true), detail: left(now.detail, false) };
}

const unmarked = (text: string): string => text.replace(/\*\*|==/g, "");
/**
 * What a preview in its own words needs to follow the changed numbers: each of its lines that has one, and the line with the new one.
 * Only a number that one edit replaced at its place, the words around it staying the same, that always became the same new one, and that
 * the text has nowhere any more. With one it can not be sure of there is nothing: a preview follows as a whole or stays as it was.
 */
export function previewNumberEdits(
  preview: string,
  edits: ReadonlyArray<{ old: string; new: string }>,
  now: NoteText
): Array<{ old: string; new: string }> {
  const tokens = (text: string): Written[] => written({ summary: "", detail: unmarked(text) });
  const key = (item: Written): string => `${item.amounts.join()} ${counts(item)}`;
  const stands = new Set(tokens(`${now.summary}\n${now.detail}`).map(key));
  const pairs = new Map<string, string | null>();
  let certain = true;
  for (const edit of edits) {
    const [was, is] = [edit.old, edit.new].map(tokens);
    const [words, wordsNow] = [edit.old, edit.new].map(text => unmarked(text).replace(WRITTEN, "#").replace(/\s/g, ""));
    const fits = words === wordsNow && was.length === is.length;
    was.forEach((item, at) => {
      // In a sentence written anew, a number it still has did not change.
      if (!fits && is.some(other => key(other) === key(item))) return;
      const next = !fits || (is[at].text !== item.text && stands.has(key(item))) ? null : is[at].text;
      const known = pairs.get(key(item));
      pairs.set(key(item), known !== undefined && known !== next ? null : next);
    });
  }
  const lines = preview.split("\n").flatMap(line => {
    const next = line.replace(WRITTEN, match => {
      const [item] = tokens(match);
      const to = item && (counts(item) || item.amounts.some(telling)) ? pairs.get(key(item)) : undefined;
      if (to === null) certain = false;
      return to ? match.replace(match.trim(), () => to) : match;
    });
    return next === line ? [] : [{ old: line, new: next }];
  });
  return certain ? lines : [];
}

const alike = (a: Written, b: Written): number => {
  const same = [...a.words].filter(word => b.words.has(word)).length;
  return same / Math.max(1, Math.min(a.words.size, b.words.size));
};
/** Two estimates of one thing are mostly close: ranges overlap, single numbers are within half as much again. */
const near = (a: Written, b: Written): boolean =>
  a.range
    ? Math.max(a.amounts[0], b.amounts[0]) <= Math.min(a.amounts[1], b.amounts[1])
    : Math.max(a.amounts[0], b.amounts[0]) <= 1.5 * Math.min(a.amounts[0], b.amounts[0]);
/** How much of the words around a number must be the same for one to be shown as the other's successor: a close one, one far off. */
const ALIKE = 0.2;
const ALIKE_FAR = 0.7;

/** How many of these numbers the card has. */
export const numbersIn = (note: NoteText, amounts: readonly number[]): number =>
  amounts.filter(value => ownAmounts(note).has(value)).length;

/** The quoted numbers that went, as the card wrote them, each with what it says there now; the summary's first. */
export function numberChanges(before: NoteText, now: NoteText, quoted: readonly number[]): NumberChange[] {
  const same = (a: Written, b: Written): boolean => a.amounts.join() === b.amounts.join();
  const were = written(before);
  const are = written(now);
  const came = are.filter(item => !were.some(other => same(item, other)));
  const gone = were.filter(item => !are.some(other => same(item, other)));
  // A number stands in more than one place: the two places that read most alike count.
  const score = (a: Written, b: Written): number =>
    Math.max(
      ...were
        .filter(item => same(item, a))
        .flatMap(item => came.filter(other => same(other, b)).map(other => alike(item, other)))
    );
  const wanted = new Set(quoted);
  const changes: NumberChange[] = [];
  for (const item of were) {
    // A longer way to write a number that is already in the list (31.2 beside 31.2–39.5) is no second change.
    if (!item.amounts.some(value => wanted.has(value))) continue;
    for (const value of item.amounts) wanted.delete(value);
    const [best] = came
      .filter(other => other.unit === item.unit && other.range === item.range)
      .map(other => ({ other, close: near(item, other), score: score(item, other) }))
      .filter(({ close, score }) => score >= (close ? ALIKE : ALIKE_FAR))
      .sort((a, b) => Number(b.close) - Number(a.close) || b.score - a.score);
    // One far off may be the successor of another number that went: then none is shown.
    const own =
      best &&
      (best.close ||
        !gone.some(other => !same(other, item) && other.range === item.range && score(other, best.other) > best.score));
    changes.push({ was: item.text, ...(own ? { now: best.other.text } : {}) });
  }
  return changes;
}

const REASONS = [
  "note.conclusion_changed_0_1_2",
  "note.conclusion_removed_0_1",
  "note.detail_example_removed_0_1"
] as const;
/** The three lines of the update log that give a reason, in any language the note may have: the last place is the reason. */
const reasonLines = (["zh-TW", "en"] as const).flatMap(language =>
  REASONS.map(key => {
    const parts = translateNote(language, key).split(/\{\d\}/);
    return new RegExp(
      parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)") + "(?=[；;。]|$)",
      "g"
    );
  })
);

/** Why the AI took one of these numbers out, as it wrote in the lines the update log got since; undefined when it gave no reason. */
export function reasonFor(before: NoteText, now: NoteText, quoted: readonly number[]): string | undefined {
  const old = new Set(before.detail.split("\n"));
  for (const line of now.detail.split("\n")) {
    if (old.has(line) || !/\d{4}-\d{2}-\d{2}/.test(line)) continue;
    for (const form of reasonLines)
      for (const match of line.matchAll(form)) {
        const was = match[1];
        const why = match[match.length - 1];
        if (match.length > 2 && amountsOf(was).some(value => quoted.includes(value))) return why.trim();
      }
  }
  return undefined;
}
