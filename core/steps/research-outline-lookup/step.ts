import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { singleLine } from "../../book-pipeline/text";
import { summaryLead } from "../../deep-summary";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { parseLookupReply, RESEARCH_LOOKUP_SCHEMA, type LookupReply } from "../research-lookup/step";
import type { ResearchOutlineCard } from "../research-outline/step";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface ResearchOutlineLookupRequest {
  title: string;
  cards: readonly ResearchOutlineCard[];
  searches: number;
  language: ContentLanguage;
  today: string;
}

/** What the deep summary of a tree needs from the web: one call for the whole tree, search results only. */
export const researchOutlineLookupStep: StepDefinition<ResearchOutlineLookupRequest, LookupReply> = {
  id: "research-outline-lookup",
  version: 1,
  render: ({ title, cards, searches, language, today }) =>
    renderTemplate(instructionLanguageOf(language) === "zh" ? promptZh : promptEn, {
      searches: String(searches),
      today,
      title: JSON.stringify(singleLine(title, 120)),
      cards: JSON.stringify(
        cards.map(card => ({
          title: singleLine(card.title, 120),
          parent: singleLine(cards.find(item => item.id === card.parentId)?.title ?? "", 120),
          summary: singleLine(summaryLead(card.summary), 200)
        }))
      )
    }),
  schema: RESEARCH_LOOKUP_SCHEMA,
  parse: raw => parseLookupReply(raw)
};
