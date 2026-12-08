// Pure book structure and text rules of the ebook reader (no DOM here except the source-folding helper).
// Must not import viewer/main.ts, reading.ts, layouts/* or map-*.
import type { EbookNode } from "../share-ebook-format";

const DIGITS = "〇一二三四五六七八九";

/** 1-99 as Chinese numerals (一, 十, 十二, 二十一); larger numbers stay digits. */
export function toChineseNumber(n: number): string {
  if (n < 1 || n > 99 || !Number.isInteger(n)) return String(n);
  if (n < 10) return DIGITS[n];
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens > 1 ? DIGITS[tens] : ""}十${ones ? DIGITS[ones] : ""}`;
}

/** The chapter number as the language writes it: Chinese numerals for zh and ja, digits for the rest. */
export function formatChapterNumber(n: number, language: string): string {
  return /^(?:zh|ja)(?:$|[-_])/i.test(language) ? toChineseNumber(n) : String(n);
}

function parseNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const ten = text.indexOf("十");
  const digit = (s: string): number => {
    let value = 0;
    for (const char of s) {
      const at = DIGITS.indexOf(char);
      if (at < 0) return NaN;
      value = value * 10 + at;
    }
    return value;
  };
  if (ten < 0) return digit(text);
  const tens = ten === 0 ? 1 : digit(text.slice(0, ten));
  const ones = ten === text.length - 1 ? 0 : digit(text.slice(ten + 1));
  return tens * 10 + ones;
}

const PREFIX =
  /^\s*(?:第\s*([0-9〇一二三四五六七八九十]+)\s*[章節节回]|(?:Chapter|Capítulo)\s+(\d+)|제\s*(\d+)\s*장)\s*[:：.、\-–—]?\s*/i;

/** Drops a leading "第N章" / "Chapter N:" from a chapter title when N is the chapter's own number (on screen only). */
export function stripChapterPrefix(title: string, n: number): string {
  const match = PREFIX.exec(title);
  if (!match) return title;
  const value = parseNumber(match[1] ?? match[2] ?? match[3] ?? "");
  const rest = title.slice(match[0].length).trim();
  return value === n && rest ? rest : title;
}

/** The layout kind a file asks for: only the two known kinds count; anything else (absent, a typo, a hand-edited value) reads as the plain book. */
export function readerBookKind(value: unknown): "figures" | "atlas" | null {
  return value === "figures" || value === "atlas" ? value : null;
}

const norm = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether a line says the same as the title (whole, or without the chapter prefix). */
export function sameAsTitle(line: string, title: string, chapter: number | null): boolean {
  const a = norm(line);
  if (!a) return false;
  if (a === norm(title)) return true;
  return chapter !== null && norm(stripChapterPrefix(line, chapter)) === norm(stripChapterPrefix(title, chapter));
}

/** Heading texts that name a Sources section (zh-TW, zh-CN, en), with or without a closing colon. */
export const SOURCES_HEADING = /^(?:來源|来源|出處|出处|參考資料|参考资料|sources?|references?)\s*[：:]?$/i;
/** A line right after a picture, chart or table that gives its credit ("來源：…", "資料出處：…", "Source: …"). */
export const CREDIT_LINE = /^(?:圖片|图片|資料|资料|數據|数据)?(?:來源|来源|出處|出处|source|credit|photo)\s*[:：]/i;

/** A caption under a diagram: the book writer's own (diagramCaption in core/book-pipeline/image-slots.ts), or a line wholly in brackets. */
export const DIAGRAM_LINE = /^(?:示意圖｜|示意图｜|Diagram \| |（[^（）]*）$|\([^()]*\)$)/;

/** Marks of an atlas in another language: what the original text says this heading or line is (see {@link markSources}). */
const SOURCES_MARK = "data-eb-sources";
const isSourcesHeading = (el: Element): boolean =>
  el.hasAttribute(SOURCES_MARK) || SOURCES_HEADING.test((el.textContent ?? "").trim());
export const isCreditLine = (el: Element): boolean =>
  el.hasAttribute(SOURCES_MARK) || CREDIT_LINE.test((el.textContent ?? "").trim());
/** A quotation that asks something. Japanese may ask without a question mark, so a translation goes by its original. */
const QUESTION_MARK = "data-eb-question";
export const isQuestion = (el: Element): boolean =>
  el.tagName === "BLOCKQUOTE" && (el.hasAttribute(QUESTION_MARK) || /[?？]/.test(el.textContent ?? ""));
/** A translation says "Sources" in its own words: its Sources headings, credit lines and questions are found by their place in the original. */
export function markSources(translated: HTMLElement, original: HTMLElement): void {
  const from = Array.from(original.children);
  if (from.length !== translated.children.length) return;
  from.forEach((el, at) => {
    const heading = /^H[1-6]$/.test(el.tagName);
    if (heading ? isSourcesHeading(el) : el.tagName === "P" && isCreditLine(el))
      translated.children[at].setAttribute(SOURCES_MARK, "");
    else if (isQuestion(el)) translated.children[at].setAttribute(QUESTION_MARK, "");
  });
}

export interface Fold {
  nodes: Element[];
  count: number;
}

/**
 * Takes every Sources section (heading up to the next heading of the same or a higher level) out of `prose`.
 * A section without any list item is not recognised and stays where it is: nothing is swallowed.
 */
export function foldSources(prose: HTMLElement): Fold[] {
  const folds: Fold[] = [];
  const level = (el: Element): number => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0);
  for (const heading of Array.from(prose.children)) {
    const rank = level(heading);
    if (!rank || heading.parentElement !== prose || !isSourcesHeading(heading)) continue;
    const nodes: Element[] = [heading];
    for (let next = heading.nextElementSibling; next; next = next.nextElementSibling) {
      const nextRank = level(next);
      if (nextRank && nextRank <= rank) break;
      nodes.push(next);
    }
    const count = nodes.reduce((sum, el) => sum + el.querySelectorAll("li").length, 0);
    if (!count) continue;
    for (const el of nodes) el.remove();
    folds.push({ nodes, count });
  }
  return folds;
}

/** What a picture or a drawn figure leads in a 圖集 or 圖解書: the lead itself (a picture paragraph, a `figure.eb-fig`, or a chart/figure, alone or alone in a wrapper). */
const LEAD = "p.vam-picture-paragraph, figure.eb-fig, svg, .vam-figure";
const DRAWN = "svg, .vam-figure";
const isLead = (el: Element): boolean =>
  el.matches(LEAD) || (el.children.length === 1 && !el.matches(".callout, p") && el.children[0].matches(DRAWN));
/** The one plain paragraph that explains the picture before it: not a heading, a caption, a credit or another picture. */
function isExplaining(el: Element): boolean {
  if (el.tagName !== "P" || el.matches(".eb-dup, .eb-bold-head, .vam-picture-paragraph, .eb-blank")) return false;
  const text = (el.textContent ?? "").trim();
  return text !== "" && !el.querySelector("img, svg") && !CREDIT_LINE.test(text) && !DIAGRAM_LINE.test(text);
}
/**
 * For a 圖集 or 圖解書 only: marks each picture or figure, its caption and credit lines and the paragraph that follows as one
 * group (`data-eb-group`), so the pagination can keep them on one page when they fit. The lead and its note lines but the last are also
 * marked `data-eb-keep` (no page break right after them); the text is not, so a group too big for a page still lets the text move. `nextId` gives each group a book-wide id.
 */
export function groupLeads(prose: HTMLElement, nextId: () => string): void {
  const kids = Array.from(prose.children);
  for (let i = 0; i < kids.length; i++) {
    if (!isLead(kids[i])) continue;
    const members: Element[] = [kids[i]];
    let j = i + 1;
    for (; j < kids.length && kids[j].tagName === "P"; j++) {
      const line = (kids[j].textContent ?? "").trim();
      if (!CREDIT_LINE.test(line) && !DIAGRAM_LINE.test(line)) break;
      kids[j].classList.add("eb-note-line");
      members.push(kids[j]);
    }
    // The lead and its note lines stay together; the text may still start a later page when the whole group does not fit one.
    members.slice(0, -1).forEach(member => member.setAttribute("data-eb-keep", ""));
    if (j < kids.length && isExplaining(kids[j])) members.push(kids[j++]);
    const id = nextId();
    for (const member of members) member.setAttribute("data-eb-group", id);
    i = j - 1;
  }
}

/**
 * Takes away the "Source: host" line the note renderer puts under a web picture when the note itself credits that picture: a credit line
 * between it and the next picture of its paragraph, or, for the last picture, as the next paragraph (one without a picture of its own).
 */
export function dropRepeatedSources(prose: HTMLElement): void {
  const picture = (node: Node): boolean =>
    node.nodeName === "IMG" || (node.nodeType === 1 && !!(node as Element).querySelector("img, svg"));
  for (const added of Array.from(prose.querySelectorAll("p > .vam-image-source"))) {
    let text = "";
    let node = added.nextSibling;
    for (; node && !picture(node); node = node.nextSibling)
      text += node.nodeName === "BR" ? "\n" : (node.textContent ?? "");
    const next = added.parentElement?.nextElementSibling;
    if (!node && next?.tagName === "P" && !picture(next)) text += `\n${next.textContent ?? ""}`;
    if (text.split("\n").some(line => CREDIT_LINE.test(line.trim()))) added.remove();
  }
}

/** The smallest share of the reference width (the screen on a phone, the reading column on a desktop) a picture may be shrunk to so that its text fits its page. */
export const PHOTO_FLOOR = 0.6;
/** The same for a chart or a drawn figure, whose small text must stay readable. */
export const FIGURE_FLOOR = 0.8;

/**
 * The width a picture needs so that its group (picture, caption lines, text) is `excess` pixels shorter: its shown height
 * `shownH` shrinks by `excess`, the width follows the aspect ratio. Null when no shrink is needed, when it would go below
 * `floor * reference`, or when a number is not usable: then the text moves or splits instead and the picture keeps its size.
 */
export function shrunkPictureWidth(
  shownH: number,
  ratio: number,
  excess: number,
  floor: number,
  reference: number
): number | null {
  if (!(excess > 0) || !(shownH > 0) || !(ratio > 0) || !(reference > 0)) return null;
  const width = (shownH - excess) * ratio;
  return width >= floor * reference ? Math.floor(width) : null;
}

export interface BookTree {
  byId: Map<string, EbookNode>;
  root: EbookNode | null;
  /** Direct children of the root: the chapters (parentless cards after the first count too). */
  chapters: EbookNode[];
  childrenOf: Map<string, EbookNode[]>;
}

export function buildTree(nodes: readonly EbookNode[]): BookTree {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const childrenOf = new Map<string, EbookNode[]>();
  const tops: EbookNode[] = [];
  for (const node of nodes) {
    if (node.parentId !== null && byId.has(node.parentId)) {
      const list = childrenOf.get(node.parentId);
      if (list) list.push(node);
      else childrenOf.set(node.parentId, [node]);
    } else tops.push(node);
  }
  const root = tops[0] ?? null;
  const chapters = [...(root ? (childrenOf.get(root.id) ?? []) : []), ...tops.slice(1)];
  return { byId, root, chapters, childrenOf };
}
