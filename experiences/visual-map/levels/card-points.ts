// The points on the right of a card, at every depth of it: a card's own points where it has them, else what its text says, one sentence
// to a line. Until 2026-12-28 a card showed the names of the sections there, or a whole paragraph; neither can be taken in at a glance.
// Pure text, no DOM.
import { sentenceWithList } from "../../../core/deep-summary";
import { saysNothingNew } from "../../../core/detail-ai-hash";
import { isPlaceholder } from "../../../core/note-placeholder";
import { endPart, knownName, opensWithConclusion, plainWords, tidyText } from "./text-outline";

const LIST = /^ {0,1}(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?(.+)/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const letters = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

/** A link says its words and never a folder; where a point comes from stands in the text, not on the card. */
function tidyPoint(text: string): string {
  const said = text
    .replace(/<[^>]+>/g, "")
    .replace(/\s*[（(](?:\s*(?:\[[^\]]*\]\([^)]*\)|https?:[^\s)）]+)\s*[、,，;；]?)+[)）]/g, "")
    .replace(/(!?)\[\[([^\]|]*)(\|[^\]]*)?\]\]/g, (all, picture: string, to: string, as?: string) =>
      picture || as ? all : to.split("/").pop()!.replace(/\.md$/, "")
    );
  return plainWords(said).replace(/\s+/g, " ").trim();
}
const isPoint = (text: string): boolean =>
  letters(text).length > 1 && !saysNothingNew(text) && !isPlaceholder(text) && !/^https?:\S+$/.test(text);

/** Prose, a sentence to a point. A piece too short to be one stays with the sentence before it. */
export function sentencesOf(paragraph: string): string[] {
  const pieces = paragraph.match(/.+?(?:[。！？!?]+[」』”’）)]*|\.(?=\s+[\p{Lu}\p{Script=Han}\d"“])|$)\s*/gsu) ?? [];
  const out: string[] = [];
  for (const piece of pieces.map(each => each.trim()).filter(Boolean)) {
    if (out.length && letters(piece).length < 4) out[out.length - 1] += (/^[ -~]/.test(piece) ? " " : "") + piece;
    else out.push(piece);
  }
  // A list has no full stop at the end of its lines.
  return out.map(sentence => sentence.replace(/[。.]$/, ""));
}

/** The lists and the prose of a text, without its headings, tables, quotes' marks and pictures. */
function read(markdown: string): { list: string[]; prose: string[] } {
  const list: string[] = [],
    prose: string[] = [];
  let paragraph: string[] = [];
  const end = (): void => {
    if (paragraph.length) prose.push(...sentencesOf(paragraph.map(tidyPoint).filter(Boolean).join(" ")));
    paragraph = [];
  };
  let inList = false;
  for (const raw of tidyText(markdown).split("\n")) {
    const line = raw.replace(/^\s{0,3}(?:>\s?)+/, "").replace(/^\[![\w-]+\][+-]?\s*/, "");
    const item = LIST.exec(line);
    if (item) {
      end();
      list.push(tidyPoint(item[1]));
      inList = true;
    } else if (!line.trim() || HEADING.test(line) || /^\s*\|/.test(line) || /^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      end();
      if (line.trim()) inList = false;
    } else if (inList && /^\s/.test(line)) continue;
    else {
      inList = false;
      paragraph.push(line);
    }
  }
  end();
  return { list: list.filter(isPoint), prose: prose.filter(isPoint) };
}

/** The note's own conclusion, and what comes after it up to its sources: a part every note can have says nothing about the topic. */
function partsWithWords(detail: string): string[] {
  const parts: Array<{ name: string; lines: string[] }> = [{ name: "", lines: [] }];
  for (const line of tidyText(detail).split("\n")) {
    const name = HEADING.exec(line)?.[2];
    if (name) parts.push({ name, lines: [] });
    else parts[parts.length - 1].lines.push(line);
  }
  const opens = opensWithConclusion(detail);
  const end = parts.findIndex(({ name }) => !!name && !!endPart(name));
  return parts
    .slice(0, end < 0 ? undefined : end)
    .filter(({ name }, i) => !name || !knownName(name) || (opens && i === 1))
    .map(({ lines }) => lines.join("\n"));
}

/** Without what the sentence on the left of the card says already, and nothing twice. */
function fresh(points: readonly string[], line: string): string[] {
  const seen = new Set<string>();
  const left = letters(plainWords(line));
  return points.filter(point => {
    const key = letters(point);
    if (seen.has(key) || (left && left.includes(key))) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The points of a card. In this order: the list under its sentence, the list of its preview, the sentences of its preview, and for a
 * card without one its text: the first part of it that has a list or says more than the sentence does.
 */
export function pointsOf(summary: string, preview: string, detail: string): string[] {
  const deep = sentenceWithList(summary);
  const line = deep?.lead ?? summary;
  if (deep) return fresh(deep.points.map(tidyPoint).filter(isPoint), line);
  for (const text of [preview, ...partsWithWords(detail)]) {
    const { list, prose } = read(text);
    const own = fresh(list.length > 1 ? list : [...prose, ...list], line);
    if (own.length) return own;
  }
  return [];
}

/** A text does not have all of these points itself: over it they are not said twice. */
export function leavesUnsaid(points: readonly string[], text: string): boolean {
  const said = letters(plainWords(tidyText(text)));
  return points.some(point => !said.includes(letters(point)));
}
