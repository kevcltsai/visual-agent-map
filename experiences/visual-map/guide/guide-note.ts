import { t } from "../../../i18n";
import type { GuideItem } from "./guide-list";

/** What the explanation offers besides its text. */
export interface NoteOffers {
  /** Sentences for the AI chat; a press puts one in the message field. */
  tries?: readonly { text: string; use: () => void }[];
  /** 「開始」: does what the button does. */
  start?: () => void;
  /** The next of the first tasks. */
  next?: { name: string; go: () => void };
  /** The other dots, all cleared in one press. */
  clear?: { count: number; go: () => void };
  /** Every first task was seen. */
  last?: boolean;
}

/** An Enter that is still held down, or pressed twice, must not start anything. */
const START_KEY_GUARD_MS = 500;
let made = 0;

/** The explanation of one feature: its name, what it does, and what can be pressed next. The caller moves it to where it belongs. */
export function drawGuideNote(into: HTMLElement, item: GuideItem, offers: NoteOffers): HTMLElement {
  const box = into.createDiv({ cls: "vam-guide-note", attr: { role: "note", tabindex: "-1" } });
  const title = box.createDiv("vam-guide-note-title");
  title.id = `vam-guide-name-${++made}`;
  // Not an aria-label: Obsidian shows that as a tooltip.
  box.setAttr("aria-labelledby", title.id);
  title.createSpan({ cls: "vam-guide-dot", attr: { "aria-hidden": "true" } });
  title.createSpan({ text: t(item.name) });
  const text = box.createDiv({ cls: "vam-guide-note-text", text: t(item.text) });
  text.id = `vam-guide-note-${made}`;
  const button = (into: HTMLElement, cls: string, words: string, press: () => void): HTMLButtonElement => {
    const el = into.createEl("button", { cls, text: words, attr: { type: "button" } });
    el.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      press();
    });
    return el;
  };
  for (const { text: words, use } of offers.tries ?? []) button(box, "vam-guide-try", words, use);
  if (offers.last) box.createDiv({ cls: "vam-guide-note-last", text: t("ui.guide_last") });
  if (!offers.start && !offers.next && !offers.clear) return box;
  const foot = box.createDiv("vam-guide-note-foot");
  const { start, next, clear } = offers;
  if (start) {
    const from = Date.now();
    let held = false;
    const go = button(foot, "mod-cta vam-guide-start", t("ui.guide_start"), () => {
      if (!held || Date.now() - from >= START_KEY_GUARD_MS) start();
    });
    go.addEventListener("keydown", event => {
      held = true;
      if (event.repeat) event.preventDefault();
    });
    go.addEventListener("pointerdown", () => (held = false));
  }
  if (next) button(foot, "vam-guide-next", t("ui.guide_next_0", next.name), next.go);
  if (clear) button(foot, "vam-guide-clear", t("ui.guide_clear_0", clear.count), clear.go);
  return box;
}
