import { getUiLanguage, t, type TranslationKey } from "../../i18n";
import {
  advisoryReasonsOf,
  needsReviewMustReasonOf,
  reasonText,
  severityOf
} from "../../core/book-pipeline/open-issues";
import { AI_AGAIN_EXCLUDED } from "../../core/book-pipeline/machine";
import type { BookProgressModel } from "../../core/book-pipeline/progress";
import {
  bookProofUnfinished,
  effectiveOrder,
  type BookPipelineData,
  type FixAgainPlan,
  type PipelineStage
} from "../../core/book-pipeline/model";

/** One must-fix problem of the book (`nodeId`: its chapter card, absent for a whole-book item). */
export interface BookMustItem {
  source: "ai-proof" | "chapter";
  reason: string;
  problem: string;
  nodeId?: string;
}
/** One must-fix problem as the bar lists it: the chapter, what is wrong in plain words (the interface language, like the rest of the bar), and the chapter to open. */
export interface BookMustView {
  nodeId?: string;
  chapter: string;
  text: string;
}
/** The bar's AI numbers (see {@link aiNumbers}). */
export interface BookAiNumbers {
  fixing: number;
  open: number;
  advisory: number;
  fixed: number;
}
export function mustItemView(item: BookMustItem, titleOf?: (nodeId: string) => string | undefined): BookMustView {
  const chapter = (item.nodeId && titleOf?.(item.nodeId)) || "";
  const sentence = reasonText(item, getUiLanguage());
  return {
    ...(item.nodeId ? { nodeId: item.nodeId } : {}),
    chapter,
    text: item.problem ? `${item.problem} ${sentence}` : sentence
  };
}

/**
 * The bar's AI numbers; "open" counts the must-fix items the closing page lists first (see the runner's `openIssuesOf`), "advisory" the
 * notices it lists after them (an AI source notice, a finished chapter's picture or source notice, a cover that may not fit).
 */
export function aiNumbers(
  data: BookPipelineData,
  order: readonly string[],
  needsReview: number,
  stageOf: (nodeId: string) => PipelineStage | undefined,
  issueOf?: (nodeId: string) => string | undefined
): BookAiNumbers & { must: BookMustItem[] } {
  let fixing = 0;
  let advisory = 0;
  let fixed = 0;
  const must: BookMustItem[] = [];
  const sorted = (items: readonly { reason: string; problem?: string }[], nodeId?: string): void => {
    for (const item of items) {
      if (severityOf({ source: "ai-proof", reason: item.reason }) === "advisory") advisory++;
      else
        must.push({
          source: "ai-proof",
          reason: item.reason,
          problem: item.problem ?? "",
          ...(nodeId ? { nodeId } : {})
        });
    }
  };
  for (const id of order) {
    const notice = issueOf?.(id) ?? "";
    if (/(?:^|\s)cover:off(?=\s|$)/.test(notice)) advisory++;
    // The same rule as the page: a needs-review chapter is must-fix only with a must cause; its picture hints are advisory.
    advisory += advisoryReasonsOf(notice).length;
    const found = stageOf(id) === "needs-review" ? needsReviewMustReasonOf(notice) : undefined;
    if (found !== undefined) must.push({ source: "chapter", reason: found, problem: "", nodeId: id });
    const slot = data.aiProof?.[id];
    if (!slot) continue;
    if (!slot.done && slot.step === "fix") fixing++;
    sorted(slot.open, id);
    if (slot.incomplete) must.push({ source: "ai-proof", reason: "proof_incomplete", problem: "", nodeId: id });
    fixed += slot.fixed;
  }
  if (data.bookProof) {
    sorted(data.bookProof.open);
    if (bookProofUnfinished(data.bookProof)) must.push({ source: "ai-proof", reason: "proof_incomplete", problem: "" });
    fixed += data.bookProof.fixed;
  }
  // Needs-review chapters the live counts know but `stageOf` does not name still count as open, as before.
  const named = order.filter(id => stageOf(id) === "needs-review").length;
  return { fixing, open: must.length + Math.max(0, needsReview - named), advisory, fixed, must };
}

/** The must-fix list of a book that is not finished: one row per problem (chapter, what is wrong), and where to open it. */
export function renderMustList(
  bar: HTMLElement,
  items: readonly BookMustView[],
  openChapter?: (nodeId: string) => void,
  openIssues?: () => void,
  /** What settles them ({@link leftHint}); none while the book is at work. */
  hint: readonly string[] = []
): void {
  const list = bar.createDiv("vam-book-unfinished");
  // No aria-label: Obsidian shows it as a tooltip over the rows, and the title right above says the same.
  list.setAttr("role", "list");
  for (const item of items) {
    const row = list.createDiv("vam-book-unfinished-item");
    row.setAttr("role", "listitem");
    if (item.chapter) row.createEl("b", { cls: "vam-book-unfinished-chapter", text: item.chapter });
    row.createSpan({ cls: "vam-book-unfinished-text", text: item.text });
    const { nodeId } = item;
    // A problem of the whole book has no chapter to open: the closing page explains it.
    const open = nodeId ? openChapter && (() => openChapter(nodeId)) : openIssues;
    if (open) {
      const button = row.createEl("button", {
        cls: "vam-book-unfinished-open",
        text: t(nodeId ? "ui.book_unfinished_open_chapter" : "ui.book_unfinished_open_issue")
      });
      button.addEventListener("click", event => {
        event.stopPropagation();
        open();
      });
    }
  }
  // Opening a chapter settles nothing, so the list says what does.
  for (const text of hint) bar.createDiv({ cls: "vam-book-left-hint", text });
}

/**
 * What makes the must-fix items go away, one line for each kind that is there: a chapter's problem goes with a fix round (only when the
 * round takes a chapter) or a rewrite of that chapter; a whole-book finding only with a fix round, and only before any chapter's text
 * changes; a locked chapter's once it is unlocked. Two kinds nothing in the interface settles today: that is said, not promised.
 */
export function leftHint(
  items: readonly BookMustItem[],
  fixAgain?: Pick<FixAgainPlan, "book" | "chapters" | "retry">
): string[] {
  const settles = (item: BookMustItem): TranslationKey => {
    if (item.reason === "ai_locked" && (item.nodeId ? fixAgain?.chapters : fixAgain?.book))
      return "ui.book_left_hint_locked";
    if (item.nodeId) return fixAgain?.chapters || fixAgain?.retry ? "ui.book_left_hint" : "ui.book_left_hint_rewrite";
    if (item.reason === "proof_incomplete") return "ui.book_left_hint_incomplete";
    return fixAgain?.book && !AI_AGAIN_EXCLUDED.includes(item.reason)
      ? "ui.book_left_hint_book"
      : "ui.book_left_hint_stuck";
  };
  return [...new Set(items.map(settles))].map(key => t(key));
}

/** The progress model of a book that is at work again after it was done: never "finished", nor "press fix again", while it runs. */
export function withWork(model: BookProgressModel, again?: { done: number; total: number }): BookProgressModel {
  const { open } = model.say;
  const say: BookProgressModel["say"] = again
    ? { code: "fixing", act: false, open: open ?? 0, round: again }
    : { code: "updating", act: false };
  return { ...model, say };
}

/** The progress model of a finished run, "unfinished" while a must-fix problem is left. */
export function withUnfinished(
  model: BookProgressModel,
  data: BookPipelineData,
  needsReview: (order: readonly string[]) => number,
  stageOf: (nodeId: string) => PipelineStage | undefined,
  issueOf?: (nodeId: string) => string | undefined
): BookProgressModel {
  // A finished run is "finished" only with no must-fix problem left (the closing page's "to fix"); notices alone never hold it back.
  if (model.say.code === "done" || model.say.code === "done_review") {
    const order = effectiveOrder(data);
    const open = aiNumbers(data, order, needsReview(order), stageOf, issueOf).open;
    const code = open ? "unfinished" : "done";
    if (code !== model.say.code)
      return { ...model, say: { ...model.say, code, act: open > 0, ...(open ? { open } : {}) } };
  }
  return model;
}
