// The names that stand beside a card for what is in it, chosen so that they say something about this card: its sections, else its
// smaller headings, else the words its points start with, else the first column of a table. Pure text, no DOM.
import { sectionAliasRows } from "../../../ai/section-aliases";
import { everySectionName } from "../../../i18n/section-names";
import { headingKey, knownName, plainWords, tidyText } from "./text-outline";
import { textWidth } from "./whole-layout";

/** A name in what a card shows, and the words in its text that a press on it leads to. */
export interface CardPart {
  text: string;
  at: string;
}
interface Heading {
  level: number;
  text: string;
}
/** What one note offers. Read once per text; which of it counts depends on the other cards of the map. */
export interface NoteWords {
  headings: readonly Heading[];
  /** The headings on the highest level there is. */
  sections: readonly string[];
  /** Not from the parts about sources, limits or open questions. */
  smaller: readonly string[];
  leads: readonly string[];
  table: readonly string[];
  /** Everything in the note that would be a name, by its key: what other cards have too says nothing about this one. */
  all: ReadonlySet<string>;
}

/** A name on this many cards of a map comes from a template. */
const SHARED = 3;
/** The names of the program's own structures, old and new, in every language. */
let fixed: Set<string> | undefined;
const fixedNames = (): Set<string> =>
  (fixed ??= new Set(
    [
      ...everySectionName(),
      ...sectionAliasRows().flatMap(({ names, aliases }) => [...names, ...aliases]),
      // Structures of earlier versions.
      ...[
        "結論",
        "待確認",
        "狀態",
        "下一步",
        "障礙與風險",
        "和誰不同",
        "例子",
        "關鍵知識",
        "證據與來源",
        "取捨與限制",
        "圖像",
        "Conclusion",
        "Status",
        "Next step",
        "Blockers and risks",
        "How it differs",
        "Example",
        "Examples",
        "Key knowledge",
        "Evidence and sources",
        "Trade-offs and limitations",
        "Tradeoffs and limits"
      ]
    ].map(headingKey)
  ));
/** Words of a short heading that is about the note, not about its topic. */
const ABOUT_NOTE = new RegExp(
  [
    "限制",
    "爭議",
    "不確定",
    "來源",
    "出處",
    "參考資料",
    "參考連結",
    "參考文獻",
    "更新紀錄",
    "研究備註",
    "搜尋到的",
    "待確認",
    "校對",
    "驗收",
    "可信度",
    "limit",
    "disagree",
    "trade-?off",
    "source",
    "references",
    "update log",
    "open question",
    "research notes",
    "confidence"
  ]
    .map(word => headingKey(word))
    .join("|")
);
const wordsOnly = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "");
const aboutNote = (heading: string): boolean => ABOUT_NOTE.test(headingKey(heading));
const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d/.test(text);

/** 「前：後」 in two; null without a colon after a few characters. */
function halves(name: string): readonly [string, string] | null {
  const found = /^(.{2,16}?)\s*(?:：|:(?=\s|[^\x20-\x7e]))\s*(.+)$/.exec(name);
  return found && [found[1].trim(), found[2].trim()];
}
const ending = (text: string): string => plainWords(text).replace(/(?<![：:。，、,])[：:。，、,]+$/, "");
/** What a point starts with: bold or marked words, or those before a colon. */
function leadOf(line: string): string | null {
  const point = /^\s*(?:(?:> ?)+\s*)?(?:[-*+]|\d+[.)])\s+(?:\[.\]\s*)?(.+)/.exec(line)?.[1];
  const said = point ?? (/^\s*(?:> ?)*(?:\*\*|==)/.test(line) ? line.replace(/^\s*(?:> ?)*/, "") : null);
  if (!said) return null;
  const strong = /^(?:\*\*|==)(.+?)(?:\*\*|==)/.exec(said)?.[1];
  const before = point && /^([^：:。，]{2,20})[：:](?!\/)/.exec(point)?.[1];
  return strong || before ? ending(strong ?? before!) : null;
}

export function readWords(markdown: string): NoteWords {
  const headings: Heading[] = [];
  const smaller: string[] = [],
    leads: string[] = [],
    all = new Set<string>();
  let table: string[] = [];
  const lines = tidyText(markdown).split("\n");
  for (const line of lines) {
    const heading =
      /^(#{1,6})\s+((?!\s).+(?:(?<![\s#])|(?<=#)(?=\s+#))|#(?=#*\s*$)|.(?=[\n\r\u2028\u2029]*$))\s*(?:#+\s*)?$/.exec(
        line
      );
    const text = heading && plainWords(heading[2]);
    if (heading && text) headings.push({ level: heading[1].length, text });
  }
  const top = Math.min(...headings.map(({ level }) => level));
  /** The level of the part being left out; 0: none. */
  let skipped = 0;
  let rows: string[] = [];
  const endTable = (): void => {
    if (rows.length > 2 && /^[\s|:-]+$/.test(rows[1])) {
      const first = rows.slice(2).map(row => plainWords(row.replace(/^\s*\|/, "").split("|")[0]));
      first.forEach(cell => all.add(headingKey(cell)));
      if (!table.length && !skipped && first.length > 1) table = first;
    }
    rows = [];
  };
  for (const line of lines) {
    if (/^\s*(?:> ?)*\|/.test(line)) {
      rows.push(line.replace(/^\s*(?:> ?)*/, ""));
      continue;
    }
    endTable();
    const heading =
      /^(#{1,6})\s+((?!\s).+(?:(?<![\s#])|(?<=#)(?=\s+#))|#(?=#*\s*$)|.(?=[\n\r\u2028\u2029]*$))\s*(?:#+\s*)?$/.exec(
        line
      );
    if (heading) {
      const level = heading[1].length,
        text = plainWords(heading[2]);
      all.add(headingKey(text));
      if (skipped && level > skipped) continue;
      skipped = aboutNote(text) ? level : 0;
      if (!skipped && level > top) smaller.push(text);
      continue;
    }
    const lead = leadOf(line);
    if (!lead) continue;
    all.add(headingKey(lead));
    if (!skipped) leads.push(lead);
  }
  endTable();
  all.delete("");
  return {
    headings,
    sections: headings.filter(({ level }) => level === top).map(({ text }) => text),
    smaller,
    leads,
    table,
    all
  };
}

/** Which names of a map come from a template: the program's own, and those on several of its cards. */
export class MapWords {
  private readonly names = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  constructor(notes: Iterable<NoteWords> = []) {
    const add = (to: Map<string, number>, keys: Iterable<string>): void => {
      for (const key of keys) to.set(key, (to.get(key) ?? 0) + 1);
    };
    for (const { all } of notes) {
      add(this.names, all);
      add(this.starts, new Set([...all].flatMap(name => halves(name)?.[0] ?? [])));
    }
  }
  isTemplate(name: string): boolean {
    const key = headingKey(name),
      on = this.names.get(key) ?? 0;
    return (
      fixedNames().has(key) || knownName(name) || isDate(name) || (!!on && on + (this.starts.get(key) ?? 0) >= SHARED)
    );
  }
  /** What comes before its colon stands on several cards: what comes after it is this card's own. */
  own(name: string): string {
    const parts = halves(name);
    if (!parts) return name;
    const key = headingKey(parts[0]);
    const template = fixedNames().has(key) || (this.names.get(key) ?? 0) + (this.starts.get(key) ?? 0) >= SHARED;
    return template ? parts[1] : name;
  }
  /** The names of a card without cards below it, for the place beside it. */
  beside(words: NoteWords, title: string): readonly CardPart[] {
    const sections = words.sections
      .filter(name => !this.isTemplate(name) && !(wordsOnly(name).length <= 8 && aboutNote(name)))
      .map(name => this.part(name));
    if (sections.length > 1) return sections;
    const own = headingKey(title);
    for (const list of [words.smaller, words.leads, words.table]) {
      const seen = new Set<string>([own]);
      const parts = list.flatMap(name => {
        if (this.isTemplate(name)) return [];
        const part = this.part(name),
          key = headingKey(part.text);
        if (!isWord(part.text) || seen.has(key)) return [];
        seen.add(key);
        return [part];
      });
      if (parts.length > 1) return parts;
    }
    return sections;
  }
  part(name: string): CardPart {
    const text = this.own(name).replace(/^\d+[.、)]\s*/, "");
    return { text: text || name, at: name };
  }
}
/** Short enough and no sentence, number or date: it can stand for something. */
const isWord = (text: string): boolean =>
  wordsOnly(text).length > 1 &&
  textWidth(text, 1) <= LONGEST &&
  !/[。！？；，,;]|https?:/.test(text) &&
  !/^\d[\d.,%\s年月日-]*\S{0,3}$/.test(text) &&
  !/^\d{4}(?!\d)/.test(text);
/** In widths of a Chinese character. */
const LONGEST = 18;
