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

/**
 * The site named by a credit line that holds nothing but a site ("來源：upload.wikimedia.org", "来源: www.x.org/a", "*Source: x.org*"; full or half-width colon,
 * emphasis marks around it), lowercase and without "www."; null for any other line (an author, a title, a licence or a sentence after the site makes it a real credit).
 */
export function bareSourceHost(text: string): string | null {
  const match =
    /^[*_\s]*(?:(?:圖片|图片|資料|资料|數據|数据)?(?:來源|来源|出處|出处)|sources?)[ \t]*[:：][ \t]*[*_\s]*(?:https?:\/\/)?(?:www\.)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,})(?:\/[^\s/]{0,24}){0,2}\/?[*_\s]*$/i.exec(
      text
    );
  return match ? match[1].toLowerCase() : null;
}

/**
 * Takes the site-only credit lines out of `prose` (a paragraph, a figcaption, or the emphasis / text of a paragraph that also holds a picture)
 * and gives each site to `found`. Real credits and sources lists (list items) stay.
 */
export function dropBareSources(prose: HTMLElement, found: (host: string) => void): void {
  const picture = (el: Element): boolean => !!el.querySelector("img, svg, video, audio, canvas, iframe, picture");
  for (const el of Array.from(prose.querySelectorAll("p, figcaption"))) {
    if (el.closest("li, blockquote, .callout")) continue;
    const host = bareSourceHost((el.textContent ?? "").trim());
    if (host && !picture(el)) {
      found(host);
      el.remove();
      continue;
    }
    if (!picture(el)) continue;
    for (const child of Array.from(el.childNodes)) {
      const ok = child.nodeType === 3 || (child.nodeType === 1 && /^(?:EM|I|STRONG|B|SPAN)$/.test(child.nodeName));
      const own =
        ok && !(child.nodeType === 1 && picture(child as Element))
          ? bareSourceHost((child.textContent ?? "").trim())
          : null;
      if (!own) continue;
      found(own);
      const after = child.nextSibling;
      child.remove();
      if (after?.nodeName === "BR") after.remove();
    }
  }
}

/** The words the end notes carry in the book's language (see EbookUi). */
export interface EndNoteWords {
  sourcesLabel: string;
  pictureEntry: string;
  pictureCoverEntry: string;
  linkLabel: string;
  linkWrap: string;
  /** The label of a picture credit line ("Source: ") and the marker of a source that was not checked. */
  sourceLabel: string;
  sourceUnverified: string;
}

/** Writes the "link" anchors ("(link)") in the book's language. */
function localizeLinks(anchors: readonly Element[], words: EndNoteWords): void {
  for (const link of anchors) {
    if ((link.textContent ?? "") !== "link") continue;
    link.textContent = words.linkLabel;
    const before = link.previousSibling;
    const after = link.nextSibling;
    if (
      before?.nodeType === 3 &&
      after?.nodeType === 3 &&
      /\($/.test(before.textContent ?? "") &&
      /^\)/.test(after.textContent ?? "")
    ) {
      const [open, close = ""] = words.linkWrap.split("{0}");
      before.textContent = (before.textContent ?? "").replace(/\s*\($/, open);
      after.textContent = (after.textContent ?? "").replace(/^\)/, close);
    }
  }
}

/** Writes the "(source not verified)" marker under `root` in the book's language. */
function unverifiedWords(root: Node, words: EndNoteWords): void {
  if (!words.sourceUnverified) return;
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 1) unverifiedWords(child, words);
    else if (child.nodeType === 3)
      child.textContent = (child.textContent ?? "").replace(
        /(\s*)\(source not verified\)/g,
        (_all, space: string) => (words.sourceUnverified.startsWith("(") ? space : "") + words.sourceUnverified
      );
  }
}

/**
 * The fixed English words a note's own Sources section may carry ("Sources", "Picture “x”: …", "(link)") written in the book's language.
 * Only these exact forms change; anything the author wrote stays.
 */
export function localizeEndNotes(nodes: readonly Element[], words: EndNoteWords): void {
  // A hand-edited file without these words keeps the notes as they are.
  if (!words.sourcesLabel || !words.pictureEntry || !words.pictureCoverEntry || !words.linkLabel || !words.linkWrap)
    return;
  const fill = (template: string, value: string): string => template.replace("{0}", value);
  const walk = (root: Element): void => {
    if (
      /^H[1-6]$/.test(root.tagName) &&
      /^sources?\s*[:：]?$/i.test((root.textContent ?? "").trim()) &&
      !root.children.length
    )
      root.textContent = words.sourcesLabel;
    for (const item of Array.from(root.matches("li") ? [root] : root.querySelectorAll("li"))) {
      const first = item.firstChild;
      if (first?.nodeType === 3) {
        const text = first.textContent ?? "";
        const entry = /^Picture [“"]([^”"]*)[”"] \(cover\): /.exec(text);
        const plain = entry ? null : /^Picture [“"]([^”"]*)[”"]: /.exec(text);
        if (entry) first.textContent = fill(words.pictureCoverEntry, entry[1]) + text.slice(entry[0].length);
        else if (plain) first.textContent = fill(words.pictureEntry, plain[1]) + text.slice(plain[0].length);
      }
      localizeLinks(Array.from(item.querySelectorAll("a")), words);
      unverifiedWords(item, words);
    }
  };
  for (const node of nodes) walk(node);
}

/**
 * Takes the site-only credit lines out of a chapter: the web pictures' `.vam-image-source` lines and the same line as plain text ("來源：upload.wikimedia.org").
 * Each site is added once to `sites` (host -> page), to be listed in the end notes. An atlas keeps its own Sources list, so it is left alone.
 */
export function dropSiteOnlyLines(prose: HTMLElement, sites: Map<string, string>, atlas: boolean): void {
  if (atlas) return;
  for (const line of Array.from(prose.querySelectorAll(".vam-image-source"))) {
    const link = line.querySelector("a");
    const host = (link?.textContent ?? "").trim();
    const text = (line.textContent ?? "").trim();
    // Only a label ("Source:", "來源：") plus a site is a site-only line; a span with anything more stays.
    if (link && host) {
      if (!/^[^:：\n]{0,12}[:：]?$/.test(text.replace(host, "").trim())) continue;
      if (!sites.has(host)) {
        let site = "";
        try {
          site = new URL(link.getAttribute("href") ?? "").origin;
        } catch {
          site = "";
        }
        sites.set(host, site);
      }
    } else {
      const bare = bareSourceHost(text);
      if (!bare) continue;
      if (!sites.has(bare)) sites.set(bare, `https://${bare}`);
    }
    const after = line.nextSibling;
    line.remove();
    if (after?.nodeName === "BR") after.remove();
  }
  dropBareSources(prose, host => void (sites.has(host) || sites.set(host, `https://${host}`)));
}

/**
 * The full credit line inside a picture paragraph ("Source: commons.wikimedia.org · by Jane · CC0 1.0 (link)"): gone when the end notes
 * already list the same picture (same link, or the same "Picture “alt”" entry), otherwise kept with its "Source:" and "(link)" in the book's language.
 * `folds` are this chapter's folded Sources sections. Words the book has no text for stay as they are.
 */
export function tidyPictureCredits(prose: HTMLElement, folds: readonly Fold[], words: EndNoteWords): void {
  const listed = folds.flatMap(fold => fold.nodes);
  const hrefs = new Set<string>();
  for (const node of listed)
    for (const a of Array.from(node.querySelectorAll("a"))) hrefs.add(a.getAttribute("href") ?? "");
  hrefs.delete("");
  const entries = listed
    .flatMap(node => Array.from(node.querySelectorAll("li")))
    .map(li => (li.textContent ?? "").trim());
  for (const para of Array.from(prose.querySelectorAll("p.vam-picture-paragraph"))) {
    const alt = (para.querySelector("img")?.getAttribute("alt") ?? "").trim();
    // The paragraph's lines: the nodes between its line breaks.
    const lines: Node[][] = [];
    lines.push([]);
    for (const child of Array.from(para.childNodes)) {
      if (child.nodeName === "BR") lines.push([]);
      else lines[lines.length - 1].push(child);
    }
    lines.forEach((nodes, at) => {
      const text = nodes
        .map(node => node.textContent ?? "")
        .join("")
        .trim();
      if (
        !/^Source\s*:/.test(text) ||
        nodes.some(node => node.nodeType === 1 && (node as Element).querySelector("img"))
      )
        return;
      const links: Element[] = [];
      for (const node of nodes) {
        if (node.nodeName === "A") links.push(node as Element);
        else if (node.nodeType === 1) links.push(...Array.from((node as Element).querySelectorAll("a")));
      }
      const same =
        links.some(a => hrefs.has(a.getAttribute("href") ?? "")) ||
        (!!alt && entries.some(entry => /^Picture [“"]/.test(entry) && entry.startsWith(`Picture “${alt}”`)));
      if (same) {
        const before = at > 0 ? nodes[0]?.previousSibling : null;
        const after = nodes[nodes.length - 1]?.nextSibling;
        const lone = before?.nodeName === "BR" ? before : after?.nodeName === "BR" ? after : null;
        for (const node of nodes) (node as ChildNode).remove();
        lone?.remove();
        return;
      }
      const first = nodes[0];
      if (words.sourceLabel && first?.nodeType === 3)
        first.textContent = (first.textContent ?? "").replace(/^(\s*)Source\s*:\s*/, `$1${words.sourceLabel}`);
      if (words.linkLabel && words.linkWrap) localizeLinks(links, words);
    });
  }
}

/** Makes an element (tag, class, text): the reader's own element maker, passed in so this file stays free of the DOM. */
export type MakeElement = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string
) => HTMLElementTagNameMap[K];

/** The end notes' list of the sites collected by `dropSiteOnlyLines`; only http(s) pages become links. */
function siteListFold(make: MakeElement, sites: Map<string, string>): HTMLElement {
  const fold = make("div", "eb-notes-fold");
  const list = make("ul");
  for (const [host, href] of sites) {
    const item = make("li");
    const link = make("a", undefined, host);
    if (/^https?:\/\//.test(href)) {
      link.setAttribute("href", href);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      link.setAttribute("referrerpolicy", "no-referrer");
    }
    item.append(link);
    list.append(item);
  }
  fold.append(list);
  return fold;
}

/** The end notes: one group per chapter that has folded sources (`id(index)` is its anchor), then the sites of the pictures. */
export function buildEndNotes(
  make: MakeElement,
  chapters: ReadonlyArray<{ label: string; title: string; folds: ReadonlyArray<{ fold: Fold; from: string }> }>,
  ui: EndNoteWords & { notesAndSources: string },
  sites: Map<string, string>,
  id: (index: number) => string
): HTMLElement {
  const notes = make("section", "eb-notes");
  notes.append(make("h3", "eb-notes-title", ui.notesAndSources));
  chapters.forEach((entry, index) => {
    if (!entry.folds.length) return;
    const group = make("section", "eb-notes-group");
    group.id = id(index);
    group.dataset.ebNotesGroup = entry.label;
    group.tabIndex = -1;
    group.append(make("h4", "eb-notes-chapter", `${entry.label} ${entry.title}`));
    let total = 0;
    for (const { fold, from } of entry.folds) {
      const part = make("div", "eb-notes-fold");
      if (from) part.append(make("p", "eb-notes-from", from));
      localizeEndNotes(fold.nodes, ui);
      part.append(...fold.nodes);
      group.append(part);
      total += fold.count;
    }
    group.dataset.ebCount = String(total);
    notes.append(group);
  });
  if (sites.size) notes.append(siteListFold(make, sites));
  return notes;
}
