// Script pagination for the ebook reader. The book is laid out once as one continuous column (the flow); this splits it
// into screen pages without CSS columns (Obsidian's scan flags every column and fragmentation property). A page is a
// slice of the flow shown through a window: the reader shifts the flow up and clips the window at the slice's end.
// The rules follow what the column layout did: a chapter and the end matter start a page; the cover and the colophon end
// one; a picture, a figure, a callout box, the next-chapter card and a heading are never split; a heading stays with what follows it;
// a paragraph splits between lines and leaves at least two lines on each side (Chrome's orphans and widows).

/** One page: flow position `start` shows at the top of the page; only `top`..`bottom` of the flow is visible. */
export interface EbookPage {
  start: number;
  top: number;
  bottom: number;
}

const FORCE_BEFORE = ".eb-book > .eb-chapter, .eb-book > .eb-end";
const FORCE_AFTER = ".eb-cover, .eb-colophon";
const HEAD =
  ".eb-prose h1, .eb-prose h2, .eb-prose h3, .eb-prose h4, .eb-prose h5, .eb-prose h6, .eb-prose p.eb-bold-head, .eb-subtitle";
/** Kept whole when they fit a page; one taller than a page still splits, as the column layout did (the cover never does). */
const WHOLE = `.eb-next, .eb-fig, .eb-prose p.vam-picture-paragraph, .eb-prose .callout, ${HEAD}`;
/** Never the last thing on a page: a heading, and the title of a box too tall to stay whole. */
const KEEP = `${HEAD}, .eb-prose .callout-title`;
const groupOf = (el: Element): string | undefined =>
  el.closest("[data-eb-group]")?.getAttribute("data-eb-group") ?? undefined;
/** No page break right after this: a heading, a callout title, or a picture/caption line that has its text still to come. */
const keepsWithNext = (el: Element): boolean => el.matches(KEEP) || el.closest("[data-eb-keep]") !== null;
const ATOMIC = /^(IMG|SVG|VIDEO|AUDIO|CANVAS|IFRAME|OBJECT|EMBED|PICTURE|HR|INPUT|BUTTON|SELECT|TEXTAREA|TR)$/;

interface Line {
  top: number;
  bottom: number;
  /** Where the line's letters begin: a page that starts at this line shows nothing above it. */
  ink: number;
}
interface Item {
  /** The box that must fit on the page (a line box, or a border box). */
  top: number;
  bottom: number;
  /** Where a page that opens with this item starts: the top of the outermost box it opens. */
  startTop: number;
  /** Where a page that ends with this item ends: the bottom of the outermost box it closes. */
  endBottom: number;
  ink: number;
  /** A page break is forced before this item. */
  force: boolean;
  /** No page break right after this item (a heading). */
  keep: boolean;
  /** The picture-and-text group this item belongs to (data-eb-group), if the book has them. */
  group?: string;
  /** An unsplit run of text: its lines, measured when it has to split. */
  run?: () => Line[];
  /** A line of a split run: the run it belongs to, its index and the run's line count. */
  of?: object;
  index?: number;
  count?: number;
}

/** Lines of a run of inline content, from the boxes of its text (letters that overlap vertically are one line). */
function linesOf(range: Range, origin: number, box: { top: number; bottom: number } | null): Line[] {
  const rects = Array.from(range.getClientRects())
    .filter(rect => rect.height > 0)
    .sort((a, b) => a.top - b.top);
  const ink: Array<{ top: number; bottom: number }> = [];
  for (const rect of rects) {
    const top = rect.top - origin;
    const bottom = rect.bottom - origin;
    const last = ink[ink.length - 1];
    if (last && top < last.bottom - 0.5 * Math.min(bottom - top, last.bottom - last.top)) {
      last.top = Math.min(last.top, top);
      last.bottom = Math.max(last.bottom, bottom);
    } else ink.push({ top, bottom });
  }
  if (!ink.length) return [];
  // A line box starts as far above its letters as the first line's does (inside the paragraph's box); with no box, the
  // space between two lines is shared half and half.
  const above = box ? ink[0].top - box.top : ink.length > 1 ? Math.max((ink[1].top - ink[0].bottom) / 2, 0) : 0;
  const tops = ink.map((line, i) => (i === 0 && box ? box.top : line.top - above));
  const last = ink[ink.length - 1];
  return ink.map((line, i) => ({
    top: tops[i],
    bottom: i < ink.length - 1 ? tops[i + 1] : box ? box.bottom : last.bottom + above,
    ink: line.top
  }));
}

/** Splits the flow into pages of at most `height` pixels; `pad` is the room below a page that may still show ink. */
export function paginate(flow: HTMLElement, height: number, pad: number): EbookPage[] {
  const doc = flow.ownerDocument;
  const view = doc.defaultView;
  if (!view) return [{ start: 0, top: 0, bottom: height + pad }];
  const origin = flow.getBoundingClientRect().top;
  const items: Item[] = [];
  let pendingTop: number | null = null;
  let force = false;

  const emit = (item: Omit<Item, "startTop" | "force" | "endBottom" | "ink">): void => {
    const startTop = Math.min(pendingTop ?? item.top, item.top);
    pendingTop = null;
    items.push({ ...item, startTop, endBottom: item.bottom, ink: startTop, force });
    force = false;
  };
  // A closed fold (details) still lays out its hidden content: only its summary line counts.
  const isWhole = (el: Element, style: CSSStyleDeclaration, tall: boolean): boolean =>
    ATOMIC.test(el.tagName.toUpperCase()) ||
    (el.tagName === "DETAILS" && !el.hasAttribute("open")) ||
    el.matches(".eb-cover") ||
    (!tall && el.matches(WHOLE)) ||
    /flex|grid|table/.test(style.display) ||
    style.overflowX !== "visible" ||
    style.overflowY !== "visible";

  const visit = (el: Element): void => {
    const style = view.getComputedStyle(el);
    if (style.display === "none" || style.position === "absolute" || style.position === "fixed") return;
    const rect = el.getBoundingClientRect();
    const top = rect.top - origin;
    const bottom = rect.bottom - origin;
    const tall = rect.height > height + 0.5;
    // A block kept whole that is taller than a page starts a new page, then splits where it must. A callout is text: too
    // tall, it runs on from where it stands, so a heading before it is not left alone on a page.
    if (el.matches(FORCE_BEFORE) || (tall && el.matches(WHOLE) && !el.matches(".callout"))) force = true;
    if (isWhole(el, style, tall)) {
      if (rect.height > 0) emit({ top, bottom, keep: keepsWithNext(el), group: groupOf(el) });
    } else {
      const before = items.length;
      const opened = pendingTop;
      pendingTop = Math.min(pendingTop ?? top, top);
      let run: Node[] = [];
      let blocks = false;
      const flush = (whole: boolean): void => {
        if (!run.length) return;
        const range = doc.createRange();
        range.setStartBefore(run[0]);
        range.setEndAfter(run[run.length - 1]);
        run = [];
        const box = whole
          ? {
              top: top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
              bottom: bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom)
            }
          : null;
        let lines: Line[] | null = null;
        const measure = (): Line[] => (lines ??= linesOf(range, origin, box));
        const span =
          box ?? (measure().length ? { top: measure()[0].top, bottom: measure()[measure().length - 1].bottom } : null);
        if (span && span.bottom > span.top)
          emit({ top: span.top, bottom: span.bottom, keep: false, group: groupOf(el), run: measure });
      };
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType === 3) {
          if (run.length || (node.textContent ?? "").trim()) run.push(node);
          continue;
        }
        if (node.nodeType !== 1) continue;
        const display = view.getComputedStyle(node as Element).display;
        if (display === "none") continue;
        if (display.startsWith("inline") || display === "contents") run.push(node);
        else {
          blocks = true;
          flush(false);
          visit(node as Element);
        }
      }
      flush(!blocks);
      if (items.length > before) {
        const last = items[items.length - 1];
        last.endBottom = Math.max(last.endBottom, bottom);
      } else {
        pendingTop = opened;
        if (rect.height > 0) emit({ top, bottom, keep: false, group: groupOf(el) });
      }
    }
    if (el.matches(FORCE_AFTER)) force = true;
  };
  for (const child of Array.from(flow.children)) visit(child);

  const pages: EbookPage[] = [];
  if (!items.length) return [{ start: 0, top: 0, bottom: height + pad }];
  let first = 0;
  let start = 0;
  let top = Math.min(0, items[0].startTop);
  /** A break before item b keeps headings with what follows and two lines of a paragraph on each side. */
  const canBreak = (b: number): boolean => {
    const prev = items[b - 1];
    const item = items[b];
    if (prev.keep) return false;
    if (item.of && item.of === prev.of) {
      const opening = items[first].of === item.of ? (items[first].index ?? 0) : 0;
      if ((item.index ?? 0) - opening < 2 || (item.count ?? 0) - (item.index ?? 0) < 2) return false;
    }
    return true;
  };
  const close = (b: number): void => {
    const next = items[b];
    pages.push({ start, top, bottom: Math.min(next.ink, start + height + pad) });
    first = b;
    start = next.startTop;
    top = Math.max(start, next.ink);
  };
  for (let k = 0; k < items.length; k++) {
    const item = items[k];
    if (k > first && item.force) {
      close(k);
      continue;
    }
    if (item.bottom - start <= height + 0.5) continue;
    // A picture, its caption and its text that fit one page together start a page together (a group exists only in a 圖集 or 圖解書).
    if (item.group !== undefined) {
      let gs = k;
      let ge = k;
      while (gs > 0 && items[gs - 1].group === item.group) gs--;
      while (ge + 1 < items.length && items[ge + 1].group === item.group) ge++;
      if (gs > first) {
        let b = gs;
        while (b > first && !canBreak(b)) b--;
        if (b > first && items[ge].bottom - items[b].startTop <= height + 0.5) {
          close(b);
          k = b - 1;
          continue;
        }
      }
    }
    if (item.run) {
      const lines = item.run();
      if (lines.length > 1) {
        const of = {};
        const split: Item[] = lines.map((line, i) => ({
          top: line.top,
          bottom: line.bottom,
          startTop: i === 0 ? item.startTop : line.top,
          endBottom: i === lines.length - 1 ? item.endBottom : line.bottom,
          ink: i === 0 ? item.startTop : line.ink,
          force: i === 0 && item.force,
          keep: i === lines.length - 1 && item.keep,
          group: item.group,
          of,
          index: i,
          count: lines.length
        }));
        items.splice(k, 1, ...split);
        k--;
        continue;
      }
    }
    let b = k;
    while (b > first && !canBreak(b)) b--;
    if (b === first) b = k > first ? k : k + 1;
    if (b >= items.length) break;
    close(b);
    k = b - 1;
  }
  pages.push({ start, top, bottom: start + height + pad });
  return pages;
}

/** The page a flow position is on. */
export function pageAt(pages: EbookPage[], y: number): number {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pages[mid].start <= y + 1) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Calls `changed` when the observed flow has another size than when the pages were last cut. The browser also tells the size
 * a flow starts with and the change a cut made itself: those pages are cut already.
 */
export function watchSize(
  view: Window & typeof globalThis,
  pagesHeight: () => number,
  changed: () => void
): { observe(next: HTMLElement): void; pagesCut(): void } {
  let flow: HTMLElement | null = null;
  let cutAt = "";
  const size = (): string => {
    const box = flow?.getBoundingClientRect();
    return `${box?.width} ${box?.height} ${pagesHeight()}`;
  };
  const observer =
    typeof view.ResizeObserver === "function"
      ? new view.ResizeObserver(() => {
          if (size() !== cutAt) changed();
        })
      : null;
  return {
    observe(next) {
      flow = next;
      observer?.disconnect();
      observer?.observe(next);
    },
    pagesCut() {
      cutAt = size();
    }
  };
}
