import { composeDeepSummary, deepSummaryOf, sentenceWithList, summaryLead } from "../../deep-summary";
import {
  correctedConclusion,
  namedChanges,
  partOfAnswer,
  saysAnswer,
  words,
  heldText,
  keptExamples,
  replyRows,
  summaryChanges,
  type ConclusionBase,
  type ReplyRows
} from "../../conclusion-base";
import { pointsWithLostExamples, withExamples, withLostExamples } from "../../summary-examples";
import { DEEP_SUMMARY_MAX_RANGE } from "../../repository-settings";
import { neutralizeUnsafeMermaid } from "../../../ai/mermaid-safety";
import { parseChosenPictures } from "../../page-pictures";
import { parsePictureSlots } from "../../picture-slots";
import { SUMMARY_LIMIT, summaryWidth, truncateSummary } from "../../../ai/result-utils";
import { wikimediaThumbnail, wikimediaThumbnails } from "../../image-candidates";
import type { AiResult, TreeProposalDraft, PlanFigureReport } from "../../../ai/types";
import { parseClaims } from "../../claim-check";
import { sanitizeModelTitle } from "../../title-safety";
import { readTitleSuggestionReply } from "../../title-suggestion";
import { t, type ContentLanguage, translateNote } from "../../../i18n";

export function extractJsonObject(raw: string): string {
  const candidates: string[] = [];
  let start = -1,
    depth = 0,
    quoted = false,
    escaped = false;
  for (let index = 0; index < raw.length; index++) {
    const character = raw[index];
    if (start < 0) {
      if (character === "{") {
        start = index;
        depth = 1;
        quoted = false;
        escaped = false;
      }
      continue;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === "{") depth++;
    else if (character === "}" && --depth === 0) {
      candidates.push(raw.slice(start, index + 1));
      start = -1;
    }
  }
  for (const candidate of candidates.reverse()) {
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      /* Continue to an earlier balanced object. */
    }
  }
  throw new SyntaxError(t("error.codex_reply_no_json"));
}

const PLAN_FIGURE_VALUE_MAX = 300;
const PLAN_FIGURE_NOTE_MAX = 200;
/** One line of at most `max` characters; a longer one ends after a whole clause, or at least never inside a number. */
const oneLine = (value: string, max: number): string => {
  const chars = Array.from(value.replace(/\s+/g, " ").trim());
  const cut = chars.slice(0, max).join("");
  if (chars.length <= max) return cut;
  const clause = Math.max(cut.lastIndexOf("；"), cut.lastIndexOf(";"), cut.lastIndexOf("。"));
  if (clause > 0) return cut.slice(0, clause);
  return /[\d.,]/.test(chars[max]) ? cut.replace(/(?<!\d[.,]*)\d[\d.,]*$/, "") : cut;
};

/**
 * The plan figures a research reply reported: only names the card owns, each once (the first wins), value and note on one clipped
 * line, an entry without a text value dropped. Anything else (a missing, null or malformed list) gives nothing, never an error.
 */
function parsePlanFigures(value: unknown, owned: readonly string[]): PlanFigureReport[] {
  if (!Array.isArray(value)) return [];
  const names = new Set(owned);
  const seen = new Set<string>();
  const figures: PlanFigureReport[] = [];
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.name !== "string" || typeof item.value !== "string") continue;
    const name = item.name.trim();
    const text = oneLine(item.value, PLAN_FIGURE_VALUE_MAX);
    if (!names.has(name) || seen.has(name) || !text) continue;
    seen.add(name);
    figures.push({
      name,
      value: text,
      note: typeof item.note === "string" ? oneLine(item.note, PLAN_FIGURE_NOTE_MAX) : ""
    });
  }
  return figures;
}

const PROPOSAL_KINDS: readonly string[] = ["merge", "split", "move", "add"];
const PROPOSAL_MAX = 3;
const PROPOSAL_TITLE_CHARS = 120;
const PROPOSAL_REASON_CHARS = 240;

/** Untrusted single-line text, clipped: a proposal's title or reason lands in a card title or a list row. */
function oneLineText(value: unknown, limit: number): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  const characters = [...text];
  return characters.length > limit ? characters.slice(0, limit).join("") : text;
}

/** The reply's treeProposals: an item that is not well formed drops itself; a malformed field never fails the reply. */
function parseTreeProposals(value: unknown): TreeProposalDraft[] {
  if (!Array.isArray(value)) return [];
  const drafts: TreeProposalDraft[] = [];
  for (const item of value as unknown[]) {
    if (drafts.length >= PROPOSAL_MAX) break;
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    const kind = entry.kind;
    const reason = oneLineText(entry.reason, PROPOSAL_REASON_CHARS);
    if (typeof kind !== "string" || !PROPOSAL_KINDS.includes(kind) || !reason) continue;
    const titles = (Array.isArray(entry.titles) ? (entry.titles as unknown[]) : [])
      .map(title => sanitizeModelTitle(oneLineText(title, PROPOSAL_TITLE_CHARS)))
      .filter(Boolean);
    drafts.push({
      kind: kind as TreeProposalDraft["kind"],
      ref: oneLineText(entry.ref, 12),
      toRef: oneLineText(entry.toRef, 12),
      titles,
      reason
    });
  }
  return drafts;
}

/** A paragraph reply that fits in a one-sentence summary, or is shorter than this share of the 詳細摘要 it was to keep up to date, is no update of it. */
const KEPT_SHARE = 0.5;
/** How much longer than before an updated paragraph may get. */
const PARAGRAPH_GROWTH = 1.2;
/** Up to this it may still finish the sentence that begins within {@link PARAGRAPH_GROWTH}: the reader is not left with half of it. */
const PARAGRAPH_FINISH = 1.5;
/** Past this length an updated paragraph does not grow any more, however often it is researched (the longest 字數上限 of the settings). */
const PARAGRAPH_MAX = DEEP_SUMMARY_MAX_RANGE.max;
/**
 * The summary as it is stored. `deep` is the 詳細摘要 the card has: the reply keeps its form, each line of a list cut like a
 * one-sentence summary. A reply that lost the points, or most of the paragraph, is not used: the card keeps what it has.
 * The examples it had stay in every form (`held`: the old text without what the reply changed or removed with a reason).
 * Points nobody looked up (`unchecked`) are not worth keeping: after a research they would pass for researched.
 */
function summaryText(reply: string, deep?: string, held = deep ?? "", unchecked = false): string {
  if (deep === undefined) return truncateSummary(deepSummaryOf(reply)?.lead ?? reply);
  if (deepSummaryOf(deep)) {
    const points = sentenceWithList(reply);
    if (!points) return unchecked ? truncateSummary(reply) : deep;
    const lead = truncateSummary(points.lead);
    const lines = points.points.map(line => truncateSummary(line));
    return composeDeepSummary(lead, pointsWithLostExamples(unchecked ? "" : held, lead, lines));
  }
  const paragraph = reply.trim().replace(/(?:(?<!\s)\s+)?\n\s*(?:[-*]\s+)?/g, " ");
  const width = summaryWidth(deep);
  if (summaryWidth(paragraph) <= Math.max(SUMMARY_LIMIT, width * KEPT_SHARE)) return deep;
  const limit = Math.max(width, Math.min(width * PARAGRAPH_GROWTH, PARAGRAPH_MAX));
  const whole = summaryWidth(finishedWithin(paragraph, limit));
  // One unit more: `withLostExamples` keeps one free.
  return withLostExamples(
    held,
    paragraph,
    whole > limit && whole <= Math.min(width * PARAGRAPH_FINISH, PARAGRAPH_MAX) ? whole + 1 : limit
  );
}

/** `text` up to the end of the sentence in which `limit` display units are reached. */
function finishedWithin(text: string, limit: number): string {
  let kept = "";
  for (const sentence of text.split(/(?<=[。！？!?])|(?<=\.)(?=\s)/)) {
    if (summaryWidth(kept) >= limit) break;
    kept += sentence;
  }
  return kept;
}

/** How long a conclusion may get by corrections alone: as one the reply writes anew. */
function roomOf(conclusion: string): number {
  const width = summaryWidth(conclusion);
  return width <= SUMMARY_LIMIT || sentenceWithList(conclusion)
    ? SUMMARY_LIMIT
    : Math.max(width, Math.min(width * PARAGRAPH_GROWTH, PARAGRAPH_MAX));
}

/** The text without the Mermaid charts that `before` does not have. */
export const withoutNewCharts = (text: string, before: string): string =>
  text
    .replace(
      /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid\b(?<!^ {0,3}\1[ \t]*mermaid\b(?:(?!^ {0,3}[`~]{3,}[ \t]*$)[\s\S])*?^ {0,3}\1[ \t]*mermaid)[\s\S]*?^ {0,3}\1[ \t]*$/gim,
      chart => (before.includes(chart.trim()) ? chart : "")
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** As much of the answer to a check as the chat shows of a finding. */
const CHECK_ANSWER_MAX = 600;
const checkAnswerText = (value: unknown): string =>
  typeof value === "string" ? truncateSummary(value.replace(/\s+/g, " ").trim(), CHECK_ANSWER_MAX) : "";

export function parseAiResult(
  raw: string,
  label: string,
  language: ContentLanguage,
  treeProposals = false,
  planFigureNames?: readonly string[],
  pictureSlots = false,
  /** The 詳細摘要 the card has, when the reply is to keep it up to date. */
  deepSummary?: string,
  /** A brief: the note as it was, whose own charts may stay; every new one is dropped. */
  briefOf?: string,
  /** The card's own summary, which the reply starts from. */
  base?: ConclusionBase,
  /** How many pictures of the source pages the request listed. */
  pagePictures = 0,
  /** The run was asked for a `checkAnswer`. */
  check = false,
  /** The points of `deepSummary` were written without looking anything up. */
  uncheckedPoints = false
): AiResult {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/(?<!\s)\s*```$/, "")
    .trim();
  const parsed: {
    summary?: unknown;
    detail?: unknown;
    suggestions?: unknown;
    visualReferences?: unknown;
    preview?: unknown;
    figures?: unknown;
    treeProposals?: unknown;
    titleSuggestion?: unknown;
    pictureSlots?: unknown;
    pagePictures?: unknown;
    sourceQuotes?: unknown;
    claims?: unknown;
    changes?: unknown;
    checkAnswer?: unknown;
  } = JSON.parse(extractJsonObject(cleaned)) as {
    summary?: unknown;
    detail?: unknown;
    suggestions?: unknown;
    visualReferences?: unknown;
    preview?: unknown;
    figures?: unknown;
    treeProposals?: unknown;
    titleSuggestion?: unknown;
    pictureSlots?: unknown;
    pagePictures?: unknown;
    sourceQuotes?: unknown;
    claims?: unknown;
    changes?: unknown;
    checkAnswer?: unknown;
  };
  if (typeof parsed.summary !== "string" || typeof parsed.detail !== "string")
    throw new Error(t("error.ai_reply_missing_summary_0", label));
  const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
  const suggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions
        .filter(
          (item): item is Record<string, unknown> =>
            isRecord(item) && typeof item.title === "string" && typeof item.task === "string"
        )
        .map(item => ({
          title: sanitizeModelTitle(String(item.title).trim()),
          task: String(item.task).trim(),
          contribution: typeof item.contribution === "string" ? item.contribution.trim() : "",
          parentTitle: typeof item.parentTitle === "string" ? item.parentTitle.trim() : ""
        }))
        .filter(item => item.title)
    : [];
  const visualReferences = Array.isArray(parsed.visualReferences)
    ? parsed.visualReferences
        .filter(
          (item): item is Record<string, unknown> =>
            isRecord(item) && typeof item.imageUrl === "string" && typeof item.sourceUrl === "string"
        )
        .map(item => ({
          title: typeof item.title === "string" ? item.title.trim() : translateNote(language, "note.visual_reference"),
          imageUrl: wikimediaThumbnail(String(item.imageUrl).trim()),
          sourceUrl: String(item.sourceUrl).trim(),
          description: typeof item.description === "string" ? item.description.trim() : "",
          palette: Array.isArray(item.palette)
            ? item.palette
                .map(String)
                .map(color => color.trim())
                .filter(Boolean)
                .slice(0, 8)
            : [],
          formula: typeof item.formula === "string" ? item.formula.trim() : ""
        }))
        .filter(item => /^https?:\/\//i.test(item.imageUrl) && /^https?:\/\//i.test(item.sourceUrl))
        .slice(0, 6)
    : [];
  const proposals = treeProposals ? parseTreeProposals(parsed.treeProposals) : [];
  const titleSuggestion = readTitleSuggestionReply(parsed.titleSuggestion);
  const slots = pictureSlots ? parsePictureSlots(parsed.pictureSlots) : [];
  const chosen = pagePictures ? parseChosenPictures(parsed.pagePictures, pagePictures) : [];
  const quotes = parseSourceQuotes(parsed.sourceQuotes);
  const claims = parseClaims(parsed.claims);
  const detail = briefOf === undefined ? parsed.detail.trim() : withoutNewCharts(parsed.detail.trim(), briefOf);
  const given: ReplyRows = base ? replyRows(parsed.changes, base) : { statements: new Map(), detail: [] };
  const checkAnswer = check ? checkAnswerText(parsed.checkAnswer) : "";
  // Asked to check the card: its conclusion stays, with only what the reply corrects by name.
  const kept = checkAnswer && base ? correctedConclusion(base, given, checkAnswer, roomOf(base.conclusion)) : undefined;
  const rows = kept?.rows ?? given;
  // A card that had no conclusion keeps none when the reply only repeats the answer: that says nothing of the topic.
  const repeats = !!checkAnswer && [saysAnswer, partOfAnswer].some(says => says(parsed.summary as string, checkAnswer));
  const reply = kept?.text ?? (repeats ? "" : parsed.summary);
  const settled = kept && [...rows.statements.values()].every(row => row.what === "unfound");
  const summary = wikimediaThumbnails(
    settled
      ? base!.summary
      : base?.examples
        ? withExamples(kept?.text ?? deepSummaryOf(reply)?.lead ?? reply, [...keptExamples(base, rows).values()])
        : (kept?.text ?? summaryText(reply, deepSummary, base && heldText(base, rows), uncheckedPoints))
  );
  const changes = kept
    ? namedChanges(base!, kept, detail)
    : base
      ? summaryChanges(base, rows, { now: summary, reply, detail }).filter(
          // Points nobody looked up go because the program takes them off, not because the AI forgot them.
          ({ kind, was }) => !uncheckedPoints || kind !== "unexplained" || summaryLead(base.summary).includes(was)
        )
      : [];
  // A conclusion the reply wrote besides, and nothing of it is on the card: the update log says so.
  const aside =
    kept &&
    !repeats &&
    ![summary, kept.text, base!.summary].some(text => words(text) === words(parsed.summary as string))
      ? parsed.summary.trim()
      : "";
  const result: AiResult = {
    summary,
    ...(changes.length ? { summaryChanges: changes } : {}),
    ...(checkAnswer ? { checkAnswer } : {}),
    ...(aside ? { summaryAside: aside } : {}),
    // Checked before anything is written: an unsafe mermaid block is kept as plain code, never rendered.
    detail: wikimediaThumbnails(neutralizeUnsafeMermaid(detail)),
    suggestions,
    visualReferences,
    ...(treeProposals && proposals.length ? { treeProposals: proposals } : {}),
    ...(titleSuggestion ? { titleSuggestion } : {}),
    ...(slots.length ? { pictureSlots: slots } : {}),
    ...(chosen.length ? { chosenPictures: chosen } : {}),
    ...(quotes.length ? { sourceQuotes: quotes } : {}),
    ...(claims.length ? { claims } : {}),
    // Optional: only non-empty text counts; absent, null, empty or any other type is no preview, never an error.
    ...previewResult(parsed.preview),
    ...(planFigureNames?.length ? { figures: parsePlanFigures(parsed.figures, planFigureNames) } : {})
  };
  return result;
}

/**
 * The writer's page sentences: well-formed items only, an https address and one line of at most 500 characters each, at most 60.
 * Nothing here is trusted: the proofread shows only a sentence it finds word for word in the page it fetched.
 */
export function parseSourceQuotes(value: unknown): { url: string; quote: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { url: string; quote: string }[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { url, quote } = item as Record<string, unknown>;
    if (typeof url !== "string" || typeof quote !== "string") continue;
    const address = url.trim();
    const line = quote.trim();
    if (!/^https:\/\/\S+$/i.test(address) || !line || line.length > 500 || /[\r\n]/.test(line)) continue;
    out.push({ url: address, quote: line });
    if (out.length >= 60) break;
  }
  return out;
}

/** The preview as one text: a string, or the `known` and `findings` parts of a new-findings update in that order. */
function previewText(reply: unknown): string {
  const { known, findings } = (reply && typeof reply === "object" ? reply : {}) as {
    known?: unknown;
    findings?: unknown;
  };
  return (typeof reply === "string" ? [reply] : [known, findings])
    .map(part => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
}

/** The optional preview: same Mermaid check as Detail; a throw or a bad value is no preview, never a failed reply. */
function previewResult(reply: unknown): { preview?: string } {
  const value = previewText(reply);
  if (!value) return {};
  try {
    return { preview: wikimediaThumbnails(neutralizeUnsafeMermaid(value)) };
  } catch {
    return {};
  }
}
