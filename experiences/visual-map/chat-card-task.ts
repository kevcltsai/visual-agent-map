import { truncateSummary } from "../../ai/result-utils";
import { summaryLead } from "../../core/deep-summary";
import { t } from "../../i18n";
import type { MapChatHost } from "./map-chat-types";
import { topicChatSuggestion, type TopicChatButtonKind } from "./topic-chat";

/** What the card's AI menu put in the message field: the work, and the one card it is for. */
export interface ChatCardTaskDraft {
  kind: TopicChatButtonKind;
  nodeId: string;
}

/** What the strip needs of the chat window it stands in. */
export interface ChatCardTaskPanel {
  /** Opens the window if it was folded, with the keyboard in the message field (`keepOpen`: it never folds it). */
  toggleFromCommand(keepOpen: boolean): void;
  /** The text of the field was changed by a button, not by typing. */
  draftChanged(): void;
}

/** True when `text` is the sentence the strip wrote for this kind of work, not edited by the user. */
export const isCardTaskSentence = (kind: TopicChatButtonKind, text: string): boolean =>
  text.trim() === topicChatSuggestion(kind);

/** As much of a card's summary as the field shows. */
// Cut: inside, only the sentence in the field is shorter; the research gets the whole summary
const POINT_MAX = 80;

/** A quotation inside a quotation. */
const INNER_QUOTES: Record<string, string> = { "「": "『", "」": "』", "“": "‘", "”": "’", '"': "'" };

/**
 * The sentence of this card: a 深度研究 says what it will make understood, from the summary (its title when it has none). Null: the
 * run does not start from the summary (`Settings.followSummary`), so the field does not say it does.
 */
export function cardTaskSentence(kind: TopicChatButtonKind, card: { title: string; summary: string | null }): string {
  if (kind !== "research" || card.summary === null) return topicChatSuggestion(kind);
  const point = truncateSummary(summaryLead(card.summary).replace(/\s+/g, " ").trim() || card.title.trim(), POINT_MAX);
  // In quotation marks: they are the card's words, not a request of the user (`withoutCardWords`).
  const inner = point.replace(/(?<![。.；;，,])[。.；;，,]+$/, "").replace(/[「」“”"]/g, mark => INNER_QUOTES[mark]);
  return inner ? t("ui.card_task_research_0", inner) : topicChatSuggestion(kind);
}

/**
 * `text` without the words of the card that {@link cardTaskSentence} put into it: a summary that speaks of checking, pictures or videos
 * asks for none of them.
 */
export function withoutCardWords(text: string): string {
  const [before, after] = t("ui.card_task_research_0", "\u0000").split("\u0000");
  const at = text.indexOf(before);
  const end = at < 0 ? -1 : text.indexOf(after[0], at + before.length);
  return end < 0 ? text : text.slice(0, at) + text.slice(end + 1);
}

/**
 * The work picked in a card's AI menu, waiting in the message field: a strip above the field names the work and its card, How to do it is for the user to type (owner 2026-12-23: no list of ways). Nothing runs until the message is sent; × makes the field an ordinary message again.
 */
export class ChatCardTask {
  private task: ChatCardTaskDraft | null = null;
  /** The program's own sentence for the waiting work, also when {@link start} put back what the user had sent instead. */
  private sentence = "";
  private el: HTMLElement | null = null;
  /** The message box the strip is in. */
  private box: HTMLElement | null = null;

  private inputEl!: () => HTMLTextAreaElement;

  constructor(
    private readonly panel: ChatCardTaskPanel,
    private readonly host: () => Pick<MapChatHost, "selectedIds" | "topicTitle" | "topicSummary">
  ) {}

  /** The waiting work, or null: the field holds an ordinary message. */
  get current(): ChatCardTaskDraft | null {
    return this.task;
  }

  build(box: HTMLElement, inputEl: () => HTMLTextAreaElement): void {
    this.inputEl = inputEl;
    this.box = box;
    this.el = box.createDiv({ cls: "vam-map-chat-task" });
    this.render();
  }

  /**
   * Puts the sentence of `task` in the field, all selected; words the user typed before stay in front of it. `text`: a sentence
   * that was sent but did not start, back as it was.
   */
  start(task: ChatCardTaskDraft, text?: string): void {
    const typed = this.filled() ? "" : this.inputEl().value.trim();
    this.task = { ...task };
    this.sentence = cardTaskSentence(task.kind, {
      title: this.host().topicTitle(task.nodeId) ?? "",
      summary: this.host().topicSummary?.(task.nodeId) ?? null
    });
    this.panel.toggleFromCommand(true);
    this.write(text ?? this.sentence, typed);
  }

  /** The work is sent or given up: the field is an ordinary message field again (its text is left alone). */
  clear(): void {
    if (!this.task) return;
    this.task = null;
    this.render();
  }

  /** Another card was selected: a sentence nobody edited goes with its card; an edited one stays, and the strip still names its card. */
  selectionChanged(): void {
    const task = this.task;
    if (!task) return;
    const ids = this.host().selectedIds();
    if (ids.length && !ids.includes(task.nodeId) && this.filled()) this.cancel();
    else this.render();
  }

  /** Gives the work up: a sentence nobody edited is taken out of the field. */
  private cancel(): void {
    if (this.filled()) this.inputEl().value = "";
    this.clear();
    this.panel.draftChanged();
  }

  /** The field is empty or holds just a sentence this strip wrote. */
  private filled(): boolean {
    const now = this.inputEl().value.trim();
    return !now || this.untouched(now);
  }

  /** `text` is the sentence this strip wrote, not the user's own words. */
  untouched(text: string): boolean {
    return !!this.task && (text.trim() === this.sentence || isCardTaskSentence(this.task.kind, text));
  }

  private write(text: string, before = ""): void {
    const input = this.inputEl();
    input.value = before ? `${before}\n\n${text}` : text;
    this.render();
    this.panel.draftChanged();
    input.focus();
    if (before) input.setSelectionRange(input.value.length, input.value.length);
    else input.select();
  }

  /** Draws the strip as the waiting work and the text of the field are now. */
  render(): void {
    const el = this.el;
    if (!el) return;
    el.empty();
    const task = this.task;
    el.hidden = !task;
    // The references of the field are not sent with a card's work: they step aside until the field is an ordinary message again.
    this.box?.toggleClass("has-card-task", !!task);
    if (!task) return;
    const head = el.createDiv("vam-map-chat-task-head");
    head.createSpan({
      cls: "vam-map-chat-task-title",
      text: t(
        "ui.card_task_title_0_1",
        task.kind === "research" ? t("ui.research_all_notes") : t(`ui.topic_chat_${task.kind}`),
        this.host().topicTitle(task.nodeId) ?? t("ui.card_task_gone")
      )
    });
    head.createSpan({ cls: "vam-map-chat-task-scope", text: t("ui.card_task_scope") });
    const cancel = head.createEl("button", {
      cls: "vam-map-chat-task-cancel clickable-icon",
      text: "×",
      attr: { type: "button", "aria-label": t("ui.card_task_cancel") }
    });
    cancel.addEventListener("click", () => {
      this.cancel();
      this.inputEl().focus();
    });
  }
}
