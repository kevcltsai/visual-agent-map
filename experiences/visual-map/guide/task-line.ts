import { setIcon } from "obsidian";
import { t } from "../../../i18n";

export interface TaskLineState {
  /** Every task in its order; the first is done before the line shows. `go` is missing where there is no place to go to. */
  tasks: readonly { name: string; done: boolean; go?: () => void }[];
  /** The task whose explanation is open now. */
  open?: string;
  listed: boolean;
}

let made = 0;

/** The one line of the first tasks: how many are done, the next one, all of them behind ⌃, and ✕ for no more of it. */
export function drawTaskLine(
  into: HTMLElement,
  { tasks, open, listed }: TaskLineState,
  acts: { list: () => void; end: () => void }
): HTMLElement {
  const box = into.createDiv({ cls: "vam-guide-line", attr: { role: "region" } });
  const press = (el: HTMLElement, run: () => void): void =>
    el.addEventListener("click", event => {
      event.stopPropagation();
      run();
    });
  if (listed) {
    const list = box.createDiv("vam-guide-list");
    for (const { name, done, go } of tasks) {
      const row = list.createEl(go ? "button" : "div", { cls: "vam-guide-row", ...(go ? { type: "button" } : {}) });
      row.toggleClass("is-done", done);
      const mark = row.createSpan({ cls: "vam-guide-mark", attr: { "aria-hidden": "true" } });
      if (done) setIcon(mark, "check");
      row.createSpan({ text: name });
      if (done) row.createSpan({ cls: "vam-sr-only", text: t("ui.guide_done") });
      if (go) press(row, go);
    }
  }
  const line = box.createDiv("vam-guide-now");
  const next = tasks.find(task => !task.done);
  const count = line.createSpan({
    cls: "vam-guide-count",
    text: t("ui.guide_count_0_1", tasks.filter(task => task.done).length, tasks.length)
  });
  count.id = `vam-guide-count-${++made}`;
  // Not an aria-label: Obsidian shows that as a tooltip.
  box.setAttr("aria-labelledby", count.id);
  if (open) {
    const said = line.createSpan("vam-guide-to is-said");
    setIcon(said.createSpan({ cls: "vam-guide-mark", attr: { "aria-hidden": "true" } }), "check");
    said.createSpan({ text: open });
  } else if (!next) line.createSpan({ cls: "vam-guide-to is-said", text: t("ui.guide_all_seen") });
  else {
    const to = line.createEl("button", { cls: "vam-guide-to", attr: { type: "button" } });
    to.createSpan({ cls: "vam-guide-dot", attr: { "aria-hidden": "true" } });
    to.createSpan({ text: next.name });
    press(to, () => next.go?.());
  }
  const icon = (cls: string, name: string, label: string, run: () => void): HTMLElement => {
    const el = line.createEl("button", { cls: `clickable-icon ${cls}`, attr: { type: "button", "aria-label": label } });
    setIcon(el, name);
    press(el, run);
    return el;
  };
  icon(
    "vam-guide-more",
    listed ? "chevron-down" : "chevron-up",
    t(listed ? "ui.guide_fold" : "ui.guide_unfold_0", tasks.length),
    acts.list
  ).setAttr("aria-expanded", String(listed));
  icon("vam-guide-end", "x", t("ui.guide_end"), acts.end);
  return box;
}
