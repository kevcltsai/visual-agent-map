import { HYPOTHESIS_LEANINGS, HYPOTHESIS_STRENGTHS } from "../../../note-values";
import { OVERVIEW_IN } from "../../visual-map/zoom-tier";
import { isSplitRef } from "../../visual-map/branch-split/split-ref";
import { refCardLook } from "../../visual-map/ref-cards";
import { ZONE_PAD, type Zone } from "../../visual-map/tree-zones";
import type { ShareNodePayload, SharePayload } from "../share-format";
import type { ShareViewerUi } from "../share-viewer-ui";
import type { ViewerKind } from "./topic-shapes";
import type { Make } from "./legend";

const SVG_NS = "http://www.w3.org/2000/svg";
/** What stays free around the map, or the card, that the page opens on. */
const OPEN_EDGE = 16;
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Zoomed out below 60% the map shows the titles alone, larger, laid over each card: a card then keeps the height it has with its
 * text (card-fit.ts holdDetailHeights). Safe to call again.
 */
export function holdHeights(viewport: HTMLElement, cards: readonly HTMLElement[], overview: boolean): void {
  viewport.classList.remove("is-zoom-overview");
  for (const card of cards) {
    if (!card.dataset.detailHold) continue;
    card.style.removeProperty("height");
    card.style.removeProperty("--vam-held-height");
    delete card.dataset.detailHold;
  }
  if (!overview) return;
  const heights = cards.map(card => (card.style.height ? 0 : card.offsetHeight));
  cards.forEach((card, index) => {
    if (!heights[index]) return;
    card.style.height = `${heights[index]}px`;
    card.style.setProperty("--vam-held-height", `${heights[index]}px`);
    card.dataset.detailHold = "1";
  });
  viewport.classList.add("is-zoom-overview");
}

/**
 * Where 「全部卡片」 opens: at the map's topic, never at the part its maker happened to look at. The cards have the size they had on the
 * maker's screen, smaller as far as a smaller window needs to show as much, but never so small that the summaries its maker saw go. The
 * topic stands in the middle, or closer to an edge where the map has nothing beyond it. Null when the file does not say a size, or when
 * nothing is drawn. `drawn`: the cards in the map's order, parents first.
 */
export function openPosition(
  saved: Partial<SharePayload["viewport"]> | undefined,
  size: { width: number; height: number },
  drawn: readonly Box[],
  narrow: boolean,
  zooms: { min: number; max: number }
): { x: number; y: number; zoom: number } | null {
  const [zoom, width, height] = [saved?.zoom, saved?.width, saved?.height].map(value =>
    typeof value === "number" ? value : NaN
  );
  if (![zoom, width, height].every(Number.isFinite) || zoom <= 0 || width <= 0 || height <= 0) return null;
  const [topic] = drawn;
  if (!topic) return null;
  const room = narrow ? 1 : Math.min(1, size.width / width, size.height / height);
  const wanted = Math.min(zooms.max, Math.max(zooms.min, zoom * room, Math.min(zoom, OVERVIEW_IN)));
  const scale = Math.max(zooms.min, Math.min(wanted, (size.width - 2 * OPEN_EDGE) / topic.w));
  /** One axis: `from`/`to` the ends of the map, `at` and `long` the topic. */
  const place = (screen: number, from: number, to: number, at: number, long: number): number => {
    const free = screen - (to - from) * scale;
    if (free >= 2 * OPEN_EDGE) return free / 2 - from * scale;
    // A card larger than the window starts at its title.
    if (long * scale > screen - 2 * OPEN_EDGE) return OPEN_EDGE - at * scale;
    const middle = screen / 2 - (at + long / 2) * scale;
    return Math.min(OPEN_EDGE - from * scale, Math.max(screen - OPEN_EDGE - to * scale, middle));
  };
  const ends = (start: (box: Box) => number, long: (box: Box) => number): [number, number] => [
    Math.min(...drawn.map(start)),
    Math.max(...drawn.map(box => start(box) + long(box)))
  ];
  return {
    x: place(
      size.width,
      ...ends(
        ({ x }) => x,
        ({ w }) => w
      ),
      topic.x,
      topic.w
    ),
    y: place(
      size.height,
      ...ends(
        ({ y }) => y,
        ({ h }) => h
      ),
      topic.y,
      topic.h
    ),
    zoom: scale
  };
}

/** The named areas behind the trees, by the map's own rules (tree-zones.ts). `drawn`: those of before, kept while the trees are the same. */
export function drawTreeAreas(
  doc: Document,
  into: SVGElement,
  drawn: Map<string, SVGElement>,
  zones: readonly Zone[],
  names: ShareViewerUi["treeKindNames"]
): void {
  if (zones.length !== drawn.size || zones.some(({ rootId }) => !drawn.has(rootId))) {
    drawn.clear();
    for (const { rootId, kind } of zones) {
      const group = doc.createElementNS(SVG_NS, "g");
      group.setAttribute("class", `vam-tree-zone is-${kind}`);
      group.append(doc.createElementNS(SVG_NS, "rect"), doc.createElementNS(SVG_NS, "text"));
      drawn.set(rootId, group);
    }
    into.replaceChildren(...drawn.values());
  }
  for (const { rootId, kind, rect } of zones) {
    const [box, label] = Array.from(drawn.get(rootId)!.children);
    const place = { rx: 18, x: rect.x, y: rect.y, width: rect.w, height: rect.h };
    for (const [name, value] of Object.entries(place)) box.setAttribute(name, String(value));
    label.setAttribute("x", String(rect.x + ZONE_PAD));
    label.setAttribute("y", String(rect.y + 6));
    if (label.textContent !== names[kind]) label.textContent = names[kind];
  }
}

/** Makes a part of a card that is only drawn, and stands before everything else in it. */
export const firstIn =
  (card: HTMLElement, make: Make) =>
  (cls: string): HTMLElement => {
    const el = make("div", cls);
    el.setAttribute("aria-hidden", "true");
    card.prepend(el);
    return el;
  };

/**
 * How far the text of a card can be trusted, as the map shows it: the colour of its frame, and 查不到來源 where the proofread found no
 * source. A press says how many claims, or shuts that again; the map's menu also starts a research, which a page cannot.
 */
export function markTrust(
  card: HTMLElement,
  make: Make,
  ui: ShareViewerUi,
  item: ShareNodePayload,
  colon: string
): string {
  if (item.trust === 1 || item.trust === 2 || item.trust === 3) card.dataset.trust = String(item.trust);
  const count = item.unsourced;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return "";
  const why = `${ui.unsourced}${colon}${count ? ui.unsourcedCount.replace("{0}", String(count)) : ui.unsourcedUnread}`;
  const tag = make("button", "vam-proof-tag is-unsourced", ui.unsourced);
  tag.type = "button";
  tag.setAttribute("aria-label", why);
  tag.setAttribute("aria-expanded", "false");
  tag.addEventListener("click", event => {
    event.stopPropagation();
    const open = tag.getAttribute("aria-expanded") !== "true";
    tag.setAttribute("aria-expanded", String(open));
    tag.textContent = open ? why : ui.unsourced;
  });
  card.append(tag);
  return why;
}

/** The type of a card, named in its header; a hypothesis also says what it leans to and how strongly. */
function kindTag(make: Make, ui: ShareViewerUi, item: ShareNodePayload, kind: ViewerKind): HTMLElement {
  const leaning = HYPOTHESIS_LEANINGS.find(id => id === item.leaning);
  const strength = HYPOTHESIS_STRENGTHS.find(id => id === item.strength);
  if (kind !== "hypothesis" || !leaning || !strength)
    return make("span", "vam-hypothesis-tag vam-kind-tag", ui.kindNames[kind]);
  const text =
    leaning === "undecided" && strength === "none"
      ? ui.hypothesisUndecided
      : ui.hypothesisTag.replace("{0}", ui.leaningNames[leaning]).replace("{1}", ui.strengthNames[strength]);
  const tag = make("span", "vam-hypothesis-tag", text);
  tag.dataset.strength = strength;
  tag.dataset.leaning = leaning;
  return tag;
}

/**
 * The page speaks `language` and is drawn in the map's own fonts; the map's words also with the glyphs and line breaks its maker saw
 * (`lang` itself stays the language of the words, for a screen reader). A translated version has words of its own.
 */
export function speak(
  doc: Document,
  language: string,
  canvas: Partial<SharePayload["viewport"]> | undefined,
  translated: boolean
): void {
  doc.documentElement.lang = language;
  const { font, locale } = canvas ?? {};
  // The map's list names no Chinese font (its system finds one): these two are for a reader on a system set to another language.
  if (typeof font === "string" && font)
    doc.documentElement.style.setProperty("--font-interface", `${font}, "Microsoft JhengHei", "Noto Sans TC"`);
  const known = typeof locale === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale) && !translated;
  doc.body.style.setProperty("-webkit-locale", known ? `"${locale}"` : "");
}

/** What a card's header says of it: its type and, on the map of a picture book, that the book leaves it out (the card is faded too). */
export function headTags(
  card: HTMLElement,
  header: HTMLElement,
  make: Make,
  ui: ShareViewerUi,
  item: ShareNodePayload,
  kind: ViewerKind | undefined
): void {
  if (kind) header.append(kindTag(make, ui, item, kind));
  if (typeof item.outOfBook !== "string" || !item.outOfBook) return;
  card.classList.add("vam-book-out");
  const tag = make("span", "vam-book-leftout", item.outOfBook);
  tag.title = item.outOfBook;
  header.append(tag);
}

/** A reference to a card of another map; a branch that became a map of its own looks like a card. */
export function refCard(make: Make, ref: { id: string; title: string | null }, ui: ShareViewerUi): HTMLElement {
  const ready = ref.title !== null;
  const look = refCardLook({
    state: ready ? "ready" : "unavailable",
    split: ready && isSplitRef(ref.id),
    source: ready ? ui.refLabel : null,
    title: ref.title ?? ui.refUnavailable
  });
  const el = make("div", look.classes);
  el.setAttribute("role", "note");
  for (const part of look.parts) el.append(make("div", part.cls, part.text));
  return el;
}
