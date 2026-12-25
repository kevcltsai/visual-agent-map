import { t, type TranslationKey } from "../../i18n";
import { makeButton } from "./book-bar-button";
import type { BookBarActions, BookStructureEditView, BookStructureItem } from "./book-pipeline-ui";

const STRUCTURE_KIND_KEY: Record<BookStructureItem["kind"], TranslationKey> = {
  add: "ui.book_struct_kind_add",
  remove: "ui.book_struct_kind_remove",
  merge: "ui.book_struct_kind_merge",
  move: "ui.book_struct_kind_move",
  rename: "ui.book_struct_kind_rename"
};

/**
 * The plan review's structure changes, folded to one line ("N changes · show ▸"); opened, each change with its reason and an undo
 * (no "accept": it changed nothing, owner 2026-12-09). Plain text only: nothing here is rendered as Markdown or HTML.
 */
export function renderStructureEdit(
  bar: HTMLElement,
  view: BookStructureEditView,
  actions: BookBarActions,
  /** The words of the folded line, when they are not "N changes". */
  summary?: string
): void {
  const box = bar.createDiv("vam-book-structure");
  box.setAttr("role", "group");
  box.setAttr("aria-label", t("ui.book_struct_label"));
  const fold = actions.structureFold;
  const busy = actions.structureUndo === "busy";
  // Without a fold state (no view memory) the list shows open, so nothing is hidden behind a button that cannot work.
  const expanded = !fold || fold.expanded || !view.items.length;
  if (view.items.length) {
    const head = box.createDiv("vam-book-structure-head");
    head.createSpan({
      cls: "vam-book-structure-sum",
      text: view.active
        ? (summary ?? t("ui.book_struct_head_0", view.active))
        : view.elsewhere
          ? t("ui.book_struct_head_rest_undone")
          : t("ui.book_struct_head_all_undone")
    });
    if (fold) {
      const toggle = makeButton(
        head,
        t(fold.expanded ? "ui.book_struct_hide" : "ui.book_struct_show"),
        "vam-book-link vam-book-structure-toggle",
        fold.toggle
      );
      toggle.setAttr("aria-expanded", String(fold.expanded));
      toggle.setAttr("aria-controls", "vam-book-structure-list");
    }
  }
  // A merge or removal stands in the length block: the list says so, folded or not, so "all undone" is never read as the whole story.
  if (view.items.length && view.elsewhere)
    box.createDiv({ cls: "vam-book-structure-elsewhere", text: t("ui.book_struct_elsewhere_0", view.elsewhere) });
  if (!expanded) return;
  const list = box.createDiv("vam-book-structure-list");
  list.id = "vam-book-structure-list";
  const mayUndo = !!actions.undoStructure;
  for (const item of view.items) {
    const row = list.createDiv(`vam-book-structure-row${item.undone ? " is-undone" : ""}`);
    row.dataset.op = item.id;
    row.createSpan({ cls: `vam-book-structure-kind is-${item.kind}`, text: t(STRUCTURE_KIND_KEY[item.kind]) });
    const what = row.createDiv("vam-book-structure-what");
    what.createSpan({ cls: "vam-book-structure-text", text: item.text });
    if (item.undone) what.createSpan({ cls: "vam-book-structure-undone", text: ` ${t("ui.book_struct_undone")}` });
    const why = what.createDiv("vam-book-structure-why");
    if (item.reason) why.createSpan({ text: item.reason });
    if (item.archivedPath && actions.openArchived) {
      const path = item.archivedPath;
      const open = actions.openArchived;
      makeButton(why, t("ui.book_struct_open_archived"), "vam-book-link vam-book-structure-archived", () => open(path));
    }
    const dependents = item.undone ? [] : item.dependents;
    if (dependents.length) {
      const note = what.createDiv("vam-book-structure-dep");
      note.id = `vam-book-structure-dep-${item.id}`;
      note.setText(
        t(
          "ui.book_struct_dep_0",
          dependents.map(d => `${t(STRUCTURE_KIND_KEY[d.kind])}「${d.title}」`).join(t("ui.book_struct_join"))
        )
      );
    }
    if (!item.undone && mayUndo) {
      const undo = makeButton(row, t("ui.book_struct_undo"), "vam-book-structure-undo", () =>
        actions.undoStructure?.([item.id])
      );
      undo.setAttr("aria-label", t("ui.book_struct_undo_0", item.text));
      if (dependents.length) undo.setAttr("aria-describedby", `vam-book-structure-dep-${item.id}`);
      if (busy) undo.setAttr("disabled", "true");
    }
  }
  const na = view.notApplied;
  if (na) {
    const lines: string[] = [];
    if (na.overCap) lines.push(t("ui.book_struct_over_cap"));
    const reasons = [
      ...(na.locked ? [t("ui.book_struct_why_locked")] : []),
      ...(na.other ? [t("ui.book_struct_why_rules")] : [])
    ];
    if (reasons.length)
      lines.push(t("ui.book_struct_skipped_0_1", na.locked + na.other, reasons.join(t("ui.book_struct_join"))));
    for (const line of lines) list.createDiv("vam-book-structure-skipped").setText(line);
  }
  if (actions.structureUndo === "busy") {
    const line = list.createDiv("vam-book-structure-status");
    line.setAttr("role", "status");
    line.setText(t("ui.book_struct_busy"));
  } else if (actions.structureUndo === "failed") {
    const line = list.createDiv("vam-book-structure-status is-failed");
    line.setAttr("role", "status");
    line.setText(t("ui.book_struct_failed"));
  }
}
