import { toSimplifiedFold } from "../i18n/han-fold";

/**
 * Finds the notes of a large folder that bear on what a task is about, by words alone (pure: no AI, no I/O). A note is
 * measured once against every topic of a run (a batch gives one topic per card), so a batch reads the folder once.
 */

/** Most notes, and most characters, one request gets from the folders outside the vault. Half of the characters beside other sources. */
export const PICK_MAX_NOTES = 12;
export const PICK_CHARACTER_LIMIT = 24_000;
/** A longer note goes in as its parts that match. */
export const PICK_NOTE_CHARACTER_LIMIT = 8_000;
/** A note scoring under this share of the best one is left out. */
const RELATIVE_FLOOR = 0.35;
/** A word in the title, the file name or a heading counts as this many in the text. */
const HEADING_WEIGHT = 4;
const K1 = 1.2;
const B = 0.75;

/** What a task is about: `own` its card or message, `around` what it hangs under (counts less). */
export interface PickTopic {
  own: string;
  around?: string;
}

/** Who wrote a note, as far as its text tells: a note without any mark is the user's. */
export type NoteAuthor = "user" | "unsure" | "ai";
/** The order notes are chosen and handed over in: the user's own first, the AI's last. */
export const AUTHOR_ORDER: Record<NoteAuthor, number> = { user: 0, unsure: 1, ai: 2 };

const STOP_WORDS = new Set(
  "the and for with from that this are was were what which when where who how why can could should would does did has have had not but you your our their its his her into onto about than then them they there here also only over under between more most some any all each per via use used using get new one two is it in on of to a an or as at be by do if so we no up my me i".split(
    " "
  )
);

const isHan = (code: number): boolean =>
  (code >= 0x3400 && code <= 0x9fff) ||
  (code >= 0xf900 && code <= 0xfaff) ||
  (code >= 0x3040 && code <= 0x30ff) ||
  (code >= 0xac00 && code <= 0xd7af);
const isWord = (code: number): boolean =>
  (code >= 48 && code <= 57) ||
  (code >= 97 && code <= 122) ||
  (code >= 0xc0 && code <= 0x24f && code !== 0xd7) ||
  (code >= 0x370 && code <= 0x5ff);

/** Lower case, one width, Simplified characters: one number per UTF-16 unit, made once for every unit. */
let folded: Uint16Array | undefined;
function foldTable(): Uint16Array {
  if (folded) return folded;
  const table = new Uint16Array(0x10000);
  for (let code = 0; code < 0x10000; code++) {
    let to = code >= 0xff01 && code <= 0xff5e ? code - 0xfee0 : code;
    const lower = String.fromCharCode(to).toLowerCase();
    if (lower.length === 1) to = lower.charCodeAt(0);
    if (to >= 0x2e80 && to < 0xd800) to = toSimplifiedFold(String.fromCharCode(to)).charCodeAt(0);
    table[code] = to;
  }
  return (folded = table);
}

/** What a character is: 0 nothing, 1 part of a word, 2 one of Chinese, Japanese or Korean. Made once for every unit, after folding. */
let kinds: Uint8Array | undefined;
const kindTable = (): Uint8Array =>
  (kinds ??= Uint8Array.from(foldTable(), code => (isWord(code) ? 1 : isHan(code) ? 2 : 0)));

/**
 * Calls `word` for every word of the text (pairs of neighbours in Chinese, Japanese and Korean), as a key. `starts`: only words that
 * begin with one of these characters are wanted, which passes over nearly all of a long text.
 */
function eachTerm(text: string, word: (key: string | number) => void, starts?: Uint8Array): void {
  const table = foldTable();
  const kind = kindTable();
  let before = 0;
  let from = -1;
  for (let index = 0; index <= text.length; index++) {
    const unit = index < text.length ? text.charCodeAt(index) : 0;
    const is = kind[unit];
    if (is === 1) {
      if (from < 0) from = index;
    } else if (from >= 0) {
      if (index - from > 1 && (!starts || starts[table[text.charCodeAt(from)]])) {
        let latin = "";
        for (let at = from; at < index; at++) latin += String.fromCharCode(table[text.charCodeAt(at)]);
        if (!STOP_WORDS.has(latin)) word(latin);
      }
      from = -1;
    }
    if (is !== 2) before = 0;
    else {
      const han = table[unit];
      if (before && (!starts || starts[before])) word(before * 0x10000 + han);
      before = han;
    }
  }
}

interface Query {
  own: Set<number>;
  /** Every word of the topic with what it counts, the own ones too. */
  weights: Map<number, number>;
}

export interface MeasuredNote {
  length: number;
  author: NoteAuthor;
  /** Term number, count, and whether a heading has it; three numbers per term found. */
  hits: number[];
}

export interface NotePicker {
  /** Counts the topics' words in one note. `name` is the file name without its folder. */
  measure(name: string, text: string, author: NoteAuthor): MeasuredNote;
  /** The notes for topic `at`, best first: the user's own before unsure ones before the AI's. Indexes into `notes`. */
  rank(notes: readonly MeasuredNote[], at: number): number[];
  /** The parts of a long note that bear on topic `at`, in their order, with `[…]` where something was left out. */
  excerpt(text: string, at: number, limit?: number): string;
}

const HEADING_LINE = /^(?:#{1,6}\s+(.*)|(?:title|aliases|tags):\s*(.*))$/gm;

export function notePicker(topics: readonly PickTopic[]): NotePicker {
  const numbers = new Map<string | number, number>();
  const starts = new Uint8Array(0x10000);
  const numberOf = (key: string | number): number => {
    let number = numbers.get(key);
    if (number === undefined) numbers.set(key, (number = numbers.size));
    starts[typeof key === "number" ? Math.floor(key / 0x10000) : key.charCodeAt(0)] = 1;
    return number;
  };
  const queries = topics.map((topic): Query => {
    const own = new Set<number>();
    const weights = new Map<number, number>();
    eachTerm(topic.around ?? "", key => weights.set(numberOf(key), 0.4));
    eachTerm(topic.own, key => {
      own.add(numberOf(key));
      weights.set(numberOf(key), 1);
    });
    return { own, weights };
  });

  const measure = (name: string, text: string, author: NoteAuthor): MeasuredNote => {
    const counts = new Map<number, number>();
    const heads = new Set<number>();
    const eachKnown = (part: string, found: (term: number) => void): void =>
      eachTerm(
        part,
        key => {
          const term = numbers.get(key);
          if (term !== undefined) found(term);
        },
        starts
      );
    eachKnown(text, term => counts.set(term, (counts.get(term) ?? 0) + 1));
    const head = (line: string): void => eachKnown(line, term => heads.add(term));
    head(name);
    for (const line of text.matchAll(HEADING_LINE)) head(line[1] ?? line[2] ?? "");
    const hits: number[] = [];
    for (const term of heads) if (!counts.has(term)) counts.set(term, 0);
    for (const [term, count] of counts) hits.push(term, count, heads.has(term) ? 1 : 0);
    return { length: text.length, author, hits };
  };

  let known: { notes: readonly MeasuredNote[]; rarity: Float64Array; average: number } | undefined;
  /** How much a word tells: the fewer notes have it, the more. */
  const weigh = (notes: readonly MeasuredNote[]): NonNullable<typeof known> => {
    if (known?.notes === notes) return known;
    const having = new Float64Array(numbers.size);
    let length = 0;
    for (const note of notes) {
      length += note.length;
      for (let at = 0; at < note.hits.length; at += 3) having[note.hits[at]]++;
    }
    const rarity = having.map(count => Math.log(1 + (notes.length - count + 0.5) / (count + 0.5)));
    return (known = { notes, rarity, average: length / Math.max(1, notes.length) || 1 });
  };

  return {
    measure,
    rank(notes, at) {
      const { own, weights } = queries[at];
      const { rarity, average } = weigh(notes);
      const enough = Math.min(2, weights.size);
      const scored: { index: number; score: number }[] = [];
      notes.forEach((note, index) => {
        let score = 0;
        let matched = 0;
        let headed = false;
        for (let hit = 0; hit < note.hits.length; hit += 3) {
          const weight = weights.get(note.hits[hit]);
          if (weight === undefined) continue;
          const inHeading = note.hits[hit + 2] === 1;
          matched++;
          headed ||= inHeading && own.has(note.hits[hit]);
          const count = note.hits[hit + 1] + (inHeading ? HEADING_WEIGHT : 0);
          const long = K1 * (1 - B + (B * note.length) / average);
          score += (weight * rarity[note.hits[hit]] * count * (K1 + 1)) / (count + long);
        }
        if (headed || (matched && matched >= enough)) scored.push({ index, score });
      });
      const best = scored.reduce((most, item) => Math.max(most, item.score), 0);
      return scored
        .filter(item => item.score >= best * RELATIVE_FLOOR)
        .sort(
          (a, b) =>
            AUTHOR_ORDER[notes[a.index].author] - AUTHOR_ORDER[notes[b.index].author] ||
            b.score - a.score ||
            a.index - b.index
        )
        .map(item => item.index);
    },
    excerpt(text, at, limit = PICK_NOTE_CHARACTER_LIMIT) {
      if (text.length <= limit) return text;
      const { weights } = queries[at];
      // A paragraph longer than the limit is cut into pieces that fit.
      const parts = text.split(/\n{2,}/).flatMap(part => part.match(/[\s\S]{1,1500}/g) ?? []);
      const scores = parts.map(part => {
        const seen = new Set<number>();
        eachTerm(part, key => {
          const term = numbers.get(key);
          if (term !== undefined && weights.has(term)) seen.add(term);
        });
        return [...seen].reduce((sum, term) => sum + (weights.get(term) ?? 0) * (known?.rarity[term] ?? 1), 0);
      });
      const order = parts.map((_, index) => index).sort((a, b) => scores[b] - scores[a] || a - b);
      const kept = new Set<number>();
      let room = limit;
      for (const index of order) {
        if (!scores[index] && kept.size) break;
        if (parts[index].length + 8 > room) continue;
        kept.add(index);
        room -= parts[index].length + 8;
      }
      const lines: string[] = [];
      let last = -1;
      for (const index of [...kept].sort((a, b) => a - b)) {
        if (index !== last + 1) lines.push("[…]");
        lines.push(parts[index]);
        last = index;
      }
      if (last !== parts.length - 1) lines.push("[…]");
      return lines.join("\n\n");
    }
  };
}
