/**
 * Whether a note says only what its sources say. The program lists every sentence and table row; the proofread reads the whole pages and
 * says of each whether it states a fact and whether a page says the same, with the page's own words; the program finds those words on the
 * page it fetched itself and leads the reader there. Which sentences are facts is the proofreader's to judge, not a word list's. Whether
 * the source itself is right is not judged.
 */
import { nothingNewSentences } from "../ai/section-locale";
import { translateNote, type ContentLanguage } from "../i18n";
import { lastCitation } from "./last-citation";
import { linkSafeSentences } from "./number-coverage";
import { passageUrl, siteOf, sourceQuoteMark, surroundings } from "./source-quotes";
import { asksUser } from "./note-labels";
import { DEFINITION, sourcesOf, type NoteCitations } from "./steps/research-proof/citations";
import type { ProofSource } from "./steps/research-proof/sources";
import { asRead, type OpenReason } from "./steps/research-proof/outcome";
import { webUrlKey, webUrlsIn } from "./web-sources";

/** A sentence or table row of the note, to be compared with its sources. */
export interface CitedSentence {
  id: string;
  chapter: number;
  /** As the reader sees it, with the words its line or table leads in with. */
  text: string;
  /** As the note writes it. */
  raw: string;
  /** The ids of its sources; empty when it cites none: then any page of the note that was read may hold it. */
  sources: string[];
  /** The first web address it cites, as the note writes it. */
  link?: string;
  /** A row of a table. */
  row?: true;
  /** It cites a page that was not read too: what the pages that were read do not have may stand there. */
  closed?: true;
}

/** At most this many sentences are compared; the rest are named open. */
export const CITED_MAX = 150;

export const TABLE = /^[\s>]*\|/;
export const RULE = /^(?=[^-]*-)[\s>]*(?:[:|-][\s:|-]*)?$/;
export const PREFIX = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[!\w+\][+-]?\s*)?/;
const CITATIONS = String.raw`(?:\s*(?:\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|<a\b[^>\n]*>.*?<\/a>|\[\^[^\]\n]+\]))+`;
const LEADING_CITATION = new RegExp(`^${CITATIONS}`);
const ALL_CITATIONS = new RegExp(CITATIONS, "g");
/** The words a line starts with before a colon ("2025/26 USDA 預測（千袋）："): they speak for all of it. */
export const LEAD = /^[^：:。！？!?|]{2,60}[：:](?!\/\/)/;
/** "資料來源：…", "Source: …": a line that only names a source. */
const SOURCE_LINE =
  /^[\s>*_(（]*(?:(?:以上|上表|上述|表中)?(?:的)?(?:資料|资料|數據|数据|數字|数字)?(?:來源|来源|出處|出处|引自|來自|来自|取自)|sources?\b)/i;
const SOURCE_LINE_MAX = 40;
/** A line that says more than where something is from ("來源指出 2025 年…") is a statement, not a source line. */
export const isSourceLine = (line: string): boolean => {
  const said = bare(line);
  return SOURCE_LINE.test(line) && said.length <= SOURCE_LINE_MAX && !/\d/.test(said);
};

const withoutLastCitation = (text: string): string => {
  const cited = lastCitation(text);
  return cited ? text.slice(0, cited.index) + cited.mark : text;
};
/** The sentence as a list names it: without the names of the sources at its end, a row without its outer bars. It still stands so in the note. */
export const namedAs = (raw: string): string =>
  withoutLastCitation(raw.replace(/^[\s>]*\|\s*|(?:(?<!\s)\s+)?\|\s*$/g, "")).trim();

export const bare = (text: string): string =>
  asRead(text.replace(/%%vam-[^%\n]*%%/g, "").replace(ALL_CITATIONS, ""))
    .replace(/[（(]\s*[）)]/g, "")
    .trim();
const squeezed = (text: string): string => bare(text).normalize("NFKC").replace(/\s+/g, "");

/** The sentences of a line, each with the citations that follow its full stop. */
export function sentencesOf(line: string): string[] {
  const out: string[] = [];
  for (const piece of linkSafeSentences(line)) {
    const cited = out.length ? (LEADING_CITATION.exec(piece)?.[0] ?? "") : "";
    if (cited) out[out.length - 1] += cited;
    const rest = piece.slice(cited.length);
    if (rest.trim() || !out.length) out.push(rest);
    else out[out.length - 1] += rest;
  }
  return out;
}

export const wasRead = (item: ProofSource): boolean => item.status === "read" && !!item.text;

/**
 * Every sentence and table row of the note. `ask`: to be compared; `unread`: it cites pages of which none was read, so nothing can be said
 * of it.
 */
export function noteSentences(
  parts: readonly string[],
  citations: NoteCitations,
  sources: readonly ProofSource[]
): { ask: CitedSentence[]; unread: CitedSentence[] } {
  const ask: CitedSentence[] = [];
  const unread: CitedSentence[] = [];
  /** What a piece of the note cites: nothing, or the sources and whether one of them was read. */
  const citedIn = (text: string): { read: string[]; closed: string[]; link?: string } | undefined => {
    const cited = citations.in(text);
    const items = sourcesOf(cited, sources).filter(item => !!item);
    if (!items.length && !cited.unresolved) return undefined;
    const link = cited.urls[0] ?? webUrlsIn(text)[0];
    return {
      ...(link ? { link } : {}),
      read: items.filter(wasRead).map(item => item.id),
      closed: items.filter(item => !wasRead(item)).map(item => item.id)
    };
  };
  const add = (said: Omit<CitedSentence, "id" | "sources">, cited: ReturnType<typeof citedIn>): void => {
    const item = { ...said, ...(cited?.link ? { link: cited.link } : {}) };
    if (cited && !cited.read.length) unread.push({ id: "", ...item, sources: cited.closed });
    else
      ask.push({
        id: `F${ask.length + 1}`,
        ...item,
        sources: cited?.read ?? [],
        ...(cited?.closed.length ? { closed: true as const } : {})
      });
  };
  parts.forEach((part, at) => {
    const lines = part.split("\n");
    let heads: string[] = [];
    lines.forEach((line, row) => {
      // A line the program wrote (the page's sentence under a source, %%vam-q:9212ebc6%%) says nothing of the note's own.
      if (/^\s*#{1,6}\s/.test(line) || DEFINITION.test(line) || sourceQuoteMark(line) !== undefined) return;
      if (TABLE.test(line)) {
        const cells = line.split(/(?<!\\)\|/).slice(1, -1);
        if (RULE.test(lines[row + 1] ?? "")) heads = cells.map(bare);
        if (RULE.test(line) || RULE.test(lines[row + 1] ?? "")) return;
        const said = cells
          .map((cell, column) => ({ head: heads[column] ?? "", cell: bare(cell) }))
          .filter(item => item.cell);
        if (!said.length) return;
        // The source line under the table speaks for its rows.
        const under = lines.slice(row).find(next => next.trim() && !TABLE.test(next)) ?? "";
        const text = said.map(({ head, cell }) => (head ? `${head}: ${cell}` : cell)).join("; ");
        add(
          { chapter: at + 1, text, raw: line, row: true },
          citedIn(line) ?? (isSourceLine(under) ? citedIn(under) : undefined)
        );
        return;
      }
      const body = line.replace(PREFIX, "");
      if (isSourceLine(body) && citedIn(body)) return;
      const pieces = sentencesOf(body);
      const lead = pieces.length > 1 ? (LEAD.exec(pieces[0])?.[0] ?? "") : "";
      pieces.forEach((raw, place) => {
        const said = bare(raw);
        if (nothingNewSentences().has(said.replace(/[.。]$/, ""))) return;
        // A question to the author of the note states nothing to compare.
        if (asksUser(said)) return;
        if (said.length < 4 || !/\p{L}/u.test(said)) return;
        // "甲 41,870；乙 26,550 [a]": a series is cited at its end.
        let last = place;
        while (/[；;]\s*$/.test(pieces[last]) && last < pieces.length - 1) last++;
        // The words before the colon speak for the series, up to its full stop.
        const inSeries = place > 0 && pieces.slice(0, place).every(piece => /[；;]\s*$/.test(piece));
        add(
          { chapter: at + 1, text: inSeries && lead ? `${bare(lead)}${said}` : said, raw: raw.trim() },
          citedIn(raw) ?? citedIn(pieces[last])
        );
      });
    });
  });
  return { ask, unread };
}

/** The proofread's answer for one sentence. */
export interface SourceAnswer {
  id: string;
  /**
   * same, different or absent: what the page says of it. nothing: it says that something was not found, and no page has it; found: one
   * does. own: it states no fact of a source (the writer's inference, sum or advice, or words about the note itself). disputed (核對 only):
   * one page says so and another says otherwise.
   */
  verdict: string;
  /** Words copied from the text of a source. */
  proofs: { source: string; quote: string }[];
  /** Words copied from the page that give the year when the proofs do not; "none" when the page gives none. */
  year: string;
  /** 核對: what the page says, in one plain sentence. */
  says?: string;
}

/** A sentence its page holds, and where. */
export interface Backed {
  sentence: CitedSentence;
  url?: string;
  /** The passages as a reader is shown them. */
  shown: string[];
  /** The page's words that give the year, when they stand elsewhere on it. */
  yearFrom?: string;
  /** The sentence names a year and the page names none. */
  undated?: true;
}

/** The longest passage taken as a proof; the proofreader is asked for 600. */
export const PASSAGE_MAX = 1500;
/** A passage shorter than this (spaces aside) says too little. */
const PASSAGE_MIN = 6;
/** Letters and digits as they are read: one kind of quote mark and dash, no spaces, no bold marks. */
const flat = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s|\*\*/g, "");
/** Whether the page has `words` as they are, in one piece: a sentence, or the lines of a table row one after the other. */
export function onPage(page: string, words: string): boolean {
  const wanted = flat(words);
  return wanted.length >= PASSAGE_MIN && words.length <= PASSAGE_MAX && flat(page).includes(wanted);
}

export const standsIn = (
  proof: { source: string; quote: string },
  sentence: CitedSentence,
  sources: readonly ProofSource[]
): boolean =>
  (!sentence.sources.length || sentence.sources.includes(proof.source)) &&
  onPage(sources.find(item => item.id === proof.source && wasRead(item))?.text ?? "", proof.quote);

/**
 * The sentence with its place on the page, when the answer says they mean the same and every passage it copied stands on a page the
 * sentence cites (any page read when it cites none), or that no page has what it says was not found; else undefined. What the passage
 * means is the proofreader's to judge: the program compares no numbers.
 */
export function backedBy(
  sentence: CitedSentence,
  answer: SourceAnswer | undefined,
  sources: readonly ProofSource[]
): Backed | undefined {
  if (answer?.verdict === "nothing") return { sentence, shown: [] };
  if (answer?.verdict !== "same") return undefined;
  // A piece too short to find by (a column's head) neither helps nor harms.
  const proofs = answer.proofs.filter(proof => flat(proof.quote).length >= PASSAGE_MIN);
  if (!proofs.length || !proofs.every(proof => standsIn(proof, sentence, sources))) return undefined;
  const source = sources.find(item => item.id === proofs[0].source)!;
  const year = answer.year.trim();
  return {
    sentence,
    ...(source.url ? { url: source.url } : {}),
    shown: proofs.filter(item => item.source === source.id).map(item => item.quote.trim()),
    ...(/^none$/i.test(year) ? { undated: true as const } : year && onPage(source.text, year) ? { yearFrom: year } : {})
  };
}

/**
 * The detail with the way to each passage: the source link beside a sentence opens the page at the passage and at the year when that stands
 * elsewhere on the page; a sentence with no source beside it gets one, unless its line or the source line of its table has that page; a
 * year the page does not give is said after the sentence.
 */
export function linkPassages(text: string, backed: readonly Backed[], language: ContentLanguage): string {
  const lines = text.split("\n");
  for (const { sentence, url, shown, yearFrom, undated } of backed) {
    if (sentence.chapter !== 2) continue;
    const row = !!sentence.row;
    const at = lines.findIndex(line => (row ? line === sentence.raw : line.includes(sentence.raw)));
    if (at < 0) continue;
    const passages = [...shown, ...(yearFrom ? [yearFrom] : [])];
    const isPage = (address: string): boolean => !!url && webUrlKey(address) === webUrlKey(url);
    const linked = url
      ? sentence.raw.replace(
          /(\]\(\s*<?|href=")(https?:\/\/(?:[^()\s>"]|\([^()\s>"]*\))+)/g,
          (all: string, open: string, address: string) =>
            isPage(address) ? `${open}${passageUrl(address, passages)}` : all
        )
      : sentence.raw;
    const near = row
      ? `${lines[at]}\n${lines.slice(at).find(line => line.trim() && !TABLE.test(line)) ?? ""}`
      : lines[at];
    const added =
      url && !sentence.sources.length && !webUrlsIn(near).some(isPage)
        ? `${/[。！？；，、：）]$/.test(sentence.raw) ? "" : " "}[${siteOf(url)}](${passageUrl(url, passages)})`
        : "";
    const said = `${added}${undated ? translateNote(language, "note.year_not_given") : ""}`;
    // In a row the words go into the last cell that says something.
    const next = !said
      ? linked
      : row
        ? linked.replace(/((?<!\s)\s*\|\s*)$/, `${said.replace(/\$/g, "$$$$")}$1`)
        : `${linked}${said}`;
    lines[at] = lines[at].replace(sentence.raw, () => next);
  }
  return lines.join("\n");
}

/** What stands around a passage is sent with it: the proofreader copied only the words that show the mistake, the sentence says more. */
export const PASSAGE_AROUND = 300;

/** A sentence whose words the fix changed, and what its pages say there, to compare it with again. */
export interface Reworded {
  sentence: CitedSentence;
  passages: string[];
}

/** What `edits` made of a sentence, or undefined when they left it. */
export function reworded(
  sentence: CitedSentence,
  answer: SourceAnswer | undefined,
  edits: readonly { quote: string; replacement: string }[],
  sources: readonly ProofSource[]
): Reworded | undefined {
  const edited = (text: string): string =>
    edits.reduce((now, { quote, replacement }) => now.replace(quote, () => replacement), text);
  const raw = edited(sentence.raw);
  if (raw === sentence.raw) return undefined;
  // A row put right whole: each cell keeps the name of its column.
  const was = sentence.row ? cellsIn(sentence.raw) : [];
  const text =
    was.length && cellsIn(raw).length === was.length
      ? cellsIn(raw).reduce(
          (now, cell, at) => (cell === was[at] ? now : now.replace(bare(was[at]), () => bare(cell))),
          sentence.text
        )
      : edited(sentence.text);
  const pageOf = (id: string | undefined): string => sources.find(item => item.id === id)?.text ?? "";
  const passages: string[] = [];
  for (const { source, quote } of (answer?.proofs ?? []).filter(proof => standsIn(proof, sentence, sources)))
    if (!passages.some(passage => onPage(passage, quote)))
      passages.push(surroundings(pageOf(source), quote, PASSAGE_AROUND) ?? quote);
  if (answer && onPage(pageOf(answer.proofs[0]?.source), answer.year)) passages.push(answer.year);
  return {
    sentence: { ...sentence, raw, text: text === sentence.text ? bare(raw) : text },
    passages
  };
}

/**
 * The passages of its page that a wrong sentence can be put right from: `quote` stands in a sentence whose page says something else, or
 * has what the sentence says was not found, and the copied words stand on the page. Empty when nothing on a page says better.
 * `row`: a table row that says nothing was found is put right whole, or the cells that say so stay beside the new words.
 */
export function betterSaid(
  chapter: number,
  quote: string,
  cited: readonly CitedSentence[],
  answers: readonly SourceAnswer[],
  sources: readonly ProofSource[]
): { passages: string[]; row?: string } {
  const wanted = squeezed(quote);
  const sentence = wanted
    ? cited.find(item => item.chapter === chapter && squeezed(item.raw).includes(wanted))
    : undefined;
  const answer = answers.find(item => item.id === sentence?.id);
  if (!sentence || (answer?.verdict !== "different" && answer?.verdict !== "found")) return { passages: [] };
  return {
    passages: answer.proofs.filter(proof => standsIn(proof, sentence, sources)).map(proof => proof.quote),
    ...(sentence.row && answer.verdict === "found" ? { row: sentence.raw.trim() } : {})
  };
}

const cellsIn = (row: string): string[] =>
  row
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map(cell => cell.trim());
/** A cell that says nothing was found, and one that says there is no source: beside a source link only the second is wrong. */
const SAYS_NONE =
  /^(?:(?:[無无]|沒有?|没有?|查無|查无|\bno\b|\bnone\b).{0,12}(?:來源|来源|資料|资料|數據|数据|證據|证据|查到|找到|sources?|data|evidence|found)|未(?:查到|找到)|not found\b|unknown$|[—-]$)/i;
const NO_SOURCE = /^(?:[無无]|沒有?|没有?|查無|查无|未(?:查到|找到)|\bno\b).{0,12}(?:來源|来源|sources?\b)/i;
/**
 * Whether `after` is the table row `before` put right: the same cells under the same name, one that said nothing was found says something
 * now, and none says that there is no source. Another column may rightly go on saying that nothing was found.
 */
export function rowPutRight(before: string, after: string): boolean {
  const was = cellsIn(before);
  const now = cellsIn(after);
  const empty = (cell: string): boolean => !cell || SAYS_NONE.test(cell);
  const filled = (cell: string, at: number): boolean => at > 0 && cell !== was[at] && !empty(cell);
  const hadNone = was.some((cell, at) => at > 0 && empty(cell));
  return (
    /^\s*\|.*\|\s*$/.test(after) &&
    now.length === was.length &&
    now[0] === was[0] &&
    now.some((cell, at) => filled(cell, at) && (!hadNone || empty(was[at]))) &&
    !now.some((cell, at) => at > 0 && NO_SOURCE.test(cell))
  );
}

/** Why each sentence of `open` is open, and the page to look at. `asked`: the sentences of the note, `compared`: the proofread's answers. */
export function openReasons(
  open: readonly string[],
  sources: readonly ProofSource[],
  asked: readonly CitedSentence[],
  compared: readonly { sentence: CitedSentence; answer?: SourceAnswer }[],
  /** Sentences whose number stands on a page that nobody read (its table came without values), and that page when it is known. */
  unread: ReadonlyMap<CitedSentence, string | undefined> = new Map()
): OpenReason[] {
  return open.map(said => {
    const wanted = squeezed(said);
    const from = asked.find(item => squeezed(item.raw).includes(wanted));
    if (!from) return { said, group: "unconfirmed" };
    const told = compared.find(item => item.sentence === from)?.answer;
    const proof = told?.proofs.find(item =>
      standsIn(item, told.verdict === "found" ? { ...from, sources: [] } : from, sources)
    );
    const source = sources.find(item => item.id === (unread.get(from) ?? proof?.source ?? from.sources[0]));
    return {
      said,
      group: told?.verdict === "found" && proof ? "found_after_all" : source || from.link ? "unconfirmed" : "no_source",
      ...(!from.row && squeezed(from.text) !== squeezed(from.raw) ? { text: from.text } : {}),
      ...(source?.url
        ? {
            url: proof ? passageUrl(source.url, [proof.quote]) : source.url,
            read: wasRead(source) && !unread.has(from),
            ...(source.status === "cut" ? { tooLong: true as const } : {})
          }
        : from.link
          ? { url: from.link, read: false }
          : unread.has(from)
            ? { read: false }
            : {})
    };
  });
}
