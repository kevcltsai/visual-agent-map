import { t } from "../../i18n";
import type { MapChatHost } from "./map-chat-types";
import { TOPIC_CHAT_METHODS, topicChatSuggestion, type TopicChatButtonKind } from "./topic-chat";

/** What the card's AI menu put in the message field: the work, and the one card it is for. */
export interface ChatCardTaskDraft {
  kind: TopicChatButtonKind;
  nodeId: string;
  /** Research only: 快速研究 (true) or 完整研究. */
  quick?: boolean;
  /** Research only: why 快速研究 cannot run on this card (it has a full research already), or null. */
  quickBlock?: string | null;
  /** Research only: what each depth gives, in the words of the 全部研究 menu. */
  hints?: { quick: string; full: string };
}

/** What the strip needs of the chat window it stands in. */
export interface ChatCardTaskPanel {
  /** Opens the window if it was folded, with the keyboard in the message field (`keepOpen`: it never folds it). */
  toggleFromCommand(keepOpen: boolean): void;
  /** The text of the field was changed by a button, not by typing. */
  draftChanged(): void;
}

/** The sentences the strip itself writes for one kind of work: the first one, then its ways. */
const sentencesOf = (kind: TopicChatButtonKind): string[] => [
  topicChatSuggestion(kind),
  ...TOPIC_CHAT_METHODS[kind].map(method => t(method.text))
];
/** True when `text` is a sentence of the strip that the user did not edit. */
export const isCardTaskSentence = (kind: TopicChatButtonKind, text: string): boolean =>
  sentencesOf(kind).includes(text.trim());

/**
 * The work picked in a card's AI menu, waiting in the message field: a strip above the field names the work and its card and
 * lists the ways of doing it. Nothing runs until the message is sent; × makes the field an ordinary message again.
 */
export class ChatCardTask {
  private task: ChatCardTaskDraft | null = null;
  private el: HTMLElement | null = null;
  /** The message box the strip is in. */
  private box: HTMLElement | null = null;

  private inputEl!: () => HTMLTextAreaElement;

  constructor(
    private readonly panel: ChatCardTaskPanel,
    private readonly host: () => Pick<MapChatHost, "selectedIds" | "topicTitle">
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
  start(task: ChatCardTaskDraft, text = topicChatSuggestion(task.kind)): void {
    const typed = this.filled() ? "" : this.inputEl().value.trim();
    this.task = { ...task };
    this.panel.toggleFromCommand(true);
    this.write(text, typed);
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
    return !now || (!!this.task && this.wayOf(this.task.kind) === now);
  }

  /** The sentence of this strip the field holds, or null when it holds the user's own words. */
  private wayOf(kind: TopicChatButtonKind): string | null {
    const now = this.inputEl().value.trim();
    return sentencesOf(kind).find(text => text === now) ?? null;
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
        t(`ui.topic_chat_${task.kind}`),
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
    if (task.kind === "research") {
      const depth = this.row(el, t("ui.card_task_depth"));
      const block = task.quickBlock ?? null;
      this.key(
        depth,
        t("ui.card_menu_brief_research"),
        !!task.quick,
        block,
        block !== null,
        () => this.setQuick(true),
        task.hints?.quick
      );
      this.key(
        depth,
        t("ui.research_all_notes"),
        !task.quick,
        null,
        false,
        () => this.setQuick(false),
        task.hints?.full
      );
    }
    const ways = this.row(el, t(`ui.topic_chat_methods_${task.kind}`));
    const chosen = this.wayOf(task.kind);
    const way = (label: string, text: string): void =>
      this.key(ways, label, chosen === text, text, false, () =>
        // Words the user typed stay; the way goes after them.
        this.write(text, this.filled() ? "" : this.inputEl().value.trim())
      );
    way(t("ui.topic_chat_method_ai"), topicChatSuggestion(task.kind));
    for (const method of TOPIC_CHAT_METHODS[task.kind]) way(t(method.label), t(method.text));
  }

  private setQuick(quick: boolean): void {
    if (this.task) this.task.quick = quick;
    this.render();
    this.inputEl().focus();
  }

  private row(el: HTMLElement, label: string): HTMLElement {
    return el.createDiv({ cls: "vam-map-chat-task-row", attr: { role: "group", "aria-label": label } });
  }

  private key(
    row: HTMLElement,
    text: string,
    pressed: boolean,
    title: string | null,
    disabled: boolean,
    run: () => void,
    hint?: string
  ): void {
    const key = row.createEl("button", {
      cls: "vam-map-chat-task-key",
      text,
      attr: { type: "button", "aria-pressed": String(pressed), ...(title ? { title } : {}) }
    });
    if (hint) key.createSpan({ cls: "vam-map-chat-task-hint", text: hint });
    key.disabled = disabled;
    key.addEventListener("click", run);
  }
}
