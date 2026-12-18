import { neutralizeAiMarkdown } from "../../../ai/markdown-neutralize";
import { instructionLanguageOf } from "../../../i18n";
import { singleLine } from "../../book-pipeline/text";
import { newDestinations } from "../../plain-language/links";
import { newNumbers } from "../../plain-language/numbers";
import { PLAIN_INSTRUCTION_MAX } from "../../plain-language/tabs";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import {
  arrayOf,
  fail,
  languageInstruction,
  overBudget,
  parseJson,
  recordOf,
  type BookStepBase
} from "../book-pipeline/base";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";
import previewOffEn from "./preview-off.en.md";
import previewOffZh from "./preview-off.zh.md";
import previewOnEn from "./preview-on.en.md";
import previewOnZh from "./preview-on.zh.md";

/** Most cards one call rewrites (a 63-card tree is about 9 calls). */
export const PLAIN_LANGUAGE_CARDS = 7;
const SUMMARY_MAX = 600;
const PREVIEW_MAX = 1800;

export interface PlainLanguageCard {
  id: string;
  title: string;
  parentId: string | null;
  /** The original summary and preview: the only things the rewrite may say. */
  summary: string;
  preview: string;
}
export interface PlainLanguageRequest extends BookStepBase {
  title: string;
  /** The 語氣說明 of the tab. It is data for the AI; the step cuts it to {@link PLAIN_INSTRUCTION_MAX}. */
  style: string;
  /** Whether the preview is rewritten too. */
  rewritePreview: boolean;
  cards: readonly PlainLanguageCard[];
}
export interface PlainLanguageText {
  summary: string;
  preview: string;
}
/** The text of every card that came back whole and passed the number check, by card id; `rejected` holds the ids that did not and why. */
export interface PlainLanguageReply {
  texts: Map<string, PlainLanguageText>;
  rejected: Map<string, "numbers" | "links" | "empty">;
  /** What stopped a card: the numbers or links the plain text had and the original did not. */
  blocked?: Map<string, string[]>;
}

export const PLAIN_LANGUAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: { type: "string" }, summary: { type: "string" }, preview: { type: "string" } },
        required: ["card", "summary", "preview"]
      }
    }
  },
  required: ["cards"]
};

const zh = (request: PlainLanguageRequest): boolean => instructionLanguageOf(request.language) === "zh";
/** No comment opener survives, so the text can never open or close a marker of the note. */
const noComment = (text: string): string => text.replace(/<!--/g, "<\u200b!--");
const cleanStyle = (style: string): string => singleLine(style, PLAIN_INSTRUCTION_MAX);

export const plainLanguageStep: StepDefinition<PlainLanguageRequest, PlainLanguageReply> = {
  id: "plain-language",
  version: 1,
  render: request => {
    const codes = new Map(request.cards.map((card, index) => [card.id, `n${index + 1}`]));
    const previewRule = (
      request.rewritePreview ? (zh(request) ? previewOnZh : previewOnEn) : zh(request) ? previewOffZh : previewOffEn
    ).trim();
    return renderTemplate(zh(request) ? promptZh : promptEn, {
      languageInstruction: languageInstruction(
        request.language,
        request.cards.map(card => `${card.title}\n${card.summary}`).join("\n")
      ),
      title: JSON.stringify(singleLine(request.title, 120)),
      style: JSON.stringify(cleanStyle(request.style)),
      previewRule,
      cards: JSON.stringify(
        request.cards.map(card => ({
          card: codes.get(card.id),
          title: singleLine(card.title, 120),
          parent: codes.get(card.parentId ?? "") ?? "",
          summary: card.summary,
          ...(request.rewritePreview ? { preview: card.preview.slice(0, PREVIEW_MAX) } : {})
        }))
      )
    });
  },
  schema: PLAIN_LANGUAGE_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) fail("No cards to rewrite");
    overBudget(prompt, PLAIN_LANGUAGE_SCHEMA);
  },
  parse: (raw, request) => {
    const value = parseJson(raw);
    const reply: PlainLanguageReply = { texts: new Map(), rejected: new Map(), blocked: new Map() };
    for (const item of arrayOf(value.cards, "cards")) {
      const row = recordOf(item, "cards");
      const card = request.cards.find((_, index) => `n${index + 1}` === row.card);
      if (!card || reply.texts.has(card.id) || reply.rejected.has(card.id)) continue;
      const summary =
        typeof row.summary === "string"
          ? noComment(neutralizeAiMarkdown(row.summary.replace(/\s+/g, " ").trim().slice(0, SUMMARY_MAX)))
          : "";
      const preview =
        request.rewritePreview && typeof row.preview === "string"
          ? noComment(neutralizeAiMarkdown(row.preview.replace(/\r\n?/g, "\n").trim().slice(0, PREVIEW_MAX)))
          : "";
      if (!summary) {
        reply.rejected.set(card.id, "empty");
        continue;
      }
      // The facts and figures are the original's: a new number means the AI added something.
      const added = newNumbers(`${card.summary}\n${card.preview}`, `${summary}\n${preview}`);
      if (added.length) {
        reply.rejected.set(card.id, "numbers");
        reply.blocked?.set(card.id, added);
        continue;
      }
      // Nor may it carry a link or address the original does not have: where a click goes is the original's too.
      const links = newDestinations(`${card.summary}\n${card.preview}`, `${summary}\n${preview}`);
      if (links.length) {
        reply.rejected.set(card.id, "links");
        reply.blocked?.set(card.id, links);
        continue;
      }
      reply.texts.set(card.id, { summary, preview });
    }
    if (!reply.texts.size && !reply.rejected.size) fail("The reply has no whole card");
    return reply;
  }
};
