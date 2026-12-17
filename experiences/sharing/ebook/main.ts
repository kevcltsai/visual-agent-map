// The ebook reader: one book laid out in pages, one page per screen (phone and desktop alike), turned by keys, edge taps and
// swipes. Cover, title page with nested contents, chapters (each opens a page), a thin running head, a page number, and bars
// that a tap in the middle shows on a phone. Print stays one continuous text. No map code anywhere.
import type { EbookNode, EbookPayload } from "../share-ebook-format";
import type { EbookViewerUi } from "../share-ebook-text";
import type { ShareViewerUi } from "../share-viewer-ui";
import { isCompactEntry } from "../share-translate-compact";
import { renderAtlas } from "./atlas";
import { createAtlasPager } from "./atlas-pager";
import { needsSqueeze, squeezePunctuation } from "./punctuation";
import { pageAt, paginate, type EbookPage } from "./paginate";
import { fillDetail, fillTranslatedDetail, linkRow } from "../viewer/detail";
import { createViewerElement } from "../viewer/dom";
import { pickShareLanguage, shareLanguageKey, shareReadKey } from "../viewer/language";
import { createScaleControl } from "../viewer/scale-control";
import {
  CREDIT_LINE,
  DIAGRAM_LINE,
  FIGURE_FLOOR,
  PHOTO_FLOOR,
  buildTree,
  foldSources,
  formatChapterNumber,
  dropRepeatedSources,
  dropBareSources,
  localizeEndNotes,
  groupLeads,
  markSources,
  readerBookKind,
  sameAsTitle,
  shrunkPictureWidth,
  stripChapterPrefix,
  type Fold
} from "./book";

const BOOK_URL = "https://github.com/kevcltsai/visual-agent-map";
const READ_SCALE_KEY = "vam-read-scale";
const ATLAS_MODE_KEY = "vam-atlas-mode";
const UNKNOWN_ORIGINAL = "und";
const END_ID = "eb-end";
/** A horizontal swipe longer than this many pixels turns the page. */
const SWIPE = 40;
/** What a new layout keeps on screen: an element and pages past its first page (`inside`: only while still in it). */
interface Keep {
  el: HTMLElement;
  offset: number;
  inside?: boolean;
}
/** The elements whose position marks a reading spot (the first one on a page is kept across a new layout). */
const SPOT =
  "p, li, h1, h2, h3, h4, h5, h6, figure, blockquote, pre, table, .eb-chno, .eb-chlabel, .eb-toc-item, .eb-next";

/** English fallbacks for a hand-edited file that lacks a string (a real file carries them all). */
const FALLBACK: Record<string, string> = {
  contents: "Contents",
  prologue: "Prologue",
  endMatter: "End matter",
  endMatterDesc: "Notes, sources and colophon",
  startReading: "Start reading",
  continueReading: "Continue: {0}",
  chapterName: "Chapter {0}",
  chapterCount: "{0} chapters",
  previousChapter: "Previous",
  nextChapter: "Next chapter",
  figure: "Figure {0}",
  chapterNotes: "{0} notes and sources of this chapter",
  notesAndSources: "Notes and sources",
  imprint: "A VAM Book",
  invite: "",
  aboutVam: "",
  madeWith: "",
  exportedOn: "{0}",
  licenseLabel: "License",
  showTools: "Show tools",
  close: "Close",
  enlargeImage: "Enlarge image",
  fontSize: "Text size",
  sizeSmall: "Small",
  sizeStandard: "Standard",
  sizeLarge: "Large",
  sizeXLarge: "Extra large",
  imageOmitted: "[image not included]",
  imageSource: "Source: {0}",
  attachmentDownload: "Download ({0})",
  attachmentNotIncluded: "Not included",
  linksLabel: "Links: {0}",
  linkOpen: "Open link: {0}",
  aiTranslated: "Translated by AI from {0}.",
  aiTranslatedUnknown: "Translated by AI.",
  imageTextUntranslated: "Text inside images is not translated.",
  language: "Language",
  originalText: "Original",
  atlasChoose: "Choose one. You will be asked again at the end.",
  atlasNoChoice: "You did not choose at the start.",
  atlasChose: "At the start you chose: {0}",
  atlasSame: "What would you say to someone who chose the other one?",
  atlasChanged: "You changed your answer. What made you change it?",
  atlasPages: "Turn pages",
  atlasScroll: "Scroll",
  atlasPrevious: "Previous page",
  atlasNext: "Next page"
};

const fill = (template: string, value: string | number): string => template.replace("{0}", String(value));
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function readJson(doc: Document, id: string): unknown {
  const text = doc.getElementById(id)?.textContent;
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function uiFrom(raw: unknown): EbookViewerUi {
  const ui: Record<string, string> = { ...FALLBACK };
  if (raw && typeof raw === "object")
    for (const [key, value] of Object.entries(raw as Record<string, unknown>))
      if (typeof value === "string") ui[key] = value;
  return ui as unknown as EbookViewerUi;
}

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode or blocked storage: the setting is just not remembered */
  }
}

interface Shown {
  title: string;
  summary: string;
  detailHtml?: string;
  compact?: EbookNode["translations"] extends Record<string, infer T> | undefined ? T : never;
}
interface Anchor {
  id: string;
  el: HTMLElement;
  unit: string;
  focus: HTMLElement;
}
interface TocSub {
  id: string;
  title: string;
  kids: TocSub[];
}
interface Unit {
  id: string;
  label: string;
  title: string;
  el: HTMLElement;
  subs: TocSub[];
}

export function startEbook(doc: Document): void {
  const host = doc.getElementById("vam-app");
  const loaded = readJson(doc, "vam-ebook") as EbookPayload | undefined;
  if (!host || !loaded || loaded.format !== "vam-ebook" || !Array.isArray(loaded.nodes)) return;
  const app: HTMLElement = host;
  const book: EbookPayload = loaded;
  const view = doc.defaultView ?? window;
  const bookKind = readerBookKind(book.bookKind);
  let groupSeq = 0;
  /** The sites of web pictures whose only credit line named the site (host -> page), listed once in the end notes. */
  const imageSites = new Map<string, string>();
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string
  ): HTMLElementTagNameMap[K] => {
    const el = createViewerElement(doc, tag, cls);
    if (text !== undefined) el.textContent = text;
    return el;
  };

  // ---- text and language
  const rawUi = readJson(doc, "vam-ui") as
    { uiByLanguage?: Record<string, unknown>; languageNames?: Record<string, unknown> } | undefined;
  const baseUi = uiFrom(rawUi);
  const uiSets = new Map<string, EbookViewerUi>();
  const names: Record<string, string> = {};
  if (rawUi?.uiByLanguage && typeof rawUi.uiByLanguage === "object")
    for (const [code, value] of Object.entries(rawUi.uiByLanguage)) uiSets.set(code, uiFrom(value));
  if (rawUi?.languageNames && typeof rawUi.languageNames === "object")
    for (const [code, value] of Object.entries(rawUi.languageNames)) if (isText(value)) names[code] = value;
  const languages = Array.isArray(book.languages) ? Array.from(new Set(book.languages.filter(isText))) : [];
  const multilingual = languages.length >= 2;
  const original = multilingual ? languages[0] : "";
  const languageKey = shareLanguageKey(book.source?.mapId);
  const placeKey = shareReadKey(book.source?.mapId, book.exportedAt);
  /** How many pages past the start of the stored place the reader was (kept apart so the place itself stays a node id). */
  const pageKey = placeKey?.replace("vam-read-pos:", "vam-read-page:");
  let language = original;
  if (multilingual) {
    let browser: string[] = [];
    try {
      browser = Array.from(view.navigator.languages ?? [view.navigator.language]).filter(isText);
    } catch {
      /* no navigator language: the original is shown */
    }
    language = pickShareLanguage({ languages, stored: languageKey ? storageGet(languageKey) : null, browser });
  }
  let ui = multilingual ? (uiSets.get(language) ?? baseUi) : baseUi;
  const isTranslated = (): boolean => multilingual && language !== original;
  const langTag = (): string => (multilingual ? language : book.contentLanguage || ui.lang || "");
  const nameOf = (code: string, inLanguage?: string): string => {
    try {
      const display = new Intl.DisplayNames([inLanguage ?? code], { type: "language" }).of(code);
      if (display && display !== code) return display;
    } catch {
      /* no Intl.DisplayNames */
    }
    return names[code] ?? code;
  };
  const textOf = (node: EbookNode): Shown => {
    const translation = isTranslated() ? node.translations?.[language] : undefined;
    if (!translation || typeof translation !== "object") return node;
    return {
      title: isText(translation.title) ? translation.title : node.title,
      summary: isText(translation.summary) ? translation.summary : node.summary,
      detailHtml: isText(translation.detailHtml) ? translation.detailHtml : node.detailHtml,
      ...(isCompactEntry(translation) && isText(node.detailHtml)
        ? { compact: translation, detailHtml: node.detailHtml }
        : {})
    };
  };
  const bookTitle = (): string => {
    const translation = isTranslated() ? book.translations?.[language] : undefined;
    return isText(translation?.title) ? translation.title : book.title;
  };

  const tree = buildTree(book.nodes);
  const assets = book.assets && typeof book.assets === "object" ? book.assets : {};
  const imageOf = (node: EbookNode | null | undefined): string | null => {
    const data = node?.cover ? assets[node.cover.asset] : undefined;
    return typeof data === "string" && data.startsWith("data:image/") ? data : null;
  };
  const chapterNumber = (node: EbookNode): number => tree.chapters.indexOf(node) + 1;
  const chapterLabel = (n: number): string => fill(ui.chapterName, formatChapterNumber(n, langTag()));
  const chapterTitle = (node: EbookNode): string => stripChapterPrefix(textOf(node).title, chapterNumber(node));
  const rootHasDetail = (): boolean => !!tree.root && isText(textOf(tree.root).detailHtml);

  // ---- state
  let units: Unit[] = [];
  let anchors: Anchor[] = [];
  let current = "";
  let resume: string | null = null;
  /** A jump keeps its target as the current place while the reader stays on the page it showed. */
  let jump: { id: string; page: number } | null = null;
  /** The element (and pages past it) a new layout must keep on screen; null once the reader turns a page. */
  let hold: Keep | null = null;
  /** The first element of the page the reader turned to, taken in that layout: what a resize keeps on screen. */
  let spot: HTMLElement | null = null;
  /** Pages from the spot's first page to the page the reader is on (a paragraph that began on an earlier page). */
  let spotOffset = 0;
  let frame = 0;
  let pageIndex = 0;
  let pageCount = 1;
  let pageWidth = 1;
  let pages: EbookPage[] = [{ start: 0, top: 0, bottom: 0 }];
  let anchorPages: number[] = [];
  let lastUnit: string | null = null;
  let root: HTMLElement;
  let open: HTMLElement;
  let titlePageEl: HTMLElement;
  let mainEl: HTMLElement;
  let flow: HTMLElement | undefined;
  let pagesEl: HTMLElement;
  let pageEl: HTMLElement;
  let folioNow: HTMLElement;
  let folioAll: Text;
  let drawer: HTMLElement;
  let menuButton: HTMLButtonElement;
  let prevButton: HTMLButtonElement;
  let nextButton: HTMLButtonElement;
  let startButton: HTMLButtonElement;
  let runHead: HTMLElement;
  let topChapter: HTMLElement;
  let tocLinks: HTMLAnchorElement[] = [];
  let tocSecs: HTMLAnchorElement[] = [];
  let tocChapters: HTMLElement[] = [];
  let toolsOn = false;
  // Whether the last input was a key: opening the contents by tap/click moves focus into it quietly (no outline).
  let keyed = false;
  const license = doc.getElementById("vam-license-notice");
  // The flow changes height when the contents page folds a chapter open, a notes fold opens or a picture arrives, which
  // moves every page after it: cut the pages again before the screen is painted, keeping the reader's spot.
  const sizeWatch = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(() => relayout()) : null;
  const narrow = (): boolean => view.matchMedia("(max-width: 600px)").matches;
  const unitOfNode = new Map<string, string>();
  const validId = (id: string | null | undefined): string | null =>
    id && (id === END_ID || tree.byId.has(id)) ? id : null;
  const hashId = (): string | null => {
    try {
      return validId(decodeURIComponent(view.location.hash.slice(1)));
    } catch {
      return null;
    }
  };
  resume = validId(placeKey ? storageGet(placeKey) : null);

  const scaleControl = createScaleControl({
    doc,
    make,
    menuId: "eb-scale-menu",
    saved: () => storageGet(READ_SCALE_KEY),
    save: value => storageSet(READ_SCALE_KEY, value),
    apply: applyScale
  });
  function applyScale(value: string): void {
    const keep = flow ? spotToKeep() : null;
    doc.documentElement.style.setProperty("--eb-scale", value);
    doc.documentElement.dataset.ebScale = value;
    if (flow) relayout(keep);
  }

  // ---- node links: a link to a card of this book goes to its place in the book; any other card link is plain text
  const NODE_LINK = /^#vam-node-(.+)$/;
  function fixNodeLinks(prose: HTMLElement): void {
    for (const link of Array.from(prose.querySelectorAll("a"))) {
      const match = NODE_LINK.exec(link.getAttribute("href") ?? "");
      if (!match) continue;
      let id = match[1];
      try {
        id = decodeURIComponent(id);
      } catch {
        /* keep the raw id */
      }
      if (tree.byId.has(id) && (id !== tree.root?.id || rootHasDetail())) {
        link.setAttribute("href", `#${encodeURIComponent(id)}`);
        link.removeAttribute("class");
        link.removeAttribute("target");
        link.removeAttribute("rel");
        link.dataset.ebGoto = id;
      } else link.replaceWith(doc.createTextNode(link.textContent ?? ""));
    }
  }

  // ---- note bodies
  interface ProseResult {
    el: HTMLElement;
    folds: Fold[];
    figures: HTMLElement[];
  }
  /** The first line of a note that only repeats the title is hidden (never removed). */
  function hideDuplicates(
    prose: HTMLElement,
    node: EbookNode,
    title: string,
    chapter: number | null,
    isChapter: boolean
  ): void {
    const cover = node.cover ? assets[node.cover.asset] : undefined;
    const kids = Array.from(prose.children).slice(0, 3);
    for (const kid of kids) {
      const img = kid.querySelector("img");
      const onlyPicture = !!img && (kid.textContent ?? "").trim() === "" && kid.tagName === "P";
      if (onlyPicture) {
        if (isChapter && img.getAttribute("src") === cover) kid.classList.add("eb-dup");
        continue;
      }
      const bold =
        /^H[1-6]$/.test(kid.tagName) ||
        (kid.tagName === "P" &&
          kid.children.length === 1 &&
          /^(STRONG|B)$/.test(kid.children[0].tagName) &&
          (kid.textContent ?? "").trim() === (kid.children[0].textContent ?? "").trim());
      if (bold && sameAsTitle(kid.textContent ?? "", title, chapter)) kid.classList.add("eb-dup");
      break;
    }
  }
  function wrapFigures(prose: HTMLElement, fallback: string): HTMLElement[] {
    const figures: HTMLElement[] = [];
    for (const img of Array.from(prose.querySelectorAll("img"))) {
      img.setAttribute("role", "button");
      img.tabIndex = 0;
      if (img.closest("figure")?.classList.contains("eb-fig") || img.closest(".eb-dup")) continue;
      const holder = img.closest("a") ?? img;
      const parent = holder.parentElement;
      let figure = img.closest("figure");
      let captionText = figure?.querySelector("figcaption")?.textContent?.trim() ?? "";
      const credits: Node[] = [];
      if (!figure && parent && parent.tagName === "P" && parent.parentElement === prose) {
        const rest = Array.from(parent.childNodes).filter(
          child =>
            child !== holder &&
            !(child.nodeType === 1 && (child as Element).classList.contains("vam-image-source")) &&
            (child.textContent ?? "").trim()
        );
        if (rest.length) continue;
        figure = make("figure");
        for (const source of Array.from(parent.querySelectorAll(".vam-image-source"))) credits.push(source);
        const next = parent.nextElementSibling;
        if (next && next.tagName === "P" && CREDIT_LINE.test((next.textContent ?? "").trim())) {
          credits.push(...Array.from(next.childNodes));
          next.remove();
        }
        parent.replaceWith(figure);
        figure.append(holder);
      }
      if (!figure) continue;
      figure.classList.add("eb-fig");
      figure.querySelector("figcaption")?.remove();
      const caption = make("figcaption");
      caption.append(make("b", "eb-fignum"), make("span", "eb-captext", captionText || img.alt.trim() || fallback));
      if (credits.length) {
        const credit = make("span", "eb-credit");
        credit.append(...credits);
        caption.append(credit);
      }
      figure.append(caption);
      figures.push(figure);
    }
    return figures;
  }
  function renderProse(node: EbookNode, title: string, chapter: number | null, isChapter: boolean): ProseResult | null {
    const shown = textOf(node);
    if (!isText(shown.detailHtml)) return null;
    const el = make("div", "eb-prose vam-sample-detail");
    const uiAny = ui as unknown as ShareViewerUi;
    if (shown.compact) fillTranslatedDetail(doc, el, shown.detailHtml, shown.compact, assets, uiAny);
    else fillDetail(doc, el, shown.detailHtml, assets, uiAny);
    if (bookKind === "atlas" && shown !== node && isText(node.detailHtml)) {
      const original = make("div");
      fillDetail(doc, original, node.detailHtml, assets, uiAny);
      markSources(el, original);
    }
    fixNodeLinks(el);
    // The shared note renderer loads pictures lazily; in a paged book a picture that arrives when its page comes near
    // re-flows every page after it, so the page number jumps while the reader turns pages. Load them all at once.
    for (const img of Array.from(el.querySelectorAll("img[loading]"))) img.removeAttribute("loading");
    if (bookKind) {
      dropRepeatedSources(el);
      // A line that only names a site ("Source: commons.wikimedia.org") is no credit: it goes, and the site is listed once in the end notes.
      // An atlas moves these lines into its own Sources list instead.
      for (const line of bookKind === "atlas" ? [] : Array.from(el.querySelectorAll(".vam-image-source"))) {
        const link = line.querySelector("a");
        const host = (link?.textContent ?? "").trim();
        if (link && host && !imageSites.has(host)) {
          let site = "";
          try {
            site = new URL(link.getAttribute("href") ?? "").origin;
          } catch {
            site = "";
          }
          imageSites.set(host, site);
        }
        line.remove();
      }
      // The same line as plain text ("來源：upload.wikimedia.org") goes too, its site listed once in the end notes.
      if (bookKind !== "atlas")
        dropBareSources(el, host => void (imageSites.has(host) || imageSites.set(host, `https://${host}`)));
    }
    hideDuplicates(el, node, title, chapter, isChapter);
    // A short paragraph that is bold from end to end is how the notes write a heading inside a section: show it as one.
    // (An atlas part closes with one bold sentence, and has its own layout.)
    for (const para of bookKind === "atlas" ? [] : Array.from(el.children)) {
      const only = para.children[0];
      const text = (para.textContent ?? "").trim();
      if (para.tagName !== "P" || para.classList.contains("eb-dup") || para.children.length !== 1) continue;
      if (!/^(STRONG|B)$/.test(only.tagName) || (only.textContent ?? "").trim() !== text || !text || text.length > 40)
        continue;
      para.classList.add("eb-bold-head");
      para.setAttribute("role", "heading");
      para.setAttribute("aria-level", "4");
    }
    const folds = foldSources(el);
    if (bookKind === "atlas") return { el, folds, figures: [] };
    const figures = wrapFigures(el, chapter !== null ? stripChapterPrefix(title, chapter) : title);
    // A paragraph whose only element child is a picture takes no first-line indent (a class, since the stylesheet avoids :has);
    // nor does one with nothing in it (it has no line, so the indent would fall on the next paragraph).
    for (const para of Array.from(el.querySelectorAll("p"))) {
      if (para.children.length === 1 && para.children[0].tagName === "IMG") para.classList.add("eb-pic-p");
      else if (
        !(para.textContent ?? "").trim() &&
        !para.querySelector("img, svg, video, audio, canvas, iframe, picture, br")
      )
        para.classList.add("eb-blank");
    }
    // The caption and source lines right under a chart, figure or table belong to it, not to the running text.
    for (const drawn of Array.from(el.querySelectorAll("svg.pele, .vam-figure, .vam-table-scroll"))) {
      let next = drawn.nextElementSibling;
      while (next && next.tagName === "P") {
        const line = (next.textContent ?? "").trim();
        if (!CREDIT_LINE.test(line) && !DIAGRAM_LINE.test(line)) break;
        next.classList.add("eb-note-line");
        next = next.nextElementSibling;
      }
    }
    if (bookKind) groupLeads(el, () => `g${++groupSeq}`);
    // An svg may carry its own inline width limit or margin; drop them so the stylesheet's page-frame rule applies.
    // In a kind book a chart's own width stays as a cap (--eb-nat-w): a narrow chart is not stretched to the page. Mermaid writes it as max-width in px,
    // Obsidian's own charts (svg.pele, max-width 100%) only as the width attribute.
    for (const svg of Array.from(el.querySelectorAll("svg"))) {
      const limit = svg.style.getPropertyValue("max-width").trim();
      const natural = svg.classList.contains("pele") ? `${svg.getAttribute("width") ?? ""}px` : limit;
      svg.style.removeProperty("max-width");
      if (bookKind && /^\d+(\.\d+)?px$/.test(natural) && !svg.closest(".vam-figure"))
        svg.style.setProperty("--eb-nat-w", natural);
      if (svg.classList.contains("pele-flowchart")) svg.style.removeProperty("margin-right");
    }
    return { el, folds, figures };
  }

  const atlasPager = createAtlasPager({
    view,
    make,
    paged: storageGet(ATLAS_MODE_KEY) === "pages",
    save: paged => storageSet(ATLAS_MODE_KEY, paged ? "pages" : "scroll")
  });
  /** The 圖集: a page of its own (atlas.ts) in place of the paged book; it scrolls unless the reader switches to pages. */
  function showAtlas(): void {
    doc.title = bookTitle();
    doc.documentElement.lang = langTag() || doc.documentElement.lang;
    const closing: HTMLElement[] = [];
    const invite = make("p", "at-invite", `${ui.invite} `);
    const about = make("a", undefined, ui.aboutVam);
    about.href = `${BOOK_URL}?ref=share`;
    about.target = "_blank";
    about.rel = "noopener noreferrer";
    invite.append(about);
    closing.push(invite);
    if (isTranslated())
      closing.push(
        make(
          "p",
          undefined,
          `${original === UNKNOWN_ORIGINAL ? ui.aiTranslatedUnknown : fill(ui.aiTranslated, nameOf(original, language))} ${ui.imageTextUntranslated}`
        )
      );
    if (license) {
      license.classList.add("is-static");
      closing.push(license);
    }
    const page = renderAtlas({
      doc,
      make,
      ui,
      tree,
      titleOf: node =>
        node === tree.root
          ? bookTitle()
          : chapterTitle(node).replace(/^第\s*[0-9〇一二三四五六七八九十]+\s*章\s*[:：]?\s*(?=\S)/, ""),
      summaryOf: node => textOf(node).summary ?? "",
      imageOf,
      prose: node =>
        renderProse(node, textOf(node).title, tree.chapters.includes(node) ? chapterNumber(node) : null, true),
      links: node => linkRow(doc, node.links, ui),
      closing
    });
    if (multilingual) {
      const select = make("select", "at-language");
      select.setAttribute("aria-label", ui.language);
      for (const code of languages) {
        const option = make(
          "option",
          undefined,
          code === original && original === UNKNOWN_ORIGINAL ? ui.originalText : (names[code] ?? nameOf(code))
        );
        option.value = code;
        select.append(option);
      }
      select.value = language;
      select.addEventListener("change", () => {
        language = select.value;
        ui = uiSets.get(language) ?? baseUi;
        if (languageKey) storageSet(languageKey, language);
        showAtlas();
      });
      page.prepend(select);
    }
    atlasPager.keepPlace();
    app.replaceChildren(page);
    scaleControl.relabel(ui as unknown as ShareViewerUi);
    atlasPager.attach(page, ui, [scaleControl.button, scaleControl.menu]);
  }
  if (bookKind === "atlas") {
    showAtlas();
    const show = (): void => {
      const id = hashId();
      if (id) atlasPager.goTo(id);
    };
    show();
    view.addEventListener("hashchange", show);
    // A link to the place the address already names changes nothing in the address, so the click itself goes there.
    app.addEventListener("click", event => {
      const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
      if (link && link.getAttribute("href") === view.location.hash) show();
    });
    view.addEventListener("beforeprint", () => {
      for (const fold of Array.from(app.querySelectorAll<HTMLDetailsElement>(".at-sources > details")))
        fold.open = true;
    });
    return;
  }

  // ---- the page
  /** Contents: a row per chapter, its sections (all levels) nested below and folded by a chevron. */
  function tocList(cls: string, before?: HTMLElement): HTMLElement {
    const nav = make("nav", cls);
    nav.setAttribute("aria-label", ui.contents);
    nav.append(make("p", "eb-toc-hd", ui.contents));
    if (before) nav.append(before);
    const list = make("ol", "eb-toc-list");
    const subList = (subs: TocSub[]): HTMLOListElement => {
      const ol = make("ol", "eb-toc-secs");
      for (const sub of subs) {
        const li = make("li");
        const link = make("a", "eb-toc-sec", sub.title);
        link.href = `#${encodeURIComponent(sub.id)}`;
        link.dataset.ebGoto = sub.id;
        tocSecs.push(link);
        li.append(link);
        if (sub.kids.length) li.append(subList(sub.kids));
        ol.append(li);
      }
      return ol;
    };
    for (const unit of units) {
      const item = make("li", "eb-toc-ch");
      item.dataset.ebUnit = unit.id;
      const row = make("div", "eb-toc-row");
      const link = make("a", "eb-toc-item");
      link.href = `#${encodeURIComponent(unit.id)}`;
      link.dataset.ebGoto = unit.id;
      link.append(make("span", "eb-toc-n", unit.label));
      link.append(make("span", "eb-toc-t", unit.title));
      tocLinks.push(link);
      if (unit.subs.length) {
        const secs = subList(unit.subs);
        secs.id = `eb-toc-${tocChapters.length}`;
        secs.hidden = true;
        const chevron = make("button", "eb-toc-chev");
        chevron.type = "button";
        chevron.setAttribute("aria-expanded", "false");
        chevron.setAttribute("aria-controls", secs.id);
        chevron.setAttribute("aria-label", `${unit.label} ${unit.title}`);
        chevron.addEventListener("click", () => fold(item, chevron.getAttribute("aria-expanded") !== "true"));
        row.append(chevron, link);
        item.append(row, secs);
      } else {
        const spacer = make("span", "eb-toc-gap");
        spacer.setAttribute("aria-hidden", "true");
        row.append(spacer, link);
        item.append(row);
      }
      tocChapters.push(item);
      list.append(item);
    }
    nav.append(list);
    return nav;
  }
  function fold(item: HTMLElement, unfold: boolean): void {
    const chevron = item.querySelector(":scope > .eb-toc-row > button.eb-toc-chev");
    const secs = item.querySelector<HTMLElement>(":scope > .eb-toc-secs");
    if (!chevron || !secs) return;
    chevron.setAttribute("aria-expanded", String(unfold));
    secs.hidden = !unfold;
  }

  function build(): void {
    const title = bookTitle();
    doc.title = title;
    doc.documentElement.lang = langTag() || doc.documentElement.lang;
    tocLinks = [];
    tocSecs = [];
    tocChapters = [];
    lastUnit = null;
    units = [];
    anchors = [];
    unitOfNode.clear();
    const main = make("main", "eb-book");
    mainEl = main;
    const endNotes: Array<{ label: string; title: string; folds: Array<{ fold: Fold; from: string }> }> = [];
    const chapterSections: Array<{ node: EbookNode | null; label: string; title: string; section: HTMLElement }> = [];

    const addAnchor = (id: string, el: HTMLElement, unit: string, focus: HTMLElement = el): void => {
      anchors.push({ id, el, unit, focus });
      unitOfNode.set(id, unit);
    };

    // The prologue: the root card's note, when it has one.
    const prologue = tree.root && rootHasDetail() ? tree.root : null;
    const sectionOf = (node: EbookNode, label: string, isPrologue: boolean): void => {
      const section = make("section", `eb-chapter${isPrologue ? " eb-prologue" : ""}`);
      section.dataset.ebId = node.id;
      const shown = textOf(node);
      const n = isPrologue ? null : chapterNumber(node);
      const heading = make("h2", "eb-chtitle", isPrologue ? shown.title : chapterTitle(node));
      heading.tabIndex = -1;
      const header = make("header", "eb-opener");
      if (!isPrologue && n) header.append(make("div", "eb-chno", String(n)), make("div", "eb-chlabel", label));
      else header.append(make("div", "eb-chlabel", label));
      header.append(heading);
      if (isText(shown.summary)) header.append(make("p", "eb-chsummary", shown.summary));
      const figures: HTMLElement[] = [];
      const cover = !isPrologue ? imageOf(node) : null;
      if (cover) {
        const figure = make("figure", "eb-fig eb-opener-fig");
        const img = make("img");
        img.src = cover;
        img.alt = "";
        img.setAttribute("role", "button");
        img.tabIndex = 0;
        const caption = make("figcaption");
        caption.append(make("b", "eb-fignum"), make("span", "eb-captext", chapterTitle(node)));
        figure.append(img, caption);
        header.append(figure);
        figures.push(figure);
      }
      section.append(header);
      const folds: Array<{ fold: Fold; from: string }> = [];
      const body = renderProse(node, shown.title, n, true);
      if (body) {
        section.append(body.el);
        for (const fold of body.folds) folds.push({ fold, from: "" });
        figures.push(...body.figures);
        const row = linkRow(doc, node.links, ui);
        if (row) section.append(Object.assign(row, { className: "eb-links" }));
      }
      addAnchor(node.id, section, node.id, heading);
      const subs: TocSub[] = [];
      // Subsections stay inside this chapter's section.
      const walk = (parent: EbookNode, depth: number, into: TocSub[]): void => {
        for (const child of tree.childrenOf.get(parent.id) ?? []) {
          const sub = make("section", "eb-sub");
          sub.dataset.ebId = child.id;
          const childShown = textOf(child);
          const heading3 = make(depth > 2 ? "h4" : "h3", "eb-subtitle", childShown.title);
          heading3.tabIndex = -1;
          sub.append(heading3);
          const prose = renderProse(child, childShown.title, null, false);
          if (prose) {
            sub.append(prose.el);
            for (const fold of prose.folds) folds.push({ fold, from: childShown.title });
            figures.push(...prose.figures);
          } else if (isText(childShown.summary)) sub.append(make("p", "eb-subsummary", childShown.summary));
          const subCover = !prose && imageOf(child);
          if (subCover) {
            const figure = make("figure", "eb-fig");
            const img = make("img");
            img.src = subCover;
            img.alt = "";
            img.setAttribute("role", "button");
            img.tabIndex = 0;
            const caption = make("figcaption");
            caption.append(make("b", "eb-fignum"), make("span", "eb-captext", childShown.title));
            figure.append(img, caption);
            sub.append(figure);
            figures.push(figure);
          }
          const subLinks = linkRow(doc, child.links, ui);
          if (subLinks) sub.append(Object.assign(subLinks, { className: "eb-links" }));
          section.append(sub);
          addAnchor(child.id, sub, node.id, heading3);
          const entry: TocSub = { id: child.id, title: childShown.title, kids: [] };
          into.push(entry);
          walk(child, depth + 1, entry.kids);
        }
      };
      // The prologue is the root card: its children are the chapters, which have their own sections.
      if (!isPrologue) walk(node, 2, subs);
      // Figure numbers: chapter-sequence; the prologue's pictures carry no number.
      figures.forEach((figure, at) => {
        const num = figure.querySelector(".eb-fignum");
        if (!num) return;
        if (isPrologue) num.remove();
        else num.textContent = fill(ui.figure, `${n}-${at + 1}`);
      });
      chapterSections.push({ node, label, title: isPrologue ? shown.title : chapterTitle(node), section });
      endNotes.push({ label, title: isPrologue ? shown.title : chapterTitle(node), folds });
      units.push({ id: node.id, label, title: isPrologue ? shown.title : chapterTitle(node), el: section, subs });
      main.append(section);
    };
    if (prologue) sectionOf(prologue, ui.prologue, true);
    for (const node of tree.chapters) sectionOf(node, chapterLabel(chapterNumber(node)), false);

    // Chapter ends: ornament, notes line, next-chapter card.
    const notesId = (index: number): string => `eb-notes-${index}`;
    const chapterEnds = new Map<string, HTMLElement>();
    endNotes.forEach((entry, index) => {
      const unit = units[index];
      const end = make("footer", "eb-chapter-end");
      end.append(make("div", "eb-ornament", "◆ ◆ ◆"));
      const count = entry.folds.reduce((sum, item) => sum + item.fold.count, 0);
      if (count) {
        const link = make("a", "eb-notes-link", `${fill(ui.chapterNotes, count)} ›`);
        link.href = `#${notesId(index)}`;
        link.dataset.ebNotes = notesId(index);
        end.append(link);
      }
      const next = units[index + 1];
      if (next) {
        const nextNode = tree.byId.get(next.id);
        const card = make("a", "eb-next");
        card.href = `#${encodeURIComponent(next.id)}`;
        card.dataset.ebGoto = next.id;
        const text = make("span", "eb-next-text");
        text.append(
          make("span", "eb-next-label", ui.nextChapter),
          make("span", "eb-next-n", next.label),
          make("span", "eb-next-t", next.title)
        );
        card.append(text);
        const thumb = imageOf(nextNode);
        if (thumb) {
          const img = make("img", "eb-next-img");
          img.src = thumb;
          img.alt = "";
          card.append(img);
        }
        end.append(card);
      }
      unit.el.append(end);
      chapterEnds.set(unit.id, end);
    });

    // After the last chapter: the invite, the notes grouped by chapter and the colophon.
    const endSection = make("section", "eb-end");
    endSection.dataset.ebEnd = "1";
    const endHeading = make("h2", "eb-end-title", ui.endMatter);
    endHeading.tabIndex = -1;
    const invite = make("aside", "eb-invite");
    invite.append(make("span", "eb-invite-text", `${ui.invite} `));
    const inviteLink = make("a", "eb-invite-link", ui.aboutVam);
    inviteLink.href = `${BOOK_URL}?ref=share`;
    inviteLink.target = "_blank";
    inviteLink.rel = "noopener noreferrer";
    invite.append(inviteLink);
    const colophon = make("section", "eb-colophon");
    // The end matter opens with the colophon on a page of its own, then the invite, then the notes.
    endSection.append(endHeading, colophon, invite);
    if (endNotes.some(entry => entry.folds.length) || imageSites.size) {
      const notes = make("section", "eb-notes");
      notes.append(make("h3", "eb-notes-title", ui.notesAndSources));
      endNotes.forEach((entry, index) => {
        if (!entry.folds.length) return;
        const group = make("section", "eb-notes-group");
        group.id = notesId(index);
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
      if (imageSites.size) {
        const sites = make("div", "eb-notes-fold");
        const list = make("ul");
        for (const [host, href] of imageSites) {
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
        sites.append(list);
        notes.append(sites);
      }
      endSection.append(notes);
    }
    colophon.append(make("p", "eb-col-title", bookTitle()));
    const made = make("p", "eb-col-made", `${ui.madeWith} `);
    const madeLink = make("a", "eb-col-url", BOOK_URL.replace(/^https?:\/\//, ""));
    madeLink.href = `${BOOK_URL}?ref=share`;
    madeLink.target = "_blank";
    madeLink.rel = "noopener noreferrer";
    made.append(madeLink);
    let when = book.exportedAt;
    try {
      when = new Intl.DateTimeFormat(langTag() || undefined, { dateStyle: "long" }).format(new Date(book.exportedAt));
    } catch {
      /* keep the raw date */
    }
    colophon.append(made, make("p", "eb-col-date", fill(ui.exportedOn, when)));
    if (license) {
      license.classList.add("is-static");
      colophon.append(license);
    }
    main.append(endSection);
    units.push({ id: END_ID, label: ui.endMatter, title: ui.endMatterDesc, el: endSection, subs: [] });
    addAnchor(END_ID, endSection, END_ID, endHeading);

    // The front matter: the cover page (title, summary, chapter count, imprint), then the contents page(s).
    open = make("section", "eb-open");
    const coverImage = imageOf(tree.root);
    const cover = make("div", "eb-cover");
    if (coverImage) {
      const img = make("img", "eb-cover-img");
      img.src = coverImage;
      img.alt = "";
      cover.append(img);
      cover.classList.add("eb-has-img");
    }
    const coverText = make("div", "eb-cover-text");
    coverText.append(make("h1", "eb-title", title));
    if (tree.root && isText(textOf(tree.root).summary))
      coverText.append(make("p", "eb-summary", textOf(tree.root).summary));
    if (tree.chapters.length)
      coverText.append(
        make("p", "eb-count", fill(ui.chapterCount, formatChapterNumber(tree.chapters.length, langTag())))
      );
    coverText.append(make("p", "eb-imprint", ui.imprint));
    const titlePage = make("div", "eb-titlepage");
    titlePageEl = titlePage;
    startButton = make("button", "eb-start");
    startButton.type = "button";
    titlePage.append(tocList("eb-toc", startButton));
    cover.append(coverText);
    open.append(cover, titlePage);

    // Chrome: running head, top bar, bottom bar, page number, drawer.
    runHead = make("div", "eb-run");
    runHead.setAttribute("aria-hidden", "true");
    const folio = make("div", "eb-folio");
    folioNow = make("b");
    folioAll = doc.createTextNode("");
    folio.append(folioNow, folioAll);
    const top = make("header", "eb-top");
    menuButton = make("button", "eb-menu", "☰");
    menuButton.type = "button";
    menuButton.setAttribute("aria-label", ui.contents);
    menuButton.setAttribute("aria-controls", "eb-drawer");
    menuButton.setAttribute("aria-expanded", "false");
    const topBook = make("span", "eb-top-book", title);
    topChapter = make("span", "eb-top-chapter");
    top.append(menuButton, topBook, topChapter);
    if (multilingual) {
      const select = make("select", "eb-lang");
      select.setAttribute("aria-label", ui.language);
      for (const code of languages) {
        const option = make("option", undefined, names[code] ?? nameOf(code));
        option.value = code;
        if (code === original && original === UNKNOWN_ORIGINAL) option.textContent = ui.originalText;
        select.append(option);
      }
      select.value = language;
      select.addEventListener("change", () => switchLanguage(select.value));
      top.append(select);
    }
    scaleControl.relabel(ui as unknown as ShareViewerUi);
    top.append(scaleControl.button, scaleControl.menu);
    const bottom = make("footer", "eb-bottom");
    prevButton = make("button", "eb-prev", `‹ ${ui.previousChapter}`);
    prevButton.type = "button";
    nextButton = make("button", "eb-nextbtn", `${ui.nextChapter} ›`);
    nextButton.type = "button";
    bottom.append(prevButton, nextButton);
    drawer = make("div", "eb-drawer");
    drawer.id = "eb-drawer";
    const scrim = make("div", "eb-scrim");
    scrim.addEventListener("click", () => setDrawer(false, true));
    drawer.append(tocList("eb-toc eb-drawer-toc"));
    const note = make("p", "eb-translate-note");
    if (isTranslated()) {
      const notice =
        original === UNKNOWN_ORIGINAL ? ui.aiTranslatedUnknown : fill(ui.aiTranslated, nameOf(original, language));
      note.textContent = `${notice} ${ui.imageTextUntranslated}`;
      colophon.append(Object.assign(note, { className: "eb-col-translated" }));
    }

    pagesEl = make("div", "eb-pages");
    pageEl = make("div", "eb-page");
    flow = make("div", "eb-flow");
    flow.append(open, main);
    pageEl.append(flow);
    sizeWatch?.disconnect();
    sizeWatch?.observe(flow);
    pagesEl.append(pageEl);
    root = make("div", "eb");
    // Set only for a valid kind: a book without one (or with a value this reader does not know) keeps today's markup and rules.
    if (bookKind) root.dataset.ebKind = bookKind;
    root.append(pagesEl, runHead, top, bottom, folio, scrim, drawer);
    app.replaceChildren(root);
    const firstProse = main.querySelector<HTMLElement>(".eb-prose");
    if (/^(zh|ja)\b/i.test(doc.documentElement.lang) && firstProse && needsSqueeze(doc, firstProse))
      for (const prose of Array.from(main.querySelectorAll<HTMLElement>(".eb-prose"))) squeezePunctuation(doc, prose);
    bindButtons();
    if (toolsOn) root.classList.add("tools-on");
  }

  function bindButtons(): void {
    menuButton.addEventListener("click", () => {
      scaleControl.close();
      setDrawer(!drawer.classList.contains("is-open"), false);
    });
    prevButton.addEventListener("click", () => step(-1));
    nextButton.addEventListener("click", () => step(1));
    startButton.addEventListener("click", () => {
      if (resume) openAt(resume);
      else if (units[0]) goTo(units[0].id);
    });
  }

  function setDrawer(openIt: boolean, focusBack: boolean): void {
    drawer.classList.toggle("is-open", openIt);
    root.classList.toggle("drawer-open", openIt);
    menuButton.setAttribute("aria-expanded", String(openIt));
    if (openIt) {
      setTools(true);
      drawer.toggleAttribute("data-quiet", !keyed);
      drawer.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
      if (!doc.activeElement || !drawer.contains(doc.activeElement))
        drawer.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    } else if (focusBack) menuButton.focus({ preventScroll: true });
  }
  function setTools(on: boolean): void {
    toolsOn = on;
    root.classList.toggle("tools-on", on);
  }

  // ---- pages: the book is one continuous flow; paginate.ts cuts it into screen pages and a page is shown by shifting the
  // flow up inside a window (.eb-page) that ends where the page ends
  /** The flow position of an element's first box. */
  function flowY(el: Element): number {
    if (!flow) return 0;
    const boxes = Array.from(el.getClientRects());
    const box = boxes.find(rect => rect.width > 0 || rect.height > 0) ?? boxes[0] ?? el.getBoundingClientRect();
    return box.top - flow.getBoundingClientRect().top;
  }
  /** The page an element starts on (its first box). */
  const pageOf = (el: Element): number => pageAt(pages, flowY(el));
  const anchorPage = (id: string): number => {
    const at = anchors.findIndex(item => item.id === id);
    return at < 0 ? -1 : anchorPages[at];
  };
  const HEADING = "h1, h2, h3, h4, h5, h6, p.eb-bold-head, .eb-subtitle";
  /**
   * 圖集 and 圖解書 only: a picture whose group (picture, caption lines, text) is taller than a page is shrunk just enough for the
   * group to fit, as long as it stays above the floor (60% of the screen width for a photo, 80% for a chart or figure; on a
   * desktop the reading column stands for the screen, and a photo narrower than it, as a portrait is, may go to 60% of its own width). Below the floor the picture keeps its size and the text moves or splits.
   */
  function fitGroups(flow: HTMLElement, pageH: number): void {
    const leads = Array.from(flow.querySelectorAll<HTMLElement>("[data-eb-group]")).filter(
      el => el.previousElementSibling?.getAttribute("data-eb-group") !== el.getAttribute("data-eb-group")
    );
    for (const lead of leads) lead.style.removeProperty("--eb-pic-w");
    const pad =
      parseFloat(view.getComputedStyle(flow).paddingLeft) + parseFloat(view.getComputedStyle(flow).paddingRight);
    const reference = narrow() ? view.innerWidth : flow.getBoundingClientRect().width - pad;
    for (const lead of leads) {
      const id = lead.getAttribute("data-eb-group");
      let last: Element = lead;
      while (last.nextElementSibling?.getAttribute("data-eb-group") === id) last = last.nextElementSibling;
      const pic = lead.matches("svg") ? lead : lead.querySelector("img, svg");
      if (!pic) continue;
      const box = pic.getBoundingClientRect();
      // A heading right before the picture stays with it (no page break after a heading), so it takes room on the same page.
      let top = lead.getBoundingClientRect().top;
      let before: Element | null =
        lead.previousElementSibling ??
        (lead.parentElement?.matches(".eb-prose") ? lead.parentElement.previousElementSibling : null);
      while (before?.matches(HEADING)) {
        top = Math.min(top, before.getBoundingClientRect().top);
        before = before.previousElementSibling;
      }
      const extent = last.getBoundingClientRect().bottom - top;
      let ratio = 0;
      // tagName, not instanceof: the exported reader runs in a plain browser, where Obsidian's instanceOf does not exist.
      if (pic.localName === "img") {
        const img = pic as HTMLImageElement;
        ratio = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0;
      } else if (pic.localName === "svg" && (pic as SVGSVGElement).viewBox.baseVal.height > 0)
        ratio = (pic as SVGSVGElement).viewBox.baseVal.width / (pic as SVGSVGElement).viewBox.baseVal.height;
      // A picture held by its maximum height is narrower than its box: what is shown is the box's height at its own ratio.
      const shownW = ratio > 0 ? Math.min(box.width, box.height * ratio) : 0;
      const shownH = ratio > 0 ? shownW / ratio : 0;
      const photo = lead.matches("p.vam-picture-paragraph, figure.eb-fig");
      const width = shrunkPictureWidth(
        shownH,
        ratio,
        extent - pageH + 1,
        photo ? PHOTO_FLOOR : FIGURE_FLOOR,
        photo && !narrow() ? Math.min(reference, shownW) : reference
      );
      if (width !== null) lead.style.setProperty("--eb-pic-w", `${width}px`);
    }
  }
  function measure(): void {
    if (!flow) return;
    const style = view.getComputedStyle(pagesEl);
    const padTop = parseFloat(style.getPropertyValue("--eb-pad-t")) || 0;
    const padBottom = parseFloat(style.getPropertyValue("--eb-pad-b")) || 0;
    const height = Math.max(pagesEl.clientHeight - padTop - padBottom, 120);
    flow.style.setProperty("--eb-page-h", `${height}px`);
    pageWidth = Math.max(flow.getBoundingClientRect().width, 1);
    if (bookKind) fitGroups(flow, height);
    pages = paginate(flow, height, padBottom);
    pageCount = pages.length;
    anchorPages = anchors.map(anchor => pageOf(anchor.el.classList.contains("eb-sub") ? anchor.focus : anchor.el));
    folioAll.textContent = ` / ${pageCount}`;
  }
  /** The first element shown on the current page: the spot a new layout keeps on screen. */
  function firstOnPage(): HTMLElement | null {
    if (!flow) return null;
    const origin = flow.getBoundingClientRect().top;
    const from = pages[pageIndex].start + 1;
    const to = pageIndex + 1 < pages.length ? pages[pageIndex + 1].start - 1 : Infinity;
    for (const el of Array.from(flow.querySelectorAll<HTMLElement>(SPOT)))
      for (const rect of Array.from(el.getClientRects()))
        if ((rect.width > 0 || rect.height > 0) && rect.top - origin < to && rect.bottom - origin > from) return el;
    return null;
  }
  const spotToKeep = (): Keep | null => {
    if (hold) return hold;
    if (pageIndex > 0 && spot?.isConnected) return { el: spot, offset: spotOffset, inside: true };
    const el = pageIndex > 0 ? firstOnPage() : null;
    return el ? { el, offset: 0 } : null;
  };
  /** The page an element ends on (its last box). */
  function lastPageOf(el: Element): number {
    if (!flow) return 0;
    const boxes = Array.from(el.getClientRects()).filter(rect => rect.width > 0 || rect.height > 0);
    const box = boxes[boxes.length - 1];
    return box ? pageAt(pages, box.bottom - flow.getBoundingClientRect().top - 2) : pageOf(el);
  }
  function relayout(keep = spotToKeep()): void {
    frame = 0;
    if (!flow) return;
    measure();
    // A spot inside a paragraph that began on an earlier page keeps that many pages past its start, within the paragraph.
    const target = keep?.el.isConnected
      ? keep.inside
        ? Math.min(pageOf(keep.el) + keep.offset, lastPageOf(keep.el))
        : pageOf(keep.el) + keep.offset
      : Math.min(pageIndex, pageCount - 1);
    hold = keep?.el.isConnected ? keep : null;
    if (jump) jump = { id: jump.id, page: Math.min(target, pageCount - 1) };
    showPage(target, true);
  }
  const schedule = (): void => {
    if (!frame) frame = view.requestAnimationFrame(() => relayout());
  };
  /** Shows page n (clamped). A turn by the reader (keep false) drops the kept spot and the jump. */
  function showPage(n: number, keep = false): void {
    if (!flow) return;
    pageIndex = Math.min(Math.max(Math.round(n), 0), pageCount - 1);
    const page = pages[pageIndex];
    pageEl.style.setProperty("--eb-win-top", `${page.top - page.start}px`);
    pageEl.style.setProperty("--eb-win-h", `${Math.max(page.bottom - page.top, 0)}px`);
    flow.style.setProperty("--eb-y", `${page.top}px`);
    pageEl.scrollTop = 0;
    folioNow.textContent = String(pageIndex + 1);
    if (!keep) {
      hold = null;
      jump = null;
      spot = pageIndex > 0 ? firstOnPage() : null;
      spotOffset = spot ? Math.max(pageIndex - pageOf(spot), 0) : 0;
    }
    update();
    savePage();
  }
  function turn(delta: number): void {
    const before = pageIndex;
    showPage(pageIndex + delta);
    if (pageIndex !== before && root.contains(doc.activeElement) && flow?.contains(doc.activeElement))
      (doc.activeElement as HTMLElement).blur();
  }

  // ---- position
  const unitIndex = (id: string): number => units.findIndex(unit => unit.id === id);
  function step(delta: number): void {
    const at = unitIndex(unitOfNode.get(current) ?? current);
    const target = units[at + delta];
    if (target) goTo(target.id);
  }

  function remember(): void {
    const id = validId(current);
    const next = id ? `#${encodeURIComponent(id)}` : "";
    if (view.location.hash !== next && (next || view.location.hash)) {
      try {
        view.history.replaceState(view.history.state, "", view.location.pathname + view.location.search + next);
      } catch {
        /* a frame that may not touch its address: the reader just keeps the stored place */
      }
    }
    if (id) {
      resume = id;
      if (placeKey) storageSet(placeKey, id);
    }
  }
  function savePage(): void {
    const id = validId(current);
    const start = id ? anchorPage(id) : -1;
    if (id && pageKey && start >= 0 && pageIndex >= start) storageSet(pageKey, String(pageIndex - start));
  }
  /** Pages past the start of a stored place, when the stored place is this one. */
  function storedOffset(id: string): number {
    if (!placeKey || !pageKey || storageGet(placeKey) !== id) return 0;
    const offset = Number(storageGet(pageKey));
    return Number.isInteger(offset) && offset > 0 ? offset : 0;
  }

  function placeLabel(id: string): string {
    const unit = units.find(item => item.id === (unitOfNode.get(id) ?? id));
    return unit ? unit.label : "";
  }
  function markCurrent(): void {
    const unitId = unitOfNode.get(current) ?? "";
    const unit = units.find(item => item.id === unitId);
    const inCover = current === "";
    runHead.textContent = !unit ? "" : unit.id === END_ID ? unit.label : `${unit.label} ${unit.title}`;
    topChapter.textContent = unit ? (unit.id === END_ID ? unit.label : `${unit.label} ${unit.title}`) : "";
    const section = current !== unitId ? current : "";
    for (const link of tocLinks) {
      const isUnit = link.dataset.ebGoto === unitId && !inCover;
      link.classList.toggle("is-cur", isUnit);
      if (isUnit && !section) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    for (const link of tocSecs) {
      if (section && link.dataset.ebGoto === section) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    // Only the current chapter is unfolded; a fold the reader changed stays until the chapter changes.
    if (unitId !== lastUnit) {
      lastUnit = unitId;
      for (const item of tocChapters) fold(item, item.dataset.ebUnit === unitId && !inCover);
    }
    const at = unitIndex(unitId);
    prevButton.disabled = inCover || at <= 0;
    nextButton.disabled = inCover ? false : at < 0 || at >= units.length - 1;
    startButton.textContent = resume ? fill(ui.continueReading, placeLabel(resume)) : ui.startReading;
    startButton.classList.toggle("is-fresh", !resume);
    if (!inCover) remember();
    else if (view.location.hash) remember();
  }

  function compute(): string {
    const front = pageIndex < pageOf(mainEl.firstElementChild ?? mainEl);
    root.classList.toggle("is-cover", pageIndex < pageOf(titlePageEl));
    root.classList.toggle("is-front", front);
    if (front) return "";
    if (jump && jump.page === pageIndex) return jump.id;
    let found = "";
    anchors.forEach((anchor, at) => {
      if (anchorPages[at] <= pageIndex) found = anchor.id;
    });
    return found;
  }
  function update(): void {
    const id = compute();
    if (id === current) return;
    current = id;
    markCurrent();
  }

  function goTo(id: string, focus = true): void {
    const at = anchors.findIndex(item => item.id === id);
    if (at < 0) return;
    const anchor = anchors[at];
    jump = { id, page: anchorPages[at] };
    hold = { el: anchor.el.classList.contains("eb-sub") ? anchor.focus : anchor.el, offset: 0 };
    showPage(anchorPages[at], true);
    if (drawer.classList.contains("is-open")) setDrawer(false, false);
    if (focus) anchor.focus.focus({ preventScroll: true });
  }
  /** Opens a place at the page the reader last saw inside it. */
  function openAt(id: string): void {
    const offset = storedOffset(id);
    goTo(id, false);
    if (offset) keepOffset(id, offset);
  }
  /** Moves `offset` pages past the start of place `id`, keeping that spot across later layouts. */
  function keepOffset(id: string, offset: number): void {
    const anchor = anchors.find(item => item.id === id);
    if (!anchor || !jump) return;
    hold = { el: anchor.el.classList.contains("eb-sub") ? anchor.focus : anchor.el, offset };
    jump = { id, page: Math.min(jump.page + offset, pageCount - 1) };
    showPage(jump.page, true);
  }
  function goNotes(id: string): void {
    const group = doc.getElementById(id);
    if (!group) return;
    hold = { el: group, offset: 0 };
    showPage(pageOf(group), true);
    group.focus({ preventScroll: true });
  }

  function switchLanguage(code: string): void {
    if (!languages.includes(code) || code === language) return;
    const keep = current;
    const offset = keep ? Math.max(pageIndex - anchorPage(keep), 0) : 0;
    language = code;
    ui = uiSets.get(code) ?? baseUi;
    const key = languageKey;
    if (key) storageSet(key, code);
    build();
    measure();
    current = "";
    if (keep) {
      goTo(keep, false);
      if (offset) keepOffset(keep, offset);
    } else {
      showPage(0);
      markCurrent();
    }
  }

  // ---- picture opened full screen
  let box: HTMLElement | null = null;
  let boxPicture: HTMLImageElement;
  let boxCaption: HTMLElement;
  let boxClose: HTMLButtonElement;
  let boxOpener: HTMLElement | null = null;
  let boxPage = 0;
  let boxSpot: HTMLElement | null = null;
  let boxWidth = 0;
  const boxOpen = (): boolean => box !== null && !box.hidden;
  function closePicture(): void {
    if (!box || box.hidden) return;
    box.hidden = true;
    doc.documentElement.classList.remove("eb-lightbox-open");
    // A resize while the picture was open re-laid the book out: return to the page that now holds where the reader was.
    const returnTo = boxWidth !== pageWidth && boxSpot?.isConnected ? pageOf(boxSpot) : boxPage;
    if (pageIndex !== returnTo) showPage(returnTo, true);
    boxPicture.removeAttribute("src");
    const back = boxOpener;
    boxOpener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
  function openPicture(image: HTMLImageElement): void {
    if (!box) {
      const frameEl = make("div", "eb-lightbox");
      frameEl.hidden = true;
      frameEl.setAttribute("role", "dialog");
      frameEl.setAttribute("aria-modal", "true");
      boxClose = make("button", "eb-lightbox-close");
      boxClose.type = "button";
      boxPicture = make("img");
      boxPicture.setAttribute("referrerpolicy", "no-referrer");
      const figure = make("div", "eb-lightbox-figure");
      figure.append(boxPicture);
      boxCaption = make("p", "eb-lightbox-caption");
      frameEl.append(figure, boxCaption, boxClose);
      frameEl.addEventListener("click", event => {
        if (event.target !== boxPicture && event.target !== boxCaption) closePicture();
      });
      frameEl.addEventListener("keydown", event => {
        if (event.key === "Tab") {
          event.preventDefault();
          boxClose.focus({ preventScroll: true });
        }
      });
      doc.body.append(frameEl);
      box = frameEl;
    }
    const caption = image.closest("figure")?.querySelector(".eb-captext")?.textContent?.trim() || image.alt.trim();
    boxClose.textContent = ui.close;
    boxPicture.alt = image.alt;
    boxPicture.src = image.currentSrc || image.src;
    boxCaption.textContent = caption;
    boxCaption.hidden = !caption;
    box.setAttribute("aria-label", caption || ui.enlargeImage);
    boxOpener = image;
    boxPage = pageIndex;
    boxSpot = firstOnPage();
    boxWidth = pageWidth;
    box.hidden = false;
    doc.documentElement.classList.add("eb-lightbox-open");
    boxClose.focus({ preventScroll: true });
  }

  // ---- events (registered once)
  doc.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Escape") return;
      if (boxOpen()) {
        event.preventDefault();
        event.stopPropagation();
        closePicture();
        return;
      }
      if (scaleControl.isOpen()) return;
      if (drawer.classList.contains("is-open")) {
        event.preventDefault();
        setDrawer(false, true);
        return;
      }
      if (toolsOn || root.contains(doc.activeElement)) {
        setTools(false);
        const active = doc.activeElement as HTMLElement | null;
        if (
          active &&
          root.querySelector(".eb-top, .eb-bottom")?.parentElement &&
          (active.closest(".eb-top") || active.closest(".eb-bottom"))
        )
          active.blur();
      }
    },
    true
  );
  doc.addEventListener("click", event => {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== "function") return;
    const image = target.closest("img");
    if (image && image.closest(".eb-prose, .eb-opener-fig, .eb-fig")) {
      event.preventDefault();
      openPicture(image);
      return;
    }
    const goto = target.closest<HTMLElement>("[data-eb-goto]");
    if (goto?.dataset.ebGoto) {
      event.preventDefault();
      goTo(goto.dataset.ebGoto);
      return;
    }
    const notes = target.closest<HTMLElement>("[data-eb-notes]");
    if (notes?.dataset.ebNotes) {
      event.preventDefault();
      goNotes(notes.dataset.ebNotes);
      return;
    }
    // A tap on the page (not on a control, a picture, or a selection): the sides turn the page; on a phone the middle
    // shows or hides the bars.
    if (boxOpen() || drawer.classList.contains("is-open") || scaleControl.isOpen() || !root.contains(target)) return;
    if (
      target.closest(
        "a, button, summary, select, input, details, [role='button'], .eb-top, .eb-bottom, .eb-drawer, .eb-scrim, .eb-lightbox"
      )
    )
      return;
    if (view.getSelection()?.toString()) return;
    const width = view.innerWidth;
    const x = event.clientX;
    if (narrow()) {
      if (x < width / 3) turn(-1);
      else if (x > (width * 2) / 3) turn(1);
      else if (!root.classList.contains("is-cover")) setTools(!toolsOn);
      return;
    }
    const style = flow ? view.getComputedStyle(flow) : null;
    const left = style ? parseFloat(style.paddingLeft) : 0;
    const right = width - (style ? parseFloat(style.paddingRight) : 0);
    const edge = (right - left) * 0.18;
    if (x < left + edge) turn(-1);
    else if (x > right - edge) turn(1);
  });
  doc.addEventListener("pointerdown", () => (keyed = false), true);
  doc.addEventListener(
    "keydown",
    () => {
      keyed = true;
      drawer.removeAttribute("data-quiet");
    },
    true
  );
  // Keys turn the page: → PageDown Space forward, ← PageUp Shift+Space back.
  doc.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (boxOpen() || drawer.classList.contains("is-open") || scaleControl.isOpen()) return;
    const target = event.target as Element | null;
    if (target?.closest?.("input, select, textarea, [contenteditable]")) return;
    const space = event.key === " ";
    if (space && target?.closest?.("a, button, summary, [role='button']")) return;
    let delta = 0;
    if (event.key === "ArrowRight" || event.key === "PageDown" || (space && !event.shiftKey)) delta = 1;
    else if (event.key === "ArrowLeft" || event.key === "PageUp" || (space && event.shiftKey)) delta = -1;
    if (!delta) return;
    event.preventDefault();
    turn(delta);
  });
  // A phone swipe sideways turns the page.
  let touch: { x: number; y: number } | null = null;
  doc.addEventListener(
    "touchstart",
    event => {
      touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
    },
    { passive: true }
  );
  doc.addEventListener("touchend", event => {
    const from = touch;
    touch = null;
    const end = event.changedTouches[0];
    if (!from || !end || boxOpen() || drawer.classList.contains("is-open")) return;
    const dx = end.clientX - from.x;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(end.clientY - from.y) * 1.5) turn(dx < 0 ? 1 : -1);
  });
  // Desktop: the light top bar shows while the pointer is near the top of the screen.
  doc.addEventListener("mousemove", event => {
    if (narrow() || drawer.classList.contains("is-open") || scaleControl.isOpen()) return;
    if (event.clientY < 56) {
      if (!toolsOn) setTools(true);
    } else if (event.clientY > 120 && toolsOn) setTools(false);
  });
  // The focus moving into the book (Tab, a link) shows the page it is on.
  doc.addEventListener("focusin", event => {
    const target = event.target as Element | null;
    if (!flow || !target || !flow.contains(target)) return;
    const page = pageOf(target);
    if (page !== pageIndex) showPage(page);
  });
  doc.addEventListener("keydown", event => {
    if (
      (event.key === "Enter" || event.key === " ") &&
      event.target instanceof HTMLImageElement &&
      event.target.getAttribute("role") === "button"
    ) {
      event.preventDefault();
      openPicture(event.target);
    }
  });
  view.addEventListener("hashchange", () => {
    const id = hashId();
    if (id && id !== current) goTo(id);
  });
  view.addEventListener("resize", schedule);
  try {
    const dark = view.matchMedia("(prefers-color-scheme: dark)");
    const apply = (): void => {
      doc.documentElement.classList.toggle("theme-dark", dark.matches);
    };
    apply();
    dark.addEventListener("change", apply);
  } catch {
    /* no matchMedia: the page follows the browser through CSS */
  }

  build();
  measure();
  // An address names the place; with no address the reader opens where they stopped (an unknown address opens the cover).
  const start = hashId() ?? (view.location.hash.length > 1 ? null : resume);
  if (start) {
    resume = start;
    openAt(start);
  } else {
    showPage(0);
    markCurrent();
  }
  scaleControl.sync();
  // Pictures and fonts that arrive later change the layout: lay out again, keeping the spot.
  app.addEventListener("load", schedule, true);
  void doc.fonts?.ready.then(schedule);
}
