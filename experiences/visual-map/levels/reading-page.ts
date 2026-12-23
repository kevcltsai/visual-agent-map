// The reading screen of 閱讀模式: the way up, the title, the cards below or the text. It knows which card is read and
// how much room it has, never which layout the map has or what the outline beside it looks like.
import { setIcon } from "obsidian";
import { t } from "../../../i18n";
import { paintCardTrust } from "../card-trust";
import { drawTag, paintCardMarks, type LevelCard } from "./level-face";
import { textMarks, withoutLead } from "./level-outline";

export interface ReadingPage {
  card: LevelCard;
  /** The cards above, the topic of the tree first. */
  path: readonly LevelCard[];
  kids: readonly LevelCard[];
  show: LevelShow;
  /** The card can be looked up in the user's other maps. */
  related: boolean;
  /** Cards on this level, the current one included, in order. */
  siblings: readonly LevelCard[];
}
/** What is shown under the title: the cards below, the text, or 「相關卡片」. */
export type LevelShow = "kids" | "text" | "related";
export interface ReadingActions {
  open(id: string): void;
  /** Opens the card on its text. */
  read(id: string): void;
  show(what: LevelShow): void;
  /** One level up, or the whole map. */
  up(): void;
  /** The whole map. */
  whole(): void;
  markdown(text: string, into: HTMLElement, id: string): void;
  relatedList(into: HTMLElement, id: string): void;
  relatedBack(into: HTMLElement): void;
  /** AI, style, and the one more button. */
  tools(into: HTMLElement, id: string): void;
  marks(into: HTMLElement, id: string): void;
  menu(event: MouseEvent, id: string): void;
  again(id: string): void;
  naming(into: HTMLElement, id: string): boolean;
}

export function drawReadingPage(parent: HTMLElement, page: ReadingPage, actions: ReadingActions): HTMLElement {
  const { card, path, kids } = page;
  const root = parent.createDiv("vam-read-page");
  actions.relatedBack(root);
  drawNav(root, path, card, actions);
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
  if (!card.text) actions.tools(head.createDiv("vam-read-tools"), card.id);
  drawTabs(root, page, actions);
  if (card.line) root.createDiv({ cls: "vam-read-line", text: card.line, attr: { dir: "auto" } });
  if (card.failed) drawFailure(root, card, actions);
  if (card.why) {
    const why = card.why.split("\n").join(t("ui.level_sentence_gap"));
    root.createDiv({ cls: "vam-read-why", text: why, attr: { title: card.why } });
  }
  if (page.show === "related") actions.relatedList(root, card.id);
  else if (kids.length && path.length && page.show === "kids") drawKids(root, kids, actions);
  else drawText(root, page, actions);
  return root;
}

function drawFailure(root: HTMLElement, { id, failed, status }: LevelCard, actions: ReadingActions): void {
  const row = root.createDiv("vam-read-failed");
  row.createSpan({ text: failed });
  if (status !== "error") return;
  const again = row.createEl("button", { text: t("ui.run_left_again"), attr: { type: "button" } });
  again.addEventListener("click", () => actions.again(id));
}

function drawNav(root: HTMLElement, path: readonly LevelCard[], card: LevelCard, actions: ReadingActions): void {
  const bar = root.createDiv({ cls: "vam-read-nav" });
  const parent = path[path.length - 1];
  if (parent) {
    const up = bar.createEl("button", {
      cls: "vam-read-up",
      text: t("ui.level_up_0", parent.title),
      attr: { type: "button", title: parent.line || parent.title }
    });
    up.addEventListener("click", () => actions.up());
  }
  const crumbs = bar.createDiv({
    cls: "vam-read-path",
    attr: { role: "navigation", "aria-label": t("ui.level_path") }
  });
  const step = (text: string, go: () => void, rootStep = false): void => {
    const button = crumbs.createEl("button", { attr: { type: "button", title: text } });
    if (rootStep) {
      const icon = button.createSpan({ cls: "vam-read-root", attr: { "aria-hidden": "true" } });
      setIcon(icon, "home");
    }
    button.createSpan({ text });
    button.addEventListener("click", go);
  };
  if (!path.length) step(t("ui.level_back_whole"), () => actions.whole());
  else
    path.forEach((up, i) => {
      if (i) crumbs.createSpan({ text: "›", attr: { "aria-hidden": "true" } });
      step(up.title, i ? () => actions.open(up.id) : () => actions.whole(), i === 0);
    });
  if (path.length) crumbs.createSpan({ text: "›", attr: { "aria-hidden": "true" } });
  crumbs.createSpan({ cls: "vam-read-here", text: card.title, attr: { "aria-current": "page", title: card.title } });
}

function drawTabs(root: HTMLElement, { kids, path, show, related }: ReadingPage, actions: ReadingActions): void {
  const below = kids.length > 0 && path.length > 0;
  if (!below && !related) return;
  const tabs = root.createDiv({ cls: "vam-read-tabs", attr: { role: "group" } });
  const tab = (what: LevelShow, text: string): void => {
    const button = tabs.createEl("button", {
      text,
      attr: { type: "button", "aria-pressed": String(show === what) }
    });
    if (show === what) button.addClass("is-on");
    button.addEventListener("click", () => actions.show(what));
  };
  if (below) tab("kids", t("ui.level_below_0", kids.length));
  if (below) tabs.createSpan({ cls: "vam-read-tab-gap", text: "·", attr: { "aria-hidden": "true" } });
  tab("text", t("ui.level_text"));
  if (related) {
    tabs.createSpan({ cls: "vam-read-tab-gap", text: "·", attr: { "aria-hidden": "true" } });
    tab("related", t("ui.related_cards"));
  }
}

function drawKids(root: HTMLElement, kids: readonly LevelCard[], actions: ReadingActions): void {
  const list = root.createDiv("vam-read-list");
  list.dataset.scroll = "kids";
  if (kids.length > 3) list.addClass("is-many");
  for (const kid of kids) {
    const big = list.createDiv({ cls: "vam-node vam-read-card", attr: { role: "button", tabindex: "0" } });
    big.dataset.levelId = kid.id;
    paintCardMarks(big, kid);
    const said = big.createDiv("vam-read-card-said");
    const title = said.createEl("h3", { text: kid.title, attr: { dir: "auto" } });
    if (kid.kind) title.createSpan({ cls: "vam-read-kind", text: kid.kind });
    drawTag(title, kid);
    actions.marks(said, kid.id);
    if (kid.line) said.createEl("p", { text: kid.line, attr: { dir: "auto" } });
    if (kid.below.length) {
      const next = said.createDiv("vam-read-next");
      for (const deeper of kid.below) {
        const button = next.createEl("button", { text: deeper.title, attr: { type: "button" } });
        button.addEventListener("click", event => {
          event.stopPropagation();
          actions.open(deeper.id);
        });
      }
    }
    const row = said.createDiv("vam-read-card-go");
    if (kid.below.length) {
      const below = row.createEl("button", {
        text: t("ui.level_below_go_0", kid.below.length),
        attr: { type: "button" }
      });
      below.addEventListener("click", event => {
        event.stopPropagation();
        actions.open(kid.id);
      });
      row.createSpan({ text: "·", attr: { "aria-hidden": "true" } });
    }
    const read = row.createEl("button", { text: t("ui.level_read_text"), attr: { type: "button" } });
    read.addEventListener("click", event => {
      event.stopPropagation();
      actions.read(kid.id);
    });
    const marks = textMarks(`${kid.points}\n${kid.body}`);
    if (marks.table) row.createSpan({ cls: "vam-read-card-mark", text: t("ui.level_has_table") });
    if (marks.image) row.createSpan({ cls: "vam-read-card-mark", text: t("ui.level_has_image") });
    big.addEventListener("click", event => {
      if (!(event.target as Element).closest("a, button")) actions.open(kid.id);
    });
    big.addEventListener("dblclick", event => {
      if ((event.target as Element).closest("a, button")) return;
      event.preventDefault();
      actions.read(kid.id);
    });
    big.addEventListener("keydown", event => {
      if (event.target !== big || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      actions.read(kid.id);
    });
  }
}

function drawText(root: HTMLElement, page: ReadingPage, actions: ReadingActions): void {
  const { card } = page;
  const paper = root.createDiv("vam-read-paper");
  paper.dataset.scroll = "text";
  paintCardTrust(paper, card.note);
  const inside = paper.createDiv("vam-read-paper-in vam-hover-markdown");
  const body = readingBody(card);
  if (body) actions.markdown(body, inside.createDiv("vam-read-body"), card.id);
  else inside.createDiv({ cls: "vam-read-empty", text: t("ui.level_nothing") });
  drawSiblings(root, page, actions);
}

/** Preview and detail, without the summary already shown above. */
export function readingBody(card: LevelCard): string {
  const points = withoutLead(card.points, card.line);
  const body = withoutLead(card.body, card.line);
  return [points, body].filter(Boolean).join("\n\n");
}

function drawSiblings(root: HTMLElement, page: ReadingPage, actions: ReadingActions): void {
  const index = page.siblings.findIndex(card => card.id === page.card.id);
  if (index < 0 || page.siblings.length < 2) return;
  const nav = root.createDiv({ cls: "vam-read-siblings" });
  const prev = page.siblings[index - 1];
  const next = page.siblings[index + 1];
  const parent = page.path[page.path.length - 1];
  const side = (card: LevelCard | undefined, label: string, end: boolean): void => {
    const button = nav.createEl("button", { cls: end ? "is-next" : "is-prev", attr: { type: "button" } });
    if (!card && !(end && parent)) {
      button.disabled = true;
      return;
    }
    button.createSpan({
      cls: "vam-read-sibling-dir",
      text: card ? label : t("ui.level_up_parent_0", parent?.title ?? "")
    });
    if (card) button.createSpan({ cls: "vam-read-sibling-title", text: card.title });
    button.addEventListener("click", () => (card ? actions.open(card.id) : actions.up()));
  };
  side(prev, t("ui.level_prev"), false);
  nav.createSpan({ cls: "vam-read-sibling-count", text: `${index + 1} / ${page.siblings.length}` });
  side(next, t("ui.level_next"), true);
}
