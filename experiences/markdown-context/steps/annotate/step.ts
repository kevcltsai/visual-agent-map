import { renderTemplate, type StepDefinition } from "../../../../core/step-runner";
import { parseBatchResults, type BatchResult, type BatchTarget } from "../../annotations/model";
import { localDate } from "../../../../core/map-chat-transcript";
import template from "./prompt.md";

export interface AnnotateInput {
  /** The whole note, or excerpts around each target for a long note. */
  note: string;
  mode: "full" | "excerpts";
  targets: readonly BatchTarget[];
  language: string;
  /** The local date (YYYY-MM-DD) the prompt states; absent: today's date from the machine's clock. */
  today?: string;
}

/** Applies every annotation of a note in one call: one result per target (a span or a whole table). Not localized. */
export const annotateStep: StepDefinition<AnnotateInput, BatchResult[]> = {
  id: "markdown.annotate",
  version: 1,
  render: ({ note, mode, targets, language, today }) =>
    renderTemplate(template, {
      language,
      today: `Today's date: ${today ?? localDate(new Date())}.\n\n`,
      mode,
      note: JSON.stringify(note),
      targets: JSON.stringify(
        targets.map(target => ({
          target: target.id,
          kind: target.kind,
          text: target.original,
          annotations: target.annotations.map(item => ({ quote: item.quote, instruction: item.instruction }))
        }))
      )
    }),
  parse: (raw, input) =>
    parseBatchResults(
      raw,
      input.targets.map(target => target.id)
    )
};
