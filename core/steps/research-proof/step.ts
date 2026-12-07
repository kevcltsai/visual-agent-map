import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import type { ReasoningLevel } from "../../../ai/types";
import { inLanguageNaming } from "../_shared/fragments";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { cleanPlanField, planCodes } from "../research-plan/step";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import retryTemplate from "./retry-reason.md";
import template from "./prompt.md";

/** The most characters one proofreading prompt may have (as the picture-book consistency check). */
export const RESEARCH_PROOF_MAX_CHARS = 100_000;
export const RESEARCH_PROOF_MAX_ISSUES = 12;
/** The most notes one proofreading may change (the check and the prompt both read this). */
export const RESEARCH_PROOF_MAX_CHANGED_CARDS = 5;
/** The most edits one issue may have: an issue above it is listed, not applied (the check and the prompt both read this). */
export const RESEARCH_PROOF_MAX_EDITS = 20;
const MESSAGE_LIMIT = 300;

export type ProofKind = "number" | "duplicate" | "unresolved";
export type ProofField = "summary" | "detail";

/** A value a card reported for one of the figures it owns. */
export interface ProofReported {
  name: string;
  value: string;
  note?: string;
}
/** One note of the run as the proofreader sees it. */
export interface ProofCard {
  id: string;
  title: string;
  /** The link target that links to this card, without an alias (`[[link]]`, `[[link|alias]]`): the only link target a replacement may add. */
  link: string;
  summary: string;
  /** False: the note is only read (listed, never changed). */
  editable: boolean;
  reported: ProofReported[];
  /** The names of the Sources and log sections of this note's style (never sent; the check reads them). */
  sectionNames: string[];
  /** The Detail the model is shown: without Sources and the update log, only the conclusion when `reduced`, empty when read-only. */
  shownDetail: string;
  reduced: boolean;
}
export interface ResearchProofRequest {
  /** Trusted: the map file for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  rootQuestion: string;
  language: ContentLanguage;
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  assumptions: Array<{ name: string; value: string }>;
  /** `owner` is a card id of `cards`, or null when no card of this run owns the figure. */
  figures: Array<{ name: string; owner: string | null }>;
  cards: ProofCard[];
  /** How many editable cards are shown as conclusion only. */
  reducedCount: number;
  /** Set by the service on the second try: why the first reply was refused (program words only, never model text). */
  retryReason?: string;
}
export interface ProofEdit {
  /** The id of a card of the request; "" when the reply named a card that is not in it. */
  card: string;
  field: ProofField;
  find: string;
  replace: string;
}
export interface ProofIssue {
  kind: ProofKind;
  /** One cleaned line; card codes are written as titles. */
  message: string;
  /** Ids of the cards the issue concerns (the codes the reply gave that the request has). */
  cards: string[];
  edits: ProofEdit[];
}
export interface ResearchProofReply {
  issues: ProofIssue[];
}
export class ResearchProofError extends Error {
  constructor(
    readonly code: "empty" | "over_budget" | "stopped" | "invalid" | "failed",
    message: string,
    /** For `invalid`: the short program-written reason, safe to show the model again. */
    readonly detail?: string
  ) {
    super(message);
    this.name = "ResearchProofError";
  }
}

const text = (extra: Record<string, unknown> = {}) => ({ type: "string", ...extra });
export const RESEARCH_PROOF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: text({ enum: ["number", "duplicate", "unresolved"] }),
          message: text({ minLength: 1 }),
          cards: { type: "array", items: text({ minLength: 1 }) },
          edits: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                card: text({ minLength: 1 }),
                field: text({ enum: ["summary", "detail"] }),
                find: text({ minLength: 1 }),
                replace: text()
              },
              required: ["card", "field", "find", "replace"]
            }
          }
        },
        required: ["kind", "message", "cards", "edits"]
      }
    }
  },
  required: ["issues"]
};

const invalid = (detail: string): ResearchProofError =>
  new ResearchProofError("invalid", `The proofreading reply could not be used: ${detail}`, detail);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Strict parser. A reply that breaks the shape rejects the whole reply (the service retries once): not JSON, extra or
 * missing keys, more than {@link RESEARCH_PROOF_MAX_ISSUES} issues, an unknown kind or field, an empty message or `find`,
 * non-string texts, or edits that are not a list. A card code the request does not have is not an error here: in `cards` it is dropped,
 * in an edit it becomes the card "" that the check lists. Only `message` is cleaned (and its codes written as titles);
 * `find` and `replace` are kept exactly as written.
 */
export function parseResearchProof(raw: string, request: ResearchProofRequest): ResearchProofReply {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw invalid("JSON");
  }
  if (!isRecord(value) || Object.keys(value).join(",") !== "issues" || !Array.isArray(value.issues))
    throw invalid("keys");
  if (value.issues.length > RESEARCH_PROOF_MAX_ISSUES) throw invalid(`more than ${RESEARCH_PROOF_MAX_ISSUES} issues`);
  const { idOf, codeOf } = planCodes(request.cards);
  const titleOf = new Map(request.cards.map(card => [codeOf.get(card.id) as string, cleanPlanField(card.title, 120)]));
  const quote = (title: string): string =>
    instructionLanguageOf(request.contentLanguage ?? request.language) === "zh" ? `〈${title}〉` : `“${title}”`;
  const named = (field: string): string =>
    field.replace(/(?<![A-Za-z0-9_])c\d+(?![A-Za-z0-9_])/g, token => {
      const title = titleOf.get(token);
      return title ? quote(title) : token;
    });
  const issues = value.issues.map((item, index): ProofIssue => {
    const where = `issue #${index + 1}`;
    if (!isRecord(item) || Object.keys(item).sort().join(",") !== "cards,edits,kind,message")
      throw invalid(`${where} keys`);
    if (item.kind !== "number" && item.kind !== "duplicate" && item.kind !== "unresolved")
      throw invalid(`${where} kind`);
    if (typeof item.message !== "string") throw invalid(`${where} message`);
    const message = cleanPlanField(named(item.message), MESSAGE_LIMIT);
    if (!message) throw invalid(`${where} message`);
    if (!Array.isArray(item.cards) || item.cards.some(code => typeof code !== "string"))
      throw invalid(`${where} cards`);
    const cards: string[] = [];
    for (const code of item.cards as string[]) {
      const id = idOf.get(code.trim());
      if (id !== undefined && !cards.includes(id)) cards.push(id);
    }
    if (!Array.isArray(item.edits)) throw invalid(`${where} edits`);
    const edits = item.edits.map((edit, at): ProofEdit => {
      if (!isRecord(edit) || Object.keys(edit).sort().join(",") !== "card,field,find,replace")
        throw invalid(`${where} edit #${at + 1} keys`);
      if (typeof edit.card !== "string") throw invalid(`${where} edit #${at + 1} card`);
      if (edit.field !== "summary" && edit.field !== "detail") throw invalid(`${where} edit #${at + 1} field`);
      if (typeof edit.find !== "string" || !edit.find) throw invalid(`${where} edit #${at + 1} find`);
      if (typeof edit.replace !== "string") throw invalid(`${where} edit #${at + 1} replace`);
      return { card: idOf.get(edit.card.trim()) ?? "", field: edit.field, find: edit.find, replace: edit.replace };
    });
    return { kind: item.kind, message, cards, edits };
  });
  return { issues };
}

/** The proofreading step for one tree: one call, notes in, a strict JSON list of issues with exact replacements out. */
export const researchProofStep: StepDefinition<ResearchProofRequest, ResearchProofReply> = {
  id: "research-proof",
  version: 1,
  render: request => {
    const { codeOf } = planCodes(request.cards);
    const code = (id: string | null): string | null => (id === null ? null : (codeOf.get(id) ?? null));
    const figured = new Set(request.figures.map(figure => `${figure.owner}\u0000${figure.name}`));
    const prompt = renderTemplate(template, {
      maxIssues: String(RESEARCH_PROOF_MAX_ISSUES),
      maxChangedCards: String(RESEARCH_PROOF_MAX_CHANGED_CARDS),
      maxEdits: String(RESEARCH_PROOF_MAX_EDITS),
      languageInstruction: inLanguageNaming(
        { zh: languageZh, en: languageEn },
        request.contentLanguage ?? request.language,
        { language: "region" },
        "en",
        { kind: "question", text: request.rootQuestion }
      ),
      question: JSON.stringify(request.rootQuestion),
      assumptions: JSON.stringify(request.assumptions),
      figures: JSON.stringify(
        request.figures.map(figure => {
          const owner = request.cards.find(card => card.id === figure.owner);
          const reported = owner?.reported.find(entry => entry.name === figure.name);
          return {
            name: figure.name,
            owner: code(figure.owner),
            reported: reported?.value ?? null,
            ...(reported?.note ? { reportedNote: reported.note } : {})
          };
        })
      ),
      cards: JSON.stringify(
        request.cards.map(card => {
          const own = card.reported.filter(entry => !figured.has(`${card.id}\u0000${entry.name}`));
          return {
            id: code(card.id),
            title: card.title,
            link: card.link,
            editable: card.editable,
            summary: card.summary,
            ...(card.editable ? { detail: card.shownDetail } : {}),
            ...(card.reduced ? { onlyConclusion: true } : {}),
            ...(own.length ? { reported: own } : {})
          };
        })
      )
    });
    return request.retryReason
      ? `${prompt}\n\n${renderTemplate(retryTemplate.trim(), { reason: request.retryReason })}`
      : prompt;
  },
  schema: RESEARCH_PROOF_SCHEMA,
  policy: (prompt, request) => {
    if (request.cards.length < 2) throw new ResearchProofError("empty", "There is nothing to proofread.");
    if (prompt.length > RESEARCH_PROOF_MAX_CHARS)
      throw new ResearchProofError("over_budget", "The notes are too long to proofread in one call.");
  },
  parse: (raw, request) => parseResearchProof(raw, request)
};
