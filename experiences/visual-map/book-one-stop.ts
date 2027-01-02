import type { BookStructure } from "../../core/book-pipeline/structure";
import type { BookPipelineData, PipelineStage } from "../../core/book-pipeline/model";
import { t } from "../../i18n";
import { makeButton } from "./book-bar-button";
import { renderStructureEdit } from "./book-structure-edit-view";
import type { BookBarActions, BookStructureEditView } from "./book-pipeline-ui";

/** One line of the chapter list. */
export interface OneStopRow {
  id: string;
  /** "Preface", "Closing", or the chapter's number. */
  place: string;
  title: string;
  /** Written and proofread: it can be read now. */
  ready: boolean;
  /** A chapter VAM added to the user's own material; `struck`: the user does not want it. */
  added?: { op: string; struck: boolean };
}

/** One of the user's own cards that the plan left out of the book, with the plan's reason. */
export interface OneStopLeftOut {
  op: string;
  title: string;
  why: string;
}

export interface OneStopView {
  /** What the book is about, in one sentence; none when the plan holds no thread. */
  about?: string;
  rows: OneStopRow[];
  leftOut: OneStopLeftOut[];
  /** The changes the panel itself shows or that need no word (each chapter of a book from a title, the closing one). */
  told: string[];
  /** The chapter to read now. */
  first?: string;
}

/** What the one stop draws and what its buttons do. */
export interface OneStopActions {
  view: OneStopView;
  read: (chapterId: string) => void;
  strike: (op: string, on: boolean) => void;
}

/** The first sentence of the book's thread: the plan writes a paragraph, the stop shows one line. */
export function firstSentence(thread: string | undefined): string | undefined {
  const text = thread?.trim();
  if (!text) return undefined;
  return (/^.+?(?:[。！？!?]|\.(?=\s|$))/su.exec(text)?.[0] ?? text).trim();
}

/** The chapter list of the one stop, from the saved run. Pure. */
export function oneStopView(
  data: BookPipelineData,
  structure: BookStructure,
  card: {
    title: (id: string) => string | undefined;
    stage: (id: string) => PipelineStage | undefined;
    role: (id: string) => string | undefined;
    thread?: string;
  }
): OneStopView {
  const edit = data.structureEdit;
  const undone = new Set(edit?.undone ?? []);
  // A book from a title alone: every chapter is VAM's, and a mark on each of them would say nothing.
  const own = !!edit && edit.before.nodes.length > 1;
  const standing = (edit?.applied ?? []).filter(a => !undone.has(a.id));
  // The preface and the closing always belong to a book: they are never "added".
  const adds = new Map(
    standing.flatMap(({ id, op }) =>
      own && op.kind === "add" && op.role !== "closing" && card.role(op.ref) !== "closing" ? [[op.ref, id]] : []
    )
  );
  const leftOut = standing.flatMap(({ id, op, before }) =>
    op.kind === "remove" ? [{ op: id, title: before.title, why: op.reason }] : []
  );
  const struck = new Set(edit?.struck ?? []);
  const isReady = (id: string): boolean => {
    const stage = card.stage(id);
    return stage === "written" || stage === "checked" || stage === "needs-review";
  };
  const [first] = structure.chapters;
  const preface = data.order.find(id => structure.placeOf(id)?.kind === "preface");
  const about = firstSentence(card.thread);
  return {
    ...(about ? { about } : {}),
    rows: [
      ...(preface ? [{ id: preface, place: t("ui.book_place_preface"), title: "", ready: isReady(preface) }] : []),
      ...structure.chapters.map((id, at) => {
        const closing = card.role(id) === "closing";
        const op = adds.get(id);
        return {
          id,
          place: closing ? t("ui.book_role_closing") : String(at + 1),
          title: card.title(id) ?? "",
          ready: isReady(id),
          ...(op ? { added: { op, struck: struck.has(op) } } : {})
        };
      })
    ],
    leftOut,
    told: standing.flatMap(a => (a.op.kind === "add" || a.op.kind === "remove" ? [a.id] : [])),
    ...(first && isReady(first) ? { first } : {})
  };
}

/** The structure changes the chapter list does not show itself. */
function otherChanges(list: BookStructureEditView | undefined, view: OneStopView): BookStructureEditView | undefined {
  if (!list) return undefined;
  const shown = new Set(view.told);
  const items = list.items.filter(item => !shown.has(item.id));
  if (!items.length) return undefined;
  const { notApplied: _notApplied, ...rest } = list;
  return { ...rest, items, active: items.filter(item => !item.undone).length };
}

/** The one stop of a book: chapter 1 is written, the rest is a list; read it, go on, or change something. Plain text only. */
export function renderOneStop(
  bar: HTMLElement,
  { view, read, strike }: OneStopActions,
  actions: BookBarActions,
  changes: BookStructureEditView | undefined,
  /** The keys of the line above: the way on never scrolls away with the chapters. */
  row: HTMLElement
): void {
  const box = bar.createDiv("vam-book-one");
  if (view.about) box.createEl("b", { cls: "vam-book-one-about", text: t("ui.book_one_about_0", view.about) });
  const list = box.createEl("ul", { cls: "vam-book-one-list" });
  for (const { id, place, title, ready, added } of view.rows) {
    const row = list.createEl("li", { cls: "vam-book-one-row" });
    row.dataset.card = id;
    row.createSpan({ cls: "vam-book-one-place", text: place });
    row.createSpan({ cls: "vam-book-one-title", text: title });
    if (ready) row.createSpan({ cls: "vam-book-one-ready", text: t("ui.book_one_ready") });
    if (!added) continue;
    row.createSpan({ cls: "vam-book-one-added", text: t("ui.book_one_added") });
    row.dataset.op = added.op;
    row.toggleClass("is-struck", added.struck);
    const button = makeButton(row, added.struck ? t("ui.undo") : "✕", "vam-book-link vam-book-one-strike", () =>
      strike(added.op, !added.struck)
    );
    button.setAttr("aria-label", t(added.struck ? "ui.book_one_put_back_0" : "ui.book_one_drop_0", title));
  }
  for (const { op, title, why } of view.leftOut) {
    const row = list.createEl("li", { cls: "vam-book-one-row is-struck" });
    row.createSpan({ cls: "vam-book-one-place" });
    const what = row.createDiv("vam-book-one-what");
    what.createSpan({ cls: "vam-book-one-title", text: title });
    if (why) what.createDiv({ cls: "vam-book-one-why", text: why });
    const { undoStructure } = actions;
    if (undoStructure && actions.structureUndo !== "busy")
      makeButton(row, t("ui.undo"), "vam-book-link vam-book-one-strike", () => undoStructure([op])).setAttr(
        "aria-label",
        t("ui.book_one_put_back_0", title)
      );
  }
  const others = otherChanges(changes, view);
  if (others) renderStructureEdit(box, others, actions, t("ui.book_one_others_0", others.active));
  const { first } = view;
  if (first) makeButton(row, t("ui.book_one_read"), "mod-cta vam-book-one-read", () => read(first));
  makeButton(row, t("ui.book_one_go"), `${first ? "" : "mod-cta "}vam-book-confirm`, actions.confirmGate1);
  if (actions.backToPlan) makeButton(row, t("ui.book_one_change"), "vam-book-back-to-plan", actions.backToPlan);
}
