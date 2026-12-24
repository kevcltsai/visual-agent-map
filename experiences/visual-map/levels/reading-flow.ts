// The reading screen of 逐層看 as one page, read from top to bottom: the name and its conclusion once, the cards below with their
// conclusions, the card's own text, and the way on. `reading-page.ts` draws the earlier one with tabs, which the user can go back to.
import { t } from "../../../i18n";
import { paintCardTrust } from "../card-trust";
import { drawTag, paintCardMarks, type LevelCard } from "./level-face";
import { drawFailure, drawSuggested, type ReadingActions, type ReadingPage } from "./reading-page";
import type { CardPart } from "./card-words";
import { isPlanned } from "./planned-cards";
import { endPart, headingKey, opensWithConclusion, shortName } from "./text-outline";

/** Where reading goes from the end of a page. */
export interface NextCard {
  id: string;
  title: string;
  /** below: the first card under this one. next: the one after it. block: this group is read, the next one starts. */
  kind: "below" | "next" | "block";
}
export interface FlowPage extends ReadingPage {
  /** The parts of the card's own text, in the line above it. */
  parts: readonly CardPart[];
  next: NextCard | null;
  /** The card of this map a link in its text led here from. */
  cameFrom: string | null;
}
export interface FlowActions extends Omit<ReadingActions, "open" | "markdown"> {
  open(event: MouseEvent, id: string, part?: string): void;
  /** From the end of a page: the card opens at its top. */
  goOn(id: string): void;
  up(): void;
  /** From a list back to the card's own page: at a part of its text, or where the text starts. */
  toText(part?: string): void;
  /** Back to the text whose link was followed. */
  backToText(): void;
  /** `then`: once the text stands there. */
  markdown(text: string, into: HTMLElement, id: string, then?: () => void): void;
}
export interface Flow {
  root: HTMLElement;
  /** Scrolls to a part of the card's own text; to where the text starts when there is no such part. */
  toPart(name?: string): void;
}

export function drawReadingFlow(parent: HTMLElement, page: FlowPage, actions: FlowActions): Flow {
  const { card, kids } = page;
  const root = parent.createDiv("vam-read-page is-flow");
  if (page.cameFrom) drawBackToText(root, page.cameFrom, actions);
  else actions.relatedBack(root);
  drawPath(root, page, actions);
  const hold = root.createDiv("vam-read-hold");
  const bar = hold.createDiv("vam-read-strip");
  const flow = hold.createDiv("vam-read-flow");
  const list = page.show === "related" || page.show === "suggested";
  flow.dataset.scroll = list ? page.show : "page";
  drawHead(flow, card, actions);
  const text = [showsPreview(card) ? card.points : "", card.body].filter(Boolean).join("\n\n");
  // A text that opens with its own conclusion says it there: the same sentence is not read twice in a row.
  if (card.line && (kids.length || !text || !opensWithConclusion(text)))
    flow.createDiv({ cls: "vam-read-line", text: card.line, attr: { dir: "auto" } });
  if (card.failed) drawFailure(flow, card, actions);
  const body: { el: HTMLElement | null } = { el: null };
  // From a list beside the text a press on its line leads back to the page, at that part.
  const toPart = (name?: string): void => (list ? actions.toText(name) : scrollToPart(flow, body.el, name));
  const rows = [flow, bar].map(into => drawParts(into, page, text ? page.parts : null, toPart, actions));
  if (page.show === "related") actions.relatedList(flow, card.id);
  else if (page.show === "suggested") drawSuggested(flow, page.suggested, actions);
  else {
    if (kids.length) drawKids(flow, kids, actions);
    if (kids.length && text) flow.createEl("h3", { cls: "vam-read-own", text: t("ui.level_text") });
    if (text || kids.every(kid => kid.planned)) body.el = drawText(flow, card, text, actions, () => follow());
  }
  // At the end of a list there is only the way back: it is not a page one has read.
  drawEnd(flow, list ? { ...page, next: null } : page, actions);
  const follow = (): void => followScroll(root, flow, rows, body.el);
  flow.addEventListener("scroll", follow, { passive: true });
  return { root, toPart };
}

/** The preview stands for a text that is not there, or for one shorter than itself; a researched text says all of it again. */
function showsPreview({ points, body }: LevelCard): boolean {
  return !!points && (!body || (!opensWithConclusion(body) && body.length < points.length));
}

function button(into: HTMLElement, text: string, press: (event: MouseEvent) => void, cls = ""): HTMLElement {
  const el = into.createEl("button", { cls, text, attr: { type: "button" } });
  el.addEventListener("click", event => {
    event.stopPropagation();
    press(event);
  });
  return el;
}

function drawBackToText(root: HTMLElement, title: string, actions: FlowActions): void {
  const text = t("ui.related_back_0", title);
  const back = button(root, "", () => actions.backToText(), "vam-related-back");
  back.title = text;
  back.createSpan({ text: "←", attr: { "aria-hidden": "true" } });
  back.createSpan({ cls: "vam-related-back-to", text });
}

/** The whole map is always the first step, by the same name; the name of the open card joins once its title has scrolled away. */
function drawPath(root: HTMLElement, { card, path }: FlowPage, actions: FlowActions): void {
  const bar = root.createDiv({ cls: "vam-read-path", attr: { role: "navigation", "aria-label": t("ui.level_path") } });
  button(bar, `↑ ${t("ui.level_back_whole")}`, () => actions.whole());
  // Where the menu beside the text has no room for the topic, or is not there, its name stands here.
  if (path.length === 1) bar.createSpan({ cls: "vam-read-topic", text: path[0].title, attr: { title: path[0].title } });
  for (const up of path.slice(1)) {
    bar.createSpan({ text: "›", attr: { "aria-hidden": "true" } });
    button(bar, up.title, event => actions.open(event, up.id)).title = up.title;
  }
  bar.createEl("b", { cls: "vam-read-here", text: card.title, attr: { "aria-hidden": "true" } });
}

function drawHead(flow: HTMLElement, card: LevelCard, actions: FlowActions): void {
  const head = flow.createDiv("vam-read-head");
  const title = head.createEl("h2", { cls: "vam-read-title", text: card.title, attr: { dir: "auto" } });
  if (card.kind) head.createSpan({ cls: "vam-read-kind", text: card.kind });
  drawTag(head, card);
  if (card.why) head.querySelector<HTMLElement>(".vam-level-tag")?.setAttribute("title", card.why);
  if (actions.naming(head, card.id)) title.addClass("vam-sr-only");
  actions.marks(head, card.id);
  if (!card.text) actions.more(head, card.id);
}

/** One line: the card's own text with the names of its parts, and 「相關卡片」. It stands under the conclusion and stays in reach above the text. */
function drawParts(
  into: HTMLElement,
  page: FlowPage,
  parts: readonly CardPart[] | null,
  toPart: (name?: string) => void,
  actions: FlowActions
): HTMLElement | null {
  const { kids, show, suggested, related, planned } = page;
  const list = show === "related" || show === "suggested";
  const named = parts !== null && (list || kids.length > 0 || parts.length > 0);
  if (!named && !related && !suggested.length && !planned) return null;
  const row = into.createDiv("vam-read-parts");
  if (named) {
    if (list) button(row, t("ui.level_text"), () => toPart(), "vam-read-to-text");
    else if (kids.length) button(row, `${t("ui.level_text")} ↓`, () => toPart(), "vam-read-to-text");
    else row.createSpan({ cls: "vam-read-to-text", text: t("ui.level_text") });
    const names = row.createDiv("vam-read-part-names");
    if (kids.length) names.addClass("is-below");
    drawNames(names, parts, (_event, name) => toPart(name));
  }
  const pick = (what: "related" | "suggested", text: string): void => {
    const el = button(row, text, () => actions.show(show === what ? page.beside : what), "vam-read-pick-list");
    el.setAttr("aria-pressed", String(show === what));
  };
  if (suggested.length) pick("suggested", t("ui.suggested_cards"));
  if (related) pick("related", t("ui.related_cards"));
  if (planned) {
    button(row, `${t("ui.map_chat_ghost_label")} ${planned}`, () => actions.planned(), "vam-planned-more");
  }
  return row;
}

/** Parts of a text: grey words with dots between them, so they are never taken for cards. */
export function drawNames(
  into: HTMLElement,
  parts: readonly CardPart[],
  press: (event: MouseEvent, at: string) => void,
  short: (name: string) => string = name => name
): void {
  parts.forEach(({ text, at }, i) => {
    const one = into.createSpan("vam-read-part");
    const said = short(text);
    const el = button(one, said, event => press(event, at));
    el.dataset.part = headingKey(at);
    if (said !== at) el.title = at;
    if (i < parts.length - 1) one.createSpan({ cls: "vam-read-dot", text: "·", attr: { "aria-hidden": "true" } });
  });
}
/** A dot at the end of a line joins nothing: it goes, now that the names stand in their lines. */
export function hideEndDots(root: HTMLElement): void {
  const ends = Array.from(root.querySelectorAll<HTMLElement>(".vam-read-part")).map(part => {
    const next = part.nextElementSibling as HTMLElement | null;
    return [part.querySelector(".vam-read-dot"), !!next && next.offsetTop > part.offsetTop + 4] as const;
  });
  for (const [dot, last] of ends) dot?.classList.toggle("is-last", last);
}
/** Names of cards: each with the small sign of a card. What a press does is the caller's, as for a card. */
export function drawCardNames(
  into: HTMLElement,
  cards: ReadonlyArray<{ id: string; title: string }>,
  short: (title: string) => string = title => title
): HTMLElement[] {
  return cards.map(({ id, title }) => {
    const el = into.createEl("button", { cls: "vam-card-name", attr: { type: "button", title } });
    el.dataset.levelId = id;
    el.createSpan({ text: short(title), attr: { dir: "auto" } });
    return el;
  });
}

function drawKids(flow: HTMLElement, kids: readonly LevelCard[], actions: FlowActions): void {
  const list = flow.createDiv("vam-read-list");
  for (const kid of kids) {
    // A card that is only planned has nothing to open.
    const attr: Record<string, string> = kid.planned ? {} : { role: "button", tabindex: "0" };
    const big = list.createDiv({ cls: "vam-node vam-read-card", attr });
    big.dataset.levelId = kid.id;
    paintCardMarks(big, kid);
    const left = big.createDiv("vam-read-card-said");
    const title = left.createEl("h3", { text: kid.title, attr: { dir: "auto" } });
    if (kid.kind) title.createSpan({ cls: "vam-read-kind", text: kid.kind });
    drawTag(title, kid);
    actions.marks(left, kid.id);
    if (kid.line) left.createEl("p", { text: kid.line, attr: { dir: "auto" } });
    if (kid.below.length)
      for (const name of drawCardNames(big.createDiv("vam-read-inside is-cards"), kid.below)) {
        const id = name.dataset.levelId!;
        if (isPlanned(id)) {
          name.addClass("is-planned");
          (name as HTMLButtonElement).disabled = true;
          continue;
        }
        name.addEventListener("click", event => {
          event.stopPropagation();
          actions.open(event, id);
        });
        name.addEventListener("contextmenu", event => actions.menu(event, id));
      }
    else if (kid.parts.length)
      drawNames(
        big.createDiv("vam-read-inside").createDiv("vam-read-inside-parts"),
        kid.parts,
        (event, name) => actions.open(event, kid.id, name),
        shortName
      );
    else big.addClass("is-short");
    if (kid.planned) continue;
    big.addEventListener("click", event => {
      if (!(event.target as Element).closest("a, button")) actions.press(event, kid.id);
    });
    big.addEventListener("keydown", event => {
      if (event.target !== big || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      actions.press(event, kid.id);
    });
    big.addEventListener("contextmenu", event => actions.menu(event, kid.id));
  }
}

function drawText(
  flow: HTMLElement,
  card: LevelCard,
  text: string,
  actions: FlowActions,
  drawn: () => void
): HTMLElement {
  const paper = flow.createDiv("vam-read-paper");
  paintCardTrust(paper, card.note);
  const inside = paper.createDiv("vam-read-paper-in vam-hover-markdown");
  if (text) {
    const body = inside.createDiv("vam-read-body");
    actions.markdown(text, body, card.id, () => {
      foldEnd(body);
      drawn();
    });
  } else if (!card.text) {
    const empty = inside.createDiv("vam-read-empty");
    empty.createDiv({ text: t("ui.level_nothing") });
    actions.tools(empty.createDiv("vam-node-tools vam-read-tools"), card.id);
  }
  return paper;
}

function drawEnd(flow: HTMLElement, { path, next }: FlowPage, actions: FlowActions): void {
  const end = flow.createDiv({ cls: "vam-read-onward", attr: { role: "navigation" } });
  const go = (said: string, title: string, run: () => void, cls = ""): void => {
    const el = button(end, "", run, cls);
    el.createEl("small", { text: said });
    el.createSpan({ text: title, attr: { dir: "auto" } });
  };
  if (path.length)
    go(
      t("ui.level_up"),
      `↑ ${path.length > 1 ? path[path.length - 1].title : t("ui.level_back_whole")}`,
      () => actions.up(),
      "is-up"
    );
  if (!next) return;
  const said = { below: "ui.level_read_below", next: "ui.level_next", block: "ui.level_next_block" } as const;
  go(t(said[next.kind]), `${next.title} →`, () => actions.goOn(next.id), "is-next");
}

// ---- The text as it stands on the page ----

const HEADINGS = "h1, h2, h3, h4, h5, h6";
const levelOf = (el: Element): number => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0);

/**
 * Sources and update log, one line at the end of the text: pressed, they open. The numbered sources Obsidian puts under everything
 * belong to the sources. A sentence among the sources (what was not checked) is no source: it stays in sight.
 */
export function foldEnd(body: HTMLElement): void {
  const doc = body.ownerDocument;
  const parts = { sources: [] as Element[], log: [] as Element[] };
  // By the names the note itself gives them.
  let log = "",
    sources = "";
  let open: { part: "sources" | "log"; level: number } | null = null;
  for (const el of Array.from(body.querySelectorAll(HEADINGS))) {
    const part = endPart(el.textContent ?? "");
    if (!part || !el.isConnected || parts.sources.includes(el) || parts.log.includes(el)) continue;
    open = { part, level: levelOf(el) };
    if (part === "log") log ||= (el.textContent ?? "").trim();
    else sources ||= (el.textContent ?? "").trim();
    // Its own name stands on the line that opens it; what follows is its content, down to the next heading as high as it.
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
      const level = levelOf(next);
      if ((level && level <= open.level) || next.matches(".footnotes")) break;
      parts[part].push(next);
    }
    el.remove();
  }
  const notes = Array.from(body.querySelectorAll("section.footnotes"));
  notes.forEach(section => section.querySelector(":scope > hr")?.remove());
  parts.sources.push(...notes);
  if (!open && !notes.length) return;
  const said = parts.sources.filter(
    el => el.tagName === "P" && !el.querySelector("a.external-link, img") && !el.querySelector("[id]")
  );
  const kept = parts.sources.filter(el => !said.includes(el) && !isEmpty(el));
  const end = doc.createElement("div");
  end.className = "vam-read-fold";
  for (const el of said) {
    el.classList.add("vam-read-fold-said");
    end.append(el);
  }
  const fold = (name: string, content: readonly Element[]): void => {
    if (!content.length) return;
    const details = doc.createElement("details"),
      summary = doc.createElement("summary");
    summary.textContent = name;
    details.append(summary, ...content);
    end.append(details);
  };
  const count = countSources(kept);
  fold(count ? t("ui.level_sources_0", count) : sources, kept);
  fold(
    log,
    parts.log.filter(el => !isEmpty(el))
  );
  if (end.childElementCount) body.append(end);
}
const isEmpty = (el: Element): boolean => !el.textContent?.trim() && !el.querySelector("img");
/** Each source once, also when the list and the numbered notes both have it. */
function countSources(content: readonly Element[]): number {
  const seen = new Set<string>();
  for (const el of content)
    for (const item of Array.from(el.querySelectorAll("li"))) {
      if (item.parentElement?.closest("li")) continue;
      const link = item.querySelector("a.external-link")?.getAttribute("href");
      seen.add(link ?? (item.textContent ?? "").replace(/↩\ufe0e?|\s+/g, " ").trim());
    }
  return seen.size;
}

/** The headings of the text that the names above it stand for. */
function headingsIn(body: HTMLElement | null): Map<string, HTMLElement> {
  const found = new Map<string, HTMLElement>();
  for (const el of Array.from(body?.querySelectorAll<HTMLElement>(HEADINGS) ?? [])) {
    const key = headingKey(el.textContent ?? "");
    if (!found.has(key)) found.set(key, el);
  }
  return found;
}
const topIn = (flow: HTMLElement, el: HTMLElement): number =>
  el.getBoundingClientRect().top - flow.getBoundingClientRect().top + flow.scrollTop;
/** The line with the names stands over the top of the text by then. */
const UNDER_BAR = 44;

/** Where the card's own text begins on the page. */
export function paperTop(flow: HTMLElement): number | null {
  const paper = flow.querySelector<HTMLElement>(".vam-read-paper");
  return paper && topIn(flow, paper);
}
/** The same while that text is what is being read: it has reached the upper half of the screen. */
export function textTop(root: HTMLElement): number | null {
  const flow = root.querySelector<HTMLElement>("[data-scroll=page]");
  const top = flow && flow.scrollTop > 0 ? paperTop(flow) : null;
  return top !== null && top < flow!.scrollTop + flow!.clientHeight / 2 ? top : null;
}
/** The point or the row of a table that starts with these words. */
const startsWith = (body: HTMLElement | null, key: string): HTMLElement | undefined =>
  Array.from(body?.querySelectorAll<HTMLElement>("li, p, td") ?? []).find(el =>
    headingKey(el.textContent ?? "").startsWith(key)
  );

function scrollToPart(flow: HTMLElement, body: HTMLElement | null, name?: string): void {
  const own = flow.querySelector<HTMLElement>(".vam-read-own") ?? body;
  const key = name ? headingKey(name) : "";
  const to = (key && (headingsIn(body).get(key) ?? startsWith(body, key))) || own;
  if (to) flow.scrollTop = topIn(flow, to) - UNDER_BAR;
}

/** Scrolled past the title, the card's name and the names of its parts stay above the text, and the part being read is marked. */
function followScroll(
  root: HTMLElement,
  flow: HTMLElement,
  [row, bar]: ReadonlyArray<HTMLElement | null>,
  body: HTMLElement | null
): void {
  const mark = row ?? flow.querySelector<HTMLElement>(".vam-read-head");
  root.toggleClass("is-down", !!mark && flow.scrollTop > topIn(flow, mark) + mark.offsetHeight / 2);
  const end = flow.scrollTop + flow.clientHeight >= flow.scrollHeight - 2;
  root.toggleClass("is-end", end);
  if (!bar) return;
  const buttons = Array.from(bar.querySelectorAll<HTMLElement>("[data-part]"));
  const headings = headingsIn(body);
  const reached = buttons.filter(el => {
    const heading = headings.get(el.dataset.part!);
    return !!heading && topIn(flow, heading) <= flow.scrollTop + UNDER_BAR + 24;
  });
  const now = end && body ? buttons[buttons.length - 1] : reached[reached.length - 1];
  for (const el of buttons) el.toggleClass("is-now", el === now);
  const names = bar.querySelector<HTMLElement>(".vam-read-part-names");
  if (!names) return;
  // The line always starts with a whole name: the first one from which the part being read still fits.
  const end0 = now ? now.offsetLeft + now.offsetWidth - names.offsetLeft : 0;
  const starts = buttons.map(el => el.offsetLeft - names.offsetLeft);
  names.scrollLeft = starts.find(start => end0 - start <= names.clientWidth) ?? 0;
}

/** A footnote and the arrow back from it: both stand in the same text. */
export function showFootnote(page: HTMLElement, href: string): void {
  const note = Array.from(page.querySelectorAll("[id]")).find(el => el.id === decodeURIComponent(href.slice(1)));
  const folded = note?.closest("details");
  if (folded) folded.open = true;
  note?.scrollIntoView?.({ block: "center" });
}
