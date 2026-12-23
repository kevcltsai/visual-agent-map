// The list of 「相關卡片」, the same on the reading screen and in the small window of 「摘要全開」.
import { t } from "../../../i18n";
import type { RelatedRow, RelatedState } from "./related-cards";

export interface RelatedActions {
  go: (row: RelatedRow) => void;
  again: () => void;
  stop: () => void;
}

export function drawRelatedList(parent: HTMLElement, state: RelatedState | undefined, actions: RelatedActions): void {
  const button = (into: HTMLElement, text: string, run: () => void): HTMLElement => {
    const el = into.createEl("button", { text, attr: { type: "button" } });
    el.addEventListener("click", run);
    return el;
  };
  const say = (text: string): HTMLElement => {
    const line = parent.createDiv({ cls: "vam-related-say", attr: { role: "status" } });
    line.createSpan({ text });
    return line;
  };
  if (!state) return;
  if (state.phase === "busy") {
    // The search can take several seconds before it is "slow": say so from the first paint, with Stop once it is slow.
    if (state.slow) button(say(t("ui.related_finding")), t("ui.related_stop"), actions.stop);
    else say(t("ui.related_finding"));
    return;
  }
  if (state.phase !== "found" || !state.rows.length) {
    const text =
      state.phase === "failed" ? state.text : t(state.phase === "stopped" ? "ui.related_stopped" : "ui.related_none");
    button(say(text), t("ui.related_again"), actions.again);
    return;
  }
  const list = parent.createDiv("vam-related-list");
  list.dataset.scroll = "related";
  for (const row of state.rows) {
    const el = list.createEl("button", { cls: "vam-related-row", attr: { type: "button" } });
    const name = el.createSpan({ cls: "vam-related-name", attr: { dir: "auto" } });
    if (row.root) name.createSpan({ cls: "vam-related-root", text: `${row.root} … ` });
    name.createEl("b", { text: row.card.title });
    el.createSpan({ cls: "vam-related-why", text: row.why, attr: { dir: "auto" } });
    el.createSpan({ cls: "vam-related-map", text: row.card.mapTitle, attr: { dir: "auto" } });
    el.addEventListener("click", () => actions.go(row));
  }
  if (state.old)
    button(parent.createDiv("vam-related-say"), t("ui.related_again"), actions.again).title = t("ui.related_old");
}
