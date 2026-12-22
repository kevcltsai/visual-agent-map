import { getUiLanguage, t } from "../../i18n";
import {
  advisoryReasonsOf,
  needsReviewMustReasonOf,
  reasonText,
  severityOf
} from "../../core/book-pipeline/open-issues";
import type { BookProgressModel } from "../../core/book-pipeline/progress";
import {
  bookProofUnfinished,
  effectiveOrder,
  type BookPipelineData,
  type PipelineStage
} from "../../core/book-pipeline/model";

/** One must-fix problem of the book (`nodeId`: its chapter card, absent for a whole-book item). */
export interface BookMustItem {
  source: "ai-proof" | "chapter";
  reason: string;
  problem: string;
  nodeId?: string;
}
/** One must-fix problem as the bar lists it: the chapter, what is wrong in plain words (the book's language), and the chapter to open. */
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
export function mustItemView(
  item: BookMustItem,
  data: BookPipelineData,
  titleOf?: (nodeId: string) => string | undefined
): BookMustView {
  const language = data.language ?? getUiLanguage();
  const chapter = (item.nodeId && titleOf?.(item.nodeId)) || "";
  const sentence = reasonText(item, language);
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

/** The must-fix list of a book that is not finished: one row per problem (chapter, what is wrong), and the chapter to open. */
export function renderMustList(
  bar: HTMLElement,
  items: readonly BookMustView[],
  openChapter?: (nodeId: string) => void
): void {
  const list = bar.createDiv("vam-book-unfinished");
  list.setAttr("role", "list");
  list.setAttr("aria-label", t("ui.book_bar_unfinished_0", items.length));
  for (const item of items) {
    const row = list.createDiv("vam-book-unfinished-item");
    row.setAttr("role", "listitem");
    if (item.chapter) row.createEl("b", { cls: "vam-book-unfinished-chapter", text: item.chapter });
    row.createSpan({ cls: "vam-book-unfinished-text", text: item.text });
    const { nodeId } = item;
    if (nodeId && openChapter) {
      const button = row.createEl("button", {
        cls: "vam-book-unfinished-open",
        text: t("ui.book_unfinished_open_chapter")
      });
      button.addEventListener("click", event => {
        event.stopPropagation();
        openChapter(nodeId);
      });
    }
  }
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
    const { open, must } = aiNumbers(data, order, needsReview(order), stageOf, issueOf);
    const code = open ? "unfinished" : "done";
    // A proofread chapter with a problem left is not "done" in the proofread stage either: "4/4" would read as nothing left.
    const left = model.cards.filter(
      card => card.proof.state === "on" && must.some(item => item.nodeId === card.nodeId)
    ).length;
    const stages = left
      ? model.stages.map(cell =>
          cell.key === "proof"
            ? { ...cell, state: "warn" as const, done: cell.done - left, warn: cell.warn + left }
            : cell
        )
      : model.stages;
    if (code !== model.say.code)
      return { ...model, stages, say: { ...model.say, code, act: open > 0, ...(open ? { open } : {}) } };
  }
  return model;
}
