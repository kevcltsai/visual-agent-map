import { t } from "../../i18n";
import {
  createProgressDisclosure,
  type ProgressDisclosure,
  type ProgressDisclosureState
} from "../../ui/progress-disclosure";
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
import type { ChatLiveStage } from "./chat-live-stage";
import { allUndone, replyUndone, standingLines } from "./chat-undone";
import { standingAnswers } from "../../core/map-chat-batch";

import type { ChatPlanCard } from "./chat-plan-card";
import type { ChatReplyBasis } from "./chat-reply-basis";
/** What the line of one task needs from the panel. */
export interface ChatTaskLineHost {
  id(): string;
  stage(): object | null;
  stageMessage(): MapChatMessage | null | undefined;
  setStageEls(els: { box: HTMLElement; label: HTMLElement; elapsed: HTMLElement; slow: null }): void;
  paintStage(): void;
  /** The line of a batch that runs now; its words and seconds change in place. */
  showBatch(els: Parameters<ChatLiveStage["show"]>[0]): void;
  /** Its last run has ended. */
  endBatch(batch: object): void;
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

  private showBatch({ label, meta }: ProgressDisclosure, batch: object, items: TaskBatch["items"]): void {
    meta.addClass("vam-map-chat-progress-elapsed");
    meta.setAttr("aria-hidden", "true");
    this.host.showBatch({ batch, items, label: label.createSpan(), elapsed: meta });
  }
  private buildFailed(label: HTMLElement, failed: number): void {
    if (!failed) return;
    label.createSpan({ text: t("ui.map_chat_count_separator") });
    label.createSpan({ cls: "vam-map-chat-count-failed", text: t("ui.map_chat_count_failed_0", failed) });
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
    const linesOf = (of: (answer: MapChatMessage) => MapChatLine[]): MapChatLine[] =>
      task.assistants.flatMap(answer =>
        of(answer)
          .filter(line => !line.covers && !line.imageGroup?.some(block => block.state === "searching"))
          .map(settledLine)
      );
    const foldedOf = (lines: MapChatLine[]): MapChatLine[] =>
      splitChatLines(lines, chatNoteTexts()).results.filter(line => !this.host.needsLook(line));
    const folded = foldedOf(linesOf(answer => answer.lines));
    // The record behind the line keeps everything that was done; the line itself counts only what is not undone.
    const standing = task.assistants.filter(answer => !replyUndone(answer));
    const shown = linesOf(standingLines);
    const applied = task.assistants.flatMap(answer =>
      answer.plan && answer.plan.state === "applied" && !answer.plan.stale ? [answer.plan] : []
    );
    const rounds = task.users.filter(user => user.auto);
    const retries = task.users.filter(user => user.autoRetry);
    const batch = this.host.taskBatch(task);
    // Findings that were all undone tell nothing of what stands.
    const told = batch?.undone ? null : batch;
    const ranBatch = task.assistants.filter(answer => answer.batch).at(-1)?.batch;
    if (ranBatch && batch?.phase !== "running") this.host.endBatch(ranBatch);
    const undone = allUndone(task.assistants) && batch?.phase !== "running";
    const flow = this.host.shownFlow(task);
    const hasRecords =
      folded.length > 0 ||
      applied.length > 0 ||
      rounds.length > 0 ||
      retries.length > 0 ||
      !!batch ||
      task.retryOf !== null;
    // A task of several replies has a step for each: the newest one that is not taken back yet.
    const undo =
      task.assistants.flatMap(answer => (answer.replyUndo && !answer.written?.gone ? [answer.replyUndo] : [])).at(-1) ??
      (undone ? message.replyUndo : undefined);
    if (!running && !hasRecords && !flow) {
      if (!undo) return false;
      this.host.buildReplyUndo(row.createDiv("vam-map-chat-lines-summary"), undo.token);
      return true;
    }
    const counts = countChatLines(shown, chatNoteTexts());
    // Covers are looked for after the reply has ended: the line must not say done while they are, or when they were cut short.
    const covers = task.assistants.flatMap(answer => (undone ? [] : (answer.covers ?? [])));
    const searching = covers.some(block => block.state === "searching");
    const state: ProgressDisclosureState =
      running || searching
        ? "running"
        : undone
          ? "undone"
          : message.stopped || covers.some(block => block.state === "stopped")
            ? "stopped"
            : told
              ? told.phase
              : (retries.length && message.error) || covers.some(block => block.state === "failed")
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
    } else if (searching) {
      line.label.createSpan({ text: t("ui.map_chat_flow_status_current") });
    } else if (undone) {
      line.label.createSpan({ text: t("ui.map_chat_task_undone") });
    } else if (told && message.batch?.answers?.some(answer => answer.looking)) {
      // The card was counted before: "1 / 1" while it is looked up again would claim it is done.
      const items = message.batch.answers.flatMap(({ id, title, looking }) =>
        looking ? [{ id, title, status: "running" as const }] : []
      );
      this.showBatch(line, message.batch, items);
    } else if (told?.phase === "done" && standingAnswers(message.batch).length) {
      // The finding above says it is done; this line only opens the record.
      line.label.createSpan({ text: t("ui.map_chat_task_record") });
    } else if (told?.phase === "running" && ranBatch) {
      this.showBatch(line, ranBatch, told.items);
      this.buildFailed(line.label, told.failed);
    } else if (told) {
      // A research batch of the task: its own record says how it went, not the AI's result lines.
      line.label.createSpan({
        text: t(
          state === "stopped"
            ? "ui.map_chat_task_stopped"
            : told.phase === "done"
              ? "ui.map_chat_task_done"
              : told.phase === "partial"
                ? "ui.map_chat_task_partial"
                : "ui.map_chat_task_failed"
        )
      });
      this.buildFailed(line.label, told.failed);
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
    // An undone reply says so in the line itself: a button that only says it again is left out.
    if (undo && !running && !undone) this.host.buildReplyUndo(line.head, undo.token);
    if (!line.detail) return !!undo && !running;
    this.host.buildTaskDetail(line.detail, message, task, {
      running,
      flow,
      folded,
      applied,
      rounds,
      retries,
      batch
    });
    return !!undo && !running;
  }
}
