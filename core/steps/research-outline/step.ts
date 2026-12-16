import { instructionLanguageOf } from "../../../i18n";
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

const RULES = {
  zh: {
    overall: "- `overall` 寫整棵樹的整體結論，約 100–200 字：答案或大方向是什麼、哪幾塊最重要、哪裡還不確定。\n",
    none: "- `overall` 回傳空字串。\n",
    web: "只在大方向取決於近期或會變動的事實時才搜尋，最多幾次；其餘用已有知識寫。",
    offline: "這次不能上網，用已有知識寫。"
  },
  en: {
    overall:
      "- `overall` is the conclusion of the whole tree in about 60–120 words: the answer or main direction, which parts matter most, and what is still uncertain.\n",
    none: "- Return an empty string for `overall`.\n",
    web: "Search only when the main direction depends on recent or changeable facts, a few times at most; write the rest from what you know.",
    offline: "There is no web access in this call; write from what you know."
  }
};

const writesRoot = (request: ResearchOutlineRequest): boolean =>
  request.cards.some(card => card.parentId === null && request.write.includes(card.id));

/** 全部研究大綱: one sentence for each card of a tree that was not researched, and the conclusion of the whole for its root. */
export const researchOutlineStep: StepDefinition<ResearchOutlineRequest, ResearchOutlineReply> = {
  id: "research-outline",
  version: 1,
  render: request => {
    const { cards, write, language, title, web, today } = request;
    const instruction = instructionLanguageOf(language) === "zh" ? "zh" : "en";
    const rules = RULES[instruction];
    const codes = new Map(cards.map((card, index) => [card.id, `n${index + 1}`]));
    return renderTemplate(instruction === "zh" ? promptZh : promptEn, {
      todayLine: instruction === "zh" ? `今天是 ${today}。` : ` Today's date: ${today}.`,
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.title}\n${card.summary}`).join("\n")
      ),
      overallRule: writesRoot(request) ? rules.overall : rules.none,
      searchRule: web ? rules.web : rules.offline,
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
    return {
      summaries,
      overall: writesRoot(request) && typeof value.overall === "string" ? value.overall.trim().slice(0, 1500) : ""
    };
  }
};
