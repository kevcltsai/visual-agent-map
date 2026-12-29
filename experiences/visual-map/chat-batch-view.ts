import { t } from "../../i18n";
import {
  CHAT_ANSWER_LIMIT,
  CHAT_OPEN_LIMIT,
  standingAnswers,
  summarizeChatBatch,
  type ChatBatchAnswer,
  type ChatLookOutcome,
  type ChatBatchSummary
} from "../../core/map-chat-batch";
import type { MapChatHost, MapChatMessage } from "./map-chat-types";

/** What the parts of a research batch need from the chat panel. */
interface ChatBatchPanel {
  host(): Pick<MapChatHost, "rerunBatch" | "skipOpen" | "lookUpAgain" | "checkSources" | "sourceCheck">;
  working(): boolean;
  makeInert(control: HTMLButtonElement): void;
  handOffFocus(start: () => void): void;
}

/** Every press of "Look it up again" is answered in one line, also when nothing is left open. */
const lookedWords = (outcome: ChatLookOutcome): string => {
  if (outcome.kind === "failed")
    return outcome.reason ? t("ui.map_chat_look_failed_0", outcome.reason) : t("ui.map_chat_look_failed");
  if (outcome.kind === "unchecked")
    return outcome.was && outcome.now
      ? t("ui.map_chat_look_unchecked_0_1", outcome.was, outcome.now)
      : t("ui.map_chat_look_unchecked");
  if (outcome.kind === "backed") return t("ui.map_chat_look_backed");
  if (outcome.kind === "same") return t("ui.map_chat_look_same");
  return outcome.was && outcome.now
    ? t("ui.map_chat_look_changed_0_1", outcome.was, outcome.now)
    : t("ui.map_chat_look_changed");
};

/** Under the reply that started a research: what it found out, and the cards it did not get to. */
export class ChatBatchView {
  constructor(private readonly panel: ChatBatchPanel) {}

  private summary(message: MapChatMessage): ChatBatchSummary | null {
    return message.batch ? summarizeChatBatch(message.batch, message.batch.restored === true) : null;
  }
  /** All that these parts show, as text: the row is laid out again when it changes. */
  key(message: MapChatMessage): string {
    const batch = message.batch;
    if (!batch) return "";
    return [
      `batch:${batch.topics.length}:${batch.succeeded.length}:${batch.failed.length}:${batch.ended ? 1 : 0}:${batch.running ? 1 : 0}:${batch.restored ? 1 : 0}:${batch.topics.map(topic => topic.id).join(",")}:${this.panel.host().rerunBatch ? 1 : 0}`,
      JSON.stringify(standingAnswers(batch)),
      JSON.stringify(batch.answers?.map(answer => this.panel.host().sourceCheck?.(answer) ?? 0)),
      batch.answers?.some(answer => answer.open || answer.unproved) && this.panel.working() ? "w" : "",
      t("ui.map_chat_batch_left_0", ""),
      t("ui.map_chat_batch_more_0", 0),
      t("ui.map_chat_batch_rerun_0", 0),
      t("ui.map_chat_batch_running_0", 0),
      t("ui.map_chat_batch_stopped_0_1_2", 0, 0, 0),
      t("ui.map_chat_answer_found"),
      t("ui.map_chat_answer_more_0", 0),
      t("ui.trust_gap_sentences"),
      t("ui.map_chat_look_failed"),
      t("ui.map_chat_look_same"),
      t("ui.map_chat_look_unchecked"),
      t("ui.map_chat_open_more_0", 0),
      t("ui.map_chat_unproved_quick"),
      t("ui.map_chat_unproved_unchecked"),
      t("ui.map_chat_answer_now_0", ""),
      t("ui.map_chat_answer_was_0", ""),
      t("ui.map_chat_unproved_offline"),
      t("ui.map_chat_unproved_check"),
      t("ui.map_chat_open_again_title"),
      t("ui.map_chat_open_again"),
      t("ui.map_chat_open_looking"),
      t("ui.map_chat_open_skip")
    ].join("\u0001");
  }
  /** What a screen reader hears once when a batch ended with cards left. */
  endWords(message: MapChatMessage): string {
    const summary = this.summary(message);
    return summary && message.batch?.ended && !message.batch.running ? this.title(summary) : "";
  }
  private title(summary: ChatBatchSummary): string {
    const left = summary.pending.length;
    if (summary.interrupted) return t("ui.map_chat_batch_interrupted_0_1_2", summary.done, summary.total, left);
    if (!summary.failed) return t("ui.map_chat_batch_stopped_0_1_2", summary.done, summary.total, left);
    return summary.notRun
      ? t("ui.map_chat_batch_stopped_failed_0_1_2_3", summary.done, summary.total, summary.failed, summary.notRun)
      : t("ui.map_chat_batch_finished_failed_0_1_2", summary.done, summary.total, summary.failed);
  }
  /** What a batch that stopped, failed in part or was cut by a reload says, and the one button that runs the rest again. Titles are untrusted text. */
  buildBatch(row: HTMLElement, message: MapChatMessage): void {
    const batch = message.batch;
    const summary = this.summary(message);
    if (!batch || !summary || !(batch.ended || summary.interrupted || batch.running)) return;
    const box = row.createDiv({ cls: "vam-map-chat-batch", attr: { role: "status", tabindex: "-1" } });
    box.createDiv({ cls: "vam-map-chat-batch-title", text: this.title(summary) });
    const shown = summary.pending.slice(0, 5);
    const left = box.createDiv("vam-map-chat-batch-left");
    left.createSpan({ text: t("ui.map_chat_batch_left_0", shown.map(topic => `「${topic.title}」`).join("")) });
    if (summary.pending.length > shown.length)
      left.createSpan({
        cls: "vam-map-chat-batch-more",
        text: t("ui.map_chat_batch_more_0", summary.pending.length - shown.length)
      });
    const run = box.createEl("button", {
      cls: "vam-map-chat-batch-rerun",
      text: batch.running
        ? t("ui.map_chat_batch_running_0", summary.pending.length)
        : t(
            batch.request.researchDepth === "fast" ? "ui.map_chat_batch_rerun_quick_0" : "ui.map_chat_batch_rerun_0",
            summary.pending.length
          ),
      attr: { type: "button" }
    });
    run.disabled = batch.running === true;
    if (!this.panel.host().rerunBatch) this.panel.makeInert(run);
    else run.addEventListener("click", () => this.panel.host().rerunBatch?.(message));
  }
  /**
   * What the research found out, straight under the reply. Text of the notes, never markup. The panel then leaves out the basis of the
   * reply itself ("inference"): under the finding it would read as the basis of the finding.
   */
  buildAnswers(row: HTMLElement, message: MapChatMessage): void {
    const answers = standingAnswers(message.batch);
    if (!answers.length) return;
    const box = row.createDiv("vam-map-chat-answers");
    box.createDiv({ cls: "vam-map-chat-answers-title", text: t("ui.map_chat_answer_found") });
    const shown = answers.slice(0, CHAT_ANSWER_LIMIT);
    for (const answer of shown) {
      const line = box.createDiv("vam-map-chat-answer");
      if (answers.length > 1) line.createEl("strong", { text: answer.title });
      // The latest result first; what the chat said at the time stays under it, marked as such.
      line.createDiv({
        cls: "vam-map-chat-answer-text",
        text: answer.now ? t("ui.map_chat_answer_now_0", answer.now) : answer.text
      });
      if (answer.open?.length) this.buildOpen(line, message, answer, answer.open);
      else if (answer.unproved) this.buildUnproved(line, message, answer);
      else if (answer.outcome) line.createDiv({ cls: "vam-map-chat-answer-note", text: lookedWords(answer.outcome) });
      if (answer.now)
        line.createDiv({ cls: "vam-map-chat-answer-note", text: t("ui.map_chat_answer_was_0", answer.text) });
    }
    if (answers.length > shown.length)
      box.createDiv({
        cls: "vam-map-chat-answer-note",
        text: t("ui.map_chat_answer_more_0", answers.length - shown.length)
      });
  }
  /** An answer whose sources nobody checked looks like one that was: it says so, with what the user can do. */
  private buildUnproved(line: HTMLElement, message: MapChatMessage, answer: ChatBatchAnswer): void {
    const box = line.createDiv("vam-map-chat-open");
    const check = this.panel.host().sourceCheck?.(answer);
    if (check) {
      box.createDiv({ text: check.text });
      if (check.running) return;
      if (check.otherText) box.createDiv({ cls: "vam-map-chat-answer-note", text: t("ui.note_check_other_text") });
      const actions = box.createDiv("vam-map-chat-open-actions");
      if (check.open) this.button(actions, t("ui.note_check_see"), false, check.open);
      if (!check.whole) this.checkButton(actions, message, answer);
      return;
    }
    // After a check that came to nothing its own words say it, once. A full research has only the button (the owner, 2026-12-28).
    const { outcome, unproved = "unchecked" } = answer;
    if (outcome) box.createDiv({ text: lookedWords(outcome) });
    else if (unproved !== "full") box.createDiv({ text: t(`ui.map_chat_unproved_${unproved}` as const) });
    if (answer.looking) {
      box.createDiv({ cls: "vam-map-chat-answer-note", text: t("ui.map_chat_open_looking") });
      return;
    }
    this.checkButton(box.createDiv("vam-map-chat-open-actions"), message, answer);
  }
  /** It writes nothing and runs beside the chat, so it never waits for the chat's own work. */
  private checkButton(actions: HTMLElement, message: MapChatMessage, answer: ChatBatchAnswer): void {
    this.button(actions, t("ui.map_chat_unproved_check"), false, () =>
      this.panel.host().checkSources?.(message, answer.id)
    );
  }
  /** The sentences of a finding no source holds: which ones, and the two things the user can do; either makes them go away. */
  private buildOpen(line: HTMLElement, message: MapChatMessage, answer: ChatBatchAnswer, open: string[]): void {
    const box = line.createDiv("vam-map-chat-open");
    if (answer.outcome) box.createDiv({ text: lookedWords(answer.outcome) });
    box.createDiv({
      text: t(answer.again ? "ui.map_chat_open_again_title" : "ui.trust_gap_sentences")
    });
    const list = box.createEl("ul");
    const add = (to: HTMLElement, sentences: readonly string[]): void => {
      for (const sentence of sentences) to.createEl("li", { text: sentence, attr: { dir: "auto" } });
    };
    add(list, open.slice(0, CHAT_OPEN_LIMIT));
    if (open.length > CHAT_OPEN_LIMIT) {
      const more = box.createEl("details");
      more.createEl("summary", { text: t("ui.map_chat_open_more_0", open.length - CHAT_OPEN_LIMIT) });
      add(more.createEl("ul"), open.slice(CHAT_OPEN_LIMIT));
    }
    if (answer.looking) {
      box.createDiv({ cls: "vam-map-chat-answer-note", text: t("ui.map_chat_open_looking") });
      return;
    }
    const actions = box.createDiv("vam-map-chat-open-actions");
    if (!answer.again)
      this.button(actions, t("ui.map_chat_open_again"), this.panel.working(), () =>
        this.panel.host().lookUpAgain?.(message, answer.id)
      );
    this.button(actions, t("ui.map_chat_open_skip"), false, () => this.panel.host().skipOpen?.(message, answer.id));
  }
  private button(actions: HTMLElement, text: string, busy: boolean, press: () => void): void {
    const el = actions.createEl("button", { text, attr: { type: "button" } });
    if (!this.panel.host().skipOpen) return this.panel.makeInert(el);
    el.disabled = busy;
    el.addEventListener("click", () => {
      if (!busy || !this.panel.working()) this.panel.handOffFocus(press);
    });
  }
}
