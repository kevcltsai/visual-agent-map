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
const RELATIVE_FLOOR = 0.25;
/** A word in the title, the file name or a heading counts as this many in the text. */
const HEADING_WEIGHT = 4;
/** A word that some title, heading, tag or folder has tells more about the subject than one that is only in running text. */
const NAMED_WEIGHT = 2;
const K1 = 1.2;
const B = 0.75;

/** What a task is about: `own` its card or message, `around` what it hangs under (counts less). */
export interface PickTopic {
  own: string;
  around?: string;
  /** `own` is a message to the AI: one that only asks (「把我的筆記整理成一張圖」) has no subject to look for. */
  message?: true;
}

/** Who wrote a note, as far as its text tells: a note without any mark is the user's. */
export type NoteAuthor = "user" | "unsure" | "ai";
/** The order notes are chosen and handed over in: the user's own first, the AI's last. */
export const AUTHOR_ORDER: Record<NoteAuthor, number> = { user: 0, unsure: 1, ai: 2 };

const STOP_WORDS = new Set(
  "the and for with from that this are was were what which when where who how why can could should would does did has have had not but you your our their its his her into onto about than then them they there here also only over under between more most some any all each per via use used using turn get new one two make map maps note notes mind please want know understand organize summarize last time got is it in on of to a an or as at be by do if so we no up my me i".split(
    " "
  )
);

/**
 * What people say around their subject when they ask for something. Chinese has no spaces, so these words are cut out of the question
 * before it is split into pairs; otherwise 「整理成一張圖」 counts as much as the subject. Compared after folding, so once is enough
 * for both scripts. Only a question is cut, never a note.
 */
const ASKING =
  "為什麼 为什么 為何 怎麼樣 怎麼辦 怎麼 怎样 怎樣 如何 什麼 哪些 哪裡 哪裏 哪個 多少 是不是 有沒有 能不能 可不可以 可以 關於 有關 相關 裡面 裡的 裡頭 我的 自己的 自己 這些 那些 這個 那個 這張 這份 東西 內容 資料 筆記 心智圖 圖表 一張圖 張圖 一張 一份 一個 一些 一下 一直 整理成 整理 歸納 彙整 總結 做成 畫成 變成 寫過的 寫過 寫的 提到 搞懂 弄懂 搞清楚 了解 瞭解 理解 知道 想要 想知道 我想 幫我 幫忙 告訴我 看一下 看看 根據 依照 利用 使用 以及 還有 還是 而且 但是 因為 所以 如果 然後 不要 需要 應該 上次 這次 下次 以前 現在";
/** What is left of a message that names no subject. Words like 「重點」 can be a subject beside others, so only alone do they count as nothing. */
const BARE_ZH =
  "做圖 畫圖 作圖 製圖 成圖 所有 全部 全都 先看 弄成 拆成 拆開 拆解 改成 重點 分析 列出 找出 找找 比較 綜合 統整 彙總 條列 摘要 回答 規劃 思考 想法 好好 大綱 架構 清單 給我 讓我 結論 主題 參考 補充 擴充 介紹";
const BARE_EN =
  "create give overview build draw summary summarise review show list key main point points idea ideas important everything whole entire answer first before help look read write go generate mindmap diagram chart topic topics";
/** One of these makes a pair weak, unless the vault uses the pair as a name: 「京都」 is a place, 「都會」 is nothing. */
const PARTICLES = "的了嗎呢吧啊我你您他她它們很太也都就在是會要想請把被跟和與用裡這那有沒";
const WEAK_WEIGHT = 0.2;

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

let askingWords: RegExp | undefined;
let bareWords: RegExp | undefined;
/** The question without the words of asking. A card that is nothing else stays as it is; a message then has no subject. */
function subjectOf(text: string, message = false): string {
  const table = foldTable();
  const fold = (part: string): string => String.fromCharCode(...Array.from(part, char => table[char.charCodeAt(0)]));
  askingWords ??= new RegExp(
    [...new Set(ASKING.split(" ").map(fold))].sort((a, b) => b.length - a.length).join("|"),
    "g"
  );
  let plain = "";
  for (let index = 0; index < text.length; index++) plain += String.fromCharCode(table[text.charCodeAt(index)]);
  // Where to look is not what to look for: 「我的 Obsidian 筆記」, "my vault".
  if (message) plain = plain.replace(/(?:obsidian\s*)?(?:笔记|vault\b|notes\b)/g, " ");
  const cut = plain.replace(askingWords, " ");
  if (message) {
    bareWords ??= new RegExp(
      `${BARE_ZH.split(" ").map(fold).join("|")}|\\b(?:${BARE_EN.split(" ").join("|")})\\b`,
      "g"
    );
    let named = false;
    const particles = fold(PARTICLES);
    // 「把我」 is what the cut left between two words, not a word.
    const nothing = (key: string | number): boolean =>
      typeof key === "number" &&
      particles.includes(String.fromCharCode(Math.floor(key / 0x10000))) &&
      particles.includes(String.fromCharCode(key % 0x10000));
    eachTerm(cut.replace(bareWords, " "), key => (named ||= !nothing(key)));
    return named ? cut : "";
  }
  let left = false;
  eachTerm(cut, () => (left = true));
  return left ? cut : text;
}

/** Whether a message says anything to look for, once the words of asking are out of it. */
export function saysSubject(message: string): boolean {
  let left = false;
  eachTerm(subjectOf(message, true), () => (left = true));
  return left;
}

interface Query {
  own: Set<number>;
  /** Every word of the topic with what it counts, the own ones too. */
  weights: Map<number, number>;
  /** Pairs with a particle in them. */
  weak: Set<number>;
}

export interface MeasuredNote {
  length: number;
  author: NoteAuthor;
  /** Term number, count, and whether a heading has it; three numbers per term found. */
  hits: number[];
  /** How the user filed it: its tags (`#…`) and the folder it is in (`/…`). */
  filed: string[];
}

export interface NotePicker {
  /** Counts the topics' words in one note. `path` is its place in the vault, without `.md`. */
  measure(path: string, text: string, author: NoteAuthor): MeasuredNote;
  /** The notes for topic `at`, best first: the user's own before unsure ones before the AI's. Indexes into `notes`. */
  rank(notes: readonly MeasuredNote[], at: number): number[];
  /** The parts of a long note that bear on topic `at`, in their order, with `[…]` where something was left out. */
  excerpt(text: string, at: number, limit?: number): string;
}

const HEADING_LINE = /^(?:#{1,6}\s+(.*)|(?:title|aliases|tags):\s*(.*))$/gm;
/** A tag in the text, and the tags of the properties, on one line or as a list. */
const INLINE_TAG = /(?:^|[\s(])#([^\s#.,;:!?()[\]{}"'`，。、；：！？（）「」]+)/g;
const PROPERTY_TAGS = /^tags?:[ \t]*(.*(?:\n[ \t]*- .*)*)/m;
function tagsOf(text: string): Set<string> {
  const tags = new Set<string>();
  const add = (tag: string): void => {
    const name = tag
      .trim()
      .replace(/^["'#]+|["']$/g, "")
      .toLowerCase();
    // A number is no tag in Obsidian; a nested tag is in its parent too.
    if (name && !/^\d+$/.test(name)) name.split("/").forEach((_, at, all) => tags.add(all.slice(0, at + 1).join("/")));
  };
  const properties = /^---\n[\s\S]*?\n---/.exec(text)?.[0];
  const listed = properties && PROPERTY_TAGS.exec(properties)?.[1];
  if (listed) for (const tag of listed.replace(/^\[|\]$/g, "").split(/,|\n[ \t]*- |^- /)) add(tag);
  for (const tag of text.matchAll(INLINE_TAG)) add(tag[1]);
  return tags;
}

/**
 * The notes the user filed together with those found: under a tag that most of the found ones have, or in a folder of which
 * more than half was found (three at least). So a note about the same subject in other words comes along.
 */
function alike(notes: readonly MeasuredNote[], found: readonly number[]): number[] {
  if (found.length < 2) return [];
  const all = new Map<string, number>();
  for (const note of notes) for (const place of note.filed) all.set(place, (all.get(place) ?? 0) + 1);
  const here = new Map<string, number>();
  for (const index of found) for (const place of notes[index].filed) here.set(place, (here.get(place) ?? 0) + 1);
  const together = new Set(
    [...here]
      .filter(([place, count]) =>
        place.startsWith("#")
          ? count * 2 > found.length && all.get(place)! <= Math.max(PICK_MAX_NOTES * 2, notes.length / 10)
          : count >= 3 && count * 2 > all.get(place)!
      )
      .map(([place]) => place)
  );
  const has = new Set(found);
  return notes.flatMap((note, index) =>
    !has.has(index) && note.filed.some(place => together.has(place)) ? [index] : []
  );
}

export function notePicker(topics: readonly PickTopic[]): NotePicker {
  const numbers = new Map<string | number, number>();
  const starts = new Uint8Array(0x10000);
  const numberOf = (key: string | number): number => {
    let number = numbers.get(key);
    if (number === undefined) numbers.set(key, (number = numbers.size));
    starts[typeof key === "number" ? Math.floor(key / 0x10000) : key.charCodeAt(0)] = 1;
    return number;
  };
  const particles = new Set(Array.from(PARTICLES, char => foldTable()[char.charCodeAt(0)]));
  const queries = topics.map((topic): Query => {
    const own = new Set<number>();
    const weights = new Map<number, number>();
    const weak = new Set<number>();
    const add = (key: string | number, weight: number): number => {
      const term = numberOf(key);
      weights.set(term, weight);
      if (typeof key === "number" && (particles.has(Math.floor(key / 0x10000)) || particles.has(key % 0x10000)))
        weak.add(term);
      return term;
    };
    eachTerm(subjectOf(topic.around ?? ""), key => add(key, 0.4));
    eachTerm(subjectOf(topic.own, topic.message), key => own.add(add(key, 1)));
    return { own, weights, weak };
  });

  const measure = (path: string, text: string, author: NoteAuthor): MeasuredNote => {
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
    // The folders and the tags are the user's own words for what a note is about.
    head(path);
    const tags = [...tagsOf(text)];
    tags.forEach(head);
    for (const line of text.matchAll(HEADING_LINE)) head(line[1] ?? line[2] ?? "");
    const hits: number[] = [];
    for (const term of heads) if (!counts.has(term)) counts.set(term, 0);
    for (const [term, count] of counts) hits.push(term, count, heads.has(term) ? 1 : 0);
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    return {
      length: text.length,
      author,
      hits,
      filed: [...tags.map(tag => `#${tag}`), ...(folder ? [`/${folder}`] : [])]
    };
  };

  let known:
    | { notes: readonly MeasuredNote[]; rarity: Float64Array; average: number; named: Uint8Array; said: Float64Array }
    | undefined;
  /** How much a word tells: the fewer notes have it, the more. */
  const weigh = (notes: readonly MeasuredNote[]): NonNullable<typeof known> => {
    if (known?.notes === notes) return known;
    const having = new Float64Array(numbers.size);
    const named = new Uint8Array(numbers.size);
    const said = new Float64Array(numbers.size);
    let length = 0;
    for (const note of notes) {
      length += note.length;
      for (let at = 0; at < note.hits.length; at += 3) {
        having[note.hits[at]]++;
        said[note.hits[at]] += note.hits[at + 1];
        if (note.hits[at + 2]) named[note.hits[at]] = 1;
      }
    }
    const rarity = having.map(count => Math.log(1 + (notes.length - count + 0.5) / (count + 0.5)));
    return (known = { notes, rarity, average: length / Math.max(1, notes.length) || 1, named, said });
  };

  return {
    measure,
    rank(notes, at) {
      const { own, weights, weak } = queries[at];
      const { rarity, average, named, said } = weigh(notes);
      // The word of the question the vault says most about: one mention of it is enough.
      let most = 0;
      let main = -1;
      for (const term of own)
        if (!weak.has(term) && said[term] * rarity[term] > most) {
          most = said[term] * rarity[term];
          main = term;
        }
      const scores = new Float64Array(notes.length);
      const direct: number[] = [];
      notes.forEach((note, index) => {
        let matched = 0;
        let subject = false;
        for (let hit = 0; hit < note.hits.length; hit += 3) {
          const term = note.hits[hit];
          const weight = weights.get(term);
          if (weight === undefined) continue;
          const inHeading = note.hits[hit + 2] === 1;
          const tells = named[term] ? NAMED_WEIGHT : weak.has(term) ? WEAK_WEIGHT : 1;
          if (tells >= 1) matched++;
          // A word the user files notes under is what the question is about; one such word is enough.
          subject ||= term === main || (own.has(term) && named[term] > 0);
          const count = note.hits[hit + 1] + (inHeading ? HEADING_WEIGHT : 0);
          const long = K1 * (1 - B + (B * note.length) / average);
          scores[index] += (weight * tells * rarity[term] * count * (K1 + 1)) / (count + long);
        }
        if (subject || (matched && matched >= Math.min(2, weights.size))) direct.push(index);
      });
      const best = direct.reduce((most, index) => Math.max(most, scores[index]), 0);
      const found = direct.filter(index => scores[index] >= best * RELATIVE_FLOOR);
      const company = alike(notes, found);
      for (const index of company) scores[index] = Math.min(scores[index], best * RELATIVE_FLOOR) / 2;
      return [...found, ...company].sort(
        (a, b) => AUTHOR_ORDER[notes[a].author] - AUTHOR_ORDER[notes[b].author] || scores[b] - scores[a] || a - b
      );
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
