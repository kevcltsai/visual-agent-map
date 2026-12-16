import { instructionLanguageOf } from "../../../i18n";
import { sentencesOf } from "../../book-pipeline/prose-checks";
import { singleLine } from "../../book-pipeline/text";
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

/** Most cards one call writes; a larger tree is written in several calls, each of which sees the whole tree. */
export const RESEARCH_OUTLINE_CARDS = 60;

export interface ResearchOutlineCard {
  id: string;
  title: string;
  parentId: string | null;
  summary: string;
}
export interface ResearchOutlineRequest extends BookStepBase {
  title: string;
  /** The whole tree, its root first. */
  cards: readonly ResearchOutlineCard[];
  /** The cards to write; the others are only context. */
  write: readonly string[];
  /** The web tool is on for this call (the research switch). */
  web: boolean;
  /** Today's date (YYYY-MM-DD) from the program clock. */
  today: string;
}
export interface ResearchOutlineReply {
  /** The sentence of each card written, by card id. */
  summaries: Map<string, string>;
  /** The conclusion of the whole tree, only when its root is written; "" = none. */
  overall: string;
}

export const RESEARCH_OUTLINE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: { type: "string" }, summary: { type: "string" } },
        required: ["card", "summary"]
      }
    },
    overall: { type: "string" }
  },
  required: ["cards", "overall"]
};

/** 全部研究大綱: one sentence for each card of a tree that was not researched, and the conclusion of the whole for its root. */
export const researchOutlineStep: StepDefinition<ResearchOutlineRequest, ResearchOutlineReply> = {
  id: "research-outline",
  version: 1,
  render: request => {
    const { cards, write, language, title, web, today } = request;
    const codes = new Map(cards.map((card, index) => [card.id, `n${index + 1}`]));
    return renderTemplate(instructionLanguageOf(language) === "zh" ? promptZh : promptEn, {
      today,
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.title}\n${card.summary}`).join("\n")
      ),
      root: codes.get(cards.find(card => card.parentId === null)?.id ?? "") ?? "",
      web: String(web),
      title: JSON.stringify(singleLine(title, 120)),
      cards: JSON.stringify(
        cards.map(card => ({
          card: codes.get(card.id),
          title: singleLine(card.title, 120),
          parent: codes.get(card.parentId ?? "") ?? "",
          summary: singleLine(card.summary, 200),
          write: write.includes(card.id)
        }))
      )
    });
  },
  schema: RESEARCH_OUTLINE_SCHEMA,
  policy: (prompt, request) => {
    if (!request.write.length) fail("No cards to outline");
    overBudget(prompt, RESEARCH_OUTLINE_SCHEMA);
  },
  parse: (raw, request) => {
    const value = parseJson(raw);
    const summaries = new Map<string, string>();
    for (const item of arrayOf(value.cards, "cards")) {
      const row = recordOf(item, "cards");
      const card = request.cards.find((_, index) => `n${index + 1}` === row.card);
      const summary = singleLine(row.summary, 300);
      if (card && summary && request.write.includes(card.id) && !summaries.has(card.id))
        summaries.set(card.id, summary);
    }
    if (!summaries.size) fail("The reply names no card of the request");
    const root = request.cards.find(card => card.parentId === null && request.write.includes(card.id));
    const overall = root && typeof value.overall === "string" ? value.overall.trim().slice(0, 1500) : "";
    // A model may give the root's answer only in `overall`: its first sentence is then the root's.
    if (root && overall && !summaries.has(root.id))
      summaries.set(root.id, singleLine(sentencesOf(overall)[0] ?? overall, 300));
    return { summaries, overall };
  }
};
