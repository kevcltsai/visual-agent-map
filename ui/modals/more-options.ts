import { t } from "../../i18n";

/** The folded "More options" of a window that opens with one field. */
export interface MoreOptions {
  /** The fields go in here. */
  body: HTMLElement;
  /** Unfolds it: something inside needs the user. */
  open(): void;
  /** Writes what the fields hold now beside the heading, so nobody has to unfold it to know. Empty parts are left out. */
  describe(values: readonly string[]): void;
}

export function moreOptions(parent: HTMLElement): MoreOptions {
  const box = parent.createEl("details", { cls: "vam-more-options" });
  const summary = box.createEl("summary");
  summary.createSpan({ text: t("ui.more_options") });
  const now = summary.createSpan({ cls: "vam-more-options-now" });
  return {
    body: box.createDiv("vam-more-options-body"),
    open: () => {
      box.open = true;
    },
    describe: values => now.setText(values.filter(Boolean).join(" · "))
  };
}
