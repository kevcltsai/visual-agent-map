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
 * What in `text` could send the reader somewhere or hide where: every link, reference definition, autolink, address of any scheme,
 * HTML link attribute and character entity. Each is taken whole (up to the next space) and must stand word for word in the
 * original, so the AI can keep the original's links and add none; an unreadable construct is judged by what it looks like.
 */
export function newDestinations(original: string, text: string): string[] {
  // Read the way a renderer would: no backslash escapes, no quote or list prefixes at the start of a line.
  const unprefixed = (source: string): string =>
    source
      .split("\n")
      .map(line => line.replace(/^(?:\s*(?:>|[-*+]|\d{1,9}[.)]))+\s*/, ""))
      .join("\n");
  const plain = (source: string): string => unprefixed(source).replace(/\\([^\w\s])/g, "$1");
  const trim = (item: string): string => item.replace(/[.,;:!?。，；：！？)）」』>]+$/u, "");
  // A link or definition with nothing readable after it is counted as "(empty)": it is never one the original had.
  const parts = (source: string): string[] =>
    [
      ...(source.match(/[a-z][a-z0-9+.-]*:\/\/\S+/gi) ?? []),
      ...(source.match(/\b(?:mailto|obsidian|file|javascript|data|tel|vbscript):\S+/gi) ?? []),
      ...[...source.matchAll(/\]\(\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
      ...[...source.matchAll(/\]:\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
      ...(source.match(/<[a-z][a-z0-9+.-]*:[^\s>]*>|<[^\s<>@]+@[^\s<>]+>/gi) ?? []),
      ...(source.match(/\b(?:href|src)\s*=\s*\S+/gi) ?? []),
      ...(source.match(/&#?[a-z0-9]+;/gi) ?? [])
    ].map(item => trim(item) || "(empty)");
  const known = new Set(parts(plain(original)));
  // An angle-bracket destination can hide where it ends (spaces, escapes): it is kept only when the very same line stands in the original.
  const angled = (source: string): string[] => source.match(/(?:\]\(|\]:)\s*<[^\n]*/g) ?? [];
  const sameAngles = new Set(angled(unprefixed(original)));
  return [
    ...new Set([
      ...parts(plain(text)).filter(item => !known.has(item)),
      ...angled(unprefixed(text)).filter(item => !sameAngles.has(item))
    ])
  ];
}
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
    const links = newDestinations(original, text);
    if (links.length) return { kind: "rejected", why: "links", blocked: links };
    return { kind: "text", text };
  }
};
