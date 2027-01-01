// A card as 逐層看 draws it: what it says and its marks (可信度, sheets, colour). Not the map's own card, which stays untouched behind it.
import { t } from "./level-words";
import { statusWords } from "../../../core/plain-trim";
import type { CardDepth } from "../../../core/card-depth";
import type { TrustLevel } from "../../../core/card-trust";
import { drawSheets } from "../depth-sheets";
import { showTrust } from "../trust-frame";
import type { CardPart } from "./card-words";
import { drawSmallPicture, type LevelPicture } from "./level-picture";
import { countRoom, type LevelBox, type LevelFace } from "./whole-layout";

export interface LevelCard {
  id: string;
  title: string;
  /** The conclusion in one sentence. */
  line: string;
  /** Its points, and its whole text (Markdown). */
  points: string;
  body: string;
  /** What its page shows as its own text: the body, and the points where they say more than it does. */
  own: string;
  /** That text starts with its own conclusion: the sentence of the card would say it twice. */
  opens: boolean;
  /** Why it is marked as changed, when it is. */
  why: string;
  /** Its type in words (evidence, hypothesis…): the shape that says it on the map is not drawn here. */
  kind: string;
  /** The mark above the card on the map (受影響, 已鎖定, 校對中…): its words and its class. */
  tag: { text: string; look: string; press?: (at: HTMLElement) => void } | null;
  /** What gives the card its colour on the map: affected, or a run that failed. */
  change: string;
  status: string;
  /** Why the last run failed, in plain words. */
  failed: string;
  below: ReadonlyArray<{ id: string; title: string }>;
  /** What stands on the right of it, a line each, in plain words (card-points.ts). */
  bullets: readonly string[];
  /** Those of them that no place beside a card has room for: they stand over its text. */
  over?: readonly string[];
  /** What stands before its text on the older page: the preview, never the points that stood on its right. */
  before?: string;
  /** What its own text has inside, by names that say something about it, for a card with nothing below it (card-words.ts). */
  parts: readonly CardPart[];
  /** Its 可信度, the sheets under it, and its markers. */
  trust: TrustLevel | undefined;
  depth: CardDepth;
  markers: readonly string[];
  color: string | undefined;
  /** What the user chose under 「樣式」 besides the colour. */
  look: { bold?: string; border?: string; size?: string };
  /** A text block of the map: it has no note and no buttons. */
  text: boolean;
  /** Its cover picture, when it has one and it is not turned off. */
  picture?: LevelPicture;
  /** A card a waiting chat plan would make (planned-cards.ts). */
  planned?: boolean;
}

/** A card without a note. */
export const UNRATED = { trust: undefined, depth: 0, markers: [] } as const;

/** A card without a mark. */
export const UNMARKED = { tag: null, change: "", status: "", failed: "", look: {} };
/** What the map's own card says about itself besides its words. `pressOf`: what a press on its mark does. */
export function marksOf(
  card: HTMLElement | undefined,
  status: string,
  pressOf: (tag: HTMLElement) => ((at: HTMLElement) => void) | undefined
): Pick<LevelCard, "tag" | "change" | "status" | "failed" | "look"> {
  const tag = card?.querySelector<HTMLElement>(":scope > :is(.vam-change-tag, .vam-proof-tag)");
  return {
    tag: tag ? { text: tag.textContent ?? "", look: tag.className, press: pressOf(tag) } : null,
    change: card?.dataset.treeChange ?? "",
    status,
    look: {
      bold: card?.dataset.topicStyleBold,
      border: card?.dataset.topicStyleBorder,
      size: card?.dataset.topicStyleSize
    },
    failed: card?.querySelector(":scope > .vam-card-error")?.getAttribute("title") ?? ""
  };
}

/** The marks of a card, painted as on the map's own card. */
export function paintCardMarks(el: HTMLElement, card: LevelCard): void {
  if (card.color) el.dataset.topicColor = card.color;
  if (card.look.bold) el.dataset.topicStyleBold = card.look.bold;
  if (card.look.border) el.dataset.topicStyleBorder = card.look.border;
  if (card.look.size) el.dataset.topicStyleSize = card.look.size;
  if (card.change) el.dataset.treeChange = card.change;
  if (card.status === "error") el.dataset.status = card.status;
  el.toggleClass("is-planned", !!card.planned);
  showTrust(el, card.trust);
  drawSheets(el, card.depth, cls => el.createDiv({ cls, prepend: true, attr: { "aria-hidden": "true" } }));
}

/** Its mark, beside or above the title. */
export function drawTag(parent: HTMLElement, { tag }: LevelCard): void {
  if (!tag) return;
  const cls = `${tag.look} vam-level-tag`;
  const { press } = tag;
  if (!press) return void parent.createSpan({ cls, text: tag.text });
  const button = parent.createEl("button", {
    cls,
    text: tag.text,
    attr: { type: "button", "aria-haspopup": "menu", title: tag.text }
  });
  button.addEventListener("pointerdown", event => event.stopPropagation());
  button.addEventListener("keydown", event => event.stopPropagation());
  button.addEventListener("click", event => {
    event.stopPropagation();
    press(button);
  });
}

export interface FaceLook {
  box: LevelBox;
  face: LevelFace;
  font: number;
  /** Cards below that this screen does not show: 「N 張」; 0 says nothing. */
  more: number;
  /** The topic of the tree on the whole map. */
  topic?: boolean;
  /** In the menu beside an open card: names alone. */
  plain?: boolean;
  /** Its name goes over two lines beside a narrower picture. */
  fold?: boolean;
  /** It says everything it has to say: the words set its height. */
  whole?: boolean;
  /** The window sets its width: where that is narrow, its picture stands above its words. On a map in another direction cards are narrow in any window. */
  fluid?: boolean;
  /** The number of its cards stands at the end of the conclusion, so the title has the whole width. */
  countBelow?: boolean;
  /** The most lines of its conclusion, where a tree would not fit on the screen otherwise; it is whole on the page of the card. */
  lines?: number;
}

/**
 * Zoomed far out a card shows its title alone, as large as the card has room for: how much larger, and on how many lines.
 * The topic has nothing above or below it, so its card gets as tall there as the title needs.
 */
export function farTitle(title: string, look: FaceLook): { grow: number; rows: number; height: number } {
  const { box, face, font } = look;
  // In widths of one letter's height: a Chinese character takes one, a Latin letter a bit more than half.
  const long = [...title].reduce((sum, letter) => sum + (letter.charCodeAt(0) < 0x2e80 ? 0.6 : 1), 0) || 1;
  const wide = (box.w - (face === "name" ? 22 : 38)) / font;
  const line = font * FAR_LINE;
  if (look.topic) {
    const grow = FAR_FONT / font;
    const rows = Math.min(4, Math.max(1, Math.ceil((long * grow) / wide / 0.85)));
    return { grow, rows, height: Math.max(box.h, rows * grow * line + 16) };
  }
  const tall = (box.h - 3) / line;
  // A line ends before a letter or a word that does not fit any more, so lines after the first count for a little less.
  const room = (rows: number): number => Math.min(tall / rows, (wide * (1 + (rows - 1) * 0.8)) / long);
  let rows = 1;
  for (let more = 2; more <= 5; more++) if (room(more) > room(rows)) rows = more;
  // Too long to stand there whole at a size one can read: it ends in an ellipsis.
  const least = Math.min(FAR_LEAST / font, tall);
  if (room(rows) < least) return { grow: least, rows: Math.max(1, Math.floor(tall / least)), height: box.h };
  return { grow: Math.min(FAR_FONT / font, room(rows)), rows, height: box.h };
}
/** The line height styles.css gives such a title. */
const FAR_LINE = 1.1;
/** The size, in map units, a card's title has in 「摘要全開」 when the map is zoomed far out. */
const FAR_FONT = 33;
const FAR_LEAST = 25;

/** As many lines of the conclusion as the card has room for. A narrow card has its title on several lines; far out the title is set larger: not while it is measured. */
function roomFor(
  el: HTMLElement,
  title: HTMLElement,
  { box, font }: FaceLook,
  [around, row]: readonly [number, number]
): number {
  el.addClass("is-measuring");
  const named = Math.max(font * 1.35, title.offsetHeight || 0);
  el.removeClass("is-measuring");
  return Math.max(1, Math.floor((box.h - around - named + 1) / row));
}
/** 「小」 and 「大」 under 「樣式」. */
const SIZES: Record<string, number> = { small: 0.88, large: 1.15 };
/** From this width on a topic has room for its picture beside its words, and any other card too: ten letters on a line. Not more, as on the page of a card: a map of taller cards would be drawn smaller to fit the screen. */
const PICTURE_BESIDE = { topic: 560, card: 270 };
/** A card at its place on the whole map or in the menu. */
export function drawFace(parent: HTMLElement, card: LevelCard, given: FaceLook): HTMLElement {
  const size = SIZES[card.look.size ?? ""] ?? 1;
  const look = { ...given, font: given.font * size };
  const el = parent.createDiv({
    cls: `vam-node vam-level-card is-${look.face}${look.topic ? " is-root" : ""}${look.more ? " has-more" : ""}${look.whole ? " is-whole" : ""}${look.more && look.countBelow ? " is-count-below" : ""}`,
    attr: {
      ...(card.planned ? {} : { role: "button", tabindex: "-1" }),
      // Where its conclusion is cut short, pointing at the card shows all of it.
      title: look.lines && card.line ? `${card.title}\n${card.line}` : card.title
    }
  });
  el.dataset.levelId = card.id;
  const { box } = look;
  Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
  paintCardMarks(el, card);
  if (card.picture && !look.plain) {
    el.addClass("has-picture");
    if (look.topic ? box.w < PICTURE_BESIDE.topic : look.fluid && box.w < PICTURE_BESIDE.card)
      el.addClass("is-picture-above");
    drawSmallPicture(el, card.picture, look.fold);
  }
  const said = el.createDiv("vam-level-said");
  const title = said.createDiv({ cls: "vam-level-title", text: card.title, attr: { dir: "auto" } });
  title.style.fontSize = `${look.font}px`;
  const far = farTitle(card.title, look);
  title.style.setProperty("--vam-level-grow", far.grow.toFixed(2));
  title.style.setProperty("--vam-level-rows", String(far.rows));
  if (far.height > box.h) {
    el.style.setProperty("--vam-level-far-height", `${far.height}px`);
    el.style.setProperty("--vam-level-far-more", `${far.height - box.h}px`);
  }
  if (look.face !== "name" && card.line) {
    const line = said.createDiv({ cls: "vam-level-line", text: card.line, attr: { dir: "auto" } });
    const [around, row] = look.topic
      ? [36, look.face === "slim" ? 23.2 : 25.6]
      : [look.face === "slim" ? 34 : 12, 19.6];
    if (look.whole) line.style.setProperty("--vam-level-lines", look.lines ? String(look.lines) : "none");
    if (size !== 1) line.style.fontSize = `${(look.topic && look.face !== "slim" ? 16 : 14.5) * size}px`;
    if (!look.whole)
      line.style.setProperty("--vam-level-lines", String(roomFor(el, title, look, [around, row * size])));
  }
  drawTag(look.whole ? title : el, card);
  if (look.more) {
    const text = t("ui.level_cards_0", look.more);
    el.createDiv({ cls: "vam-level-more", text });
    el.style.setProperty("--vam-level-count-room", `${countRoom(text)}px`);
  }
  return el;
}
/** The words beside a chip that the AI has not answered for long. */
export const slowBeside = (chip: HTMLElement): Element | null =>
  chip.parentElement?.querySelector(":scope > .vam-research-slow") ?? null;
/** What runs on a card, said as the map's own card says it. */
export function statusOf(from: HTMLElement, chip: HTMLElement): HTMLElement {
  // The step, the stage and the time stand apart on the map's card by room alone, which their words don't carry.
  // The time brings its own separator along.
  // That the AI has not answered for long stands beside the chip there; it is part of what the card says.
  const slow = slowBeside(from);
  chip.className = `${from.className} vam-level-status${slow ? " is-slow" : ""}`;
  const parts = [...Array.from(from.children), ...(slow ? [slow] : [])].flatMap(part => {
    const text = statusWords(part.textContent ?? "");
    return text ? [{ cls: part.className.replace("vam-status ", ""), text }] : [];
  });
  const said = parts.length > 1 ? parts.map(part => part.text).join(" · ") : (from.textContent ?? "");
  if (chip.textContent !== said) {
    chip.textContent = parts.length > 1 ? "" : said;
    // Each part in its own place, as there: where it is narrow the stage gives way, never the step or the time.
    if (parts.length > 1)
      parts.forEach((part, i) => chip.createSpan({ cls: part.cls, text: i ? ` · ${part.text}` : part.text }));
  }
  chip.title = said;
  return chip;
}

/** What the head shows of the buttons of a run on the card behind: its class here, and the button there. (Not a list of pairs: two opening square brackets read as a note link in the exported page.) */
const RUN_BUTTONS = { "vam-read-stop": ".vam-node-stop", "vam-read-resend": ".vam-node-resend" };

/** The buttons of the card behind that stop its run or send a slow one again, shown in this head as well; gone when there is none. */
export function mirrorRun(head: HTMLElement, behind: (selector: string) => HTMLElement | null | undefined): void {
  for (const [cls, selector] of Object.entries(RUN_BUTTONS)) {
    const label = behind(selector)?.textContent;
    const here = head.querySelector<HTMLElement>(`:scope > .${cls}`);
    if (!label) {
      here?.remove();
      continue;
    }
    const button = here ?? head.createEl("button", { cls, attr: { type: "button" } });
    if (!here) button.addEventListener("click", () => behind(selector)?.click());
    if (button.textContent !== label) button.textContent = label;
    // Why it is offered stands beside the button on the map's card.
    const why = cls === "vam-read-resend" ? (behind(".vam-research-slow")?.textContent ?? "") : "";
    if (button.title !== why) button.title = why;
  }
}
