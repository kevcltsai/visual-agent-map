import { t } from "../../i18n";
import { stepMark } from "../../ui/progress-disclosure";
import { splitChatLines } from "../../core/map-chat-layout";
import { autoRoundLabel } from "./map-chat-run-settings";
import { buildUnseen, isUnseen, unseenCards, type ChatUnseenHost } from "./chat-unseen";
import {
  retryableCheck,
  settledLine,
  type MapChatHost,
  type MapChatLine,
  type MapChatPlanCard,
  type MapChatStage,
  type MapChatMessage,
  type TaskContext,
  type TaskBatch,
  type MapChatFlow,
  chatNoteTexts
} from "./map-chat-types";

/** What the detail of a task needs from the panel. */
export interface ChatTaskDetailHost extends ChatUnseenHost {
  stage(): { kind: MapChatStage; since: number; trail: MapChatStage[] } | null;
  stageLabel(kind: MapChatStage): string;
  /** Where the open record names the stage of now; its words change in place. */
  setStageNow(el: HTMLElement): void;
  /** Where the open record says how a card of the running batch is doing; it says so itself while nothing runs on that card. */
  setBatchCard(id: string, el: HTMLElement): void;
  taskTotal(): number;
  flow(): MapChatFlow | null;
  autoApply(): boolean | undefined;
  locateTopic(id: string): void;
  hasRetry(): boolean;
  /** The way to let the user's own sentences go that a line says stayed; undefined: the card or the talk has moved on. */
  letGo(line: MapChatLine, message: MapChatMessage): (() => void) | undefined;
  needsLook(line: MapChatLine): boolean;
  buildPlan(list: HTMLElement, plan: MapChatPlanCard, message: MapChatMessage): void;
}

/** 「照改」 beside a line that says sentences of the user's stayed: only under the last answer, while the card is as it left it. */
export function letGoOf(
  line: MapChatLine,
  message: MapChatMessage,
  messages: readonly MapChatMessage[],
  host: Pick<MapChatHost, "keptStands" | "letGo">,
  renderLog: () => void
): (() => void) | undefined {
  const { kept } = line;
  if (!kept || message !== messages[messages.length - 1] || !host.keptStands?.(kept)) return undefined;
  return () => {
    line.kept = undefined;
    void host.letGo?.(kept).then(done => {
      if (done) Object.assign(line, { status: "done", loud: false, text: kept.plain });
      renderLog();
    });
  };
}

/** The record of one task: its steps, rounds, batch and result lines. */
export class ChatTaskDetail {
  constructor(private readonly host: ChatTaskDetailHost) {}
  /** What the reader has to act on stays in the conversation, not behind the task's line: failed, skipped and missed lines, and the closing notes. */
  buildOutcome(row: HTMLElement, message: MapChatMessage): void {
    // While a picture search runs its block shows the progress; the result line returns when every search has ended.
    // The box of a cover search says all of it, right below, also when it has ended.
    const shownLines = message.lines.filter(
      line => !line.covers && !line.imageGroup?.some(block => block.state === "searching")
    );
    const { results, notes } = splitChatLines(shownLines.map(settledLine), chatNoteTexts());
    const loud = results.filter(line => this.host.needsLook(line) && !isUnseen(line));
    const unseen = unseenCards(message, this.host);
    if (!loud.length && !notes.length && !unseen.length) return;
    const list = row.createDiv({ cls: "vam-map-chat-lines" });
    for (const line of loud) this.buildResultLine(list, line, message);
    buildUnseen(list, unseen, this.host);
    for (const note of notes) list.createDiv({ cls: "vam-map-chat-line is-note", text: note.text });
  }
  /** What the row shows of the summaries that stayed, for its key: a later answer changes it. */
  unseenKey(message: MapChatMessage): string {
    return unseenCards(message, this.host)
      .map(id => `${id}:${this.host.topicTitle(id)}`)
      .concat(message.lines.map(line => (this.host.letGo(line, message) ? "k" : "")))
      .join("\n");
  }
  buildTaskDetail(
    detail: HTMLElement,
    message: MapChatMessage,
    task: TaskContext,
    data: {
      running: boolean;
      flow: MapChatFlow | null;
      folded: MapChatLine[];
      applied: MapChatPlanCard[];
      rounds: MapChatMessage[];
      retries: MapChatMessage[];
      batch: TaskBatch | null;
    }
  ): void {
    const mark = (parent: HTMLElement, status: "done" | "current" | "todo"): void => {
      parent.createSpan({
        cls: "vam-map-chat-task-mark",
        text: stepMark(status),
        attr: { role: "img", "aria-label": t(`ui.map_chat_flow_status_${status}`) }
      });
    };
    let steps = 0;
    const stage = this.host.stage();
    // One step list: the AI's own steps when it has them (the runner's phases and the AI-call budget then sit in the record below).
    const phases = (parent: HTMLElement): void => {
      if (!data.running || !stage) return;
      const box = parent.createDiv("vam-map-chat-task-steps");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_steps_now") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      stage.trail.forEach((kind, index) => {
        const item = list.createEl("li", { cls: "vam-map-chat-task-step" });
        const current = index === stage.trail.length - 1;
        mark(item, current ? "current" : "done");
        const words = item.createSpan({ text: current ? this.host.stageLabel(kind) : t(`ui.map_chat_stage_${kind}`) });
        if (current) this.host.setStageNow(words);
      });
    };
    if (data.flow) {
      const box = detail.createDiv("vam-map-chat-task-steps vam-map-chat-task-plan");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_model_plan") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      data.flow.steps.forEach((step, index) => {
        const item = list.createEl("li", { cls: `vam-map-chat-task-step is-${step.status}` });
        mark(item, step.status);
        item.createSpan({ text: `${index + 1}. ${step.name}` });
      });
      steps++;
    } else if (data.running && stage) {
      phases(detail);
      steps++;
    }
    const hasRecords =
      data.folded.length > 0 ||
      data.applied.length > 0 ||
      data.rounds.length > 0 ||
      data.retries.length > 0 ||
      !!data.batch ||
      task.retryOf !== null;
    if (!hasRecords && !data.flow) return;
    // Nothing above it: the record is the detail itself, with no empty step to open first.
    let records: HTMLElement = detail;
    if (steps) {
      const box = detail.createEl("details", { cls: "vam-map-chat-task-records" });
      if (message.recordsOpen) box.setAttr("open", "");
      box.createEl("summary", { text: t("ui.map_chat_task_records") });
      box.addEventListener("toggle", () => {
        message.recordsOpen = box.hasAttribute("open");
      });
      records = box;
    }
    if (data.flow) {
      phases(records);
      records.createDiv({
        cls: "vam-map-chat-task-budget",
        text: t("ui.map_chat_flow_calls_0_1", data.flow.calls, data.flow.maxCalls)
      });
    }
    if (task.retryOf !== null)
      records.createDiv({ cls: "vam-map-chat-task-retry", text: t("ui.map_chat_task_retry_of") });
    if (data.retries.length)
      records.createDiv({ cls: "vam-map-chat-task-retry", text: t("ui.map_chat_task_auto_retry") });
    if (data.batch) {
      const box = records.createDiv("vam-map-chat-task-batch");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_batch_items") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      for (const item of data.batch.items) {
        const li = list.createEl("li", { cls: `vam-map-chat-task-step is-card is-${item.status}` });
        li.createSpan({ text: `「${item.title}」 ` });
        const words = li.createSpan({ text: t(`ui.map_chat_task_batch_item_${item.status}`) });
        if (data.batch.phase === "running") this.host.setBatchCard(item.id, words);
      }
    }
    if (data.rounds.length) {
      const box = records.createDiv("vam-map-chat-task-rounds");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_rounds") });
      for (const user of data.rounds) {
        const info = user.autoInfo;
        const round = box.createDiv("vam-map-chat-task-round");
        round.createDiv({
          cls: "vam-map-chat-auto-title",
          text: info?.round ? autoRoundLabel({ ...info, round: info.round }) : t("ui.map_chat_role_auto")
        });
        if (info?.remaining?.trim())
          round.createDiv({ cls: "vam-map-chat-auto-left", text: t("ui.map_chat_chain_left_0", info.remaining) });
        if (info?.applied)
          round.createDiv({ cls: "vam-map-chat-auto-applied", text: t("ui.map_chat_auto_applied_0", info.applied) });
      }
    }
    const list = records.createDiv("vam-map-chat-lines");
    for (const plan of data.applied) this.host.buildPlan(list, plan, message);
    for (const line of data.folded) this.buildResultLine(list, line);
  }

  /** One result line; "Locate ›" after it when the card it is about is still on the map (the line's own text stays as it is). */
  buildResultLine(list: HTMLElement, line: MapChatLine, message?: MapChatMessage): void {
    const el = list.createDiv({ cls: `vam-map-chat-line is-${line.status}`, text: line.text });
    const letGo = message && this.host.letGo(line, message);
    if (letGo) {
      const drop = el.createEl("button", {
        cls: "vam-map-chat-line-locate",
        text: t("ui.map_chat_yours_let_go"),
        attr: { type: "button" }
      });
      drop.addEventListener("click", letGo);
    }
    const id = line.nodeId;
    if (!id || this.host.topicTitle(id) === null) return;
    const locate = el.createEl("button", {
      cls: "vam-map-chat-line-locate",
      text: t("ui.map_chat_locate"),
      attr: { type: "button" }
    });
    locate.addEventListener("click", () => this.host.locateTopic(id));
  }
  /** A failed question that went out again belongs to its newest try: one more send from the old one could make that try's cards twice. */
  private sentAgain(message: MapChatMessage, messages: readonly MapChatMessage[]): boolean {
    // `text` too: a follow-up that went into the newer try changes its `origin.text`, never what was sent first.
    const at = messages.indexOf(message);
    const question = messages[at - 1]?.origin?.text;
    if (question === undefined) return false;
    return messages
      .slice(at + 1)
      .some(later => later.role === "user" && (later.text === question || later.origin?.text === question));
  }
  /** The words of a message now: a failed try that was sent again only says what happened. */
  textNow(message: MapChatMessage, messages: readonly MapChatMessage[]): string {
    return message.error && message.record && this.sentAgain(message, messages) ? message.record : message.text;
  }
  /** The note at the end of a chain; its sentence about Retry goes when the button does. */
  buildChainNote(
    row: HTMLElement,
    message: MapChatMessage,
    messages: readonly MapChatMessage[],
    undone: boolean
  ): void {
    const note = message.chainNote;
    // "Done after 3 rounds" is not true of rounds that were all undone; why a chain ended early still is.
    if (!note || (undone && note.reason === "done")) return;
    const past = message.error && this.sentAgain(message, messages);
    const text = past ? note.text.replace(t("ui.map_chat_chain_end_failed_retry"), "").trim() : note.text;
    row.createDiv({ cls: `vam-map-chat-chain-note is-${note.reason}`, text });
  }
  canRetry(message: MapChatMessage, asked: MapChatMessage | undefined, messages: readonly MapChatMessage[]): boolean {
    return (
      message.role === "assistant" &&
      (!!message.error || retryableCheck(message)) &&
      !message.streaming &&
      (!message.kept || !!message.kept.gone) &&
      !!asked?.origin &&
      !(message.error && this.sentAgain(message, messages)) &&
      this.host.hasRetry()
    );
  }
  /** The model's own steps (core/map-chat-progress) while an auto-apply flow of this task is on: only the last task has one. */
  /** The research batch a task started (the newest one), as the same record the batch box reads; null when it has none. */
  taskBatch(task: TaskContext): TaskBatch | null {
    const batch = task.assistants.filter(answer => answer.batch).at(-1)?.batch;
    if (!batch || !batch.topics.length) return null;
    const succeeded = new Set(batch.succeeded);
    const failed = new Set(batch.failed.filter(id => !succeeded.has(id)));
    const inProgress = batch.running === true || (!batch.ended && !batch.restored);
    const items: TaskBatch["items"] = batch.topics.map(topic => ({
      id: topic.id,
      title: topic.title,
      status: succeeded.has(topic.id) ? "done" : failed.has(topic.id) ? "failed" : inProgress ? "running" : "not_run"
    }));
    const done = items.filter(item => item.status === "done").length;
    const failedCount = items.filter(item => item.status === "failed").length;
    const phase: TaskBatch["phase"] = inProgress
      ? "running"
      : done === items.length
        ? "done"
        : done > 0
          ? "partial"
          : "failed";
    const undone = !inProgress && done > 0 && batch.succeeded.every(id => batch.undone?.includes(id));
    return { total: items.length, done, failed: failedCount, phase, items, ...(undone ? { undone } : {}) };
  }
  shownFlow(task: TaskContext): MapChatFlow | null {
    const flow = this.host.flow();
    if (!flow || flow.steps.length < 2 || !this.host.autoApply() || task.index !== this.host.taskTotal() - 1)
      return null;
    return flow;
  }
}
