// The left outline of 閱讀模式: the way down to this card, and every card on this level. Pure.
import { t } from "../../../i18n";
import type { LevelTree } from "./level-tree";

export interface OutlineRow {
  kind: "path" | "sibling" | "here" | "more";
  id: string;
  depth: number;
  /** Other cards on this ancestor's level, collapsed. */
  plus: number;
  /** Cards under the current card. */
  kids: number;
  /** Cards left out of a long level. */
  hidden: number;
}

const LONG = 12;
const WINDOW = 5;

/** Path from the root to the parent, then this level. Children of the current card are not listed. */
export function outlineRows(tree: LevelTree, at: string): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const parent = tree.parent(at);
  for (const id of tree.above(at)) {
    const up = tree.parent(id);
    const others = up ? tree.kids(up).filter(kid => kid !== id).length : 0;
    // The parent's other children are the level itself, listed below.
    rows.push({ kind: "path", id, depth: tree.depth(id), plus: id === parent ? 0 : others, kids: 0, hidden: 0 });
  }
  const level = parent ? [...tree.kids(parent)] : [at];
  const shown = windowOf(level, at);
  for (const id of shown) {
    rows.push({
      kind: id === at ? "here" : "sibling",
      id,
      depth: tree.depth(id),
      plus: 0,
      kids: id === at ? tree.kids(id).length : 0,
      hidden: 0
    });
  }
  const hidden = level.length - shown.length;
  if (hidden > 0) rows.push({ kind: "more", id: at, depth: tree.depth(at), plus: 0, kids: 0, hidden });
  return rows;
}

function windowOf(level: readonly string[], at: string): string[] {
  if (level.length <= LONG) return [...level];
  const index = Math.max(0, level.indexOf(at));
  const start = Math.max(0, Math.min(index - WINDOW, level.length - (WINDOW * 2 + 1)));
  return level.slice(start, start + WINDOW * 2 + 1);
}

/** True when the note text holds a Markdown table or an image. */
export function textMarks(text: string): { table: boolean; image: boolean } {
  return {
    table: /^\s*\|.+\|\s*$/m.test(text) && /^\s*\|?\s*:?-{3,}/m.test(text),
    image: /!\[[^\]]*\]\([^)]+\)/.test(text)
  };
}

/** Draws the outline. Every row opens its card; the mark on the current card opens its first child. */
export function drawOutline(
  parent: HTMLElement,
  tree: LevelTree,
  at: string,
  titleOf: (id: string) => string,
  open: (id: string) => void
): HTMLElement {
  const side = parent.createDiv({ cls: "vam-level-outline", attr: { "aria-label": t("ui.level_outline") } });
  side.dataset.scroll = "menu";
  for (const row of outlineRows(tree, at)) {
    if (row.kind === "more") {
      side.createDiv({ cls: "vam-level-outline-more", text: t("ui.level_more_0", row.hidden) });
      continue;
    }
    const button = side.createEl("button", {
      cls: `vam-level-outline-row is-${row.kind}`,
      attr: { type: "button", title: titleOf(row.id) }
    });
    button.dataset.depth = String(Math.min(row.depth, 8));
    button.createSpan({ cls: "vam-level-outline-title", text: titleOf(row.id) });
    if (row.plus) button.createSpan({ cls: "vam-level-outline-plus", text: t("ui.level_plus_0", row.plus) });
    if (row.kind === "here") {
      button.setAttr("aria-current", "true");
      if (row.kids) {
        const mark = button.createSpan({ cls: "vam-level-outline-kids", text: t("ui.level_kids_mark_0", row.kids) });
        mark.addEventListener("click", event => {
          event.stopPropagation();
          const [first] = tree.kids(row.id);
          if (first) open(first);
        });
      }
    }
    button.addEventListener("click", () => open(row.id));
  }
  return side;
}

/** The body without the summary already shown as the lede. */
export function withoutLead(text: string, lead: string): string {
  const body = text.trim();
  const head = lead.trim();
  if (!body || !head) return body;
  if (body === head) return "";
  if (body.startsWith(head)) return body.slice(head.length).trim();
  return body;
}
