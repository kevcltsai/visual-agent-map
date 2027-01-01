import { neutralizeAiMarkdown } from "../../../ai/markdown-neutralize";
import { instructionLanguageOf } from "../../../i18n";
import { singleLine } from "../../book-pipeline/text";
import {
  anchorsAsLinks,
  longLinks,
  longPictures,
  newDestinations,
  shortLinks,
  shortPictures
} from "../../plain-language/links";
import { amountsIn } from "../../evidence-tokens";
import { newNumbers, newQuantities } from "../../plain-language/numbers";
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
import questionRuleEn from "./question-rule.en.md";
import questionRuleZh from "./question-rule.zh.md";

/**
 * Most cards one call rewrites, and the most original text they bring together. The full version of a card is many times longer
 * than its original (several hundred characters for a one-sentence summary), and a call has a time limit: more cards at once
 * make each one shorter.
 */
const PLAIN_LANGUAGE_CARDS = 5;
const PLAIN_LANGUAGE_CHARS = 3000;

/** The texts of a card: what its original has, and the same again in the tone of the tab. "" = none, or not to be written. */
export interface PlainLanguageText {
  summary: string;
  preview: string;
  content: string;
}
export interface PlainLanguageCard extends PlainLanguageText {
  id: string;
  title: string;
  /** Every text of the card's original, also the parts this call does not write: their numbers are the card's own. Not sent. */
  whole?: string;
}
export interface PlainLanguageRequest extends BookStepBase {
  title: string;
  /** The tone of the tab. It is data for the AI; the step cuts it to {@link PLAIN_INSTRUCTION_MAX}. */
  style: string;
  /** Every card of the tree, its root first and each branch together: only titles and structure. */
  outline: ReadonlyArray<{ id: string; title: string; parentId: string | null }>;
  cards: readonly PlainLanguageCard[];
  /** The tree is a question tree: nothing may be made up, so no number is new, however it is written. */
  question?: boolean;
}
/**
 * What came back, by card id. The summary and preview pass or fail together, the content by itself: `texts` holds what may be
 * written, `rejected` every card of which a part may not, with what stopped it, `lacking` every card the AI would not retell
 * without facts it does not have.
 */
export interface PlainLanguageReply {
  texts: Map<string, PlainLanguageText>;
  rejected: Map<string, string>;
  lacking: Set<string>;
}

/** The cards of each call: {@link PLAIN_LANGUAGE_CARDS} at most, fewer when their texts are long; a very long card goes alone. */
export function plainLanguageBatches<T extends PlainLanguageText>(cards: readonly T[]): T[][] {
  const batches: T[][] = [];
  let size = 0;
  for (const card of cards) {
    const length = card.summary.length + card.preview.length + card.content.length;
    const last = batches.at(-1);
    if (last && last.length < PLAIN_LANGUAGE_CARDS && size + length <= PLAIN_LANGUAGE_CHARS) {
      last.push(card);
      size += length;
    } else {
      batches.push([card]);
      size = length;
    }
  }
  return batches;
}

export const PLAIN_LANGUAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    mode: { type: "string", enum: ["tone", "retell"] },
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          card: { type: "string" },
          summary: { type: "string" },
          preview: { type: "string" },
          content: { type: "string" },
          invented: { type: "array", items: { type: "string" } },
          insufficient: { type: "boolean" }
        },
        required: ["card", "summary", "preview", "content", "invented", "insufficient"]
      }
    }
  },
  required: ["mode", "cards"]
};

/** Added for a question tree: its cards are what the answer above them stands on. */
const zh = (request: PlainLanguageRequest): boolean => instructionLanguageOf(request.language) === "zh";
/** No comment opener survives, so the text can never open or close a marker of the note. */
const noComment = (text: string): string => text.replace(/<!--/g, "<\u200b!--");
/** The titles of the tree as an indented list. */
function outlineText(nodes: PlainLanguageRequest["outline"]): string {
  const depth = new Map<string, number>();
  return nodes
    .map(node => {
      const level = node.parentId !== null && depth.has(node.parentId) ? depth.get(node.parentId)! + 1 : 0;
      depth.set(node.id, level);
      return `${"  ".repeat(level)}- ${singleLine(node.title, 120)}`;
    })
    .join("\n");
}
/** The texts of a card with short names for its link addresses (a research link tag as a Markdown link) and the pictures of its preview and content, and what they stand for. */
function named(card: Pick<PlainLanguageRequest["cards"][number], "summary" | "preview" | "content">) {
  const addresses: string[] = [];
  const pictures: string[] = [];
  const short = (text: string): string => shortLinks(anchorsAsLinks(text), addresses);
  const preview = short(shortPictures(card.preview, pictures));
  const content = short(shortPictures(card.content, pictures));
  return { text: { summary: short(card.summary), preview, content }, addresses, pictures };
}
const reads = (value: unknown): string => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "");
/** A summary is drawn as plain text: the highlight and bold marks the original does not have would be read as signs. Before `safe`: taking a mark out can join what stood beside it. */
const unmarked = (text: string, original: string): string =>
  ["==", "**"].reduce((out, mark) => (original.includes(mark) ? out : out.replaceAll(mark, "")), text);
const safe = (text: string): string => noComment(neutralizeAiMarkdown(text));

const FULL_WIDTH: Record<string, string> = { ",": "，", ";": "；", ":": "：", "?": "？", "!": "！" };
/** Code and link destinations are copied from the note and stay exactly as they are. */
const VERBATIM =
  /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|(?<!\]\()\]\([^)\n]*\)|(?<!\[)\[\[[^\]\n]*\]\]|(?<!<)<[^>\n]*>|https?:\/\/\S+)/;
/** A Chinese sentence sometimes comes back with a half-width mark in it; only one between Chinese characters is changed. */
const fullWidth = (text: string): string =>
  text
    .split(VERBATIM)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/(?<=[\u4e00-\u9fff」』）])[,;:?!](?=[\u4e00-\u9fff「『（」』）]|$)/gm, mark => FULL_WIDTH[mark])
    )
    .join("");

export const plainLanguageStep: StepDefinition<PlainLanguageRequest, PlainLanguageReply> = {
  id: "plain-language",
  version: 8,
  render: request =>
    renderTemplate(zh(request) ? promptZh : promptEn, {
      treeRule: request.question ? `\n${(zh(request) ? questionRuleZh : questionRuleEn).trimEnd()}` : "",
      languageInstruction: languageInstruction(
        request.language,
        request.cards.map(card => `${card.title}\n${card.summary || card.content}`).join("\n")
      ),
      title: JSON.stringify(singleLine(request.title, 120)),
      style: JSON.stringify(singleLine(request.style, PLAIN_INSTRUCTION_MAX)),
      outline: JSON.stringify(outlineText(request.outline)),
      cards: JSON.stringify(
        request.cards.map((card, index) => {
          const short = named(card);
          return { card: `n${index + 1}`, title: singleLine(card.title, 120), ...short.text };
        })
      )
    }),
  schema: PLAIN_LANGUAGE_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) fail("No cards to rewrite");
    // One card has no length limit: it cannot be split, and cutting it would drop facts.
    if (request.cards.length > 1) overBudget(prompt, PLAIN_LANGUAGE_SCHEMA);
  },
  parse: (raw, request) => {
    const value = parseJson(raw);
    // Told anew (another angle) or said again in another voice: the AI's own reading of the tone of the tab.
    const retold = value.mode === "retell";
    const reply: PlainLanguageReply = { texts: new Map(), rejected: new Map(), lacking: new Set() };
    const seen = new Set<string>();
    for (const item of arrayOf(value.cards, "cards")) {
      const row = recordOf(item, "cards");
      const card = request.cards.find((_, index) => `n${index + 1}` === row.card);
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      if (row.insufficient === true) {
        reply.lacking.add(card.id);
        continue;
      }
      // A retelling may hold numbers of its own story, and only those the reply names as made up.
      const made = retold && !request.question && Array.isArray(row.invented) ? row.invented.join("\n") : "";
      const invented = new Set(amountsIn(made));
      const added = request.question ? newQuantities : newNumbers;
      // A number of any part of the same card is not a new one; a link still has to stand in the part itself.
      const own = [card.title, card.summary, card.preview, card.content, card.whole ?? ""].join("\n");
      /** Why this part may not be written: it is missing, or has a number, link or address the original does not have. */
      const problem = (from: readonly string[], to: readonly string[], wanted: readonly boolean[]): string => {
        if (wanted.some((want, index) => want && !to[index])) return "empty";
        const original = from.join("\n");
        const answer = to.join("\n");
        const numbers = added(own, answer).filter(number => !invented.has(number));
        if (numbers.length) return `numbers ${numbers.join(" ")}`;
        const links = newDestinations(original, answer);
        return links.length ? `links ${links.join(" ")}` : "";
      };
      const { addresses, pictures } = named(card);
      const written = (want: boolean, to: unknown): string => {
        if (!want) return "";
        // A link tag the AI wrote anyway is a Markdown link too: as a tag it would come out as text.
        const back = longLinks(anchorsAsLinks(reads(to)), addresses);
        return safe(zh(request) ? fullWidth(back) : back);
      };
      // Every tab has both the short and the full version, whichever of the two the card had.
      const hasFace = !!(card.summary.trim() || card.preview.trim());
      const summary = written(hasFace, unmarked(reads(row.summary), `${card.summary}\n${card.preview}`));
      // After the AI's own text was made safe: these lines are the original's.
      const preview = longPictures(written(hasFace, row.preview), pictures);
      const content = longPictures(written(!!card.content.trim(), row.content), pictures);
      const face =
        problem([card.summary, card.preview], [summary, preview], [hasFace, hasFace]) ||
        (hasFace && summary === preview ? "summary and preview are the same" : "");
      const body = problem([card.content], [content], [!!card.content.trim()]);
      const text = {
        summary: face ? "" : summary,
        preview: face ? "" : preview,
        content: body ? "" : content
      };
      if (text.summary || text.preview || text.content) reply.texts.set(card.id, text);
      if (face || body) reply.rejected.set(card.id, [face, body].filter(Boolean).join("; "));
    }
    if (!seen.size) fail("The reply has no whole card");
    return reply;
  }
};
