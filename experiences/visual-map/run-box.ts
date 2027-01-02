import { t, type TranslationKey } from "../../i18n";

// One piece of AI work in the stack under the header (run-stack.ts arranges them).

/** What comes first when several are there: what waits for the user, a book at work, other work, what is only left standing. */
export type RunRank = "waits" | "book" | "runs" | "rests";

/** The box of one piece of work: its line, and what stands under it. */
export function runBox(parent: HTMLElement, run: string, rank: RunRank): HTMLElement {
  const box = parent.createDiv("vam-run");
  box.dataset.run = run;
  box.dataset.rank = rank;
  return box;
}

/** The key that opens what stands under a line. The stack answers the press (one choice for every line). */
export function runToggle(row: HTMLElement, label: TranslationKey = "ui.run_details"): HTMLButtonElement {
  const toggle = row.createEl("button", { cls: "vam-run-toggle", text: t(label), attr: { type: "button" } });
  toggle.setAttr("aria-expanded", "false");
  return toggle;
}
