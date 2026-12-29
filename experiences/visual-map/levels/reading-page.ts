// The reading screen of 逐層看 as it was until 2026-12-24 (「閱讀的樣子」 in the settings goes back to it): the path, the title, one conclusion, and the cards below or the text. It knows which card is read and
// how much room it has, never which layout the map has or what the menu beside it looks like.
import { t } from "./level-words";
import { showTrust } from "../trust-frame";
import { countBelow, isPlanned } from "./planned-cards";
import { drawPoints, MOST_POINTS } from "./point-list";
import { drawTag, paintCardMarks, type LevelCard } from "./level-face";

export interface ReadingPage {
  card: LevelCard;
  /** The cards above, the topic of the tree first. */
  path: readonly LevelCard[];
  kids: readonly LevelCard[];
  show: LevelShow;
  /** What showed before a list was opened. */
  beside: LevelShow;
  /** The AI's suggested cards that are still open, by title. */
  suggested: readonly string[];
  /** The card can be looked up in the user's other maps. */
  related: boolean;
  /** How many cards a waiting chat plan would make under this one. */
  planned: number;
}
/** What is shown under the title: the cards below, the text, 「建議卡片」 or 「相關卡片」. */
export type LevelShow = "kids" | "text" | "suggested" | "related";
export interface ReadingActions {
  /** The suggested cards of the open card, to add or dismiss. */
  suggestedList(into: HTMLElement, titles: readonly string[]): void;
  open(id: string): void;
  /** A press on a card below: opens it, or ticks it while cards are being picked. */
  press(event: MouseEvent | KeyboardEvent, id: string): void;
  show(what: LevelShow): void;
  /** Shows the cards below, at the first one the plan would make. */
  planned(): void;
  /** The whole map. */
  whole(): void;
  markdown(text: string, into: HTMLElement, id: string): void;
  /** The cards of other maps about the same topic. */
  relatedList(into: HTMLElement, id: string): void;
  /** The way back to the card of another map the user came from, when there is one. */
  relatedBack(into: HTMLElement): void;
  /** The buttons that give a card without a text its first one (AI, note). */
  tools(into: HTMLElement, id: string): void;
  /** The markers of the card. */
  marks(into: HTMLElement, id: string): void;
  menu(event: MouseEvent, id: string): void;
  /** The way to the card's list on a screen too narrow for the menu beside the text. */
  more(into: HTMLElement, id: string): void;
  /** Opens the window that researches a card again. */
  again(id: string): void;
  /** Opens the report window with this card's failure. Undefined: there is nowhere to send it to. */
  report(id: string): (() => void) | undefined;
  /** The field that names the card, when it is being named; false when it is not. */
  naming(into: HTMLElement, id: string): boolean;
}

/** A pinch on the trackpad arrives as a wheel with Ctrl. Nothing zooms while a card is read, so it must not scroll the text or the tree away. */
export const keepsPlaceOnPinch = (page: HTMLElement): void =>
  page.addEventListener("wheel", event => event.ctrlKey && event.preventDefault(), { passive: false });

/** The second half of a double-click that opened this page lands on its text: it would select a word there. */
export const ignoresSecondPress = (page: HTMLElement, justOpened: () => boolean): void =>
  page.addEventListener("mousedown", event => event.detail > 1 && justOpened() && event.preventDefault());

export function drawReadingPage(parent: HTMLElement, page: ReadingPage, actions: ReadingActions): HTMLElement {
  const { card, path, kids } = page;
  const root = parent.createDiv("vam-read-page");
  actions.relatedBack(root);
  drawPath(root, path, actions);
  const head = root.createDiv("vam-read-head");
  const title = head.createEl("h2", {
    cls: "vam-read-title",
    text: card.title,
    attr: { dir: "auto", title: card.title }
  });
  if (card.kind) head.createSpan({ cls: "vam-read-kind", text: card.kind });
  drawTag(head, card);
  if (actions.naming(head, card.id)) title.addClass("vam-sr-only");
  actions.marks(head, card.id);
  // Nothing to edit with stands here: the card's list opens from the card itself (level-view.ts, drawMore()).
  if (!card.text) actions.more(head, card.id);
  drawTabs(root, page, actions);
  root.createDiv({ cls: "vam-read-line", text: card.line, attr: { dir: "auto" } });
  if (card.failed) drawFailure(root, card, actions);
  if (card.why) {
    const why = card.why.split("\n").join(t("ui.level_sentence_gap"));
    root.createDiv({ cls: "vam-read-why", text: why, attr: { title: card.why } });
  }
  if (page.show === "related") actions.relatedList(root, card.id);
  else if (page.show === "suggested") actions.suggestedList(root, page.suggested);
  else if (kids.length && page.show === "kids") drawKids(root, kids, actions);
  else drawText(root, card, actions);
  return root;
}

/** Why the last run failed, and the way to run it again. */
export function drawFailure(
  root: HTMLElement,
  { id, failed, status }: LevelCard,
  actions: Pick<ReadingActions, "again" | "report">
): void {
  const row = root.createDiv("vam-read-failed");
  row.createSpan({ text: failed });
  const button = (text: string, press: () => void): void =>
    row.createEl("button", { text, attr: { type: "button" } }).addEventListener("click", press);
  if (status === "error") button(t("ui.run_left_again"), () => actions.again(id));
  const report = actions.report(id);
  if (report) button(t("ui.feedback_report_this"), report);
}

function drawPath(root: HTMLElement, path: readonly LevelCard[], actions: ReadingActions): void {
  const bar = root.createDiv({ cls: "vam-read-path", attr: { role: "navigation", "aria-label": t("ui.level_path") } });
  const step = (text: string, go: () => void): void => {
    const button = bar.createEl("button", { text, attr: { type: "button", title: text } });
    button.addEventListener("click", go);
  };
  if (!path.length) return step(t("ui.level_back_whole"), () => actions.whole());
  path.forEach((up, i) => {
    if (i) bar.createSpan({ text: "›", attr: { "aria-hidden": "true" } });
    step(up.title, i ? () => actions.open(up.id) : () => actions.whole());
  });
  const above = path[path.length - 1].line;
  if (above) bar.createSpan({ cls: "vam-read-above", text: above });
}

function drawTabs(root: HTMLElement, page: ReadingPage, actions: ReadingActions): void {
  const { show, suggested, related, planned } = page;
  const below = page.kids.filter(kid => !kid.planned).length;
  if (!below && !related && !suggested.length && !planned) return;
  const row = root.createDiv("vam-read-row");
  const tabs = row.createDiv({ cls: "vam-level-pick vam-read-pick", attr: { role: "group" } });
  const tab = (what: LevelShow, text: string): void => {
    const button = tabs.createEl("button", { text, attr: { type: "button", "aria-pressed": String(show === what) } });
    button.addEventListener("click", () => actions.show(what));
  };
  if (below) tab("kids", t("ui.level_below_0", below));
  tab("text", t("ui.level_text"));
  if (suggested.length) tab("suggested", t("ui.suggested_cards"));
  if (related) tab("related", t("ui.related_cards"));
  if (planned) {
    // With no card below yet this is the only way to them, so it says when they are shown.
    const button = row.createEl("button", {
      cls: "vam-planned-more",
      text: `${t("ui.map_chat_ghost_label")} ${planned}`,
      attr: { type: "button", ...(below ? {} : { "aria-pressed": String(show === "kids") }) }
    });
    button.addEventListener("click", () => actions.planned());
  }
}

function drawKids(root: HTMLElement, kids: readonly LevelCard[], actions: ReadingActions): void {
  const list = root.createDiv("vam-read-list");
  list.dataset.scroll = "kids";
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
    const below = countBelow(kid);
    if (below) title.createEl("small", { text: t("ui.level_below_0", below) });
    actions.marks(left, kid.id);
    if (kid.line) left.createEl("p", { text: kid.line, attr: { dir: "auto" } });
    if (kid.below.length) {
      const next = left.createDiv("vam-read-next");
      for (const deeper of kid.below) {
        const button = next.createEl("button", { text: deeper.title, attr: { type: "button" } });
        if (isPlanned(deeper.id)) button.addClass("is-planned");
        button.disabled = isPlanned(deeper.id);
        button.addEventListener("click", event => {
          event.stopPropagation();
          actions.open(deeper.id);
        });
      }
    }
    // A picture, a table and a list say it as they are; a whole paragraph is read as points.
    if (/^\s*(?:[-*+|]|\d+[.)]\s|!\[)/m.test(kid.points))
      actions.markdown(kid.points, big.createDiv("vam-read-card-points vam-hover-markdown"), kid.id);
    else if (kid.bullets.length) drawPoints(big.createDiv("vam-read-card-points is-list"), kid.bullets, MOST_POINTS);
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

function drawText(root: HTMLElement, card: LevelCard, actions: ReadingActions): void {
  const paper = root.createDiv("vam-read-paper");
  paper.dataset.scroll = "text";
  showTrust(paper, card.trust);
  const inside = paper.createDiv("vam-read-paper-in vam-hover-markdown");
  inside.dataset.vamCheckText = card.id;
  if (card.over?.length) drawPoints(inside.createDiv("vam-read-points"), card.over);
  if (card.before) actions.markdown(card.before, inside.createDiv("vam-read-points"), card.id);
  if (card.body) actions.markdown(card.body, inside.createDiv("vam-read-body"), card.id);
  if (card.before || card.body || card.text) return;
  const empty = inside.createDiv("vam-read-empty");
  empty.createDiv({ text: t("ui.level_nothing") });
  actions.tools(empty.createDiv("vam-node-tools vam-read-tools"), card.id);
}
