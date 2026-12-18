import { neutralizeAiMarkdown } from "../../../ai/markdown-neutralize";
import { instructionLanguageOf } from "../../../i18n";
import { singleLine } from "../../book-pipeline/text";
import { newNumbers } from "../../plain-language/numbers";
import { PLAIN_INSTRUCTION_MAX } from "../../plain-language/tabs";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { fail, languageInstruction, overBudget, parseJson, type BookStepBase } from "../book-pipeline/base";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

/** The longest original Detail one call rewrites; a longer one is not sent (a cut text would lose facts). */
export const PLAIN_DETAIL_MAX = 12000;
const OUT_MAX = 18000;

export interface PlainDetailRequest extends BookStepBase {
  /** The card's title and summary (context only). */
  title: string;
  summary: string;
  /** The 語氣說明 of the tab: data for the AI, cut to {@link PLAIN_INSTRUCTION_MAX}. */
  style: string;
  /** The original Detail, without its picture lines. */
  detail: string;
}
export type PlainDetailReply =
  { kind: "text"; text: string } | { kind: "rejected"; why: "numbers" | "links" | "empty"; blocked: string[] };

export const PLAIN_DETAIL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { detail: { type: "string" } },
  required: ["detail"]
};

const zh = (request: PlainDetailRequest): boolean => instructionLanguageOf(request.language) === "zh";
const noComment = (text: string): string => text.replace(/<!--/g, "<​!--");
/**
 * Every destination a text can send the reader to: addresses of any scheme (case-insensitive, also obsidian:, file:, mailto: and
 * the like), the target of an inline link or of a reference definition, and a protocol-relative one. A plain text may keep the
 * original's destinations and add none.
 */
const destinationsOf = (text: string): string[] => {
  const found = [
    ...(text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s)\]>"`]+/gi) ?? []),
    ...(text.match(/\b(?:mailto|obsidian|file|javascript|data|tel|vbscript):[^\s)\]>"`]+/gi) ?? []),
    ...[...text.matchAll(/\]\(\s*<?([^)\s>]+)/g)].map(match => match[1]),
    ...[...text.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?\s*$/gm)].map(match => match[1])
  ];
  return [...new Set(found.map(item => item.replace(/[.,;]+$/, "")))];
};
/** Picture lines are not rewritten: they are taken out of what the AI sees and of what it writes. */
export const withoutPictures = (text: string): string =>
  text
    .split("\n")
    .filter(line => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$|^\s*!\[\[[^\]]*\]\]\s*$/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const plainDetailStep: StepDefinition<PlainDetailRequest, PlainDetailReply> = {
  id: "plain-detail",
  version: 1,
  render: request =>
    renderTemplate(zh(request) ? promptZh : promptEn, {
      languageInstruction: languageInstruction(request.language, `${request.title}\n${request.detail}`),
      title: JSON.stringify(singleLine(request.title, 120)),
      summary: JSON.stringify(singleLine(request.summary, 600)),
      style: JSON.stringify(singleLine(request.style, PLAIN_INSTRUCTION_MAX)),
      detail: JSON.stringify(request.detail)
    }),
  schema: PLAIN_DETAIL_SCHEMA,
  policy: (prompt, request) => {
    if (!request.detail.trim()) fail("No content to rewrite");
    if (request.detail.length > PLAIN_DETAIL_MAX) fail("The content is too long to rewrite");
    overBudget(prompt, PLAIN_DETAIL_SCHEMA);
  },
  parse: (raw, request) => {
    const value = parseJson(raw);
    const text =
      typeof value.detail === "string"
        ? noComment(
            neutralizeAiMarkdown(withoutPictures(value.detail.replace(/\r\n?/g, "\n").trim().slice(0, OUT_MAX)))
          )
        : "";
    if (!text) return { kind: "rejected", why: "empty", blocked: [] };
    // The facts, figures and sources are the original's: a new number or address means the AI added something.
    const original = `${request.summary}\n${request.detail}`;
    const numbers = newNumbers(original, text);
    if (numbers.length) return { kind: "rejected", why: "numbers", blocked: numbers };
    const known = new Set(destinationsOf(original));
    const links = destinationsOf(text).filter(url => !known.has(url));
    if (links.length) return { kind: "rejected", why: "links", blocked: links };
    return { kind: "text", text };
  }
};
