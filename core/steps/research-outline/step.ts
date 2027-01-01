import { instructionLanguageOf } from "../../../i18n";
import { sentencesOf } from "../../book-pipeline/prose-checks";
import { CJK, WORD } from "../../book-pipeline/settings";
import { singleLine } from "../../book-pipeline/text";
import { summaryLead } from "../../deep-summary";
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
import { cardPoints, pointsIn } from "../../card-points-reply";
import { pointsAim } from "../quick-points/step";
import { CARD_POINTS_SCHEMA } from "../task/schemas";
import { saysCardIsEmpty, withoutCardStatus } from "./card-status";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

/** Most cards one call writes; a larger tree is written in several calls, a few at a time, each of which sees the whole tree. */
export const RESEARCH_OUTLINE_CARDS = 4;
/** Most researched cards one call writes: each brings its own content, up to this many characters (all of it when the call has room). */
export const RESEARCHED_OUTLINE_CARDS = 4;
export const RESEARCHED_CONTENT_MAX = 5000;
/** The web searches of the one look-up a tree gets. */
export const RESEARCH_OUTLINE_SEARCHES = 5;
const PREVIEW_MAX = 1500;
/** How far over the user's limit a paragraph may run and still be kept whole. */
const DEEP_SUMMARY_OVERRUN = 1.2;
/** A summary as it is stored is never longer than this, whatever the unit: 300 字 is at most 180 words plus the overrun. */
const SUMMARY_TEXT_MAX = 2000;
/** The limit is in 字; a paragraph that is not mostly CJK is measured in words, 0.6 of them for each 字 (see pointsRange). */
const WORDS_PER_CHAR = 0.6;
/** The paragraph the AI wrote, as one line without list marks; past the limit and its overrun whole sentences are cut from the end, the first stays whatever its length. */
export function deepSummaryParagraph(text: unknown, max: number): string {
  const one = singleLine(text, SUMMARY_TEXT_MAX).replace(/^(?:[-*•]|\d+[.)、])\s*/, "");
  const cjk = one.match(CJK)?.length ?? 0;
  const inWords = cjk <= (one.replace(CJK, " ").match(WORD)?.length ?? 0);
  const size = inWords ? (s: string) => s.match(WORD)?.length ?? 0 : (s: string) => Array.from(s).length;
  const limit = Math.round(max * (inWords ? WORDS_PER_CHAR : 1) * DEEP_SUMMARY_OVERRUN);
  let kept = "";
  for (const sentence of sentencesOf(one)) {
    const next = kept + (/[\x20-\x7e]$/.test(kept) ? " " : "") + sentence;
    if (kept && size(next) > limit) break;
    kept = next;
  }
  return kept || one;
}

export interface ResearchOutlineCard {
  id: string;
  title: string;
  parentId: string | null;
  summary: string;
  /** A researched card: its own preview and detail, the only thing its summary may say. */
  content?: string;
}
export interface ResearchOutlineRequest extends BookStepBase {
  title: string;
  /** The whole tree, its root first. */
  cards: readonly ResearchOutlineCard[];
  /** The cards to write; the others are only context. */
  write: readonly string[];
  /** What the look-up of the tree found on the web, as plain text; empty = nothing looked up. */
  findings: string;
  /** Each card may name a cover picture to look for. */
  covers: boolean;
  /** Today's date (YYYY-MM-DD) from the program clock. */
  today: string;
  /** The most 字 a 深摘要 may take (the user's setting): a ceiling, not a length to reach. */
  summaryMax: number;
}
/** What one card gets: its 深摘要 (see core/deep-summary.ts), its preview, and the English words its cover is searched by. */
export interface ResearchOutlineText {
  /** Empty: the reply only says that the card has nothing yet, because its title names no subject. Nothing is to be written. */
  summary: string;
  /** Empty for a researched card: it keeps the preview it has. */
  preview: string;
  /** The points on the right of the card, as they are stored (core/card-points-reply.ts). Absent: the reply had none that may stand there. */
  points?: string[];
  /** Absent: the card needs no picture. */
  cover?: string;
}
/**
 * The text of each card written, by card id. A card without a whole text is left out. A call sometimes answers for a card of the
 * tree it was only shown: that text is kept too, for the caller to use when the card's own call leaves it out.
 */
export type ResearchOutlineReply = Map<string, ResearchOutlineText>;

export const RESEARCH_OUTLINE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          card: { type: "string" },
          summary: { type: "string" },
          points: CARD_POINTS_SCHEMA,
          preview: { type: "string" },
          cover: { type: "string" }
        },
        required: ["card", "summary", "points", "preview", "cover"]
      }
    }
  },
  required: ["cards"]
};

/** A text as it is compared: its letters and digits only. */
const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** The preview without the sentences the summary already has (table rows stay), and without the text of a chart. */
function previewWithout(preview: string, said: readonly string[]): string {
  const repeated = new Set(said.flatMap(text => [text, ...sentencesOf(text)]).map(bare));
  return preview
    .replace(/\r\n?/g, "\n")
    .replace(/^ {0,3}(?=(?:`{3}|~{3})[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[ \t]*$)(`{3,}|~{3,})[\s\S]*?^ {0,3}\1[ \t]*$/gm, "")
    .split("\n")
    .map(line => {
      if (!line.trim() || line.includes("|")) return line;
      const kept = sentencesOf(line).filter(sentence => !repeated.has(bare(sentence)));
      return kept.length === sentencesOf(line).length ? line : kept.join("");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, PREVIEW_MAX);
}

/** The sentences of a preview that are not said yet, without its table and charts. */
const proseOf = (preview: string, said: readonly string[]): string[] =>
  previewWithout(preview, said)
    .split("\n")
    .filter(line => !line.includes("|"))
    .flatMap(sentencesOf)
    .map(sentence => singleLine(sentence, 200));

/** 全部研究深摘要: the summary, the preview and the cover words of each card of a tree; of a researched card only the summary counts. */
export const researchOutlineStep: StepDefinition<ResearchOutlineRequest, ResearchOutlineReply> = {
  id: "research-outline",
  version: 9,
  render: request => {
    const { cards, write, language, title, findings, covers, today, summaryMax } = request;
    const codes = new Map(cards.map((card, index) => [card.id, `n${index + 1}`]));
    const contents = cards.reduce((sum, card) => sum + (card.content?.length ?? 0), 0);
    const contentMax = Math.max(
      RESEARCHED_CONTENT_MAX,
      contents <= RESEARCHED_OUTLINE_CARDS * RESEARCHED_CONTENT_MAX ? contents : 0
    );
    return renderTemplate(instructionLanguageOf(language) === "zh" ? promptZh : promptEn, {
      today,
      aim: pointsAim(language),
      maxChars: String(summaryMax),
      maxWords: String(Math.round(summaryMax * WORDS_PER_CHAR)),
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.title}\n${card.summary}`).join("\n")
      ),
      root: codes.get(cards.find(card => card.parentId === null)?.id ?? "") ?? "",
      findings: findings || "-",
      covers: String(covers),
      title: JSON.stringify(singleLine(title, 120)),
      cards: JSON.stringify(
        cards.map(card => ({
          card: codes.get(card.id),
          title: singleLine(card.title, 120),
          parent: codes.get(card.parentId ?? "") ?? "",
          summary: singleLine(summaryLead(card.summary), SUMMARY_TEXT_MAX),
          write: write.includes(card.id),
          ...(card.content ? { content: card.content.slice(0, contentMax) } : {})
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
    const texts: ResearchOutlineReply = new Map();
    for (const item of arrayOf(value.cards, "cards")) {
      const row = recordOf(item, "cards");
      const card = request.cards.find((_, index) => `n${index + 1}` === row.card);
      if (!card || texts.has(card.id)) continue;
      const said = singleLine(row.summary, SUMMARY_TEXT_MAX);
      // Without a note the AI may write about the card ("not researched yet") instead of its subject.
      const onSubject = card.content ? (text: string) => text : withoutCardStatus;
      const preview = typeof row.preview === "string" ? row.preview : "";
      const written = onSubject(preview);
      // The paragraph alone may be misread: the card has no subject only when the preview says so too. Otherwise the preview's
      // first sentence takes its place.
      const vague = !card.content && saysCardIsEmpty(said) && saysCardIsEmpty(preview);
      const lead = onSubject(said) || (said && !vague ? (proseOf(written, [])[0] ?? "") : "");
      if (said && !lead) {
        texts.set(card.id, { summary: "", preview: "" });
        continue;
      }
      const summary = deepSummaryParagraph(lead, request.summaryMax);
      const shown = card.content ? "" : previewWithout(written, [summary]);
      if (!summary || (!shown && !card.content)) continue;
      const points = cardPoints(pointsIn(row.points), {
        title: card.title,
        lead: summary,
        text: [card.content ?? request.findings, shown].join("\n")
      });
      // Live (haiku): "true：cat cafe, domestic cat" — the switch said back, and a second choice.
      const cover =
        request.covers && !card.content
          ? singleLine(row.cover, 80)
              .replace(/^(?:true|false)\s*[:：,，]\s*/i, "")
              .split(/[,;，；]/)[0]
              .trim()
          : "";
      texts.set(card.id, {
        summary,
        preview: shown,
        ...(points.length ? { points } : {}),
        // English words only: "none", an empty text or another script is no picture.
        ...(/^(?!none$)[\x20-\x7e]*[a-z]{3}/i.test(cover) ? { cover } : {})
      });
    }
    if (!texts.size) fail("The reply has no whole card");
    return texts;
  }
};
