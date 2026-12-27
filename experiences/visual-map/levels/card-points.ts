// The points on the right of a card, at every depth of it: a card's own points where it has them, else what its text says, one sentence
// to a line. Until 2026-12-28 a card showed the names of the sections there, or a whole paragraph; neither can be taken in at a glance.
// Nothing of a text is left out here without a word: how many points stay out of sight is counted where they are drawn (point-list.ts).
// Pure text, no DOM.
import { sentenceWithList } from "../../../core/deep-summary";
import { saysNothingNew } from "../../../core/detail-ai-hash";
import { isPlaceholder } from "../../../core/note-placeholder";
import { endPart, knownName, opensWithConclusion, tidyText } from "./text-outline";

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const LIST = /^(\s*)(?:[-*+•・‧]\s+|[•・]|\d+[.)]\s+|\d+、\s*|[①-⑳]\s*)(?:\[.\]\s+)?(.+)/;
const HAN = /\p{Script=Han}/u;
/** Letters and numbers alone: "+8%" and "-8%" are not the same point, so this only looks up a sentence in another. */
const letters = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
const same = (text: string): string => text.replace(/\s+/g, "").toLowerCase();

/** Around the words of a link to a page, until it is known whether they are part of a sentence or only say where it comes from. */
const [OPEN, CLOSE] = ["\u0001", "\u0002"];
const LINK = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, "g");

/** The words of a line of Markdown. A link says its words and never a folder. */
function plain(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]/g, "")
    .replace(
      /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g,
      (_, to: string, as?: string) => as || to.split("/").pop()!.replace(/\.md$/, "")
    )
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, `${OPEN}$1${CLOSE}`)
    .replace(/https?:\/\/[^\s)）\]」。，]+/g, `${OPEN}${CLOSE}`)
    .replace(/(\*\*|__|==|~~)(?=\S)(.+?)\1/g, "$2")
    .replace(/(?<![A-Za-z0-9*])\*(?=\S)([^*]+?)\*(?![A-Za-z0-9*])/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
/** Without where it comes from: links in brackets, and what is a link and nothing else. Those stand in the text, not on the card. */
function withoutSource(text: string): string {
  const said = text.replace(/\s*[（(]([^（()）]*)[)）]/g, (all, inside: string) =>
    inside.includes(OPEN) && letters(inside.replace(LINK, "")).length <= 12 ? "" : all
  );
  if (said.includes(OPEN) && letters(said.replace(LINK, "")).length < 2) return "";
  return said
    .replace(new RegExp(`[${OPEN}${CLOSE}]`, "g"), "")
    .replace(/\s+/g, " ")
    .trim();
}
const isPoint = (text: string): boolean => !!letters(text) && !saysNothingNew(text) && !isPlaceholder(text);

/** A dot that ends no sentence: "Dr.", "Fig.", "vs.", an initial, the number of a point in a line. */
const NO_END =
  /(?:(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|Fig|Figs|No|Nos|vs|etc|e\.g|i\.e|al|St|Inc|Ltd|Jr|Sr|ca|cf|approx|Vol|pp?|\d{1,2})|\b[A-Z])\.$/;
/** Prose, a sentence to a point. A piece too short to be one stays with the sentence before it. */
export function sentencesOf(line: string): string[] {
  const pieces =
    line.match(
      new RegExp(`.+?(?:[。！？!?]+[」』”’）)]*|\\.(?=\\s+[\\p{Lu}\\p{Script=Han}\\d"“${OPEN}])|$)\\s*`, "gsu")
    ) ?? [];
  const out: string[] = [];
  let open = false;
  let gap = "";
  for (const raw of pieces) {
    const piece = raw.trim();
    if (!piece) continue;
    const short = letters(piece).length < 4 && !piece.startsWith(OPEN);
    if (out.length && (open || short)) out[out.length - 1] += gap + piece;
    else out.push(piece);
    open = NO_END.test(piece);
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
    const [first, ...under] = item.words.map(words => withoutSource(words)).filter(Boolean);
    item = null;
    if (!first) return;
    const han = HAN.test(first);
    const joined = under.join(han ? "、" : ", ");
    const text = !joined
      ? first
      : /[：:]$/.test(first)
        ? first + (han ? "" : " ") + joined
        : first.replace(/[。.]$/, "") + (han ? "：" : ": ") + joined;
    out.push({ text, listed: true, item: true });
  };
  const endTable = (): void => {
    out.push(...rowsOf(table).map(text => ({ text, listed: true })));
    table = [];
  };
  const lines = tidyText(markdown)
    .split("\n")
    .map(line => line.replace(/^\s{0,3}(?:>\s?)+/, "").replace(/^\[![\w-]+\][+-]?\s*/, ""))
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
    if (HEADING.test(line) || /^\s*(?:[-*_]\s*){3,}$/.test(line)) return;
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
    out.push(...sentences.map(text => ({ text, listed: false })));
  });
  endItem();
  if (table.length) endTable();
  return joinLed(out.filter(({ text }) => isPoint(text)));
}

/** Its points, each once; a sentence that the card says on its left is no point. A list that says nothing else is none either. */
function pointsIn(text: string, line: string): string[] {
  const left = letters(plain(line));
  const says = ({ text: point }: Piece): boolean => !!left && left.includes(letters(point));
  const all = read(text).filter(piece => piece.listed || !says(piece));
  if (all.every(says)) return [];
  return [...new Map(all.map(({ text: point }) => [same(point), point])).values()];
}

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
/** What the text of a card says: all of it when it is one part, else each part by its name and the first thing it says. */
function pointsOfText(detail: string, line: string): string[] {
  const parts = sectionsOf(detail)
    .map(({ name, text }) => ({ name, points: pointsIn(text, line) }))
    .filter(({ points }) => points.length);
  if (parts.length < 2) return parts[0]?.points ?? [];
  return parts.flatMap(({ name, points }) => {
    if (!name) return points;
    const [first] = points;
    return /[？?！!：:]$/.test(name)
      ? `${name}${HAN.test(name) ? "" : " "}${first}`
      : `${name}${HAN.test(name + first) ? "：" : ": "}${first}`;
  });
}

/**
 * The points of a card: the list under its sentence, else what its preview says, else what its text says. `over`: they stand over its text
 * too, because the text does not have them itself.
 */
export function pointsOf(summary: string, preview: string, detail: string): { points: string[]; over: boolean } {
  const line = sentenceWithList(summary)?.lead ?? summary;
  for (const text of [line === summary ? "" : summary.slice(summary.indexOf(line) + line.length), preview]) {
    const points = pointsIn(text, line);
    if (!points.length) continue;
    const said = letters(plain(tidyText(detail).replace(/\n/g, " ")));
    return { points, over: !!said && points.some(point => !said.includes(letters(point))) };
  }
  return { points: pointsOfText(detail, line), over: false };
}
