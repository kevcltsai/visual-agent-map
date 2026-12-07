import { estimateTokens } from "../../../ai/context-builder";
import { translate, uiLocale, type ContentLanguage, type TranslationKey } from "../../../i18n";
import type { ReasoningLevel } from "../../../ai/types";
import {
  createDraft,
  validateDraft,
  type Draft,
  type DraftIssue,
  type DraftNode,
  type DraftValidation
} from "../../analysis-draft";
import { renderScopeForPrompt, type ScopeSnapshot } from "../../analysis-scope";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { sanitizeModelTitle } from "../../title-safety";
import { inLanguageNaming } from "../_shared/fragments";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import promptEn from "./prompt.en.md";
import promptGoalEn from "./prompt.goal.en.md";
import promptGoalZh from "./prompt.goal.zh.md";
import promptZh from "./prompt.zh.md";
import { instructionLanguageOf } from "../../../i18n";

/** The whole request must fit; nothing is cut (the scope is already bounded by its own budget). */
export const ANALYSIS_DRAFT_TOKEN_BUDGET = 32_000;
/** The goal and each framework dimension are short user text; longer ones are refused, never trimmed. */
export const ANALYSIS_GOAL_MAX_CHARS = 4_000;

export interface AnalysisDraftRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** The user's analysis goal. Untrusted, quoted as a JSON string, kept apart from the source notes. */
  goal: string;
  /** The user's required framework dimensions, in order (blank entries dropped). */
  userFramework?: readonly string[];
  /** The scope snapshot (build mode a): quoted as untrusted data in a block of its own. Absent in goal-only mode (b). */
  scope?: ScopeSnapshot;
  language: ContentLanguage;
  /** Language of the prompt and model output; defaults to `language`, which stays the interface language for errors. */
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}

export interface AnalysisDraftResult {
  draft: Draft;
  validation: DraftValidation;
}

export type AnalysisDraftErrorCode = "empty_goal" | "over_budget" | "stopped" | "malformed" | "invalid";

/** Typed failure of the draft step; `message` is already localized; `issues` lists the validator codes of an invalid draft. */
export class AnalysisDraftError extends Error {
  constructor(
    readonly code: AnalysisDraftErrorCode,
    message: string,
    readonly issues: readonly string[] = []
  ) {
    super(message);
    this.name = "AnalysisDraftError";
  }
}

export const frameworkOf = (request: Pick<AnalysisDraftRequest, "userFramework">): string[] =>
  (request.userFramework ?? []).map(item => item.trim()).filter(Boolean);

const WRAPPING_FENCE = /^(`{3,}|~{3,})[ \t]*[\w-]*[ \t]*\n([\s\S]*?)\n[ \t]*\1[`~]*[ \t]*$/;
const unfence = (raw: string): string => {
  const text = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n?/g, "\n").trim();
  const match = WRAPPING_FENCE.exec(text);
  return match ? match[2] : text;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const stringList = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every(item => typeof item === "string") ? value : null;

/**
 * Reads a reply as untrusted data: one JSON object (a wrapping fence tolerated) of the documented shape, then the T5 validator.
 * It never repairs: a reply with any shape or validator problem is refused whole.
 */
export function parseAnalysisDraftReply(raw: string, request: AnalysisDraftRequest): AnalysisDraftResult {
  const locale = uiLocale(request.language);
  const malformed = (): AnalysisDraftError =>
    new AnalysisDraftError("malformed", translate(locale, "error.analysis_draft_malformed"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfence(raw));
  } catch {
    throw malformed();
  }
  if (!isRecord(parsed) || typeof parsed.proposedMapTitle !== "string" || !Array.isArray(parsed.nodes))
    throw malformed();
  const warnings = parsed.warnings === undefined ? [] : stringList(parsed.warnings);
  const coverage = parsed.sourceCoverage === undefined ? "" : parsed.sourceCoverage;
  if (!warnings || typeof coverage !== "string") throw malformed();
  const nodes: DraftNode[] = [];
  for (const item of parsed.nodes) {
    if (!isRecord(item)) throw malformed();
    // Titles only: a model that still sends the retired prompt, summary or evidence fields is ignored, not refused.
    const {
      draftId,
      parentDraftId,
      title,
      savedPrompt: _prompt,
      summaryForPreview: _summary,
      evidenceNeeds: _needs,
      ...rest
    } = item;
    if (
      typeof draftId !== "string" ||
      !(parentDraftId === null || typeof parentDraftId === "string") ||
      typeof title !== "string"
    )
      throw malformed();
    // Unknown fields stay on the node on purpose: the validator reports them (unknown_field).
    nodes.push({ ...rest, draftId, parentDraftId, title });
  }
  const draft = createDraft({
    proposedMapTitle: parsed.proposedMapTitle,
    analysisGoal: request.goal.trim(),
    nodes,
    requiredFrameworkCoverage: frameworkOf(request),
    sourceCoverage: coverage,
    readSet: (request.scope?.entries ?? []).map(entry => ({
      nodeId: entry.nodeId,
      path: entry.path,
      revision: entry.revision
    })),
    warnings
  });
  const validation = validateDraft(draft);
  if (!validation.ok)
    throw new AnalysisDraftError(
      "invalid",
      translate(locale, "error.analysis_draft_invalid", issueSentences(locale, draft.nodes, validation.issues)),
      validation.issues.map(issue => issue.code)
    );
  // The titles are model text and become card names and the map's H1: cleaned once the validator has judged the reply as written (it
  // refuses a `[[` title, which the cleaning would turn into `[`).
  const clean = createDraft({
    ...draft,
    proposedMapTitle: sanitizeModelTitle(draft.proposedMapTitle),
    nodes: draft.nodes.map(node => ({ ...node, title: sanitizeModelTitle(node.title) }))
  });
  return { draft: clean, validation };
}

/** What went wrong in the user's own words: each issue's plain sentence (never the internal code), one per distinct sentence. */
function issueSentences(
  locale: ReturnType<typeof uiLocale>,
  nodes: readonly DraftNode[],
  issues: readonly DraftIssue[]
): string {
  const sentences = issues.map(issue => {
    const node = issue.draftId ? nodes.find(candidate => candidate.draftId === issue.draftId) : undefined;
    const subject = node ? node.title.trim() : (issue.detail ?? "");
    return translate(locale, `ui.analysis_issue_${issue.code}` as TranslationKey, subject, issue.detail ?? "");
  });
  return [...new Set(sentences)].join(" ");
}

/** Propose an analysis tree (a draft of issue titles) from a goal, an optional framework and an optional scope snapshot. Plain JSON reply, no web, no tools. */
export const analysisDraftStep: StepDefinition<AnalysisDraftRequest, AnalysisDraftResult> = {
  id: "analysis-draft",
  version: 1,
  render: request => {
    const content = request.contentLanguage ?? request.language;
    const zh = instructionLanguageOf(content) === "zh";
    const template = request.scope ? (zh ? promptZh : promptEn) : zh ? promptGoalZh : promptGoalEn;
    return renderTemplate(template, {
      languageInstruction: inLanguageNaming(
        { zh: languageZh, en: languageEn },
        content,
        { language: "region" },
        undefined,
        {
          kind: "topic",
          text: request.goal
        }
      ),
      goal: JSON.stringify(request.goal.trim()),
      framework: JSON.stringify(frameworkOf(request)),
      ...(request.scope ? { sources: renderScopeForPrompt(request.scope) } : {})
    });
  },
  policy: (prompt, request) => {
    const locale = uiLocale(request.language);
    if (!request.goal.trim())
      throw new AnalysisDraftError("empty_goal", translate(locale, "error.analysis_draft_empty_goal"));
    if (
      request.goal.length > ANALYSIS_GOAL_MAX_CHARS ||
      frameworkOf(request).some(item => item.length > ANALYSIS_GOAL_MAX_CHARS) ||
      estimateTokens(prompt) > ANALYSIS_DRAFT_TOKEN_BUDGET
    )
      throw new AnalysisDraftError("over_budget", translate(locale, "error.analysis_draft_over_budget"));
  },
  parse: (raw, request) => parseAnalysisDraftReply(raw, request)
};
