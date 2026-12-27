import { t } from "../../i18n";

/** A tree the picker offers. */
export interface PickableTree {
  rootId: string;
  title: string;
  kind: "issue" | "knowledge";
}

/** The cards of a map as far as the picker cares. */
export interface PickerNode {
  id: string;
  parentId: string | null;
  title: string;
}

/**
 * The trees a run can take: a root with cards below it, and a root without any that is a final question. A tree of a
 * question flow (`isQuestionRoot`) is an issue tree; every other one is a knowledge tree.
 */
export function pickableTrees(
  nodes: readonly PickerNode[],
  isQuestionRoot: (id: string) => boolean,
  isFinalQuestion: (id: string) => boolean
): PickableTree[] {
  const parents = new Set(nodes.flatMap(node => (node.parentId ? [node.parentId] : [])));
  return nodes
    .filter(node => node.parentId === null && (parents.has(node.id) || isFinalQuestion(node.id)))
    .map(node => ({ rootId: node.id, title: node.title, kind: isQuestionRoot(node.id) ? "issue" : "knowledge" }));
}

/** The roots ticked when the picker opens: the trees of the selected cards, or all of them when no card of a tree is selected. */
export function pickedFirst(
  nodes: readonly PickerNode[],
  trees: readonly PickableTree[],
  selected: Iterable<string>
): string[] {
  const parents = new Map(nodes.map(node => [node.id, node.parentId]));
  const roots = new Set<string>();
  for (let id of selected) {
    for (let steps = nodes.length; parents.get(id) && steps > 0; steps--) id = parents.get(id)!;
    roots.add(id);
  }
  const all = trees.map(tree => tree.rootId);
  const own = all.filter(id => roots.has(id));
  return own.length ? own : all;
}

export interface TreePickerOptions {
  /** The heading and the start button's text (the caller names the run). */
  title: string;
  buttonText: string;
  trees: readonly PickableTree[];
  /** Trees that show a tab now: listed, and to be put back on their original first. */
  onTab?: readonly PickableTree[];
  /** The roots that are ticked when it opens. */
  picked: readonly string[];
  /** The start button: the ticked roots, in the map's order. */
  onStart(rootIds: string[]): void;
  /** A tick changed: the view marks the trees' areas. */
  onPick?(rootIds: string[]): void;
  /** Closed for any reason, after the focus went back to the anchor. */
  onClose?(): void;
}

export interface TreePicker {
  el: HTMLElement;
  /** The button the picker hangs under, after a repaint replaced it. */
  setAnchor(anchor: HTMLElement): void;
  /** Removes the picker and returns the focus to the anchor; later calls do nothing. */
  close(): void;
}

const TITLE_ID = "vam-tree-picker-title";

/**
 * A small window under `anchor`: one ticked row per tree (title and kind) and a start button, disabled when nothing is ticked.
 * Esc closes it without running; the caller closes it for a click outside or another map.
 */
export function openTreePicker(host: HTMLElement, anchor: HTMLElement, options: TreePickerOptions): TreePicker {
  let closed = false;
  let current = anchor;
  const el = host.createDiv("vam-tree-picker");
  el.setAttr("role", "dialog");
  // Named by its own title: Obsidian shows an aria-label as a tooltip, the same words a second time.
  el.setAttr("aria-labelledby", TITLE_ID);
  el.createEl("b", { text: options.title, cls: "vam-tree-picker-title", attr: { id: TITLE_ID } });
  const boxes: Array<{ box: HTMLInputElement; rootId: string }> = [];
  const ticked = (): string[] => boxes.filter(item => item.box.checked).map(item => item.rootId);
  const start = el.createEl("button", { text: options.buttonText, cls: "mod-cta vam-tree-picker-start" });
  const paint = (): void => {
    start.disabled = !ticked().length;
  };
  const changed = (): void => {
    paint();
    options.onPick?.(ticked());
  };
  for (const tree of options.trees) {
    const row = el.createEl("label", { cls: "vam-tree-picker-row" });
    const box = row.createEl("input", { type: "checkbox" });
    box.checked = options.picked.includes(tree.rootId);
    box.dataset.rootId = tree.rootId;
    row.createSpan({ text: tree.title, cls: "vam-tree-picker-name" });
    row.createEl("small", { text: t(tree.kind === "issue" ? "ui.tree_kind_analysis" : "ui.tree_kind_topdown") });
    box.addEventListener("change", changed);
    boxes.push({ box, rootId: tree.rootId });
    el.insertBefore(row, start);
  }
  for (const tree of options.onTab ?? []) {
    const row = el.createEl("label", { cls: "vam-tree-picker-row is-disabled" });
    const box = row.createEl("input", { type: "checkbox" });
    box.disabled = true;
    row.createSpan({ text: tree.title, cls: "vam-tree-picker-name" });
    row.createEl("small", { text: t("ui.tree_pick_on_tab") });
    el.insertBefore(row, start);
  }
  const close = (): void => {
    if (closed) return;
    closed = true;
    el.remove();
    current.focus();
    options.onClose?.();
  };
  start.addEventListener("click", event => {
    event.stopPropagation();
    const ids = ticked();
    if (!ids.length) return;
    close();
    options.onStart(ids);
  });
  el.addEventListener("keydown", event => {
    if (closed || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  paint();
  boxes[0]?.box.focus();
  return {
    el,
    setAnchor(next) {
      current = next;
    },
    close
  };
}
