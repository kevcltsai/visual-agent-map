// The reading screen of 逐層看: a group (its name and conclusion, the cards below with theirs, unfolded where they stand), or the text of
// one card with nothing beside it (reading-way.ts). `reading-page.ts` draws the earlier one with tabs, which the user can go back to.
import { endPart, headingKey, t } from "./level-words";
import { showTrust } from "../trust-frame";
import { topIn, UNDER_BAR } from "./reading-place";
import { drawTag, paintCardMarks, type LevelCard } from "./level-face";
import { drawFailure, type ReadingActions, type ReadingPage } from "./reading-page";
import type { CardPart } from "./card-words";
import { drawPagePicture, drawSmallPicture } from "./level-picture";
import { isPlanned } from "./planned-cards";
import { drawPoints, MOST_ON_CARD } from "./point-list";
import { shortName } from "./whole-layout";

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
  next: readonly NextCard[];
  /** The card of this map a link in its text led here from. */
  cameFrom: string | null;
  /** The text alone: where it leads back to, by name; null when there is nothing but the whole map. */
  back: string | null;
  /** The cards that show the cards below them, and those that say nothing is written on them yet. */
  unfolded: ReadonlySet<string>;
  asked: ReadonlySet<string>;
  below(id: string): readonly LevelCard[];
}
export interface FlowActions extends Omit<ReadingActions, "open" | "markdown" | "press"> {
  /** The page of a card above. */
  open(event: MouseEvent, id: string): void;
  /** A press on a card of the group: unfolds the cards below it or opens its text. `on`: the name inside it that was pressed. */
  press(event: MouseEvent | KeyboardEvent, id: string, on?: string): void;
  /** The text of a card, at a part of it. */
  read(event: MouseEvent, id: string, part?: string): void;
  /** From a text to where it was opened, and from a group to the text whose link was followed. */
  back(): void;
  /** From the end of a page: the card opens at its top. */
  goOn(next: NextCard): void;
  up(): void;
  /** From a list back to the card's own page: at a part of its text, or where the text starts. */
  toText(part?: string): void;
  /** What stands in the line over the page of a picture: the switch back to its ring, and its tones. */
  drawSwitch?(into: HTMLElement): void;
  drawTones?(into: HTMLElement): void;
  /** Something of the page whose height is not known yet. */
  waitFor?(settled: Promise<void>): void;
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
  const list = page.show === "related" || page.show === "suggested";
  const alone = (list ? page.beside : page.show) === "text";
  if (!page.cameFrom) actions.relatedBack(root);
  else if (!alone) drawBackTo(root, page.cameFrom, () => actions.back());
  drawPath(root, page, alone, actions);
  const hold = root.createDiv("vam-read-hold");
  const bar = hold.createDiv("vam-read-strip");
  const flow = hold.createDiv("vam-read-flow");
  flow.dataset.scroll = list ? page.show : "page";
  const into = alone ? flow.createDiv("vam-read-alone") : flow;
  const text = card.own;
  const head = drawHead(into, card, actions);
  if (!alone && text) button(head, t("ui.level_read_text"), event => actions.read(event, card.id), "vam-read-own-text");
  // A text that opens with its own conclusion says it there: the same sentence is not read twice in a row.
  if (card.line && (!alone || !text || !card.opens))
    into.createDiv({ cls: "vam-read-line", text: card.line, attr: { dir: "auto" } });
  if (card.failed) drawFailure(into, card, actions);
  // Where the text right below shows the same picture, it is not shown twice.
  if (card.picture && !list && (!alone || !card.picture.inText))
    actions.waitFor?.(drawPagePicture(into, card.picture, !alone));
  const body: { el: HTMLElement | null } = { el: null };
  // From a list a press on the line of the text leads to the text, at that part.
  const toPart = (name?: string): void => (list || !alone ? actions.toText(name) : scrollToPart(flow, body.el, name));
  const rows: Array<HTMLElement | null> = [null, null];
  if (list)
    [flow, bar].forEach(
      (el, i) => (rows[i] = drawParts(el === flow ? into : el, page, text ? page.parts : null, toPart, actions))
    );
  else if (alone) rows[1] = page.parts.length ? drawTextParts(bar, page.parts, toPart) : null;
  else rows[0] = drawParts(into, page, null, toPart, actions);
  if (page.show === "related") actions.relatedList(into, card.id);
  else if (page.show === "suggested") actions.suggestedList(into, page.suggested);
  else if (alone) body.el = drawText(into, card, text, actions, () => follow());
  else if (kids.length) drawKids(into, kids, page, actions);
  if (alone) drawTextEnd(into, page, list, actions);
  // At the end of a list there is only the way back: it is not a page one has read.
  else drawEnd(into, list ? { ...page, next: [] } : page, actions);
  const follow = (): void => followScroll(root, flow, rows, body.el);
  flow.addEventListener("scroll", follow, { passive: true });
  return { root, toPart };
}

function button(into: HTMLElement, text: string, press: (event: MouseEvent) => void, cls = ""): HTMLElement {
  const el = into.createEl("button", { cls, text, attr: { type: "button" } });
  el.addEventListener("click", event => {
    event.stopPropagation();
    press(event);
  });
  return el;
}

function drawBackTo(root: HTMLElement, title: string, press: () => void): void {
  const text = t("ui.related_back_0", title);
  const back = button(root, "", press, "vam-related-back");
  back.title = text;
  back.createSpan({ text: "←", attr: { "aria-hidden": "true" } });
  back.createSpan({ cls: "vam-related-back-to", text });
}

/**
 * The whole map is always there, by the same name; the name of the open card joins once its title has scrolled away. Over a text the way
 * back to where it was opened stands first, in place of the cards above.
 */
function drawPath(root: HTMLElement, page: FlowPage, alone: boolean, actions: FlowActions): void {
  const { card, path, back } = page;
  const bar = root.createDiv({ cls: "vam-read-path", attr: { role: "navigation", "aria-label": t("ui.level_path") } });
  if (alone && back !== null) drawBackTo(bar, back, () => actions.back());
  if (!actions.drawSwitch) button(bar, `↑ ${t("ui.level_back_whole")}`, () => actions.whole(), "vam-read-whole");
  else if (!alone) actions.drawSwitch(bar);
  const above = path.length ? path[path.length - 1].line : "";
  const here = (): void => {
    bar.createEl("b", { cls: "vam-read-here", text: card.title, attr: { "aria-hidden": "true" } });
    if (above) bar.createSpan({ cls: "vam-read-above", text: above, attr: { dir: "auto", title: above } });
  };
  if (alone) {
    here();
    return void actions.drawTones?.(bar);
  }
  // Where the menu beside the text has no room for the topic, or is not there, its name stands here.
  if (path.length === 1) bar.createSpan({ cls: "vam-read-topic", text: path[0].title, attr: { title: path[0].title } });
  for (const up of path.slice(1)) {
    bar.createSpan({ text: "›", attr: { "aria-hidden": "true" } });
    button(bar, up.title, event => actions.open(event, up.id)).title = up.title;
  }
  here();
  // Over a text they would lead away from it: there they stand at its end.
  drawLists(bar, page, actions);
  actions.drawTones?.(bar);
}

function drawHead(flow: HTMLElement, card: LevelCard, actions: FlowActions): HTMLElement {
  const head = flow.createDiv("vam-read-head");
  const title = head.createEl("h2", { cls: "vam-read-title", text: card.title, attr: { dir: "auto" } });
  if (card.kind) head.createSpan({ cls: "vam-read-kind", text: card.kind });
  drawTag(head, card);
  if (card.why) head.querySelector<HTMLElement>(".vam-level-tag")?.setAttribute("title", card.why);
  if (actions.naming(head, card.id)) title.addClass("vam-sr-only");
  actions.marks(head, card.id);
  if (!card.text) actions.more(head, card.id);
  return head;
}

/** The names of the parts of a text, over it once its title has scrolled away. */
function drawTextParts(into: HTMLElement, parts: readonly CardPart[], toPart: (name?: string) => void): HTMLElement {
  const row = into.createDiv("vam-read-parts");
  row.createSpan({ cls: "vam-read-to-text", text: t("ui.level_text") });
  drawNames(row.createDiv("vam-read-part-names"), parts, (_event, name) => toPart(name));
  return row;
}
/** One line under the conclusion: what a plan would add; beside a list the way to the card's own text and its parts. */
function drawParts(
  into: HTMLElement,
  page: FlowPage,
  parts: readonly CardPart[] | null,
  toPart: (name?: string) => void,
  actions: FlowActions
): HTMLElement | null {
  const { planned } = page;
  const alone = page.beside === "text";
  if (!parts && !planned && !alone) return null;
  const row = into.createDiv("vam-read-parts");
  if (parts) {
    button(row, t("ui.level_text"), () => toPart(), "vam-read-to-text");
    drawNames(row.createDiv("vam-read-part-names"), parts, (_event, name) => toPart(name));
  }
  if (alone) drawLists(row, page, actions);
  if (planned) {
    button(row, `${t("ui.map_chat_ghost_label")} ${planned}`, () => actions.planned(), "vam-planned-more");
  }
  return row;
}
/** The lists of a card, each there and back with one button. */
function drawLists(row: HTMLElement, { show, beside, suggested, related }: FlowPage, actions: FlowActions): void {
  const pick = (what: "related" | "suggested", text: string): void => {
    const el = button(row, text, () => actions.show(show === what ? beside : what), "vam-read-pick-list");
    el.setAttr("aria-pressed", String(show === what));
  };
  if (suggested.length) pick("suggested", t("ui.suggested_cards"));
  if (related) pick("related", t("ui.related_cards"));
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

/** The cards of a group. One with cards below has ▸ and unfolds them where it stands; any other opens its text. */
function drawKids(into: HTMLElement, kids: readonly LevelCard[], page: FlowPage, actions: FlowActions): void {
  const list = into.createDiv("vam-read-list");
  for (const kid of kids) {
    // A card that is only planned has nothing to open.
    const attr: Record<string, string> = kid.planned ? {} : { role: "button", tabindex: "0" };
    const big = list.createDiv({ cls: "vam-node vam-read-card", attr });
    big.dataset.levelId = kid.id;
    paintCardMarks(big, kid);
    if (kid.picture) {
      big.addClass("has-picture");
      drawSmallPicture(big, kid.picture);
    }
    const folds = !kid.planned && kid.below.length > 0;
    const open = folds && page.unfolded.has(kid.id);
    const left = big.createDiv("vam-read-card-said");
    const title = left.createEl("h3", { attr: { dir: "auto" } });
    if (folds) {
      title.createSpan({ cls: "vam-read-fold-mark", attr: { "aria-hidden": "true" } });
      big.setAttr("aria-expanded", String(open));
      big.toggleClass("is-unfolded", open);
    }
    title.createSpan({ text: kid.title });
    if (kid.kind) title.createSpan({ cls: "vam-read-kind", text: kid.kind });
    drawTag(title, kid);
    if (actions.naming(left, kid.id)) title.addClass("vam-sr-only");
    actions.marks(left, kid.id);
    if (kid.line) left.createEl("p", { text: kid.line, attr: { dir: "auto" } });
    if (open || page.asked.has(kid.id)) drawOwn(left, kid, folds, actions);
    if (!open && kid.below.length) drawBelow(left, kid, actions);
    if (kid.bullets.length) drawPoints(big.createDiv("vam-read-inside"), kid.bullets, MOST_ON_CARD);
    else if (kid.below.length) big.addClass("is-short");
    else if (kid.parts.length)
      drawNames(
        big.createDiv("vam-read-inside").createDiv("vam-read-inside-parts"),
        kid.parts,
        (event, name) => actions.read(event, kid.id, name),
        shortName
      );
    else big.addClass("is-short");
    if (kid.planned) continue;
    big.addEventListener("click", event => {
      if (!(event.target as Element).closest("a, button, input")) actions.press(event, kid.id);
    });
    big.addEventListener("keydown", event => {
      if (event.target !== big || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      event.stopPropagation();
      actions.press(event, kid.id);
    });
    big.addEventListener("contextmenu", event => actions.menu(event, kid.id));
    if (open) drawKids(list.createDiv("vam-read-under"), page.below(kid.id), page, actions);
  }
}
/** The names of the cards below. They unfold with their card; with Ctrl or while picking, the one pressed is ticked. */
function drawBelow(left: HTMLElement, kid: LevelCard, actions: FlowActions): void {
  for (const name of drawCardNames(left.createDiv("vam-read-below"), kid.below)) {
    const id = name.dataset.levelId!;
    if (kid.planned || isPlanned(id)) {
      name.toggleClass("is-planned", isPlanned(id));
      (name as HTMLButtonElement).disabled = true;
      continue;
    }
    // The card around it does the same with the keyboard.
    name.tabIndex = -1;
    name.addEventListener("click", event => {
      event.stopPropagation();
      actions.press(event, kid.id, id);
    });
    name.addEventListener("contextmenu", event => actions.menu(event, id));
  }
}
/** What stands on a card of a group about its own text: the way to it, or that there is none and what makes one. */
function drawOwn(left: HTMLElement, kid: LevelCard, folds: boolean, actions: FlowActions): void {
  if (kid.failed) drawFailure(left, kid, actions);
  if (kid.own) {
    if (folds) button(left, t("ui.level_read_text"), event => actions.read(event, kid.id), "vam-read-own-text");
    return;
  }
  if (kid.text) return;
  const none = left.createDiv({ cls: "vam-read-none", text: t(folds ? "ui.level_no_text" : "ui.level_nothing") });
  if (folds) return;
  none.setAttr("role", "status");
  actions.tools(left.createDiv("vam-node-tools vam-read-tools"), kid.id);
}

function drawText(
  flow: HTMLElement,
  card: LevelCard,
  text: string,
  actions: FlowActions,
  drawn: () => void
): HTMLElement {
  const paper = flow.createDiv("vam-read-paper");
  showTrust(paper, card.trust);
  const inside = paper.createDiv("vam-read-paper-in vam-hover-markdown");
  if (text) {
    if (card.over) drawPoints(inside.createDiv("vam-read-points"), card.bullets);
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

/** Under a text: the way back, and only now what lies beside it. */
function drawTextEnd(flow: HTMLElement, page: FlowPage, list: boolean, actions: FlowActions): void {
  const { back, next } = page;
  if (back !== null || (!list && (page.related || page.suggested.length))) {
    const row = flow.createDiv("vam-read-parts vam-read-text-end");
    if (back !== null) drawBackTo(row, back, () => actions.back());
    if (!list) drawLists(row, page, actions);
  }
  if (!list && next.length) drawEnd(flow, page, actions);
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
  const said = { below: "ui.level_read_below", next: "ui.level_next", block: "ui.level_next_block" } as const;
  for (const each of next) go(t(said[each.kind]), `${each.title} →`, () => actions.goOn(each), "is-next");
}

// ---- The text as it stands on the page ----

const HEADINGS = "h1, h2, h3, h4, h5, h6";
const levelOf = (el: Element): number => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0);

/**
 * Sources and update log, one line at the end of the text: pressed, they open. The numbered sources Obsidian puts under everything
 * belong to the sources. A sentence among the sources (what was not checked) is no source: it stays in sight.
 */
export function foldEnd(body: HTMLElement): void {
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
  if (!said.length && !kept.length && parts.log.every(isEmpty)) return;
  const end = body.createDiv("vam-read-fold");
  for (const el of said) {
    el.classList.add("vam-read-fold-said");
    end.append(el);
  }
  const fold = (name: string, content: readonly Element[]): void => {
    if (!content.length) return;
    const details = end.createEl("details");
    details.createEl("summary", { text: name });
    details.append(...content);
  };
  const count = countSources(kept);
  fold(count ? t("ui.level_sources_0", count) : sources, kept);
  fold(
    log,
    parts.log.filter(el => !isEmpty(el))
  );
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
/** The point or the row of a table that starts with these words, else the paragraph that has them. */
function startsWith(body: HTMLElement | null, key: string): HTMLElement | undefined {
  const all = Array.from(body?.querySelectorAll<HTMLElement>("li, p, td") ?? []);
  const says = (el: HTMLElement): string => headingKey(el.textContent ?? "");
  return all.find(el => says(el).startsWith(key)) ?? all.find(el => says(el).includes(key));
}

function scrollToPart(flow: HTMLElement, body: HTMLElement | null, name?: string): void {
  const key = name ? headingKey(name) : "";
  const headings = headingsIn(body);
  // A point of a text with several parts says the name of its part first.
  const part = [...headings].find(([heading]) => heading.length > 1 && key.startsWith(heading))?.[1];
  const to = key ? (headings.get(key) ?? startsWith(body, key) ?? part) : undefined;
  // No such part, or none asked for: the text starts at the top of the page.
  if (!to) return;
  flow.scrollTop = topIn(flow, to) - UNDER_BAR;
  pointOut(to);
}
/** Lights up once: on a page too short to scroll nothing else would answer the press. */
function pointOut(el: HTMLElement): void {
  el.removeClass("is-part-found");
  void el.offsetWidth; // read once, so a second press starts it again
  el.addClass("is-part-found");
  window.setTimeout(() => el.removeClass("is-part-found"), 1200);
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
