import { t } from "../../i18n";
import {
  DEFAULT_READING_MINUTES,
  READING_MINUTES_MAX,
  READING_MINUTES_MIN,
  clampReadingMinutes,
  type ReadingUnit
} from "../../core/book-pipeline/length-plan";
import type { MapChatBookLength } from "../../core/map-chat-context";
import { bookStartFit, renderReadingChoice } from "./book-pipeline-start-modal";

/**
 * A request to make a picture book (zh-TW, zh-CN, en): a make/give verb right before the book word, with at most a few characters
 * between ("做一本圖文書", "我要一本书", "把這張圖整理成一本書", "做一本關於咖啡的圖文書", "make a picture book", "turn this into a
 * picture book"), and the book word ending its phrase. A book named anywhere else is not one: "研究台灣繪本產業", "幫我做台灣繪本產業的研究"
 * (the book word is part of what is studied), "推薦一本書", "繪本編輯這個職業", "Research the picture book market and write a summary".
 */
const ZH_STOP = "，。！？,.!?;；\n";
const ZH_VERB =
  "(?:做成|做|寫成|寫|写成|写|整理成|變成|变成|轉成|转成|改成|製作|制作|編成|编成|編|编|生成|產生|产生|想要|要|給我|给我|來|来|(?<![列找指提選选挑看說说])出)";
/** Between the verb and the book: a few characters, or "一本關於…的" with a longer topic. */
const ZH_GAP = `(?:[^${ZH_STOP}]{0,6}?|[^${ZH_STOP}]{0,4}?(?:關於|关于|有關|有关|講|讲|介紹|介绍)[^${ZH_STOP}]{1,24}?的)`;
/** The book word: a picture-book word, or a plain 書/书 counted from an "一本"/"本" before it. */
const ZH_BOOK = "(?:圖文書|图文书|繪本|绘本|圖解書|图解书|(?<=本[^，。！？,.!?\n]{0,26})[書书])";
/** The book word ends its phrase: not "繪本產業" or "圖文書市場". */
const ZH_END = "(?=$|[\\s，。！？,.!?;；:：、」』）)]|吧|嗎|吗|呢|了|給|给|關於|关于|講|讲|介紹|介绍|讓|让|來|来)";
const ZH_ASK = new RegExp(`${ZH_VERB}${ZH_GAP}${ZH_BOOK}${ZH_END}`, "u");
const EN_ASK =
  /\b(?:make|create|write|build|generate|produce|draft|want|need|(?:turn|convert)\b[^.!?\n]{0,40}?\binto)\s+(?:(?:me|us)\s+)?(?:(?:a|an|my|one|the)\s+)?(?:[\w'-]+\s+){0,2}?(?:picture\s*books?|illustrated\s+books?)\b(?!\s+(?:market|industry|industries|publishing|editors?|sales|trends?|business|sector|field|research|reports?)\b)/i;
export const asksForBook = (text: string): boolean => ZH_ASK.test(text) || EN_ASK.test(text);

/** What the owner answered before the outline: who the book is for (may be empty) and how long they want to read. */
export interface BookAnswer {
  reader: string;
  minutes: number;
}

/** The question row of one chat message: the original text it holds and the reading time preselected. */
export interface BookAsk {
  minutes: number;
}

const ZH_HOURS: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3 };

/**
 * The reading time a message states, when it states exactly one that can be read reliably ("30 分鐘讀完", "2 hours", "半小時"):
 * the minutes, else undefined (none, two different ones, or one outside the 10 minute to 10 hour range). It only preselects.
 */
export function statedMinutes(text: string): number | undefined {
  const found = new Set<number>();
  for (const m of text.matchAll(/((?<!\d)\d+(?:\.\d+)?)\s*(?:分鐘|分钟|min(?:ute)?s?\b)/gi)) found.add(Number(m[1]));
  for (const m of text.matchAll(/((?<!\d)\d+(?:\.\d+)?)\s*(?:(?:個|个)\s*)?(?:小時|小时|hours?\b|hrs?\b)/gi))
    found.add(Number(m[1]) * 60);
  for (const m of text.matchAll(/([一二兩两三])\s*(?:(?:個|个)\s*)?小[時时]/g)) found.add(ZH_HOURS[m[1]] * 60);
  if (/半\s*(?:(?:個|个)\s*)?小[時时]/.test(text)) found.add(30);
  if (found.size !== 1) return undefined;
  const minutes = Math.round([...found][0]);
  return minutes >= READING_MINUTES_MIN && minutes <= READING_MINUTES_MAX ? minutes : undefined;
}

/** The preselected time of a new question: the one the message states, else one hour. */
export const askMinutes = (text: string): number => statedMinutes(text) ?? DEFAULT_READING_MINUTES;

/** What the outline prompt gets: the answer and about how many cards fit, by the same function the start card shows. */
export function outlineSize(answer: BookAnswer, unit: ReadingUnit): MapChatBookLength {
  const minutes = clampReadingMinutes(answer.minutes);
  return { reader: answer.reader.trim(), minutes, cards: bookStartFit(minutes, Infinity, unit).fit };
}

/** The start card's prefill from the answer (an empty reader is left out). */
export function askPrefill(answer: BookAnswer): { reader?: string; minutes: number } {
  const reader = answer.reader.trim();
  return { ...(reader ? { reader } : {}), minutes: clampReadingMinutes(answer.minutes) };
}

export interface BookAskUi {
  /** The keyboard goes to the reader field. */
  focus(): void;
  /** While another reply or plan works the button waits. */
  setBusy(busy: boolean): void;
}

let askSerial = 0;

/**
 * The question drawn under the owner's message: the reader field, the reading time (the start card's own choice) and "Build outline".
 * `onSubmit` returns whether the answer was taken; a refusal leaves the button usable. Enter in the field presses the button unless
 * an input method is composing.
 */
export function renderBookAsk(
  parent: HTMLElement,
  minutes: number,
  onSubmit: (answer: BookAnswer) => boolean
): BookAskUi {
  const id = `vam-map-chat-book-ask-${++askSerial}`;
  const box = parent.createDiv({
    cls: "vam-map-chat-book-ask",
    attr: { role: "group", "aria-label": t("ui.map_chat_book_ask_label") }
  });
  box.createEl("strong", { text: t("ui.map_chat_book_ask_reader"), attr: { id: `${id}-reader` } });
  const input = box.createEl("input", {
    cls: "vam-map-chat-book-ask-reader",
    attr: {
      type: "text",
      maxlength: "200",
      placeholder: t("ui.map_chat_book_ask_reader_placeholder"),
      "aria-labelledby": `${id}-reader`
    }
  });
  let current = clampReadingMinutes(minutes);
  renderReadingChoice(
    box,
    current,
    value => {
      current = value;
    },
    id
  );
  const actions = box.createDiv({ cls: "vam-map-chat-book-ask-actions" });
  const button = actions.createEl("button", {
    cls: "mod-cta",
    text: t("ui.map_chat_book_ask_submit"),
    attr: { type: "button" }
  });
  let busy = false;
  let sent = false;
  const press = (): void => {
    if (busy || sent) return;
    sent = true;
    button.disabled = true;
    if (!onSubmit({ reader: input.value.trim(), minutes: current })) {
      sent = false;
      button.disabled = busy;
    }
  };
  button.addEventListener("click", press);
  // The key that confirms an input-method candidate is not a press: composing is tracked as the message field does.
  let composing = false;
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
  });
  input.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || composing) return;
    event.preventDefault();
    press();
  });
  return {
    focus: () => input.focus(),
    setBusy: value => {
      busy = value;
      button.disabled = busy || sent;
    }
  };
}
