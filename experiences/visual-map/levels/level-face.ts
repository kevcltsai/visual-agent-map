// A card as 逐層看 draws it: what it says and its marks (可信度, sheets, colour). Not the map's own card, which stays untouched behind it.
import { t } from "../../../i18n";
import type { Note } from "../../../repository";
import { paintCardDepth } from "../card-depth";
import { paintCardTrust } from "../card-trust";
import type { LevelBox, LevelFace } from "./whole-layout";

export interface LevelCard {
  id: string;
  title: string;
  /** The conclusion in one sentence. */
  line: string;
  /** Its points, and its whole text (Markdown). */
  points: string;
  body: string;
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
  note: Note | undefined;
  color: string | undefined;
  /** A text block of the map: it has no note and no buttons. */
  text: boolean;
}

/** The marks of a card, painted as on the map's own card. */
export function paintCardMarks(el: HTMLElement, card: LevelCard): void {
  if (card.color) el.dataset.topicColor = card.color;
  if (card.change) el.dataset.treeChange = card.change;
  if (card.status === "error") el.dataset.status = card.status;
  paintCardTrust(el, card.note);
  paintCardDepth(el, card.note);
}

/** Its mark, beside or above the title. */
export function drawTag(parent: HTMLElement, { tag }: LevelCard): void {
  if (!tag) return;
  const cls = `${tag.look} vam-level-tag`;
  const { press } = tag;
  if (!press) return void parent.createSpan({ cls, text: tag.text });
  const button = parent.createEl("button", { cls, text: tag.text, attr: { type: "button", "aria-haspopup": "menu" } });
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
}

/** A card at its place on the whole map or in the menu. */
export function drawFace(parent: HTMLElement, card: LevelCard, look: FaceLook): HTMLElement {
  const el = parent.createDiv({
    cls: `vam-node vam-level-card is-${look.face}`,
    attr: { role: "button", tabindex: "-1", title: card.title }
  });
  el.dataset.levelId = card.id;
  const { box } = look;
  Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
  paintCardMarks(el, card);
  const said = el.createDiv("vam-level-said");
  const title = said.createDiv({ cls: "vam-level-title", text: card.title, attr: { dir: "auto" } });
  title.style.fontSize = `${look.font}px`;
  if (look.face !== "name" && card.line) {
    const line = said.createDiv({ cls: "vam-level-line", text: card.line, attr: { dir: "auto" } });
    // As many lines as the card has room for.
    const lines = Math.max(1, Math.floor((box.h - (look.face === "slim" ? 34 : 12) - look.font * 1.35) / 19.6));
    line.style.setProperty("--vam-level-lines", String(lines));
  }
  drawTag(el, card);
  if (look.more) el.createDiv({ cls: "vam-level-more", text: t("ui.level_cards_0", look.more) });
  return el;
}
