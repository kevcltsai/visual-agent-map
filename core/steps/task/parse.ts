import { neutralizeUnsafeMermaid } from "../../../ai/mermaid-safety";
import { parsePictureSlots } from "../../picture-slots";
import { truncateSummary } from "../../../ai/result-utils";
import { wikimediaThumbnail, wikimediaThumbnails } from "../../image-candidates";
import type {
  AiResult,
  ArgumentEvidenceFigure,
  TreeProposalDraft,
  ArgumentEvidenceItem,
  ArgumentEvidenceSecond,
  PlanFigureReport
} from "../../../ai/types";
import { sanitizeModelTitle } from "../../title-safety";
import { foldText, QUOTE_MAX, QUOTE_MIN } from "../../argument-map/source-proof";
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

const EVIDENCE_KEYS = ["need", "status", "stance", "claim", "quote", "url"];
/** Optional reply fields (V1 boost): a malformed one is dropped, the entry itself is kept. */
const EVIDENCE_OPTIONAL_KEYS = ["figure", "note", "tier", "second"];
const EVIDENCE_TIERS = ["primary", "other"];
const NOTE_MAX = 200;
const FIGURE_NUMBER_MAX = 40;
const FIGURE_PERIOD_MAX = 60;
const FIGURE_UNIT_MAX = 40;

/** The figure of a found entry, or undefined when it is not exactly three non-blank strings within their limits. */
function readFigure(value: unknown): ArgumentEvidenceFigure | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length !== 3 || !["number", "period", "unit"].every(key => keys.includes(key))) return undefined;
  const { number, period, unit } = raw;
  if (typeof number !== "string" || typeof period !== "string" || typeof unit !== "string") return undefined;
  const figure = { number: number.trim(), period: period.trim(), unit: unit.trim() };
  if (!figure.number || !figure.period || !figure.unit) return undefined;
  if (
    figure.number.length > FIGURE_NUMBER_MAX ||
    figure.period.length > FIGURE_PERIOD_MAX ||
    figure.unit.length > FIGURE_UNIT_MAX
  )
    return undefined;
  return figure;
}

/** The optional second source of a found entry: exactly url, quote, claim and a boolean `agrees`, the url http(s) and the quote 12 to 200 characters; anything else is dropped (the source then counts as having no second). */
function readSecond(value: unknown): ArgumentEvidenceSecond | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length !== 4 || !["url", "quote", "claim", "agrees"].every(key => keys.includes(key))) return undefined;
  const { url, quote, claim, agrees } = raw;
  if (typeof url !== "string" || typeof quote !== "string" || typeof claim !== "string" || typeof agrees !== "boolean")
    return undefined;
  const trimmed = quote.normalize("NFKC").trim();
  const length = Array.from(trimmed).length;
  if (length < QUOTE_MIN || length > QUOTE_MAX || !claim.trim()) return undefined;
  try {
    const protocol = new URL(url.trim()).protocol;
    if (protocol !== "http:" && protocol !== "https:") return undefined;
  } catch {
    return undefined;
  }
  return { url: url.trim(), quote: quote.trim(), claim: claim.trim(), agrees };
}

/** The note of an entry (what was found, why it was not used), trimmed and cut to 200 characters; undefined when not text. */
function readNote(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const note = Array.from(value.trim()).slice(0, NOTE_MAX).join("");
  return note || undefined;
}
const EVIDENCE_STANCES = ["supports", "contradicts", "uncertain"];
/** Same floor as `verifySource`: a quote with fewer folded characters proves nothing. */
const QUOTE_FOLDED_MIN = 8;

/**
 * The argument-evidence entries of a reply. Anything `verifySource` could not use is refused here: a need id outside the
 * request or cited twice, extra or missing fields, a found entry without a claim, with a quote outside 12 to 200 characters
 * or a url that is not http(s); a not-found entry that still carries a quote, url or stance. The optional `figure` and `note` are dropped when malformed. No entry is repaired or dropped.
 * A request need the reply does not mention is simply unanswered (the caller treats it as not found).
 */
export function parseArgumentEvidence(value: unknown, needIds: readonly string[]): ArgumentEvidenceItem[] {
  const refuse = (why: string): never => {
    throw new Error(`The argument evidence reply is not usable: ${why}.`);
  };
  if (!Array.isArray(value) || !value.length) return refuse("argumentEvidence is not a list");
  const allowed = new Set(needIds);
  const seen = new Set<string>();
  return value.map((entry: unknown): ArgumentEvidenceItem => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return refuse("an entry is not an object");
    const item = entry as Record<string, unknown>;
    const keys = Object.keys(item);
    if (
      EVIDENCE_KEYS.some(key => !keys.includes(key)) ||
      keys.some(key => !EVIDENCE_KEYS.includes(key) && !EVIDENCE_OPTIONAL_KEYS.includes(key))
    )
      return refuse("an entry has missing or extra fields");
    const { need, status, stance, claim, quote, url } = item;
    const note = readNote(item.note);
    if (item.tier !== undefined && !EVIDENCE_TIERS.includes(item.tier as string))
      return refuse("tier is not an allowed value");
    if (typeof need !== "string" || !allowed.has(need)) return refuse("an entry cites an unknown need");
    if (seen.has(need)) return refuse("a need is answered twice");
    seen.add(need);
    if (typeof claim !== "string" || typeof quote !== "string" || typeof url !== "string" || typeof stance !== "string")
      return refuse("an entry field is not a string");
    if (status === "not_found") {
      // A claimed miss may not smuggle in a source; its claim text (a reason) is dropped.
      if (quote.trim() || url.trim() || stance !== "uncertain" || item.second !== undefined)
        return refuse("a not_found entry carries a source");
      return { need, status, ...(note ? { note } : {}) };
    }
    if (status !== "found") return refuse("status must be found or not_found");
    if (!EVIDENCE_STANCES.includes(stance)) return refuse("stance is not an allowed value");
    if (!claim.trim()) return refuse("a found entry has no claim");
    const trimmed = quote.normalize("NFKC").trim();
    const length = Array.from(trimmed).length;
    if (length < QUOTE_MIN || length > QUOTE_MAX || Array.from(foldText(trimmed)).length < QUOTE_FOLDED_MIN)
      return refuse(`a quote must be ${QUOTE_MIN} to ${QUOTE_MAX} characters of real text`);
    let protocol = "";
    try {
      protocol = new URL(url.trim()).protocol;
    } catch {
      return refuse("a url is not valid");
    }
    if (protocol !== "http:" && protocol !== "https:") return refuse("a url is not http or https");
    const figure = readFigure(item.figure);
    const second = readSecond(item.second);
    return {
      need,
      status: "found",
      stance: stance as "supports" | "contradicts" | "uncertain",
      claim: claim.trim(),
      quote: quote.trim(),
      url: url.trim(),
      ...(figure ? { figure } : {}),
      ...(note ? { note } : {}),
      ...(item.tier !== undefined ? { tier: item.tier as "primary" | "other" } : {}),
      ...(second ? { second } : {})
    };
  });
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
  return /[\d.,]/.test(chars[max]) ? cut.replace(/\d[\d.,]*$/, "") : cut;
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

export function parseAiResult(
  raw: string,
  label: string,
  language: ContentLanguage,
  argumentEvidenceNeedIds?: readonly string[],
  treeProposals = false,
  planFigureNames?: readonly string[],
  pictureSlots = false
): AiResult {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const parsed: {
    summary?: unknown;
    detail?: unknown;
    suggestions?: unknown;
    visualReferences?: unknown;
    preview?: unknown;
    argumentEvidence?: unknown;
    figures?: unknown;
    treeProposals?: unknown;
    titleSuggestion?: unknown;
    pictureSlots?: unknown;
  } = JSON.parse(extractJsonObject(cleaned)) as {
    summary?: unknown;
    detail?: unknown;
    suggestions?: unknown;
    visualReferences?: unknown;
    preview?: unknown;
    argumentEvidence?: unknown;
    figures?: unknown;
    treeProposals?: unknown;
    titleSuggestion?: unknown;
    pictureSlots?: unknown;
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
  const result: AiResult = {
    summary: wikimediaThumbnails(truncateSummary(parsed.summary)),
    // Checked before anything is written: an unsafe mermaid block is kept as plain code, never rendered.
    detail: wikimediaThumbnails(neutralizeUnsafeMermaid(parsed.detail.trim())),
    suggestions,
    visualReferences,
    ...(treeProposals && proposals.length ? { treeProposals: proposals } : {}),
    ...(titleSuggestion ? { titleSuggestion } : {}),
    ...(slots.length ? { pictureSlots: slots } : {}),
    // Optional: only non-empty text counts; absent, null, empty or any other type is no preview, never an error.
    ...previewResult(parsed.preview),
    ...(argumentEvidenceNeedIds
      ? { argumentEvidence: parseArgumentEvidence(parsed.argumentEvidence, argumentEvidenceNeedIds) }
      : {}),
    ...(planFigureNames?.length ? { figures: parsePlanFigures(parsed.figures, planFigureNames) } : {})
  };
  return result;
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
