import { t } from "../../i18n";
import { summarizeBasis } from "../../core/map-chat-basis";
import { createProgressDisclosure, type ProgressDisclosureState } from "../../ui/progress-disclosure";
import { countChatLines, splitChatLines, type ChatLineCounts } from "../../core/map-chat-layout";
import {
  settledLine,
  type MapChatLine,
  type MapChatMessage,
  type TaskContext,
  type TaskBatch,
  type MapChatFlow,
  chatNoteTexts
} from "./map-chat-types";
import { ChatTaskDetail } from "./chat-task-detail";
import { allUndone } from "./chat-undone";

import type { ChatPlanCard } from "./chat-plan-card";
import type { ChatReplyBasis } from "./chat-reply-basis";
/** What the line of one task needs from the panel. */
export interface ChatTaskLineHost {
  id(): string;
  stage(): object | null;
  stageMessage(): MapChatMessage | null | undefined;
  setStageEls(els: { box: HTMLElement; label: HTMLElement; elapsed: HTMLElement; slow: null }): void;
  paintStage(): void;
  rowOf(message: MapChatMessage): HTMLElement | undefined;
  renderLog(): void;
  countsText(counts: ChatLineCounts): string;
  taskBatch(task: TaskContext): TaskBatch | null;
  shownFlow(task: TaskContext): MapChatFlow | null;
  buildTaskDetail: ChatTaskDetail["buildTaskDetail"];
  needsLook(line: MapChatLine): boolean;
  buildPlanSummary: ChatPlanCard["buildPlanSummary"];
  buildReplyUndo: ChatReplyBasis["buildReplyUndo"];
}

/** The one line a task shows: how far it is, or what it did, with its record behind it. */
export class ChatTaskLine {
  constructor(private readonly host: ChatTaskLineHost) {}
  /** The counts as one sentence; a failed count is set apart in the error colour, and its word says it as well. */
  private buildCounts(parent: HTMLElement, counts: ChatLineCounts): void {
    if (!counts.failed) {
      parent.setText(this.host.countsText(counts));
      return;
    }
    const rest = this.host.countsText({ ...counts, failed: 0 });
    if (rest) parent.createSpan({ text: `${rest}${t("ui.map_chat_count_separator")}` });
    parent.createSpan({ cls: "vam-map-chat-count-failed", text: t("ui.map_chat_count_failed_0", counts.failed) });
  }

  /**
   * The one line of a task, on its last answer, collapsed by default: the real phase while it runs ("Writing"), what it came to once
   * it is done. Open, it lists the steps that really happened (the stages passed, and the AI's own plan labelled as its own, never
   * as stages the program proved), with the full record and sources one level deeper. There is no N/M and no percentage: the
   * program has no finite list of stages. Anything the reader has to act on is built outside this line. Returns whether Undo was
   * put beside the line.
   */
  buildTaskLine(row: HTMLElement, message: MapChatMessage, task: TaskContext): boolean {
    const running = !!this.host.stage() && this.host.stageMessage() === message;
    const linesOf = (answers: MapChatMessage[]): MapChatLine[] =>
      answers.flatMap(answer =>
        answer.lines.filter(line => !line.imageGroup?.some(block => block.state === "searching")).map(settledLine)
      );
    const foldedOf = (lines: MapChatLine[]): MapChatLine[] =>
      splitChatLines(lines, chatNoteTexts()).results.filter(line => !this.host.needsLook(line));
    const folded = foldedOf(linesOf(task.assistants));
    // The record behind the line keeps everything that was done; the line itself counts only what is not undone.
    const standing = task.assistants.filter(answer => !answer.written?.gone);
    const shown = linesOf(standing);
    const applied = task.assistants.flatMap(answer =>
      answer.plan && answer.plan.state === "applied" && !answer.plan.stale ? [answer.plan] : []
    );
    const basis = summarizeBasis(
      task.assistants.flatMap(answer => answer.lines.flatMap(line => (line.basis ? [line.basis] : [])))
    ).filter(entry => entry.kind !== "outline_only");
    const rounds = task.users.filter(user => user.auto);
    const retries = task.users.filter(user => user.autoRetry);
    const batch = this.host.taskBatch(task);
    const undone = allUndone(task.assistants) && batch?.phase !== "running";
    const flow = this.host.shownFlow(task);
    const hasRecords =
      folded.length > 0 ||
      applied.length > 0 ||
      basis.length > 0 ||
      rounds.length > 0 ||
      retries.length > 0 ||
      !!batch ||
      task.retryOf !== null;
    const undo = message.replyUndo;
    if (!running && !hasRecords && !flow) {
      if (!undo) return false;
      this.host.buildReplyUndo(row.createDiv("vam-map-chat-lines-summary"), undo.token);
      return true;
    }
    const counts = countChatLines(shown, chatNoteTexts());
    const state: ProgressDisclosureState = running
      ? "running"
      : undone
        ? "undone"
        : message.stopped
          ? "stopped"
          : batch
            ? batch.phase
            : retries.length && message.error
              ? "failed"
              : counts.failed
                ? counts.done
                  ? "partial"
                  : "failed"
                : "done";
    const open = message.linesOpen === true;
    const line = createProgressDisclosure(row, {
      id: `${this.host.id()}-task-${task.index}`,
      open,
      state,
      boxCls: `vam-map-chat-task${running ? ` vam-map-chat-progress${message.text ? " is-compact" : ""}` : ""}`,
      buttonCls: "vam-map-chat-lines-toggle",
      onToggle: next => {
        message.linesOpen = next;
        this.host.renderLog();
        // The row was rebuilt, and the button with it: the keyboard goes to its successor.
        this.host.rowOf(message)?.querySelector<HTMLElement>(".vam-map-chat-lines-toggle")?.focus();
      }
    });
    line.head.addClass("vam-map-chat-lines-summary");
    if (running) {
      line.label.addClass("vam-map-chat-progress-stage");
      line.meta.addClass("vam-map-chat-progress-elapsed");
      line.meta.setAttr("aria-hidden", "true");
      this.host.setStageEls({ box: line.box, label: line.label, elapsed: line.meta, slow: null });
      this.host.paintStage();
    } else if (undone) {
      line.label.createSpan({ text: t("ui.map_chat_task_undone") });
    } else if (batch && message.batch?.answers?.some(answer => answer.looking)) {
      // The card was counted before: "1 / 1" while it is looked up again would claim it is done.
      line.label.createSpan({ text: t("ui.map_chat_task_batch_running") });
    } else if (batch?.phase === "done" && message.batch?.answers?.length) {
      // The finding above says it is done; this line only opens the record.
      line.label.createSpan({ text: t("ui.map_chat_task_record") });
    } else if (batch) {
      // A research batch of the task: its own record says how far it is, not the AI's result lines.
      line.label.createSpan({
        text: t(
          batch.phase === "running"
            ? "ui.map_chat_task_batch_running"
            : state === "stopped"
              ? "ui.map_chat_task_stopped"
              : batch.phase === "done"
                ? "ui.map_chat_task_done"
                : batch.phase === "partial"
                  ? "ui.map_chat_task_partial"
                  : "ui.map_chat_task_failed"
        )
      });
      line.label.createSpan({ text: t("ui.map_chat_count_separator") });
      line.label.createSpan({
        cls: "vam-map-chat-lines-counts",
        text: t("ui.map_chat_task_batch_progress_0_1", batch.done, batch.total)
      });
      if (batch.failed) {
        line.label.createSpan({ text: t("ui.map_chat_count_separator") });
        line.label.createSpan({
          cls: "vam-map-chat-count-failed",
          text: t("ui.map_chat_count_failed_0", batch.failed)
        });
      }
    } else {
      line.label.createSpan({
        text: t(
          state === "done"
            ? "ui.map_chat_task_done"
            : state === "stopped"
              ? "ui.map_chat_task_stopped"
              : state === "partial"
                ? "ui.map_chat_task_partial"
                : "ui.map_chat_task_failed"
        )
      });
      const settled = foldedOf(shown).length;
      const plan = applied.find(card => standing.some(answer => answer.plan === card));
      const detail = settled
        ? { done: settled, skipped: 0, failed: 0 }
        : counts.done || counts.skipped || counts.failed
          ? counts
          : null;
      if (detail || plan) {
        line.label.createSpan({ text: t("ui.map_chat_count_separator") });
        if (detail) this.buildCounts(line.label.createSpan("vam-map-chat-lines-counts"), detail);
        else if (plan) this.host.buildPlanSummary(line.label.createSpan("vam-map-chat-lines-counts"), plan);
      }
    }
    if (undo && !running) this.host.buildReplyUndo(line.head, undo.token);
    if (!line.detail) return !!undo && !running;
    this.host.buildTaskDetail(line.detail, message, task, {
      running,
      flow,
      folded,
      applied,
      basis,
      rounds,
      retries,
      batch
    });
    return !!undo && !running;
  }
}
