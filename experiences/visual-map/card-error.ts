import { t } from "../../i18n";
import type { CardFailure } from "./card-run-state";

interface ErrorButtons {
  button(parent: HTMLElement, text: string, press: () => void): HTMLElement;
}

/** What a card with a failure says: the plain reason, the raw text folded away, and the way to report it. */
export function paintCardError(
  card: HTMLElement,
  { reasons, technical }: CardFailure,
  parts: ErrorButtons,
  report: (() => void) | undefined
): void {
  if (!reasons.length) return;
  const error = card.createEl("p", { cls: "vam-card-error", text: reasons[0] });
  error.setAttr("title", reasons.join("\n"));
  const raw = technical.join("\n\n");
  if (raw) {
    const more = card.createEl("details", { cls: "vam-card-error-details" });
    more.createEl("summary", { text: t("ui.technical_details") });
    more.createEl("pre", { text: raw });
    parts.button(more, t("ui.copy_technical_details"), () => {
      void navigator.clipboard?.writeText(raw);
    });
  }
  if (report) parts.button(card, t("ui.feedback_report_this"), report).addClass("vam-card-error-report");
}
