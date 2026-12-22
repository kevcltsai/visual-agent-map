import { cardFailure } from "../../ai/plain-error";
import { t } from "../../i18n";
import type { Note } from "../../repository";

interface ErrorButtons {
  button(parent: HTMLElement, text: string, press: () => void): HTMLElement;
}

/** Adds why the last run on a card failed: from its note, or from the run itself where the note could not be written. */
export function collectFailure(
  runs: { failures?: { of(path: string): string | undefined } },
  path: string,
  note: Pick<Note, "status" | "lastError"> | undefined,
  reasons: string[],
  technical: string[]
): void {
  const raw = runs.failures?.of(path) ?? (note?.status === "error" ? note.lastError : "");
  if (!raw) return;
  const failure = cardFailure(raw);
  reasons.push(failure.text);
  if (failure.technical) technical.push(failure.technical);
}

/** What a card with a failure says: the plain reason, the raw text folded away, and the way to report it. */
export function paintCardError(
  card: HTMLElement,
  reasons: readonly string[],
  technical: readonly string[],
  parts: ErrorButtons,
  feedback?: { available: boolean; report(raw: string): void }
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
  if (feedback?.available)
    parts
      .button(card, t("ui.feedback_report_this"), () => feedback.report(raw || reasons[0]))
      .addClass("vam-card-error-report");
}
