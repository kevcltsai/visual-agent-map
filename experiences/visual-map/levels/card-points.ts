// The points on the right of a card, at every depth of it: its own points, else the conclusion its text starts from. A text is never cut
// into sentences to fill the place: a chapter begins with a story, so what stood first was what said least (the owner, 2026-12-28:
// 「右邊在看圖文書的重點 太瑣碎了吧」). A card without points shows the names of the sections of its text there (`parts`, card-words.ts).
// Nothing of a text is left out here without a word: how many points stay out of sight is counted where they are drawn (point-list.ts).
// Pure text, no DOM.
import { nameOfPoint, sentenceWithList } from "../../../core/deep-summary";
import { saysNothingNew } from "../../../core/detail-ai-hash";
import { isPlaceholder } from "../../../core/note-placeholder";
import { AFTER_NAME } from "./point-name";
import { conclusionOf, endPart, knownName, opensWithConclusion, tidyText } from "./text-outline";

const HEADING =
  /^(#{1,6})\s+((?!\s).+(?:(?<![\s#])|(?<=#)(?=\s+#))|#(?=#*\s*$)|.(?=[\n\r\u2028\u2029]*$))\s*(?:#+\s*)?$/;
const LIST = /^(\s*)(?:[-*+•・‧]\s+|[•・]|\d+[.)]\s+|\d+、(?!\s*\d)\s*|[①-⑳]\s*)(?:\[.\]\s+)?(.+)/;
const NAME = /^\s*\*\*(?:(?!\*\*).)*[^*。！？.!?：:]\*\*\s*$/;
const LABEL = /^\s*\*\*(?:(?!\*\*).)+(?:\*\*\s*[：:]|[：:]\s*\*\*)\s*\S/;
const HAN = /\p{Script=Han}/u;
/** Letters and numbers alone: "+8%" and "-8%" are not the same point, so this only looks up a sentence in another. */
const letters = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
const speaks = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const same = (text: string): string => text.replace(/\s+/g, "").toLowerCase();

/** Around the words of a link to a page, until it is known whether they are part of a sentence or only say where it comes from. */
const [OPEN, CLOSE] = ["\u0001", "\u0002"];
const LINK = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, "g");

/** A character written as its number or its name (the AI's own preview is stored so): the map shows what it stands for, as the note does. */
const ENTITY = /&(?:#([1-9]\d{1,4})|(lt|gt|amp|quot));/g;
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"' };
/** The words of a line of Markdown. A link says its words and never a folder. */
function plain(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]/g, "")
    .replace(
      /(?<!\[)\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g,
      (_, to: string, as?: string) => as || to.split("/").pop()!.replace(/\.md$/, "")
    )
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/(?<!\[)\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, `${OPEN}$1${CLOSE}`)
    .replace(/https?:\/\/[^\s)）\]」。，]+/g, `${OPEN}${CLOSE}`)
    .replace(/(\*\*|__|==)(?=\S)(.+?)\1/g, "$2")
    .replace(/~~(?=\S)(.+?)~~/g, "")
    .replace(/(?<![A-Za-z0-9*])\*(?=\S)([^*]+?)\*(?![A-Za-z0-9*])/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(ENTITY, (_, code?: string, name?: string) => (code ? String.fromCodePoint(+code) : NAMED[name!]))
    .replace(/\s+/g, " ")
    .trim();
}
/** What only says that a page follows, and when it was written. */
const SAYS_WHERE =
  /資料來源|参考资料|參考資料|來源|来源|出處|出处|參考|参考|引自|詳見|详见|見|见|\b(?:sources?|see|via|from|ref(?:erence)?s?|accessed)\b|(?:19|20)\d\d\s*年?/giu;
const besidesLinks = (text: string): string => text.replace(LINK, "").replace(SAYS_WHERE, "");
const MARKS = new RegExp(`[${OPEN}${CLOSE}]`, "g");
const unmarked = (text: string): string => text.replace(MARKS, "").replace(/\s+/g, " ").trim();
/** Without where it comes from: the links in brackets, and a line that only names pages. Those stand in the text, not on the card. */
function withoutSource(text: string): string {
  const said = text.replace(
    /((?:(?<!\s)\s+)?[（(])([^（()）]*)([)）])/g,
    (all, open: string, inside: string, close: string) => {
      if (!inside.includes(OPEN)) return all;
      if (!speaks(besidesLinks(inside))) return "";
      // "(not for children, NEJM)": the condition stays.
      const kept = inside
        .split(/[，；;、]|,(?!\d{3})/)
        .filter(part => speaks(besidesLinks(part)))
        .map(part => part.replace(LINK, "").trim());
      return `${open}${kept.filter(Boolean).join(HAN.test(inside) ? "，" : ", ")}${close}`;
    }
  );
  return said.includes(OPEN) && !speaks(besidesLinks(said)) ? "" : unmarked(said);
}
const isPoint = (text: string): boolean => speaks(text) && !saysNothingNew(text) && !isPlaceholder(text);

/** A dot that ends no sentence: "Dr.", "Fig.", "vs.", an initial, the number of a point in a line. */
const NO_END =
  /(?:(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|Fig|Figs|No|Nos|vs|etc|e\.g|i\.e|al|St|Inc|Ltd|Jr|Sr|ca|cf|approx|Vol|pp?|\d{1,2})|\b[A-Z])\.$/;
const SENTENCE = new RegExp(
  `.+?(?:[。！？!?]+[」』”’）)]*|\\.(?=\\s+[\\p{Lu}\\p{Script=Han}\\d"“${OPEN}])|$)\\s*`,
  "gsu"
);
/** Prose, a sentence to a point. A piece too short to be one stays with the sentence before it. */
export function sentencesOf(line: string): string[] {
  const pieces = line.match(SENTENCE) ?? [];
  const out: string[] = [];
  let open = false;
  let gap = "";
  for (const raw of pieces) {
    const piece = raw.trim();
    if (!piece) continue;
    const short = piece.length < 12 && letters(piece).length < 4 && !piece.startsWith(OPEN);
    if (out.length && (open || short)) out[out.length - 1] += gap + piece;
    else out.push(piece);
    // The title of a page can ask a question; it is not cut either.
    const so = out[out.length - 1];
    open = NO_END.test(piece) || so.lastIndexOf(OPEN) > so.lastIndexOf(CLOSE);
    gap = /\s$/.test(raw) ? " " : "";
  }
  // A list has no full stop at the end of its lines.
  return out.map(sentence => (NO_END.test(sentence) ? sentence : sentence.replace(/[。.]$/, "")));
}

/** One row of a table: what it is about, and what the other columns say of it. */
function rowsOf(table: readonly string[]): string[] {
  const cells = table.map(row =>
    row
      .trim()
      .replace(/^\||\|$/g, "")
      .split(/(?<!\\)\|/)
      .map(cell => withoutSource(plain(cell.replace(/\\\|/g, "|"))))
  );
  const ruled = cells.length > 1 && /^[\s|:-]+$/.test(table[1]);
  const names = ruled ? cells[0] : [];
  return (ruled ? cells.slice(2) : cells).map(([about, ...rest]) => {
    const [colon, next] = HAN.test([about, ...rest].join("")) ? ["：", "；"] : [": ", "; "];
    const said = rest.flatMap((cell, i) =>
      cell ? [rest.length > 1 && names[i + 1] ? `${names[i + 1]} ${cell}` : cell] : []
    );
    return [about, said.join(next)].filter(Boolean).join(colon);
  });
}

interface Piece {
  text: string;
  /** Written as a point: it stays, also when the sentence of the card has its words. */
  listed: boolean;
  /** A line that leads to the list after it. */
  leads?: boolean;
  /** A line of a list. */
  item?: boolean;
  /** It is a link and nothing else. */
  links?: boolean;
}
/** "Not for:" and the few words of each point below it are one point. */
function joinLed(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (let at = 0; at < pieces.length; at++) {
    const piece = pieces[at];
    out.push(piece);
    if (!piece.leads) continue;
    let end = at + 1;
    while (pieces[end]?.item) end++;
    const led = pieces.slice(at + 1, end).map(({ text }) => text);
    if (!led.length || letters(led.join("")).length > 40 || led.some(text => /[：:。.；;]/.test(text))) continue;
    const han = HAN.test(piece.text);
    out[out.length - 1] = { text: piece.text + (han ? "" : " ") + led.join(han ? "、" : ", "), listed: true };
    at = end - 1;
  }
  return out;
}
/** What a text says, in its order: the points of its lists with what stands under them, the rows of its tables, its sentences. */
function read(markdown: string): Piece[] {
  const out: Piece[] = [];
  /** The point that lines further in belong to. */
  let item: { indent: number; words: string[] } | null = null;
  let table: string[] = [];
  const endItem = (): void => {
    if (!item) return;
    let [first, ...under] = item.words.map(words => withoutSource(words)).filter(Boolean);
    // A list of links and nothing else can be what the card is about ("which apps"), so it is only left out beside other words.
    const links = !first && item.words.some(words => speaks(unmarked(words)));
    if (links) [first, ...under] = item.words.map(unmarked).filter(Boolean);
    item = null;
    if (!first) return;
    const han = HAN.test(first);
    const joined = under
      .map((words, i) => (i < under.length - 1 ? words.replace(/[。.；;]$/, "") : words))
      .join(han ? "、" : ", ");
    const text = !joined
      ? first
      : /[：:]$/.test(first)
        ? first + (han ? "" : " ") + joined
        : first.replace(/[。.]$/, "") + (han ? "：" : ": ") + joined;
    out.push({ text, listed: true, item: true, links });
  };
  const endTable = (): void => {
    out.push(...rowsOf(table).map(text => ({ text, listed: true })));
    table = [];
  };
  const lines = tidyText(markdown)
    .split("\n")
    .map(line =>
      line
        .replace(/\t/g, "    ")
        .replace(/^\s{0,3}(?:>\s?)+/, "")
        // The title of a box is a name; a long one is what the box says.
        .replace(/^\[![\w-]+\][+-]?\s*(?:.{1,12}$)?/, "")
    )
    // A page a footnote stands for.
    .filter(line => !/^\s*\[\^[^\]]+\]:/.test(line));
  lines.forEach((line, at) => {
    if (/^\s*\|/.test(line)) {
      endItem();
      return void table.push(line);
    }
    if (table.length) endTable();
    if (!line.trim()) return;
    const found = LIST.exec(line);
    const indent = found ? found[1].length : /^\s*/.exec(line)![0].length;
    if (item && indent > item.indent + (found ? 1 : 0)) return void item.words.push(plain(found ? found[2] : line));
    endItem();
    // A line that is bold from end to end and is no sentence is the name of what follows, as a heading is.
    if (HEADING.test(line) || /^\s*(?:[-*_]\s*){3,}$/.test(line) || NAME.test(line)) return;
    if (found) return void (item = { indent, words: [plain(found[2])] });
    // "Not for:" leads to the list below it: without it the points of the list say something else.
    const after = lines.slice(at + 1).find(next => next.trim());
    if (/[：:]\s*$/.test(line) && after && (LIST.test(after) || /^\s*\|/.test(after)))
      return void out.push({ text: withoutSource(plain(line)), listed: true, leads: LIST.test(after) });
    const sentences = sentencesOf(plain(line)).map(withoutSource);
    // A paragraph wrapped in the middle of a sentence.
    const last = out[out.length - 1];
    if (last && !last.listed && /^[a-z]/.test(line) && lines[at - 1]?.trim())
      last.text += ` ${sentences.shift() ?? ""}`;
    // "**When not to**: a small task." is written as a point, also without the sign of a list.
    const named = LABEL.test(line);
    out.push(...sentences.map((text, i) => ({ text, listed: named && !i })));
  });
  endItem();
  if (table.length) endTable();
  let where = false;
  const said = out.filter(({ text, leads, item: inList }) => {
    // "Sources:" and the list under it.
    where = leads ? !speaks(text.replace(SAYS_WHERE, "")) : where && !!inList;
    return !where && isPoint(text);
  });
  const kept = said.some(({ links, leads }) => !links && !leads) ? said.filter(({ links }) => !links) : said;
  return kept.filter(({ leads }, at) => !leads || kept[at + 1]?.item);
}

/** What a text says that the sentence of the card does not. A list that says nothing else says nothing. */
function unsaid(text: string, line: string): Piece[] {
  const left = letters(plain(line));
  // Marks and spaces are rarely as many as the words: what is far longer than the sentence is not looked up.
  const says = ({ text: point }: Piece): boolean =>
    !!left && point.length < left.length * 3 + 20 && left.includes(letters(point));
  const all = read(text).filter(piece => piece.listed || !says(piece));
  return all.every(says) ? [] : all;
}
const once = (points: readonly string[]): string[] => [...new Map(points.map(point => [same(point), point])).values()];
const textsOf = (pieces: readonly Piece[]): string[] => once(joinLed(pieces).map(({ text }) => text));

/** The parts of a note on their highest level, without those that every note can have (sources, log, open questions). */
function sectionsOf(detail: string): Array<{ name: string; text: string }> {
  const parts: Array<{ name: string; level: number; lines: string[] }> = [{ name: "", level: 0, lines: [] }];
  for (const line of tidyText(detail).split("\n")) {
    const heading = HEADING.exec(line);
    if (heading)
      parts.push({
        name: plain(heading[2]).replace(new RegExp(`[${OPEN}${CLOSE}]`, "g"), ""),
        level: heading[1].length,
        lines: []
      });
    else parts[parts.length - 1].lines.push(line);
  }
  const conclusion = opensWithConclusion(detail) ? parts.find(({ name }) => !!name) : undefined;
  const out: Array<{ name: string; text: string }> = [];
  let skipped = 0;
  const top = Math.min(
    ...parts.filter(part => part.level && part !== conclusion && !knownName(part.name)).map(({ level }) => level)
  );
  for (const part of parts) {
    if (skipped && part.level > skipped) continue;
    skipped = part.name && part !== conclusion && (endPart(part.name) || knownName(part.name)) ? part.level : 0;
    if (skipped) continue;
    const text = part.lines.join("\n");
    if (part.level > top && out.length && part !== conclusion) out[out.length - 1].text += `\n\n${text}`;
    else out.push({ name: part === conclusion ? "" : part.name, text });
  }
  return out;
}
/** A text that says no more than this is taken in at a glance: it stands there as it is. */
const FEW = 3;
/** Someone set the text down as points, at least half of it: those lines are its points, unlike the sentences of a chapter. */
const inPoints = (pieces: readonly Piece[]): boolean => {
  const listed = pieces.filter(piece => piece.listed).length;
  return listed > 1 && listed * 2 >= pieces.length;
};
/**
 * What of the text of a card can stand as its points: its conclusion, without what the sentence of the card says already; else a text
 * that is mostly points, or says no more than three things: first one of each part by its name, then the others. Other texts: [].
 */
function pointsOfText(detail: string, line: string): string[] {
  const conclusion = conclusionOf(detail);
  if (conclusion) {
    const said = letters(plain(line));
    const more = unsaid(conclusion, line).filter(({ text }) => !said.includes(letters(text)));
    // The list is what someone wrote as points; the paragraph over it says the sentence of the card in other words.
    const listed = more.filter(piece => piece.listed);
    if (more.length) return textsOf(listed.length > 1 ? listed : more);
  }
  const told = sectionsOf(detail).map(({ name, text }) => ({ name, pieces: unsaid(text, line) }));
  const whole = told.flatMap(({ pieces }) => pieces);
  if (whole.length > FEW && !inPoints(whole)) return [];
  const parts = told
    .map(({ name, pieces }) => ({ name, pieces: whole.length > FEW ? pieces.filter(({ listed }) => listed) : pieces }))
    .filter(({ pieces }) => pieces.length);
  if (parts.length < 2) return textsOf(parts[0]?.pieces ?? []);
  const said = parts.map(({ name, pieces }) => {
    if (!name) return textsOf(pieces);
    const han = HAN.test(name);
    const lead = /[？?！!：:]$/.test(name) ? name : name + (han ? "：" : ":");
    const [first, ...rest] = textsOf([{ text: lead, listed: true, leads: true }, ...pieces]);
    const named = first === lead ? rest : [first, ...rest];
    return named.map(point => (point.startsWith(lead) ? point : `${lead}${han ? "" : " "}${point}`));
  });
  return once([...said.map(([first]) => first), ...said.flatMap(([, ...rest]) => rest)]);
}

/** The points written with a name keep it apart, so that it can stand over its sentence (point-list.ts). */
function withNames(points: readonly string[], summary: string): string[] {
  const named = new Map<string, string>();
  for (const line of sentenceWithList(summary)?.points ?? []) {
    const found = nameOfPoint(line);
    if (!found) continue;
    const [name, says] = [found.name, found.says].map(text => withoutSource(plain(text)));
    if (name && says) named.set(letters(name + says), name + AFTER_NAME + says);
  }
  return named.size ? points.map(point => named.get(letters(point)) ?? point) : [...points];
}

/** A preview that is a list and nothing else is the points of the card, not a text of its own. */
export const isPointList = (preview: string): boolean =>
  !!preview.trim() && !/!\[/.test(preview) && preview.split("\n").every(line => !line.trim() || LIST.test(line));
/** Those that a text does not have in the same words. */
export function notIn(text: string, points: readonly string[]): string[] {
  if (!points.length) return [];
  const said = letters(unmarked(plain(tidyText(text).replace(/\n/g, " "))));
  return points.filter(point => !said.includes(letters(point)));
}

/**
 * The points of a card: the list under its sentence, else what its preview says, else its conclusion (pointsOfText). They stand beside
 * the card; the page of its text begins with the text (LevelCards.of, `over`).
 */
export function pointsOf(summary: string, preview: string, detail: string): string[] {
  const line = sentenceWithList(summary)?.lead ?? summary;
  for (const text of [line === summary ? "" : summary.slice(summary.indexOf(line) + line.length), preview]) {
    const points = withNames(textsOf(unsaid(text, line)), summary);
    if (points.length) return points;
  }
  return pointsOfText(detail, line);
}
