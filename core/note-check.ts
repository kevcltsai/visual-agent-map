/**
 * 核對: a text that stands is compared with web pages, sentence by sentence, and nothing of it is changed. This module turns the answers
 * into what the user is shown (one item per mistake, with every place it stands in), and does what a button asks for: put a sentence
 * right, write both sides, mark it, take it out. Pure: it reads and writes strings only (the run is experiences/visual-map/note-check-run.ts).
 */
import { instructionLanguageOf, NOTE_LANGUAGES, translateNote, type ContentLanguage } from "../i18n";
import { numbersIn } from "./argument-map/source-proof";
import { applyAiEdits, withoutSentence, type RawAiEdit } from "./book-pipeline/ai-fix";
import { findNotes } from "./book-pipeline/book-notes";
import { lastCitation } from "./last-citation";
import { isPlaceholder } from "./note-placeholder";
import {
  backedBy,
  onPage,
  PASSAGE_AROUND,
  standsIn,
  wasRead,
  type CitedSentence,
  type SourceAnswer
} from "./source-check";
import { passageUrl, surroundings } from "./source-quotes";
import type { Compared } from "./steps/research-proof/compare";
import type { ProofSource } from "./steps/research-proof/sources";
import { addsNothing, proofBody, type NoteFixTarget } from "./steps/research-proof/step";
import { owesSource, statesNumber } from "./unfound-numbers";

/** The parts of a card that are read, as the note stores them. */
export interface CheckTexts {
  summary: string;
  detail: string;
  preview: string;
}
const PARTS = ["summary", "detail", "preview"] as const;

/** match, different (the page says something else), disputed (pages disagree), unfound, own (an opinion: nothing to compare). */
export type CheckState = "match" | "different" | "disputed" | "unfound" | "own";
/** Where a sentence stands. `core`: without the links at its end, the words a change is about. */
export interface CheckPlace {
  part: 1 | 2 | 3;
  raw: string;
  core: string;
  row?: true;
  /** What `core` becomes, compared with the page once more. */
  fix?: string;
}
export interface CheckItem {
  id: string;
  /** As the reader sees it, with the words its line or table leads in with. */
  text: string;
  state: CheckState;
  places: CheckPlace[];
  /** What the page says, in the AI's words; only with `pages`. */
  says?: string;
  /** Where, with the page's own words; the address opens there. */
  pages: { url: string; href: string; quote: string }[];
  /** unfound: silent, no page that was read says it; unread or too_long, its own page was not read; card_unread, it cites none and a page of the card was not read; unproved, the words the AI copied are not on the page. */
  why?: "silent" | "unread" | "too_long" | "card_unread" | "unproved";
  /** The web was searched for it. */
  searched?: true;
  /** Only a page this check found holds it: the card does not cite that one. */
  notCited?: true;
  /** A page it cites (any page, when it cites none) was read. */
  ownRead?: true;
  /** One of those could not be read: what the others do not say may stand there. */
  ownShut?: true;
  /** An old mark of the program stands after it ("查不到來源"). */
  marked?: true;
  /** What the user did about it. edited: the sentence is not in the note any more, someone changed it. */
  done?: "changed" | "marked" | "removed" | "unmarked" | "kept" | "edited";
  /** Its place in the note could not be told from the start: it is shown, and no button changes it. */
  lost?: true;
}

/** Still waits for the user. */
export const isOpen = (item: CheckItem): boolean => !item.done && item.state !== "match" && item.state !== "own";
/** Its own page was not read, whatever a search came to after that: nobody can say that the page does not have it. */
export const isUnread = (item: CheckItem): boolean =>
  item.why === "unread" || item.why === "too_long" || item.why === "card_unread";

// ---- the note as it is read ------------------------------------------------------------------------------------------

const MARK_KEYS = [
  "note.sentence_source_unread",
  "note.sentence_source_too_long",
  "note.sentence_unsourced",
  "note.sentence_compare",
  "note.year_not_given"
] as const;
let marks: RegExp | undefined;
/** What earlier checks wrote after a sentence, in any language. It is no part of what the sentence says. */
const oldMarks = (): RegExp => {
  marks ??= new RegExp(
    `(?:${[...new Set(MARK_KEYS.flatMap(key => NOTE_LANGUAGES.map(language => translateNote(language, key))))]
      .map(text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})`,
    "g"
  );
  return marks;
};
/** A text without what earlier checks wrote after its sentences. */
export const withoutMarks = (text: string): string => text.replace(oldMarks(), "");

const plainWords = (text: string): string =>
  text
    .replace(/\*\*|==/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** The preview's own paragraphs: one that is the summary follows it by itself. */
const isSummary = (paragraph: string, summary: string): boolean =>
  !!summary.trim() && plainWords(paragraph) === plainWords(summary);
const ownPreview = ({ summary, preview }: CheckTexts): string =>
  isPlaceholder(preview)
    ? ""
    : preview
        .split("\n\n")
        .filter(paragraph => !isSummary(paragraph, summary))
        .join("\n\n");

export function textsOf(note: { summary: string; detail: string; previewSection?: string }): CheckTexts {
  return {
    summary: isPlaceholder(note.summary) ? "" : note.summary,
    detail: note.detail,
    preview: note.previewSection ?? ""
  };
}
/** What is compared: the prose of the summary, the detail, and the preview where it says more than the summary. */
export const partsOf = (texts: CheckTexts): string[] =>
  [texts.summary, texts.detail, ownPreview(texts)].map(text => proofBody(withoutMarks(text)));

/** A sentence to ask about once, wherever and however often the card says it. */
export interface AskedSentence {
  sentence: CitedSentence;
  places: CheckPlace[];
  /** Its own pages, when none of them was read. */
  closed: string[];
  marked?: true;
}

/** The words without the links at the end. */
function coreOf(raw: string, row?: true): string {
  if (row) return raw;
  const cited = lastCitation(raw);
  return cited ? raw.slice(0, cited.index).trimEnd() : raw;
}
const keyOf = (sentence: Pick<CitedSentence, "raw" | "row">): string => plainWords(coreOf(sentence.raw, sentence.row));

/** The sentences of a card, each once. `only`: the ones a check before this one did not come to. */
export function sentencesToAsk(compared: Compared, texts: CheckTexts, only?: ReadonlySet<string>): AskedSentence[] {
  const byWords = new Map<string, AskedSentence>();
  const add = (sentence: CitedSentence, closed: string[]): void => {
    const key = keyOf(sentence);
    if (only && !only.has(key)) return;
    const { raw, row } = sentence;
    const place: CheckPlace = {
      part: sentence.chapter as CheckPlace["part"],
      raw,
      core: coreOf(raw, row),
      ...(row ? { row } : {})
    };
    const known = byWords.get(key);
    if (known) {
      known.places.push(place);
      known.sentence.sources = [...new Set([...known.sentence.sources, ...sentence.sources])];
      known.closed.push(...closed);
      if (sentence.closed) known.sentence.closed = true;
    } else byWords.set(key, { sentence: { ...sentence, sources: [...sentence.sources] }, places: [place], closed });
  };
  // In the order of the note, not first the ones whose page was read.
  const cited = compared.cited.map(sentence => ({ sentence, closed: [] as string[] }));
  const unread = compared.unread.map(sentence => ({
    sentence: { ...sentence, sources: [] },
    closed: sentence.sources
  }));
  const parts = partsOf(texts);
  const at = ({ sentence }: { sentence: CitedSentence }): number =>
    sentence.chapter * 1e7 + (parts[sentence.chapter - 1]?.indexOf(sentence.raw) ?? 0);
  for (const item of [...cited, ...unread].sort((a, b) => at(a) - at(b))) add(item.sentence, item.closed);
  return [...byWords.values()].map((item, index) => ({
    ...item,
    sentence: {
      ...item.sentence,
      id: `F${index + 1}`,
      ...(item.sentence.sources.length && item.closed.length ? { closed: true as const } : {})
    },
    closed: item.sentence.sources.length ? [] : item.closed,
    ...(item.places.some(place => isMarked(texts[PARTS[place.part - 1]], place)) ? { marked: true as const } : {})
  }));
}
/** The sentence by its words, for a check that goes on where another stopped. */
export const askedKey = (item: AskedSentence): string => keyOf({ ...item.sentence, raw: item.places[0].raw });
/** One for each place: the same mistake may stand there in other words. */
export const itemKeys = (item: CheckItem): string[] => item.places.map(keyOf);
/** The same as it stands in the note now: a sentence the user had put right is the better one. */
export const itemKeysNow = (item: CheckItem): string[] =>
  item.done === "changed" ? item.places.map(place => plainWords(place.fix ?? place.core)) : itemKeys(item);
/** A sentence that waited for the rest of a check, and is not in the note any more. */
export const editedMeanwhile = ({ text }: { text: string }, id: string): CheckItem => ({
  id,
  text,
  state: "unfound",
  places: [],
  pages: [],
  done: "edited",
  lost: true
});

// ---- what the answers mean -------------------------------------------------------------------------------------------

/** The item of one sentence. `sources`: every page opened for it, read or not; `attached`: which of them the card cites. */
export function itemOf(
  asked: AskedSentence,
  answer: SourceAnswer | undefined,
  sources: readonly ProofSource[],
  attached: ReadonlySet<string>,
  searched: boolean
): CheckItem {
  const { sentence, places, closed } = asked;
  const any = { ...sentence, sources: [] };
  const isRead = (id: string): boolean => sources.some(source => source.id === id && wasRead(source));
  const mine = sentence.sources.length ? sentence.sources : closed.length ? [] : [...attached];
  const shut = closed.length > 0 || !!sentence.closed || mine.some(id => !isRead(id));
  const base = {
    id: sentence.id,
    text: sentence.text,
    places,
    ...(asked.marked ? { marked: true as const } : {}),
    ...(searched ? { searched: true as const } : {}),
    ...(mine.some(isRead) ? { ownRead: true as const } : {}),
    ...(shut ? { ownShut: true as const } : {})
  };
  if (answer?.verdict === "own") return { ...base, state: "own", pages: [] };
  if (answer?.verdict === "nothing") return { ...base, state: "match", pages: [] };
  const proofs = (answer?.proofs ?? []).filter(proof => standsIn(proof, any, sources));
  const pages = proofs.flatMap(proof => {
    const url = sources.find(source => source.id === proof.source)?.url;
    return url ? [{ url, href: passageUrl(url, [proof.quote]), quote: proof.quote.trim() }] : [];
  });
  const told = { ...(answer?.says && pages.length ? { says: answer.says } : {}), pages };
  const notCited =
    proofs.length && !proofs.some(proof => attached.has(proof.source)) ? { notCited: true as const } : {};
  if (answer?.verdict === "same" && backedBy(any, answer, sources))
    return { ...base, state: "match", pages, ...notCited };
  if ((answer?.verdict === "different" || answer?.verdict === "found") && pages.length)
    return { ...base, state: "different", ...told, ...notCited };
  if (answer?.verdict === "disputed" && new Set(pages.map(page => page.url)).size > 1)
    return { ...base, state: "disputed", ...told, ...notCited };
  const own = sources.filter(source => closed.includes(source.id));
  const why = own.some(source => source.status === "cut")
    ? "too_long"
    : closed.length || sentence.closed
      ? "unread"
      : shut
        ? "card_unread"
        : answer && answer.verdict !== "absent"
          ? "unproved"
          : "silent";
  // Close words of a page are only worth showing when they are there, and all that is said of them.
  const close = answer?.verdict === "absent" ? told : { pages: [] };
  return { ...base, state: "unfound", why, ...close };
}

const flat = (text: string): string => text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
/** The numbers a sentence states that the page's words do not have. */
const wrongNumbers = (item: CheckItem): string => {
  const right = new Set(item.pages.flatMap(page => numbersIn(page.quote)));
  return JSON.stringify([...new Set(numbersIn(item.text).filter(number => !right.has(number)))].sort());
};
const samePassage = (a: CheckItem, b: CheckItem): boolean =>
  a.pages.some(one =>
    b.pages.some(
      two =>
        one.url === two.url && (flat(one.quote).includes(flat(two.quote)) || flat(two.quote).includes(flat(one.quote)))
    )
  );
/** One mistake told in other words elsewhere on the card is one item: the same wrong number, against the same passage. */
export function joinSameMistake(items: readonly CheckItem[]): CheckItem[] {
  const out: CheckItem[] = [];
  for (const item of items) {
    const wrong = item.state === "different" && !item.done ? wrongNumbers(item) : "[]";
    const same =
      wrong === "[]"
        ? undefined
        : out.find(
            other =>
              other.state === "different" && !other.done && wrongNumbers(other) === wrong && samePassage(other, item)
          );
    if (!same) {
      out.push({ ...item, places: [...item.places] });
      continue;
    }
    same.places.push(...item.places);
    if (item.marked) same.marked = true;
    if (!item.notCited) delete same.notCited;
  }
  return out;
}

// ---- a better sentence -----------------------------------------------------------------------------------------------

/** At most this many sentences get a better one written: they all go into one call. The others still say what the page says. */
// Cut: says ui.note_check_fix_some_0
export const CHECK_FIX_MAX = 12;
const LINKED = /\[|\]\(|https?:\/\//;
const BOTH = {
  zh: "網頁之間說法不同。把兩邊的說法都寫進這一句，不要選邊。",
  en: "The pages disagree. Write both sides into this sentence and take neither."
};

/** What a better sentence is asked for: each place of a mistake on its own, whole mistakes while they fit. */
export function fixTargets(
  items: readonly CheckItem[],
  language: ContentLanguage
): { target: NoteFixTarget; place: CheckPlace; item: CheckItem }[] {
  const out: ReturnType<typeof fixTargets> = [];
  for (const item of items) {
    if (!isOpen(item) || item.state === "unfound" || item.lost || !item.pages.length) continue;
    // One that cannot be changed in every place is not changed at all.
    if (item.places.some(place => LINKED.test(place.core))) continue;
    const cores = [...new Map(item.places.map(place => [place.core, place])).values()];
    if (out.length + cores.length > CHECK_FIX_MAX) continue;
    for (const place of cores)
      out.push({
        item,
        place,
        target: {
          id: `C${out.length + 1}`,
          chapter: place.part,
          quote: place.core,
          problem: item.says ?? "",
          suggestion: item.state === "disputed" ? BOTH[instructionLanguageOf(language)] : "",
          passages: item.pages.map(page => page.quote),
          ...(place.row ? { row: true as const } : {})
        }
      });
  }
  return out;
}

const ENDS = /[。．.！!？?；;]$/;
/** The replacement as it can stand in the note, or undefined when it may not: it adds a number, a link or a mark, or changes nothing. */
export function soundFix(target: NoteFixTarget, edit: RawAiEdit | undefined): string | undefined {
  if (!edit || edit.quote !== target.quote || !addsNothing(edit, target, false)) return undefined;
  let next = edit.replacement.trim();
  if (!target.row) {
    // The full stop may stand behind the link, outside of what is replaced.
    const end = ENDS.exec(target.quote)?.[0];
    if (!end) next = next.replace(ENDS, "");
    else if (!ENDS.test(next)) next += end;
  }
  const tried = applyAiEdits(target.quote, [{ id: "x" }], [{ ...edit, id: "x", replacement: next }], {
    percent: true,
    brackets: true
  });
  return tried.applied && plainWords(next) !== plainWords(target.quote) ? next : undefined;
}
/** The passages a better sentence is compared with again, with what stands around them on the page. */
export const passagesOf = (item: CheckItem, sources: readonly ProofSource[]): string[] =>
  item.pages.map(({ url, quote }) => {
    const page = sources.find(source => source.url === url && onPage(source.text, quote))?.text ?? "";
    return surroundings(page, quote, PASSAGE_AROUND) ?? quote;
  });

// ---- where a sentence stands, and what a button does -------------------------------------------------------------------

interface Span {
  from: number;
  /** The end of the sentence with its links, and of the marks after it. */
  to: number;
  end: number;
}
/** The one place of a sentence in the stored text; the update log and the like, which are never compared, do not count. */
function spanOf(stored: string, place: Pick<CheckPlace, "raw" | "row">): Span | "gone" | "twice" {
  // Read without the old marks, with the way back to where each letter stands.
  const at: number[] = [];
  let plain = "";
  let from = 0;
  const keep = (to: number): void => {
    for (let i = from; i < to; i++) at.push(i);
    plain += stored.slice(from, to);
  };
  for (const mark of stored.matchAll(oldMarks())) {
    keep(mark.index);
    from = mark.index + mark[0].length;
  }
  keep(stored.length);
  const shown = new Set(
    proofBody(plain)
      .split("\n")
      .map(line => line.trim())
  );
  let found: number | undefined;
  let start = 0;
  for (const line of plain.split("\n")) {
    if (shown.has(line.trim()))
      for (let i = line.indexOf(place.raw); i >= 0; i = line.indexOf(place.raw, i + 1)) {
        if (place.row && line.trimEnd() !== place.raw.trimEnd()) break;
        if (found !== undefined) return "twice";
        found = start + i;
      }
    start += line.length + 1;
  }
  if (found === undefined) return "gone";
  const to = at[found + place.raw.length - 1] + 1;
  const next = found + place.raw.length;
  return { from: at[found], to, end: next < at.length ? Math.max(at[next], to) : stored.length };
}
function isMarked(stored: string, place: Pick<CheckPlace, "raw" | "row">): boolean {
  const span = spanOf(stored, place);
  return (
    typeof span !== "string" && withoutMarks(stored.slice(span.from, span.end)) !== stored.slice(span.from, span.end)
  );
}

export type CheckAction = "fix" | "mark" | "remove" | "unmark";
const DONE = { fix: "changed", mark: "marked", remove: "removed", unmark: "unmarked" } as const;
export const doneBy = (action: CheckAction): NonNullable<CheckItem["done"]> => DONE[action];

/** The mark a sentence gets: a page nobody could read is not a page that says nothing. */
const markFor = (item: CheckItem, language: ContentLanguage): string =>
  translateNote(
    language,
    item.why === "too_long"
      ? "note.sentence_source_too_long"
      : isUnread(item)
        ? "note.sentence_source_unread"
        : "note.sentence_unsourced"
  );

function change(stored: string, place: CheckPlace, action: CheckAction, mark: string): string | undefined {
  const span = spanOf(stored, place);
  if (typeof span === "string") return undefined;
  const { from, to, end } = span;
  // A reader's note stands on these words: they are not changed under it.
  if (findNotes(stored).some(note => from < note.to && end > note.from)) return undefined;
  const now = stored.slice(from, to);
  if (action === "remove") return place.row ? undefined : withoutSentence(stored, from, end);
  if (action === "fix") {
    if (place.fix === undefined) return undefined;
    const next = place.row ? place.fix : `${place.fix}${withoutMarks(now).slice(place.core.length)}`;
    return stored.slice(0, from) + next + stored.slice(end);
  }
  const plain = withoutMarks(now);
  const next =
    action === "unmark"
      ? plain
      : place.row
        ? plain.replace(/((?<!\s)\s*\|\s*)$/, end => `${mark}${end}`)
        : `${plain}${mark}`;
  return stored.slice(0, from) + next + stored.slice(end);
}

/**
 * The card after one press, or undefined when it cannot be done in every place a mistake stands in: then nothing is changed. A
 * preview that repeats the summary follows it.
 */
export function pressed(
  texts: CheckTexts,
  items: readonly CheckItem[],
  action: CheckAction,
  language: ContentLanguage
): CheckTexts | undefined {
  const next = { ...texts };
  for (const item of items) {
    if (item.lost) return undefined;
    const mark = markFor(item, language);
    for (const place of item.places) {
      const part = PARTS[place.part - 1];
      const text = change(next[part], place, action, mark);
      if (text === undefined) return undefined;
      next[part] = text;
    }
  }
  if (next.summary !== texts.summary) {
    if (!next.summary.trim()) return undefined;
    next.preview = next.preview
      .split("\n\n")
      .map(paragraph => (isSummary(paragraph, texts.summary) ? next.summary : paragraph))
      .join("\n\n");
  }
  return next;
}

/** It stands twice in one part: no button can tell which of the two is meant. */
export const standsTwice = (item: CheckItem, texts: CheckTexts): boolean =>
  item.places.some(place => spanOf(texts[PARTS[place.part - 1]], place) === "twice");

/** The old words are there, but as a piece of the new ones: that is the change, not an undo of it. */
const insideFix = (stored: string, { core, fix }: CheckPlace): boolean =>
  fix !== undefined && fix.includes(core) && withoutMarks(stored).includes(fix);

/** The items as the note stands now: one that was taken back waits again, one somebody changed says so. */
export function refreshed(items: readonly CheckItem[], texts: CheckTexts): CheckItem[] {
  return items.map(item => {
    if (item.lost || item.done === "kept") return item;
    const all = item.places.map(place => {
      const stored = texts[PARTS[place.part - 1]];
      const there = spanOf(stored, place) !== "gone" && !(item.done === "changed" && insideFix(stored, place));
      return { there, marked: isMarked(stored, place) };
    });
    const { done, ...rest } = item;
    const there = all.every(place => place.there);
    if (!there) return done === "changed" || done === "removed" ? item : { ...rest, done: "edited" };
    if (done === "marked") return all.every(place => place.marked) ? item : rest;
    if (done === "unmarked") return all.some(place => place.marked) ? rest : item;
    return done ? rest : item;
  });
}
/** The items of a check just made: a sentence the program does not find again in the note as it was read gets no button. */
export const placed = (items: readonly CheckItem[], texts: CheckTexts): CheckItem[] =>
  items.map(item =>
    item.places.some(place => spanOf(texts[PARTS[place.part - 1]], place) === "gone") ? { ...item, lost: true } : item
  );

// ---- how far the card can be trusted ----------------------------------------------------------------------------------

/**
 * What the record of the card says after a whole check (`research-checked`), by the rule of the proofread after a research: 高 when every
 * number that is left is found on a page (a card without a number: every sentence). A mistake nobody put right, and a page the card does
 * not cite, hold it at 中. A card that was 高 only falls for a mistake, or for a number its page was read for and does not have.
 * Undefined: nothing could be compared, so nothing is said.
 */
export function checkedAs(items: readonly CheckItem[], was: { high: boolean }): "own" | "own-part" | undefined {
  const left = items.filter(item => item.state !== "own" && item.done !== "removed");
  if (!left.some(item => item.pages.length || item.state === "match" || item.ownRead)) return undefined;
  const numbered = left.some(item => statesNumber(item.text));
  const holds = (item: CheckItem): boolean => {
    if (item.state === "different" || item.state === "disputed") {
      if (item.done !== "changed") return true;
    } else if (item.state === "unfound") {
      if (was.high) return owesSource(item.text) && !!item.ownRead && !item.ownShut;
      return numbered ? owesSource(item.text) : true;
    }
    return !!item.notCited && !was.high && owesSource(item.text);
  };
  return left.some(holds) ? "own-part" : "own";
}

/** Whether an old 查不到來源 of the card no longer holds: every sentence was found, or what is left lets it be 高. */
export const clearsUnsourced = (items: readonly CheckItem[], as: "own" | "own-part"): boolean =>
  as === "own" || !items.some(item => item.state === "unfound" && item.done !== "removed");
