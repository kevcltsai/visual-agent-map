import { getUiLanguage, t } from "../../i18n";
import {
  advisoryReasonsOf,
  needsReviewMustReasonOf,
  reasonText,
  severityOf
} from "../../core/book-pipeline/open-issues";
import { checkUnfinished, shownProof, statusSkipped, type BookItemRef } from "../../core/book-pipeline/ai-round";
import type { BookProgressModel } from "../../core/book-pipeline/progress";
import {
  effectiveOrder,
  type AiProofOpen,
  type AiProofState,
  type BookPipelineData,
  type PipelineStage
} from "../../core/book-pipeline/model";
import type { FixAgainPlan } from "../../core/book-pipeline/round-plan";

/** One must-fix problem of the book (`nodeId`: its chapter card, absent for a whole-book item). */
export interface BookMustItem {
  source: "ai-proof" | "chapter";
  reason: string;
  problem: string;
  nodeId?: string;
  /** What "skip" names. */
  ref: BookItemRef;
  /** The reader skipped it: it is no longer counted as left. */
  skipped?: true;
}
/** One must-fix problem as the bar lists it: the chapter, what is wrong in plain words (the interface language, like the rest of the bar), and the chapter to open. */
export interface BookMustView {
  nodeId?: string;
  chapter: string;
  text: string;
  ref: BookItemRef;
  skipped?: true;
}
/** The bar's AI numbers (see {@link aiNumbers}). */
export interface BookAiNumbers {
  fixing: number;
  open: number;
  advisory: number;
  fixed: number;
  /** The reader skipped a proofread that did not finish: the book is written, but never reads as finished. */
  unchecked?: true;
}
export function mustItemView(item: BookMustItem, titleOf?: (nodeId: string) => string | undefined): BookMustView {
  const chapter = (item.nodeId && titleOf?.(item.nodeId)) || "";
  const sentence = reasonText(item, getUiLanguage());
  return {
    ...(item.nodeId ? { nodeId: item.nodeId } : {}),
    chapter,
    text: item.problem ? `${item.problem} ${sentence}` : sentence,
    ref: item.ref,
    ...(item.skipped ? { skipped: true as const } : {})
  };
}

/**
 * The bar's AI numbers; "open" counts the must-fix items the closing page lists first (see the runner's `openIssuesOf`), "advisory" the
 * notices it lists after them (an AI source notice, a finished chapter's picture or source notice, a cover that may not fit, anything the
 * reader skipped). `items` are the must-fix problems in book order, the skipped ones among them.
 */
export function aiNumbers(
  data: BookPipelineData,
  order: readonly string[],
  needsReview: number,
  stageOf: (nodeId: string) => PipelineStage | undefined,
  issueOf?: (nodeId: string) => string | undefined
): BookAiNumbers & { items: BookMustItem[] } {
  let fixing = 0;
  let advisory = 0;
  let fixed = 0;
  const items: BookMustItem[] = [];
  const add = (item: Omit<BookMustItem, "skipped">, skipped: boolean | undefined): void => {
    if (skipped) advisory++;
    items.push({ ...item, ...(skipped ? { skipped: true as const } : {}) });
  };
  const findings = (open: readonly AiProofOpen[], own: { nodeId?: string }): void => {
    for (const { id, quote, reason, problem, skipped } of open) {
      if (severityOf({ source: "ai-proof", reason }) === "advisory") advisory++;
      else
        add(
          { source: "ai-proof", reason, problem: problem ?? "", ...own, ref: { kind: "open", ...own, id, quote } },
          skipped
        );
    }
  };
  const proofread = (saved: AiProofState, own: { nodeId?: string }): void => {
    const slot = shownProof(saved);
    findings(slot.open, own);
    if (checkUnfinished(slot)) {
      const reason = slot.stale ? "proof_stale" : "proof_incomplete";
      add({ source: "ai-proof", reason, problem: "", ...own, ref: { kind: "check", ...own } }, slot.skipped);
    }
    fixed += slot.fixed;
  };
  for (const id of order) {
    const notice = issueOf?.(id) ?? "";
    if (/(?:^|\s)cover:off(?=\s|$)/.test(notice)) advisory++;
    // The same rule as the page: a needs-review chapter is must-fix only with a must cause; its picture hints are advisory.
    advisory += advisoryReasonsOf(notice).length;
    // A failed chapter being done again still counts until it is.
    const redo = data.redoing?.[id];
    const found = redo || stageOf(id) === "needs-review" ? needsReviewMustReasonOf(redo?.issue ?? notice) : undefined;
    if (found !== undefined)
      add(
        {
          source: "chapter",
          reason: found,
          problem: "",
          nodeId: id,
          ref: { kind: "status", nodeId: id, issue: notice }
        },
        statusSkipped(data, id, notice)
      );
    const slot = redo?.proof ?? data.aiProof?.[id];
    if (!slot) continue;
    if (!slot.done && slot.step === "fix") fixing++;
    proofread(slot, { nodeId: id });
  }
  if (data.bookProof) proofread(data.bookProof, {});
  // Needs-review chapters the live counts know but `stageOf` does not name still count as open, as before.
  const named = order.filter(id => stageOf(id) === "needs-review").length;
  return {
    fixing,
    open: items.filter(item => !item.skipped).length + Math.max(0, needsReview - named),
    advisory,
    fixed,
    ...(items.some(item => item.skipped && item.ref.kind === "check") ? { unchecked: true as const } : {}),
    items
  };
}

/** What the rows of the must-fix list do. */
export interface MustListActions {
  openChapter?: (nodeId: string) => void;
  /** Opens the closing page: a problem of the whole book has no chapter to open. */
  openIssues?: () => void;
  /** Leaves one thing as it is, or takes that back; `recent`: skipped just now, so its row stays with the way back. Absent while the book is at work. */
  skip?: {
    set: (ref: BookItemRef, on: boolean) => void;
    recent: (ref: BookItemRef) => boolean;
    /** The same for all of them at once; `all`: what "skip all" skipped just now, told in one line with the way back. */
    setAll?: (refs: readonly BookItemRef[], on: boolean) => void;
    all?: readonly BookItemRef[];
  };
  /** Whether the reader unfolded a long list, and how far it was scrolled (`top`); kept while this map is open. */
  unfold?: { open: boolean; top: number };
}
/** A long list would cover the map: this many of what is left stand there, the rest one press further. */
const FIRST_ROWS = 3;
/** How many rows stand there while the list is folded: up to the third one left, all when a single one would be hidden. */
function foldedRows(items: readonly BookMustView[]): number {
  let left = 0;
  const end = items.findIndex(item => !item.skipped && ++left === FIRST_ROWS) + 1;
  return end && items.slice(end).filter(item => !item.skipped).length > 1 ? end : items.length;
}
/** The rows the list shows: what is left, and what was skipped just now. */
export const mustRows = (items: readonly BookMustView[] | undefined, actions: MustListActions): BookMustView[] =>
  (items ?? []).filter(item => !item.skipped || actions.skip?.recent(item.ref));

/** The must-fix list of a book that is not finished: one row per problem (chapter, what is wrong), where to open it, and a way to leave it. */
export function renderMustList(
  bar: HTMLElement,
  items: readonly BookMustView[],
  actions: MustListActions,
  /** What settles the ones neither button does ({@link leftHint}). */
  hint?: string
): void {
  const button = (row: HTMLElement, cls: string, text: string, run: () => void): void => {
    row.createEl("button", { cls, text }).addEventListener("click", event => {
      event.stopPropagation();
      run();
    });
  };
  // All at once stands above the rows: a long list would push it out of sight.
  const { skip: skipping } = actions;
  const all = skipping?.all ?? [];
  const left = items.filter(item => !item.skipped);
  if (skipping?.setAll && (all.length || left.length > 1)) {
    const { setAll } = skipping;
    const row = bar.createDiv("vam-book-unfinished-all");
    if (left.length > 1)
      button(row, "vam-book-link vam-book-unfinished-skip-all", t("ui.book_item_skip_all", left.length), () =>
        setAll(
          left.map(item => item.ref),
          true
        )
      );
    else {
      row.createSpan({ cls: "vam-book-unfinished-skipped", text: t("ui.book_item_skipped_all_0", all.length) });
      button(row, "vam-book-link vam-book-unfinished-undo", t("ui.book_item_unskip"), () => setAll(all, false));
    }
  }
  if (!items.length) return;
  const list = bar.createDiv("vam-book-unfinished");
  // No aria-label: Obsidian shows it as a tooltip over the rows, and the title right above says the same.
  list.setAttr("role", "list");
  const rest: HTMLElement[] = [];
  const first = foldedRows(items);
  for (const [i, item] of items.entries()) {
    const row = list.createDiv(`vam-book-unfinished-item${item.skipped ? " is-skipped" : ""}`);
    row.setAttr("role", "listitem");
    if (i >= first) rest.push(row);
    if (item.chapter) row.createEl("b", { cls: "vam-book-unfinished-chapter", text: item.chapter });
    row.createSpan({ cls: "vam-book-unfinished-text", text: item.text });
    const { nodeId, ref } = item;
    const { skip, openChapter, openIssues } = actions;
    if (item.skipped) {
      row.createSpan({ cls: "vam-book-unfinished-skipped", text: t("ui.book_item_skipped") });
      if (skip)
        button(row, "vam-book-link vam-book-unfinished-undo", t("ui.book_item_unskip"), () => skip.set(ref, false));
      continue;
    }
    const open = nodeId ? openChapter && (() => openChapter(nodeId)) : openIssues;
    if (open)
      button(
        row,
        "vam-book-unfinished-open",
        t(nodeId ? "ui.book_unfinished_open_chapter" : "ui.book_unfinished_open_issue"),
        open
      );
    if (skip) button(row, "vam-book-link vam-book-unfinished-skip", t("ui.book_item_skip"), () => skip.set(ref, true));
  }
  if (rest.length) {
    const unfold = actions.unfold ?? { open: false, top: 0 };
    const more = bar.createEl("button", { cls: "vam-book-link vam-book-unfinished-more", attr: { type: "button" } });
    const others = items.slice(first).filter(item => !item.skipped).length;
    const draw = (): void => {
      for (const row of rest) row.hidden = !unfold.open;
      more.setText(unfold.open ? t("ui.collapse") : t("ui.book_left_more_0", others));
      more.setAttr("aria-expanded", String(unfold.open));
    };
    more.addEventListener("click", event => {
      event.stopPropagation();
      unfold.open = !unfold.open;
      draw();
    });
    draw();
    // The bar is drawn anew after each skip: the reader stays at the row they were at.
    list.scrollTop = unfold.top;
    list.addEventListener("scroll", () => {
      unfold.top = list.scrollTop;
    });
  }
  if (hint) bar.createDiv({ cls: "vam-book-left-hint", text: hint });
}

/** The one line for what neither the round nor its button settles: a locked chapter first, else what only the reader can change. */
export function leftHint(plan: Pick<FixAgainPlan, "locked" | "self">): string | undefined {
  if (plan.locked) return t(plan.self ? "ui.book_left_hint_both" : "ui.book_left_hint_locked");
  return plan.self ? t("ui.book_left_hint_self") : undefined;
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
    const { open, unchecked } = aiNumbers(data, order, needsReview(order), stageOf, issueOf);
    const code = open ? "unfinished" : unchecked ? "unchecked" : "done";
    if (code !== model.say.code)
      return { ...model, say: { ...model.say, code, act: open > 0, ...(open ? { open } : {}) } };
  }
  return model;
}
