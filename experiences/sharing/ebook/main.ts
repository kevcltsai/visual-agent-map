// The ebook reader: one book, one scrolling page. Phone: cover, title page with contents, chapters, a thin running head and
// bars that a tap on the text shows. Desktop: the same page as a spread and one reading column. No map code anywhere.
import type { EbookNode, EbookPayload } from "../share-ebook-format";
import type { EbookViewerUi } from "../share-ebook-text";
import type { ShareViewerUi } from "../share-viewer-ui";
import { isCompactEntry } from "../share-translate-compact";
import { needsSqueeze, squeezePunctuation } from "./punctuation";
import { fillDetail, fillTranslatedDetail, linkRow } from "../viewer/detail";
import { createViewerElement } from "../viewer/dom";
import { pickShareLanguage, shareLanguageKey, shareReadKey } from "../viewer/language";
import { createScaleControl } from "../viewer/scale-control";
import {
  CREDIT_LINE,
  buildTree,
  foldSources,
  formatChapterNumber,
  sameAsTitle,
  stripChapterPrefix,
  type Fold
} from "./book";

const BOOK_URL = "https://github.com/kevcltsai/visual-agent-map";
const READ_SCALE_KEY = "vam-read-scale";
const UNKNOWN_ORIGINAL = "und";
/** A heading counts as the current one once its top is within this many pixels of the top of the page. */
const TOP_LIMIT = 72;
const SUB_OFFSET = 60;
const END_ID = "eb-end";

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
  originalText: "Original"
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
interface Unit {
  id: string;
  label: string;
  title: string;
  el: HTMLElement;
}

export function startEbook(doc: Document): void {
  const host = doc.getElementById("vam-app");
  const loaded = readJson(doc, "vam-ebook") as EbookPayload | undefined;
  if (!host || !loaded || loaded.format !== "vam-ebook" || !Array.isArray(loaded.nodes)) return;
  const app: HTMLElement = host;
  const book: EbookPayload = loaded;
  const view = doc.defaultView ?? window;
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string
  ): HTMLElementTagNameMap[K] => {
    const el = createViewerElement(doc, tag, cls);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const page = (): Element => doc.scrollingElement ?? doc.documentElement;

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
  let jump: { id: string; top: number; bottom: boolean } | null = null;
  let frame = 0;
  let root: HTMLElement;
  let open: HTMLElement;
  let coverTextEl: HTMLElement;
  let drawer: HTMLElement;
  let menuButton: HTMLButtonElement;
  let prevButton: HTMLButtonElement;
  let nextButton: HTMLButtonElement;
  let startButton: HTMLButtonElement;
  let runHead: HTMLElement;
  let topChapter: HTMLElement;
  let tocLinks: HTMLAnchorElement[] = [];
  let toolsOn = false;
  const license = doc.getElementById("vam-license-notice");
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
    const anchor = anchors.find(item => item.id === current);
    const before = anchor?.el.getBoundingClientRect().top ?? 0;
    doc.documentElement.style.setProperty("--eb-scale", value);
    doc.documentElement.dataset.ebScale = value;
    if (anchor) page().scrollTop += anchor.el.getBoundingClientRect().top - before;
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
    fixNodeLinks(el);
    hideDuplicates(el, node, title, chapter, isChapter);
    const folds = foldSources(el);
    const figures = wrapFigures(el, chapter !== null ? stripChapterPrefix(title, chapter) : title);
    return { el, folds, figures };
  }

  // ---- the page
  function tocList(cls: string): HTMLElement {
    const nav = make("nav", cls);
    nav.setAttribute("aria-label", ui.contents);
    const list = make("ol", "eb-toc-list");
    for (const unit of units) {
      const item = make("li");
      const link = make("a", "eb-toc-item");
      link.href = `#${encodeURIComponent(unit.id)}`;
      link.dataset.ebGoto = unit.id;
      link.append(make("span", "eb-toc-n", unit.label));
      link.append(make("span", "eb-toc-t", unit.title));
      tocLinks.push(link);
      item.append(link);
      list.append(item);
    }
    nav.append(list);
    return nav;
  }

  function build(): void {
    const title = bookTitle();
    doc.title = title;
    doc.documentElement.lang = langTag() || doc.documentElement.lang;
    tocLinks = [];
    units = [];
    anchors = [];
    unitOfNode.clear();
    const main = make("main", "eb-book");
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
      // Subsections stay inside this chapter's section.
      const walk = (parent: EbookNode, depth: number): void => {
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
          walk(child, depth + 1);
        }
      };
      // The prologue is the root card: its children are the chapters, which have their own sections.
      if (!isPrologue) walk(node, 2);
      // Figure numbers: chapter-sequence; the prologue's pictures carry no number.
      figures.forEach((figure, at) => {
        const num = figure.querySelector(".eb-fignum");
        if (!num) return;
        if (isPrologue) num.remove();
        else num.textContent = fill(ui.figure, `${n}-${at + 1}`);
      });
      chapterSections.push({ node, label, title: isPrologue ? shown.title : chapterTitle(node), section });
      endNotes.push({ label, title: isPrologue ? shown.title : chapterTitle(node), folds });
      units.push({ id: node.id, label, title: isPrologue ? shown.title : chapterTitle(node), el: section });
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
    endSection.append(endHeading, invite);
    if (endNotes.some(entry => entry.folds.length)) {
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
          part.append(...fold.nodes);
          group.append(part);
          total += fold.count;
        }
        group.dataset.ebCount = String(total);
        notes.append(group);
      });
      endSection.append(notes);
    }
    const colophon = make("section", "eb-colophon");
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
    endSection.append(colophon);
    main.append(endSection);
    units.push({ id: END_ID, label: ui.endMatter, title: ui.endMatterDesc, el: endSection });
    addAnchor(END_ID, endSection, END_ID, endHeading);

    // Cover and title page (one spread on a wide screen).
    open = make("section", "eb-open");
    const coverImage = imageOf(tree.root);
    const cover = make("div", "eb-cover");
    if (coverImage) {
      const img = make("img", "eb-cover-img");
      img.src = coverImage;
      img.alt = "";
      cover.append(img);
    }
    const coverText = make("div", "eb-cover-text");
    coverText.append(make("h1", "eb-title", title));
    if (tree.root && isText(textOf(tree.root).summary))
      coverText.append(make("p", "eb-summary", textOf(tree.root).summary));
    if (tree.chapters.length)
      coverText.append(
        make("p", "eb-count", fill(ui.chapterCount, formatChapterNumber(tree.chapters.length, langTag())))
      );
    coverTextEl = coverText;
    const titlePage = make("div", "eb-titlepage");
    titlePage.append(make("p", "eb-booktitle", title), make("p", "eb-imprint", ui.imprint));
    startButton = make("button", "eb-start");
    startButton.type = "button";
    titlePage.append(startButton, tocList("eb-toc"));
    open.append(cover, coverText, titlePage);

    // Chrome: running head, top bar, bottom bar, drawer.
    runHead = make("div", "eb-run");
    runHead.setAttribute("aria-hidden", "true");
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

    root = make("div", "eb");
    root.append(open, main, runHead, top, bottom, scrim, drawer);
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
      const target = resume ?? units[0]?.id;
      if (target) goTo(target);
    });
  }

  function setDrawer(openIt: boolean, focusBack: boolean): void {
    drawer.classList.toggle("is-open", openIt);
    root.classList.toggle("drawer-open", openIt);
    menuButton.setAttribute("aria-expanded", String(openIt));
    if (openIt) {
      setTools(true);
      drawer.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
      if (!doc.activeElement || !drawer.contains(doc.activeElement))
        drawer.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    } else if (focusBack) menuButton.focus({ preventScroll: true });
  }
  function setTools(on: boolean): void {
    toolsOn = on;
    root.classList.toggle("tools-on", on);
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

  function placeLabel(id: string): string {
    const unit = units.find(item => item.id === (unitOfNode.get(id) ?? id));
    return unit ? unit.label : "";
  }
  function markCurrent(): void {
    const unitId = unitOfNode.get(current) ?? "";
    const unit = units.find(item => item.id === unitId);
    const inCover = current === "";
    runHead.textContent = !unit
      ? bookTitle()
      : `${bookTitle()} · ${unit.label}${unit.id === END_ID ? "" : ` ${unit.title}`}`;
    topChapter.textContent = unit ? (unit.id === END_ID ? unit.label : `${unit.label} ${unit.title}`) : "";
    for (const link of tocLinks) {
      if (link.dataset.ebGoto === unitId && !inCover) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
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
    const cover = (narrow() ? coverTextEl : open).getBoundingClientRect().bottom;
    root.classList.toggle("is-cover", cover > 44);
    root.classList.toggle("is-front", open.getBoundingClientRect().bottom > 44);
    if (cover > 44) return "";
    const maxTop = page().scrollTop;
    if (jump && (Math.abs(maxTop - jump.top) < 2 || (jump.bottom && atBottom()))) return jump.id;
    jump = null;
    let found = "";
    for (const anchor of anchors) {
      if (anchor.el.getBoundingClientRect().top <= TOP_LIMIT) found = anchor.id;
      else break;
    }
    return found;
  }
  const atBottom = (): boolean => page().scrollTop + page().clientHeight >= page().scrollHeight - 2;
  function update(): void {
    frame = 0;
    const id = compute();
    if (id === current) return;
    current = id;
    markCurrent();
  }

  function goTo(id: string, focus = true): void {
    const anchor = anchors.find(item => item.id === id);
    if (!anchor) return;
    const offset =
      anchor.el === anchor.focus || anchor.el.classList.contains("eb-chapter") || anchor.id === END_ID ? 0 : SUB_OFFSET;
    page().scrollTop = Math.floor(anchor.el.getBoundingClientRect().top + page().scrollTop - offset);
    jump = { id, top: page().scrollTop, bottom: atBottom() };
    root.classList.remove("is-cover");
    root.classList.remove("is-front");
    current = id;
    markCurrent();
    if (drawer.classList.contains("is-open")) setDrawer(false, false);
    if (focus) anchor.focus.focus({ preventScroll: true });
  }
  function goNotes(id: string): void {
    const group = doc.getElementById(id);
    if (!group) return;
    page().scrollTop = Math.floor(group.getBoundingClientRect().top + page().scrollTop - SUB_OFFSET);
    jump = null;
    group.focus({ preventScroll: true });
    update();
  }

  function switchLanguage(code: string): void {
    if (!languages.includes(code) || code === language) return;
    const keep = current;
    language = code;
    ui = uiSets.get(code) ?? baseUi;
    const key = languageKey;
    if (key) storageSet(key, code);
    build();
    if (keep) goTo(keep, false);
    else {
      update();
      markCurrent();
    }
    page().scrollTop = keep ? page().scrollTop : 0;
  }

  // ---- picture opened full screen
  let box: HTMLElement | null = null;
  let boxPicture: HTMLImageElement;
  let boxCaption: HTMLElement;
  let boxClose: HTMLButtonElement;
  let boxOpener: HTMLElement | null = null;
  let boxScroll = 0;
  const boxOpen = (): boolean => box !== null && !box.hidden;
  function closePicture(): void {
    if (!box || box.hidden) return;
    box.hidden = true;
    doc.documentElement.classList.remove("eb-lightbox-open");
    page().scrollTop = boxScroll;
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
    boxScroll = page().scrollTop;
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
    // A tap on the text (not on a control, a picture, or a selection) shows or hides the bars on a phone.
    if (!narrow() || boxOpen() || root.classList.contains("is-cover")) return;
    if (
      target.closest(
        "a, button, img, summary, select, input, [role='button'], .eb-top, .eb-bottom, .eb-drawer, .eb-lightbox"
      )
    )
      return;
    if (!target.closest(".eb-book, .eb-end")) return;
    if (view.getSelection()?.toString()) return;
    setTools(!toolsOn);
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
  view.addEventListener("scroll", () => {
    if (!frame) frame = view.requestAnimationFrame(update);
  });
  view.addEventListener("hashchange", () => {
    const id = hashId();
    if (id && id !== current) goTo(id);
  });
  view.addEventListener("resize", () => {
    if (!frame) frame = view.requestAnimationFrame(update);
  });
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
  const start = hashId();
  if (start) {
    resume = start;
    goTo(start, false);
  } else {
    update();
    markCurrent();
  }
  scaleControl.sync();
}
