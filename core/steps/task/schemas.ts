import type { TaskContext } from "../../../ai/types";
import SummaryDescription from "./schema-summary-description.md";
import DetailDescription from "./schema-detail-description.md";
import { renderTemplate } from "../../step-runner";
import { inLanguage } from "../_shared/fragments";
import { PREVIEW_DESCRIPTION, PREVIEW_FINDINGS_DESCRIPTION, PREVIEW_KNOWN_DESCRIPTION } from "./fragments";
import { previewCoversExistingNote, wantsNotePreview } from "./prompt-policy";
import baseResponseSchema from "../../../response-schema.json";
import { instructionLanguageOf, languagePromptName, translate, type ContentLanguage } from "../../../i18n";

/** How a task context is answered: the response schema sent to the model and the flags its parser needs. */
export interface TaskResponseShape {
  schema: unknown;
  /** Argument-evidence contract: the need ids the reply may cite (from the request, never from the reply). */
  argumentEvidenceNeedIds?: string[];
  /** The figure names the reply may report (the request's `planFigureNames`); absent when the card owns none. */
  planFigureNames?: string[];
}

/** Reply schema when the card owns plan figures: the usual one plus an optional `figures` list limited to the owned names. */
function figuresSchema<T extends { properties: object }>(responseSchema: T, names: readonly string[]): unknown {
  return {
    ...responseSchema,
    properties: {
      ...responseSchema.properties,
      // Optional: not in `required`; Codex strict output makes it nullable, a malformed value is dropped by the parser.
      figures: {
        type: "array",
        maxItems: names.length,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: { type: "string", enum: [...names] },
            value: { type: "string" },
            note: { type: "string" }
          },
          required: ["name", "value", "note"]
        }
      }
    }
  };
}

/** Reply schema of the argument-evidence contract: the usual summary and detail plus one entry per answered need. */
function argumentEvidenceSchema(responseSchema: typeof baseResponseSchema, needIds: readonly string[]): unknown {
  return {
    ...responseSchema,
    properties: {
      ...responseSchema.properties,
      argumentEvidence: {
        type: "array",
        minItems: 1,
        maxItems: needIds.length,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            need: { type: "string", enum: [...needIds] },
            status: { type: "string", enum: ["found", "not_found"] },
            stance: { type: "string", enum: ["supports", "contradicts", "uncertain"] },
            claim: { type: "string" },
            quote: { type: "string", maxLength: 200 },
            url: { type: "string" },
            // Optional: not in `required`; a malformed value is dropped by the parser, never refused.
            figure: {
              type: "object",
              additionalProperties: false,
              properties: { number: { type: "string" }, period: { type: "string" }, unit: { type: "string" } },
              required: ["number", "period", "unit"]
            },
            note: { type: "string", maxLength: 200 },
            // Decision #64: optional in the schema; a missing tier is treated as `other` by the caller, an unknown one is refused by the parser.
            tier: { type: "string", enum: ["primary", "other"] },
            second: {
              type: "object",
              additionalProperties: false,
              properties: {
                url: { type: "string" },
                quote: { type: "string", maxLength: 200 },
                claim: { type: "string" },
                agrees: { type: "boolean" }
              },
              required: ["url", "quote", "claim", "agrees"]
            }
          },
          required: ["need", "status", "stance", "claim", "quote", "url"]
        }
      }
    },
    required: [...responseSchema.required, "argumentEvidence"]
  };
}

/**
 * The response schema with its two prose field descriptions written for the output language. The descriptions are part of
 * what the model reads, so the fixed Chinese wording in `response-schema.json` pulled English and other runs into Chinese.
 * zh-TW keeps the file's Traditional wording unchanged, zh-CN has the same sentences in Simplified Chinese; every other language names itself.
 */
export function localizedResponseSchema(language: ContentLanguage): typeof baseResponseSchema {
  if (instructionLanguageOf(language) === "zh") {
    // The Chinese-instruction languages read their own dictionary row (zh-TW is the file's wording, zh-CN is Simplified).
    return {
      ...baseResponseSchema,
      properties: {
        ...baseResponseSchema.properties,
        summary: { type: "string", description: translate(language, "schema.summary_description") },
        detail: { type: "string", description: translate(language, "schema.detail_description") }
      }
    };
  }
  const variables = { language: languagePromptName(language, "en", "plain") };
  return {
    ...baseResponseSchema,
    properties: {
      ...baseResponseSchema.properties,
      summary: { type: "string", description: renderTemplate(SummaryDescription, variables) },
      detail: { type: "string", description: renderTemplate(DetailDescription, variables) }
    }
  };
}

/**
 * The `preview` field. A new-findings update answers in two required parts, because one text kept leaving out what the note already
 * said; the parser joins them. One field, not two: each further top-level required field is one more a resent reply can miss.
 */
function previewSchema(context: TaskContext, language: ContentLanguage): unknown {
  if (!previewCoversExistingNote(context))
    return { type: "string", description: inLanguage(PREVIEW_DESCRIPTION, language) };
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      known: { type: "string", description: inLanguage(PREVIEW_KNOWN_DESCRIPTION, language) },
      findings: { type: "string", description: inLanguage(PREVIEW_FINDINGS_DESCRIPTION, language) }
    },
    required: ["known", "findings"]
  };
}

export function taskResponseShape(context: TaskContext, language: ContentLanguage): TaskResponseShape {
  const responseSchema = localizedResponseSchema(language);
  if (context.responseContract === "argument-evidence") {
    const needIds = (context.argumentEvidenceNeeds ?? []).map(need => need.id);
    if (
      !needIds.length ||
      new Set(needIds).size !== needIds.length ||
      needIds.some(id => !id) ||
      context.researchMode !== "research"
    )
      throw new Error("The argument-evidence contract needs distinct need ids and a plain research request.");
    return {
      schema: argumentEvidenceSchema(responseSchema, needIds),
      argumentEvidenceNeedIds: needIds
    };
  }
  const preview = wantsNotePreview(context);
  const names = [...new Set(context.planFigureNames ?? [])];
  if (!preview && !context.titleCheck && !names.length) return { schema: responseSchema };
  const schema = {
    ...responseSchema,
    properties: {
      ...responseSchema.properties,
      ...(preview ? { preview: previewSchema(context, language) } : {}),
      // Optional (not in `required`): Claude may leave it out; strict Codex output makes it required and nullable.
      ...(context.titleCheck
        ? {
            titleSuggestion: {
              type: "object",
              additionalProperties: false,
              properties: { title: { type: "string" }, reason: { type: "string" } },
              required: ["title", "reason"]
            }
          }
        : {})
    },
    // The preview is required, because models skip an optional field; the parser still accepts a reply without it
    // (the note falls back to the summary), though a CLI that checks the schema first makes the model send the reply again.
    required: preview ? [...responseSchema.required, "preview"] : responseSchema.required
  };
  if (names.length) return { schema: figuresSchema(schema, names), planFigureNames: names };
  return { schema };
}
