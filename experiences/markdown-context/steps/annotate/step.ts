import { renderTemplate, type StepDefinition } from "../../../../core/step-runner";
import { parseBatchResults, type BatchResult, type BatchTarget } from "../../annotations/model";
import template from "./prompt.md";

export interface AnnotateInput {
  /** The whole note, or excerpts around each target for a long note. */
  note: string;
  mode: "full" | "excerpts";
  targets: readonly BatchTarget[];
  language: string;
}

/** Applies every annotation of a note in one call: one result per target (a span or a whole table). Not localized. */
export const annotateStep: StepDefinition<AnnotateInput, BatchResult[]> = {
  id: "markdown.annotate",
  version: 1,
  render: ({ note, mode, targets, language }) =>
    renderTemplate(template, {
      language,
      mode: mode === "full" ? "the whole note" : "excerpts around each target; […] marks skipped text",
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
