import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import type { RawAiEdit } from "../../book-pipeline/ai-fix";
import { singleLine } from "../../book-pipeline/text";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { arrayOf, fail, languageInstruction, overBudget, parseJson, recordOf, type BookStepBase } from "./base";
import { runPlanStep } from "./run";
import template from "./chapter-read.md";

export const CHAPTER_READ_MAX_EDITS = 30;

/** One card of the chapter under the read-through: the page or a section, with its scope lines and its text (no pictures, no notes). */
export interface ChapterReadCard {
  number: number;
  title: string;
  role: "page" | "section";
  owns: readonly string[];
  leaves: readonly { topic: string; to: string }[];
  text: string;
}
/** What the author is asked at the read-through: the chapter page and its sections, once the sections are written. */
export interface ChapterReadRequest extends BookStepBase {
  cards: readonly ChapterReadCard[];
}

export const CHAPTER_READ_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          card: { type: "integer", minimum: 1 },
          quote: { type: "string" },
          replacement: { type: "string" }
        },
        required: ["id", "card", "quote", "replacement"]
      }
    }
  },
  required: ["edits"]
};

/** Reads `edits` and nothing else, coerced and capped (`card` becomes the edit's `chapter`); whether one may be applied is `applyAiEdits`' decision (cut-only). */
export function parseChapterRead(raw: string): RawAiEdit[] {
  const value = parseJson(raw);
  return arrayOf(value.edits, "edits")
    .slice(0, CHAPTER_READ_MAX_EDITS)
    .map((entry, index): RawAiEdit => {
      const item = recordOf(entry, "edit");
      const card = item.card;
      return {
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `E${index + 1}`,
        ...(typeof card === "number" && Number.isInteger(card) ? { chapter: card } : {}),
        quote: typeof item.quote === "string" ? item.quote.trim() : "",
        replacement: typeof item.replacement === "string" ? item.replacement.trim() : ""
      };
    });
}

/** The read-through by the author model: one text-only call per chapter page, no web. */
export const chapterReadStep: StepDefinition<ChapterReadRequest, RawAiEdit[]> = {
  id: "book-pipeline.chapter-read",
  version: 1,
  render: request =>
    renderTemplate(template, {
      languageInstruction: languageInstruction(request.language, request.cards[0]?.text ?? ""),
      cards: JSON.stringify(
        request.cards.map(card => ({
          number: card.number,
          title: singleLine(card.title, 200),
          role: card.role,
          owns: card.owns.map(own => singleLine(own, 200)),
          leaves: card.leaves.map(leave => `${singleLine(leave.topic, 200)} -> ${singleLine(leave.to, 200)}`),
          text: card.text
        }))
      )
    }),
  schema: CHAPTER_READ_SCHEMA,
  policy: (prompt, request) => {
    if (request.cards.length < 2) fail("A read-through needs a chapter page and a section");
    if (!request.cards.some(card => card.text.trim())) fail("A read-through needs the chapter text");
    overBudget(prompt, CHAPTER_READ_SCHEMA);
  },
  parse: raw => parseChapterRead(raw)
};

export function runChapterRead(
  aiCalls: AiCalls,
  request: ChapterReadRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<RawAiEdit[]> {
  return runPlanStep(aiCalls, chapterReadStep, request, { ...run, topic: "Book pipeline chapter read-through" });
}
