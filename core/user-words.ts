/**
 * Which words of a card are the user's, and the promise that no AI write loses them.
 *
 * VAM keeps a short code of every sentence the AI wrote (core/user-words-store.ts), and of every sentence nobody knows the writer
 * of. A sentence with neither is one the user added or changed. An AI write that leaves such a sentence out gets it back, word for word, from
 * the program: nothing here depends on the AI doing as it was told.
 */
import { ordersIn, type Order } from "./asked-orders";
import { isNewSourcesHeading, isResearchNotesHeading } from "../ai/section-aliases";
import { NOTE_LANGUAGES, translateNote, type ContentLanguage } from "../i18n";
import { NOTE_PARTS } from "./book-pipeline/book-notes";
import { isUpdateLogHeading, withoutHiddenCallouts } from "./book-pipeline/note-sections";
import { contentHash } from "./content-hash";
import { isPlaceholder } from "./note-placeholder";
import { sentencesOf } from "./source-number-check";
import { footnoteDefinitions, remapFootnotes } from "./steps/task/merge-check";

export type WordsOwner = "ai" | "user" | "unsure";
/** The codes of the sentences the AI wrote and of those nobody knows the writer of. */
export interface WordsRecord {
  ai: ReadonlySet<string>;
  unsure: ReadonlySet<string>;
}

const CODE = 6;
const STORED = /^v1:((?:[\w-]{6})*)(?:\.((?:[\w-]{6})*))?$/;
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** 36 bits of the hash as six characters. */
function codeOf(words: string): string {
  const bits = parseInt(contentHash(words).slice(-9), 16);
  let out = "";
  for (let at = CODE - 1; at >= 0; at--) out += DIGITS[Math.floor(bits / 64 ** at) % 64];
  return out;
}

export function readWordsRecord(value: unknown): WordsRecord | undefined {
  const match = typeof value === "string" ? STORED.exec(value) : null;
  if (!match) return undefined;
  const codes = (text = ""): Set<string> => new Set(text.match(/.{6}/g) ?? []);
  return { ai: codes(match[1]), unsure: codes(match[2]) };
}
export const storedWords = (record: WordsRecord): string =>
  `v1:${[...record.ai].join("")}${record.unsure.size ? `.${[...record.unsure].join("")}` : ""}`;

/** One sentence, heading, table row, picture or code block of a Detail. */
export interface WordsUnit {
  code: string;
  /** The words compared: no marks, spaces, source numbers or link targets. */
  words: string;
  /** As the note writes it, without the `>` of a quote. */
  raw: string;
  kind: "text" | "heading" | "row" | "block";
  /** The text of the heading it stands under. */
  under: string;
  /** The line it stands on (a block: its first), counted without what is left out. */
  line: number;
  /** The sentence before it in the same paragraph. */
  after?: string;
  /** The head and rule lines of its table. */
  head?: string[];
  /** The box of this module it stands in. */
  box?: "user" | "unsure";
  /** The reader's note of a picture book that stands on the whole of it. */
  noted?: string;
}

const TABLE_ROW = /^\s*\|/;
const TABLE_RULE = /^(?=[^-]*-)[\s:|-]*$/;
const HEADING = /^\s*(#{1,6})\s+(?!\s)(.+(?:(?<![\s#])|(?<=#)(?=\s+#))|)\s*(?:#+\s*)?$/;
const FOOTNOTE = /^\s*\[\^[^\]\s]+\]:/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const IMAGE_LINE = /^\s*(?:[-*+]\s+)?!(?:\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^\n]+\))\s*$/;
const LEAD = /^\s*(?:[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+)?/;
/** A comment somebody typed; those of the program begin with its own name. A picture book's `%%備註#1：…%%` goes when it is dealt with. */
const COMMENT = /%%(?!\s*vam-|備註#)([^%\n]+)%%/g;
/** The same in HTML. */
const HTML_COMMENT = /<!--(?!\s*(?:vam-|book-|visual-agent-map|aim-open-items))(.*?)-->/g;
/** The first line of a comment or a formula of several lines. */
const SPREAD = /^\s*(%%|\$\$)(?!\s*vam-|備註#)(?!.*\1)/;
const LINK = /(?:(?<!\[\[)!|(?<![![]))\[\[[^\]\n]*\]\]|(?<!\[)!?\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
const TARGET = /(?<!\[)\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|\]\(<?([^)>\s]+)/g;
/** A card linked by its name alone. */
const BARE_LINK = /(?<!\[)\[\[([^\]|\n]*)\]\]/g;
const URL = /https?:\/\/[^\s<>）)\]]+/g;

/** The words of a text as they are compared, so that formatting, renumbered sources and renamed cards are no change of the words. */
export function comparedWords(text: string): string {
  const plain = text
    .replace(/%%[^%\n]*%%|<!--.*?-->/g, "")
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(/(?<!\[)\[\[([^\]|\n]*)\|([^\]\n]*)\]\]/g, "$2")
    .replace(BARE_LINK, (_, card: string) => `\u2197${cardName(card)}`)
    .replace(/!\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1\u2197")
    .replace(/(?<!\[)\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/<\/?[a-z][^>\n]*>/gi, "")
    .replace(LEAD, "")
    .normalize("NFKC")
    .toLowerCase();
  const kept = (value: string): string =>
    value
      .replace(/\\/g, "")
      .replace(/[−–—](?=\d)/g, "-")
      .replace(/(?<=\d),(?=\d{3})/g, "")
      // A point in a number, a percent sign and a minus before a number are part of what is said.
      .replace(/(?!(?<=\d)[.:/-](?=\d)|[%‰]|(?<![\p{L}\p{N}])-(?=\d))(?!\?)[\p{P}\s`$|]|==/gu, "");
  const said = kept(plain.replace(URL, ""));
  // A line that is only links or an address says where they go.
  if (/[^\u2197]/.test(said)) return said;
  return targetsOf(text).join("+") || kept(plain);
}
/** Where the links and pictures of a text go, by name. */
const targetsOf = (text: string): string[] =>
  [...text.matchAll(TARGET)].map(([, card, address]) => fileName(card ?? address).replace(/\.md$/, ""));
const cardName = (target: string): string => fileName(target).replace(/\.md$/, "");
const fileName = (target: string): string => {
  const path = target.split(/[?#]/)[0];
  return (
    path
      .replace(/(?<!\/)\/+$/, "")
      .split("/")
      .pop() || target
  )
    .trim()
    .toLowerCase();
};

const pictureName = (line: string): string => {
  const target = /!\[\[([^\]|\n]+)/.exec(line)?.[1] ?? /!\[[^\]\n]*\]\(<?([^)>\s]+)/.exec(line)?.[1] ?? line;
  return `!${fileName(target)}`;
};

const titlesOf = (key: "note.words_of_yours" | "note.words_of_before"): Set<string> =>
  new Set(NOTE_LANGUAGES.map(language => translateNote(language, key)));
const boxOf = (title: string): WordsUnit["box"] =>
  titlesOf("note.words_of_yours").has(title)
    ? "user"
    : titlesOf("note.words_of_before").has(title)
      ? "unsure"
      : undefined;
/** The line of a box that says after which sentence its next line stood; its sentence. */
function placeLine(line: string): string | undefined {
  for (const language of NOTE_LANGUAGES) {
    const [from, to] = translateNote(language, "note.words_after_0", "\u0000").split("\u0000");
    if (line.startsWith(from) && line.endsWith(to) && line.length > from.length + to.length)
      return line.slice(from.length, line.length - to.length);
  }
  return undefined;
}

/** Every unit of a Detail, in order. The picture book's hidden records and the definitions of the sources are no words of the note. */
export function wordsUnits(detail: string): WordsUnit[] {
  const lines = withoutHiddenCallouts(detail.replace(/\r\n/g, "\n").split("\n"));
  const units: WordsUnit[] = [];
  let under = "";
  let box: WordsUnit["box"];
  let quoted = false;
  let after: string | undefined;
  let head: string[] | undefined;
  let fence: { mark: string; from: number; lines: string[]; quoted: boolean } | undefined;
  let spread: { mark: string; from: number; lines: string[] } | undefined;
  const add = (
    kind: WordsUnit["kind"],
    raw: string,
    words: string,
    line: number,
    more: Partial<WordsUnit> = {}
  ): void => {
    if (words) units.push({ code: codeOf(words), words, raw, kind, under, line, ...(box ? { box } : {}), ...more });
  };
  const closeFence = (): void => {
    if (!fence) return;
    const inside = fence.lines.slice(1).filter(line => !FENCE.test(line));
    add("block", fence.lines.join("\n"), `\`${inside.join("\n").replace(/\s+/g, " ").trim()}`, fence.from);
    fence = undefined;
  };
  lines.forEach((whole, at) => {
    const quote = /^(?:\s{0,3}>[ \t]?)+/.exec(whole)?.[0] ?? "";
    const line = whole.slice(quote.length);
    // A quote that ends closes the code in it.
    if (fence?.quoted && !quote) closeFence();
    if (fence) {
      fence.lines.push(line);
      if (new RegExp(`^\\s*${fence.mark}+\\s*$`).test(line)) closeFence();
      return;
    }
    if (spread) {
      spread.lines.push(line);
      if (!line.includes(spread.mark)) return;
      const words = spread.lines.join(" ").replaceAll(spread.mark, "").replace(/\s+/g, " ").trim();
      add("block", spread.lines.join("\n"), words && `${spread.mark}${words}`, spread.from);
      spread = undefined;
      return;
    }
    if (!quote) box = undefined;
    const title = quote ? /^\s*\[![\w-]+\][+-]?[ \t]*(?![ \t])(.*\S|)\s*$/.exec(line) : null;
    if (title) {
      box = boxOf(title[1]);
      after = undefined;
      head = undefined;
      quoted = true;
      if (!box) add("heading", title[1], comparedWords(title[1]), at);
      return;
    }
    if (!!quote !== quoted) after = undefined;
    quoted = !!quote;
    const mark = FENCE.exec(line)?.[1];
    if (mark) {
      fence = { mark, from: at, lines: [line], quoted: !!quote };
      after = undefined;
      return;
    }
    const open = SPREAD.exec(line)?.[1];
    if (open && lines.slice(at + 1).some(later => later.includes(open))) {
      spread = { mark: open, from: at, lines: [line] };
      after = undefined;
      return;
    }
    if (!TABLE_ROW.test(line)) head = undefined;
    if (!line.trim()) {
      after = undefined;
      return;
    }
    if (FOOTNOTE.test(line)) {
      // A source is an address or a card; the words beside it are something somebody wrote down.
      const note = line.replace(FOOTNOTE, "").trim();
      const linked = /https?:\/\/|\[\[/.test(note);
      add("text", note, comparedWords(linked ? note.replace(LINK, "").replace(URL, "") : note), at);
      after = undefined;
      return;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      under = heading[2];
      after = undefined;
      add("heading", heading[2], comparedWords(heading[2]), at);
      return;
    }
    if (TABLE_ROW.test(line)) {
      after = undefined;
      if (TABLE_RULE.test(line)) {
        if (head?.length === 1) head = [head[0], line];
        return;
      }
      const first = !head;
      head ??= [line];
      const words = line
        .split(/(?<!\\)\|/)
        .map(comparedWords)
        .filter(Boolean)
        .join("|");
      add("row", line, words && `|${words}`, at, first ? {} : { head });
      return;
    }
    if (IMAGE_LINE.test(line)) {
      add("block", line, pictureName(line), at);
      return;
    }
    for (const [comment, said] of [...line.replace(NOTE_PARTS, "$1").matchAll(COMMENT), ...line.matchAll(HTML_COMMENT)])
      add("text", comment, comparedWords(said) && `%${comparedWords(said)}`, at);
    const place = box ? placeLine(line.trim()) : undefined;
    if (place !== undefined) {
      after = place;
      return;
    }
    if (isPlaceholder(line)) return;
    const notes = [...line.matchAll(NOTE_PARTS)].map(([, on, , note]) => ({ on: comparedWords(on), note }));
    // The mark of a picture ends no sentence, and a reader's note is none of its words.
    const plain = line
      .replace(/<!--.*?-->/g, "")
      .replace(NOTE_PARTS, "$1")
      .replaceAll("![", "\uE001[");
    for (const part of sentencesOf(plain)) {
      const sentence = part.replaceAll("\uE001[", "![");
      const words = comparedWords(sentence);
      // The end of a line through the sentence before.
      if (words === "~~" && units.length) {
        units[units.length - 1].raw += sentence.trim();
        continue;
      }
      const noted = notes.find(item => words && item.on.includes(words))?.note;
      add("text", sentence, words, at, { ...(after ? { after } : {}), ...(noted ? { noted } : {}) });
      if (words) after = sentence.trim();
    }
  });
  closeFence();
  return units;
}

export type OwnedUnit = WordsUnit & { owner: WordsOwner };
/** Who wrote each unit. `pure`: the whole Detail is what the AI last wrote, which says it for a note from before the record too. */
export function ownedUnits(detail: string, record: WordsRecord | undefined, pure = false): OwnedUnit[] {
  const units = wordsUnits(detail);
  const known = (code: string | undefined): boolean => !!code && !!(record?.ai.has(code) || record?.unsure.has(code));
  const renamed = record && !pure ? renamedCodes(units, unit => known(unit.code)) : undefined;
  return units.map(unit => {
    const owner = ownerOf(unit, record, pure);
    return { ...unit, owner: owner === "user" && !unit.box && known(renamed?.get(unit)) ? "unsure" : owner };
  });
}
function ownerOf(unit: WordsUnit, record: WordsRecord | undefined, pure: boolean): WordsOwner {
  if (unit.box) return unit.box;
  if (pure || record?.ai.has(unit.code)) return "ai";
  return !record || record.unsure.has(unit.code) ? "unsure" : "user";
}
/**
 * The codes the units that link a card by its name keep when that card gets another name: their words without the name, with how many of
 * the text's units say the same. So a renamed line may be the AI's or the user's, and one line more than the AI wrote is the user's.
 * `first`: the units counted before the others.
 */
function renamedCodes(units: readonly WordsUnit[], first: (unit: WordsUnit) => boolean): Map<WordsUnit, string> {
  const codes = new Map<WordsUnit, string>();
  const times = new Map<string, number>();
  const linked = units.filter(unit => !unit.box && unit.kind !== "block" && unit.words.includes("\u2197"));
  for (const unit of [...linked.filter(first), ...linked.filter(unit => !first(unit))]) {
    const words = [...unit.raw.matchAll(BARE_LINK)].reduce(
      (rest, [link]) => rest.replace(comparedWords(link), "\u2197"),
      unit.words
    );
    const nth = (times.get(words) ?? 0) + 1;
    times.set(words, nth);
    if (words !== unit.words) codes.set(unit, codeOf(`${words}\u2197${nth}`));
  }
  return codes;
}

/** Shorter words than this stand in other sentences by chance. */
export const HELD_MIN = 8;
const QUOTED = /[「『“"«]([^「」『』“”"«»]+)[」』”"»]/g;
/** The words of what a unit quotes. A sentence inside another one says the same only there: "no sign that …" and "… 5" change it. */
const quotesOf = (unit: WordsUnit): string[] =>
  unit.kind === "text"
    ? [...unit.raw.matchAll(QUOTED)].map(match => comparedWords(match[1])).filter(words => words.length >= HELD_MIN)
    : [];
/** Whether a text still says a unit: as a unit of its own, or word for word in a quote. */
function holds(units: readonly WordsUnit[]): (unit: WordsUnit) => boolean {
  const codes = new Set(units.map(unit => unit.code));
  const quoted = new Set(units.flatMap(quotesOf));
  return unit => codes.has(unit.code) || (unit.kind === "text" && quoted.has(unit.words));
}

/** The units of a text another one no longer says. */
export const missing = <T extends WordsUnit>(units: readonly T[], next: readonly WordsUnit[]): T[] => {
  const held = holds(next);
  return units.filter(unit => !held(unit));
};

export interface KeptWords {
  detail: string;
  /** The record of the text returned. */
  record: WordsRecord;
  /** The record of that text as it was saved, when saving formatted it. */
  recordOf(saved: string): WordsRecord;
  /** The user's units that were put back. */
  yours: WordsUnit[];
}

/**
 * The text of an AI write (`next`) over the note as it was (`before`), with every sentence of the user's it left out put back, and those
 * nobody knows the writer of in a folded box at the end. `asked`: what the user asked of their own sentences. `said`: the user's
 * own message; a sentence that stands in it word for word is theirs, whoever typed it into the note.
 */
export function keepUserWords(input: {
  before: string;
  record: WordsRecord | undefined;
  pure: boolean;
  next: string;
  language: ContentLanguage;
  asked?: Pick<AskedWords, "dropped" | "written">;
  said?: string;
  /** More text the write replaces: the old conclusion, the cards that were merged. Its sentences that are not the AI's are kept too. */
  also?: readonly { units: readonly OwnedUnit[]; text: string }[];
  /** Text beside the Detail that may hold a sentence: the new conclusion. */
  beside?: string;
}): KeptWords {
  const { before, language } = input;
  const more = input.also ?? [];
  const all = [...ownedUnits(before, input.record, input.pure), ...more.flatMap(item => item.units)];
  const old = all.filter(unit => unit.owner !== "ai");
  const ais = new Set(all.filter(unit => unit.owner === "ai").map(unit => unit.code));
  const told = comparedWords((input.said ?? "").replace(/\s+/g, " "));
  const known = new Set([...old.map(unit => unit.code), ...(input.asked?.written ?? [])]);
  const next = withoutForeign(input.next, unit => known.has(unit.code) || saidIn(told, unit));
  const held = holds([...wordsUnits(next), ...wordsUnits(input.beside ?? "")]);
  const seen = new Set<string>();
  const lost = old.filter(unit => {
    if (seen.has(unit.code) || input.asked?.dropped.has(unit.code) || held(unit)) return false;
    seen.add(unit.code);
    return true;
  });
  // Each text numbers its sources its own way.
  const texts = new Map(more.flatMap(item => item.units.map((unit): [WordsUnit, string] => [unit, item.text])));
  const definitions = new Map<string, Map<string, string>>();
  const definitionsOf = (unit: WordsUnit): Map<string, string> => {
    const text = texts.get(unit) ?? before;
    const found = definitions.get(text) ?? footnoteDefinitions(text);
    definitions.set(text, found);
    return found;
  };
  const quote = (units: readonly WordsUnit[], places: boolean): string[] =>
    boxLines(units, language, places, (line, unit) => remapFootnotes(line, definitionsOf(unit), next));
  const yours = lost.filter(unit => unit.owner === "user");
  let detail = next;
  const places = new Map<string, WordsUnit[]>();
  for (const unit of yours) places.set(unit.under, [...(places.get(unit.under) ?? []), unit]);
  for (const [under, units] of places) detail = intoBox(detail, "user", quote(units, true), under, language);
  const rest = lost.filter(unit => unit.owner === "unsure");
  // A heading of an older version with nothing left under it says nothing.
  const unsure = rest.filter(
    unit => unit.kind !== "heading" || rest.some(item => item.kind !== "heading" && item.under === unit.raw)
  );
  if (unsure.length) detail = intoBox(detail, "unsure", quote(unsure, false), undefined, language);
  const recordOf = (saved: string): WordsRecord => recordAfter(saved, old, input.said, input.asked?.written, ais);
  return { detail, record: recordOf(detail), recordOf, yours };
}

/** A Detail without the folded box of what an older version said, when nobody knows who wrote it. */
export function withoutEarlierText(detail: string): string {
  let inside = false;
  const lines = detail.split("\n").filter(line => {
    const title = /^>\s*\[![\w-]+\][+-]?\s*(?!\s)(.*\S|)\s*$/.exec(line)?.[1];
    if (title !== undefined) inside = boxOf(title) === "unsure";
    else if (!line.startsWith(">")) inside = false;
    return !inside;
  });
  return lines.length === detail.split("\n").length
    ? detail
    : lines
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/** Whether a message (its compared words) says a unit word for word. */
const saidIn = (message: string, unit: WordsUnit): boolean => {
  if (unit.kind === "heading" || unit.words.length < 4) return false;
  const at = message.indexOf(unit.words);
  // To ask whether something is so is not to say it.
  return at >= 0 && !/^[嗎吗呢?]/.test(message.slice(at + unit.words.length));
};

/**
 * A text whose paragraphs were put back as they were in `was`' place: a sentence of the user's that stands in the text again leaves the box
 * it was kept in.
 */
export function withoutReturned(was: string, now: string): string {
  const outside = (text: string): Set<string> =>
    new Set(wordsUnits(text).flatMap(unit => (unit.box ? [] : [unit.code])));
  const before = outside(was);
  const after = outside(now);
  return withoutForeign(now, unit => before.has(unit.code) || !after.has(unit.code));
}

/** The text without what an AI wrote into the boxes of others' words itself (a copy with a changed number): it is not theirs. */
function withoutForeign(next: string, known: (unit: WordsUnit) => boolean): string {
  const foreign = wordsUnits(next).filter(unit => unit.box && !known(unit));
  if (!foreign.length) return next;
  let lines = next.split("\n");
  for (const unit of foreign) {
    const raw = unit.raw.split("\n");
    const at = lines.findIndex(
      (line, from) =>
        line.startsWith(">") &&
        (raw.length > 1 ? raw.every((part, on) => lines[from + on]?.endsWith(part)) : line.includes(unit.raw))
    );
    if (at < 0) continue;
    const left = raw.length > 1 ? "" : lines[at].replace(unit.raw, "");
    lines.splice(at, raw.length, ...(/^[>\s]*$/.test(left) ? [] : [left]));
  }
  // A box with nothing left in it goes too.
  const heads = lines.map(line => !!boxOf(/^>\s*\[![\w-]+\][+-]?\s*(?!\s)(.*\S|)\s*$/.exec(line)?.[1] ?? ""));
  lines = lines.filter((line, at) => {
    if (!heads[at]) return true;
    const rest = lines.slice(at + 1);
    const end = rest.findIndex(item => !item.startsWith(">"));
    return (end < 0 ? rest : rest.slice(0, end)).some(item => {
      const text = item.replace(/^[>\s]+/, "");
      return !!text && placeLine(text) === undefined;
    });
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * The record of a text an AI or the program wrote over one whose units not by the AI were `old`. A sentence that quotes one of those
 * is of the same owner from then on: nothing else is left of it. `was`: the codes of the AI's own; to speak of one makes it nobody else's.
 */
function recordAfter(
  detail: string,
  old: readonly OwnedUnit[],
  said = "",
  written?: ReadonlySet<string>,
  was?: ReadonlySet<string>
): WordsRecord {
  const owners = new Map(old.map(unit => [unit.code, unit.owner]));
  const words = comparedWords(said.replace(/\s+/g, " "));
  const ai = new Set<string>();
  const unsure = new Set<string>();
  const units = wordsUnits(detail);
  for (const unit of units) {
    const owner =
      owners.get(unit.code) ?? unit.box ?? (written?.has(unit.code) ? "user" : undefined) ?? ownerWithin(unit, old);
    if (owner === "unsure") unsure.add(unit.code);
    else if (owner !== "user" && (was?.has(unit.code) || !saidIn(words, unit))) ai.add(unit.code);
  }
  const known = (unit: WordsUnit): boolean => ai.has(unit.code) || unsure.has(unit.code);
  for (const code of renamedCodes(units.filter(known), () => true).values()) ai.add(code);
  return { ai, unsure };
}

function ownerWithin(unit: WordsUnit, old: readonly OwnedUnit[]): WordsOwner | undefined {
  const quoted = quotesOf(unit);
  const within = quoted.length ? old.filter(item => item.kind === "text" && quoted.includes(item.words)) : [];
  return (within.find(item => item.owner === "user") ?? within[0])?.owner;
}

/**
 * The units of others that a step of the program or the AI took away: gone, and no sentence in their place. One that was only changed
 * is not among them.
 */
export function takenAway(before: readonly OwnedUnit[], now: string): OwnedUnit[] {
  const left = before.filter(unit => unit.owner !== "ai");
  if (!left.length) return [];
  const next = wordsUnits(now);
  const had = new Set(before.map(unit => unit.code));
  const made = next.filter(unit => !had.has(unit.code));
  return missing(left, next).filter(
    unit => !made.some(item => item.kind === unit.kind && sameSentence(unit.words, item.words))
  );
}

/** The record of a text put together from others: a sentence stays whose it was in the text it came from. */
export const joinedRecord = (detail: string, from: readonly (readonly OwnedUnit[])[]): WordsRecord => {
  const all = from.flat();
  const ai = new Set(all.filter(unit => unit.owner === "ai").map(unit => unit.code));
  const old = all.filter(unit => unit.owner !== "ai" && !ai.has(unit.code));
  return recordAfter(detail, old);
};

/** The record of a text the program changed in place (a chart, a number put right, a source renumbered): a changed sentence stays whose it was. */
export function recordOver(
  before: string,
  record: WordsRecord | undefined,
  pure: boolean,
  now: string,
  /** Which words became which, where that is known: a sentence changed beyond recognition stays whose it was too. */
  became: ReadonlyArray<{ old: string; new: string }> = []
): WordsRecord {
  const units = ownedUnits(before, record, pure);
  const left = units.filter(unit => unit.owner !== "ai");
  if (!left.length) return recordAfter(now, left);
  const had = new Set(units.map(unit => unit.code));
  const has = wordsUnits(now);
  const codes = new Set(has.map(unit => unit.code));
  const made = has.filter(unit => !had.has(unit.code));
  const moved = left
    .filter(unit => !codes.has(unit.code))
    .flatMap(unit => {
      const next =
        made.find(item => item.kind === unit.kind && sameSentence(unit.words, item.words)) ??
        made.find(item =>
          became.some(
            edit =>
              !!edit.new && unit.words.includes(comparedWords(edit.old)) && item.words.includes(comparedWords(edit.new))
          )
        );
      return next ? [{ ...unit, code: next.code }] : [];
    });
  return recordAfter(now, [...left, ...moved]);
}
/** Whether one is the other with a part of it changed: at least half of it, from both ends, is the same. */
function sameSentence(old: string, now: string): boolean {
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old[start] === now[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return (start + end) * 2 >= Math.max(old.length, now.length);
}

/** The units as lines of a box: the sentences of one line stay one line, the rows of one table one table. */
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
function boxLines(
  units: readonly WordsUnit[],
  language: ContentLanguage,
  places: boolean,
  remap: (line: string, unit: WordsUnit) => string
): string[] {
  const out: string[] = [];
  let last: WordsUnit | undefined;
  let table: string | undefined;
  for (const unit of units) {
    const sameLine = last?.kind === "text" && unit.kind === "text" && last.line === unit.line;
    if (sameLine) {
      out[out.length - 1] += remap(unit.raw, unit);
      last = unit;
      continue;
    }
    if (unit.kind === "row") {
      const head = unit.head?.length === 2 ? unit.head : undefined;
      if (!head || head[0] !== table) {
        if (out.length) out.push("");
        if (head) out.push(...head.map(line => remap(line, unit)));
      }
      table = head?.[0] ?? unit.raw;
      out.push(remap(unit.raw, unit));
      // The user's own table: its first row is the head, which needs its rule.
      if (!head)
        out.push(
          unit.raw
            .trim()
            .replace(/^\||\|$/g, "")
            .replace(/(?:\\.|[^|])+/g, " --- ")
            .replace(/^|$/g, "|")
        );
    } else {
      const item = LIST_ITEM.test(unit.raw);
      // A paragraph right under a list item would be read as part of it.
      if (table !== undefined || (!item && LIST_ITEM.test(out[out.length - 1] ?? ""))) out.push("");
      table = undefined;
      if (unit.kind === "block") {
        if (out.length) out.push("");
        out.push(...unit.raw.split("\n"), "");
      } else {
        if (places && unit.after && unit.after !== last?.raw.trim())
          out.push(translateNote(language, "note.words_after_0", oneLine(unit.after)));
        // A sentence from the middle of a line brings the space before it; a list item's is its level.
        const raw = item ? unit.raw : unit.raw.trimStart();
        out.push(unit.kind === "heading" ? `**${raw.replace(/\*\*/g, "")}**` : remap(raw, unit));
      }
    }
    last = unit;
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.filter((line, at) => line || out[at - 1]);
}
const oneLine = (text: string): string =>
  text
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(LEAD, "")
    .trim();

const isTail = (heading: string): boolean =>
  isNewSourcesHeading(heading) || isUpdateLogHeading(heading) || isResearchNotesHeading(heading);

/** Adds the lines to the box of this kind where they belong: at the end of the section `under`, else after the text, before the sources. */
function intoBox(
  detail: string,
  kind: "user" | "unsure",
  added: readonly string[],
  under: string | undefined,
  language: ContentLanguage
): string {
  const lines = detail.trimEnd().split("\n");
  const headings: { at: number; text: string }[] = [];
  let fence = "";
  lines.forEach((line, at) => {
    const mark = FENCE.exec(line)?.[1] ?? "";
    if (fence) {
      if (mark.startsWith(fence)) fence = "";
    } else if (mark) fence = mark;
    else {
      const heading = HEADING.exec(line);
      if (heading) headings.push({ at, text: heading[2] });
    }
  });
  const wanted = comparedWords(under ?? "");
  // Words that stood among the sources go before them.
  const found =
    under === undefined || isTail(under) ? -1 : headings.findIndex(item => comparedWords(item.text) === wanted);
  const tail = headings.find(item => isTail(item.text))?.at ?? lines.length;
  let end =
    found >= 0
      ? (headings[found + 1]?.at ?? lines.length)
      : under === ""
        ? Math.min(headings[0]?.at ?? tail, tail)
        : tail;
  while (end > 0 && !lines[end - 1].trim()) end--;
  const quote = added.map(line => (line ? `> ${line}` : ">"));
  // A box of this kind that ends right here takes the lines.
  let top = end;
  while (top > 0 && lines[top - 1].startsWith(">")) top--;
  const title = lines
    .slice(top, end)
    .filter(line => /^>\s*\[!/.test(line))
    .pop();
  const same = !!title && boxOf(/^>\s*\[![\w-]+\][+-]?\s*(?!\s)(.*\S|)\s*$/.exec(title)?.[1] ?? "") === kind;
  const block = same
    ? quote
    : [
        ...(end ? [""] : []),
        kind === "user"
          ? `> [!note] ${translateNote(language, "note.words_of_yours")}`
          : `> [!note]- ${translateNote(language, "note.words_of_before")}`,
        ...quote
      ];
  const rest = lines.slice(end);
  return [...lines.slice(0, end), ...block, ...(rest.length && rest[0].trim() ? [""] : []), ...rest].join("\n");
}

// ---- what the user asked for in the chat ----

const KEEP =
  /不要|不准|不必|不用|(?<![特個分類級性識差區])別(?!的|人|處)|(?<![特个分类级性识差区])别(?!的|人|处)|勿|保留|留著|留着|don['’]?t|do not|never|keep|leave|without/i;
const TAKE_AWAY = /刪|删|拿掉|去掉|移除|remove|delete|drop|take out/i;
const CHANGE =
  /改|換|换|翻(?:譯|译|成)|縮|缩|精簡|精简|短|潤|润|rephrase|reword|change|replace|translate|short|condense|simplif|trim|correct|fix|edit/i;
const COUNT: Record<string, number> = {
  一: 1,
  二: 2,
  兩: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
};
const nth = (text: string | undefined): number => (text ? (COUNT[text] ?? Number(text)) : 0);

/** The unit a message points at by its place ("最後一句", "第二段第一句"); undefined: it names no single one. */
function pointedAt(message: string, units: readonly WordsUnit[]): WordsUnit | undefined {
  const text = units.filter(unit => unit.kind === "text");
  const lines = [...new Set(text.map(unit => unit.line))];
  const place = /第\s*([一二兩两三四五六七八九十]|\d+)\s*段/.exec(message);
  if (/最[後后]一?段/.test(message)) return undefined;
  const from = place ? text.filter(unit => unit.line === lines[nth(place[1]) - 1]) : text;
  if (/最[後后]一?[句行]|last (?:sentence|line)/i.test(message)) return from[from.length - 1];
  const sentence = /第\s*([一二兩两三四五六七八九十]|\d+)\s*句/.exec(message);
  return sentence ? from[nth(sentence[1]) - 1] : undefined;
}

export interface AskedWords {
  /** The user's sentences the message asks, beyond doubt, to change or take away: they go, and undo brings them back. */
  dropped: ReadonlySet<string>;
  /** What stands in the place of a changed one: it is the user's too. */
  written: ReadonlySet<string>;
  /** The message asks for some change, but not clearly for these sentences: they stay, and the user is offered to let them go. */
  offer: boolean;
}

/**
 * What the user's message says of the user's own sentences the AI's text left out. They stay, unless the message orders the very change that
 * was made (core/asked-orders.ts): the order carried out on the old sentence has to give the new one. Read from the message and from what
 * really changed, never from what the AI says of it.
 */
export function askedWords(message: string, before: readonly OwnedUnit[], next: readonly WordsUnit[]): AskedWords {
  const dropped = new Set<string>();
  const written = new Set<string>();
  const orders = ordersIn(message);
  const held = holds(next);
  const lost = before.filter(unit => !held(unit));
  const old = new Set(before.map(unit => unit.code));
  const added = next.filter(unit => !old.has(unit.code));
  for (const unit of lost) {
    const now = added.find(
      item =>
        item.kind === unit.kind &&
        orders.some(order =>
          order.kind === "add"
            ? isAdded(order, unit, item, before)
            : order.kind === "change" &&
              item.under === unit.under &&
              isChanged(order, unit, item, before, lost.length === 1 && added.length === 1)
        )
    );
    if (!now) continue;
    dropped.add(unit.code);
    written.add(now.code);
  }
  if (lost.length === 1 && !added.length)
    if (orders.some(order => order.kind === "remove" && isNamed(order.what, lost[0], before)))
      dropped.add(lost[0].code);
  const offer = !KEEP.test(message) && (CHANGE.test(message) || TAKE_AWAY.test(message));
  return { dropped, written, offer };
}

/** Words that only point ("the number in this card's second sentence") and name nothing of what the sentence says. */
const POINTING =
  /第\s*(?:[一二兩两三四五六七八九十]|\d+)\s*[段句行]|最[後后]一?[段句行]|(?:我|你)(?:自己)?(?:寫|写)?的|(?:這|这|那|此|整)(?:一|兩|两)?(?:[張张句段行個个]|邊|边|裡|里)?|(?:卡片?|內文|内文|筆記|笔记|原文|句子|句|數字|数字|字|詞|词|部分|地方|內容|内容)(?:裡面?|里面?|中|上)?|裡面?|里面?|從|从|由|的|\b(?:the|my|this|that|in|of|from|card|note|sentence|line|word|number|figure|part|first|second|third|last|where|it|says?|saying|about)\b/gi;
const PLACE = /第\s*(?:[一二兩两三四五六七八九十]|\d+)\s*[段句]|最[後后]一?[句行]|last (?:sentence|line)/i;

/** Whether what stands around the words of an order fits the sentence: all it names is in it, and a place it names is the sentence's. */
function fits(around: string, unit: WordsUnit, before: readonly WordsUnit[]): boolean {
  if (PLACE.test(around)) {
    const only = /第\s*([一二兩两三四五六七八九十]|\d+)\s*段(?![^第]*第[^]*句)/.exec(around);
    const lines = [...new Set(before.filter(item => item.kind === "text").map(item => item.line))];
    // A place the card has not got says nothing.
    const line = only ? lines[nth(only[1]) - 1] : undefined;
    const place = only ? undefined : pointedAt(around, before);
    if ((line !== undefined && line !== unit.line) || (place && place.code !== unit.code)) return false;
  }
  return around
    .replace(POINTING, "\n")
    .split("\n")
    .every(part => unit.words.includes(comparedWords(part)));
}

/** Whether the words of an order name this one sentence: its place, all of it, or words only it has. */
function isNamed(what: string, unit: WordsUnit, before: readonly WordsUnit[]): boolean {
  if (!fits(what, unit, before)) return false;
  if (PLACE.test(what)) return pointedAt(what, before)?.code === unit.code;
  const named = what
    .replace(POINTING, "\n")
    .split("\n")
    .map(comparedWords)
    .filter(words => words.length >= 2);
  return (
    comparedWords(what) === unit.words ||
    (named.length > 0 && before.filter(item => named.every(words => item.words.includes(words))).length === 1)
  );
}

/** Whether a cut at `at` goes through a number. */
const inNumber = (words: string, at: number): boolean =>
  /[\d.]/.test(words[at - 1] ?? "") && /[\d.]/.test(words[at] ?? "");

/** Whether "change `from` to `to`", carried out on the old sentence, gives the new one. */
function isChanged(
  { from, to, bare, about = "" }: Extract<Order, { kind: "change" }>,
  unit: WordsUnit,
  item: WordsUnit,
  before: readonly WordsUnit[],
  only: boolean
): boolean {
  const target = comparedWords(to);
  if (!target || !fits(about, unit, before)) return false;
  const [old, now] = [unit.words, item.words];
  // The whole new sentence was dictated: for the one that is named, or, with none named, for the one it has most of.
  if (target === now) {
    const pointed = from.replace(POINTING, "").trim() ? isNamed(from, unit, before) : only && fits(from, unit, before);
    if (from.trim() ? pointed : now.includes(old) || sharedEnds(old, now) * 2 >= old.length) return true;
  }
  // "Changed up to down" (了) reports it.
  if (/了$/.test(to.trim()) && !/了$/.test(from.trim())) return false;
  // With no "把", all it says has to stand in the sentence as it is, unless it points at one.
  if (bare && !/[這这那]一?句/.test(from) && !old.includes(comparedWords(from.replace(POINTING, "")))) return false;
  const said = from
    .replace(/(?:(?:這|这|那)(?:一|兩|两)?[個个]?(?:字|詞|词|數字|数字|句話?|句话?)|的部分|的地方)\s*$/, "")
    .trimEnd();
  for (let cut = 0; cut < said.length; cut++) {
    const piece = comparedWords(said.slice(cut));
    if (!piece || !fits(said.slice(0, cut) + from.slice(said.length), unit, before)) continue;
    if (!inNumber(said, cut) && old.split(piece).join(target) === now && replacedAt(old, piece).length > 1) return true;
    if (!inNumber(said, cut) && replacedAt(old, piece).some(at => putThere(old, at, at + piece.length, target, now)))
      return true;
  }
  return false;
}
/** How many letters two sentences share at their two ends. */
function sharedEnds(old: string, now: string): number {
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old[start] === now[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return start + end;
}
/** Where a piece stands in a sentence, a number only as a whole one: "3" is not in "35%". */
function replacedAt(words: string, piece: string): number[] {
  const places: number[] = [];
  for (let at = words.indexOf(piece); at >= 0; at = words.indexOf(piece, at + 1))
    if (!inNumber(words, at) && !inNumber(words, at + piece.length)) places.push(at);
  return places;
}
/** Whether `target` in the place of old[start, end) gives `now`. It may repeat words that stand beside it: "上漲" to "會下跌" in "會上漲". */
function putThere(old: string, start: number, end: number, target: string, now: string): boolean {
  for (let front = 0; front <= Math.min(start, target.length); front++) {
    if (!target.startsWith(old.slice(start - front, start))) continue;
    for (let back = 0; back <= target.length - front && end + back <= old.length; back++) {
      if (!target.endsWith(old.slice(end, end + back))) continue;
      const head = old.slice(0, start - front);
      if (head + target + old.slice(end + back) !== now) continue;
      if (!inNumber(now, head.length) && !inNumber(now, head.length + target.length)) return true;
    }
  }
  return false;
}

/** Whether "add `to`", carried out on the old sentence, gives the new one. In front of it a word can turn it round, so there the place is said. */
function isAdded(
  { to, at }: Extract<Order, { kind: "add" }>,
  unit: WordsUnit,
  item: WordsUnit,
  before: readonly WordsUnit[]
): boolean {
  const words = comparedWords(to);
  if (!words) return false;
  if (item.words === unit.words + words) return !at || (!at.before && isNamed(at.beside, unit, before));
  return item.words === words + unit.words && !!at?.before && isNamed(at.beside, unit, before);
}
/** Whether the reader's note on a sentence asks to take it out, and says nothing else ("把多餘的字刪掉" is about a part of it). */
const TAKE_OUT =
  /^(?:請|请)?(?:把|將|将)?(?:(?:這|这|此|整)(?:一)?[句段行]?(?:話|话)?)?(?:都|全部)?(?:刪|删|拿掉|去掉|移除)(?:掉|除|去)?(?:(?:這|这|此|整)(?:一)?[句段行]?(?:話|话)?)?(?:吧|謝謝|谢谢)?$|^(?:please)?(?:delete|remove|drop)(?:(?:this|it|the)?(?:whole)?(?:sentence|line)?)?(?:please)?$/;
export const asksToGo = (note: string): boolean => TAKE_OUT.test(comparedWords(note));
