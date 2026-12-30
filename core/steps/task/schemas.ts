import { answersDepthQuestion } from "../../../ai/task-policy";
import type { TaskContext } from "../../../ai/types";
import SummaryDescription from "./schema-summary-description.md";
import DetailDescription from "./schema-detail-description.md";
import { renderTemplate } from "../../step-runner";
import { inLanguage } from "../_shared/fragments";
import {
  KEPT_SUMMARY_DESCRIPTION,
  PREVIEW_DESCRIPTION,
  PREVIEW_POINTS_DESCRIPTION,
  PREVIEW_FINDINGS_DESCRIPTION,
  PREVIEW_KNOWN_DESCRIPTION
} from "./fragments";
import { replyFieldsOf } from "./assemble";
import {
  deepSummaryWanted,
  mapTreeWanted,
  outlineWanted,
  pictureSlotsWanted,
  previewCoversExistingNote,
  sourceQuotesWanted,
  pagePicturesWanted,
  summaryBase,
  checkAnswerWanted,
  unfoundWanted,
  claimsWanted,
  wantsNotePreview,
  cardPointsWanted
} from "./prompt-policy";
import { MAX_PICTURE_SLOTS } from "../../picture-slots";
import baseResponseSchema from "../../../response-schema.json";
import { instructionLanguageOf, languagePromptName, translate, type ContentLanguage } from "../../../i18n";

/** How a task context is answered: the response schema sent to the model and the flags its parser needs. */
export interface TaskResponseShape {
  schema: unknown;
  /** The figure names the reply may report (the request's `planFigureNames`); absent when the card owns none. */
  planFigureNames?: string[];
  /** The reply carries `treeProposals` (a card research with the map tree). */
  treeProposals?: true;
  /** The reply carries `pictureSlots`: where the note's pictures belong. */
  pictureSlots?: true;
  /** The reply carries `pagePictures`: how many pictures were listed for it. */
  pagePictures?: number;
}

/** The optional `figures` list of a card that owns plan figures, limited to the owned names. */
function figuresSchema(names: readonly string[]): unknown {
  // Optional: not in `required`; Codex strict output makes it nullable, a malformed value is dropped by the parser.
  return {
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
  };
}

/** Up to three proposals to improve the map; every field is required (unused ones empty) so strict schema modes accept it. */
const TREE_PROPOSALS_SCHEMA = {
  type: "array",
  maxItems: 3,
  items: {
    type: "object",
    additionalProperties: false,
    properties: {
      kind: { type: "string", enum: ["merge", "split", "move", "add"] },
      ref: { type: "string" },
      toRef: { type: "string" },
      titles: { type: "array", maxItems: 4, items: { type: "string" } },
      reason: { type: "string" }
    },
    required: ["kind", "ref", "toRef", "titles", "reason"]
  }
};

/** The points on the right of the card; a concept has a name, "" for everything else. */
export const CARD_POINTS_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    properties: { name: { type: "string" }, says: { type: "string" } },
    required: ["name", "says"]
  }
};

/** The page sentences the cited web pages rest on; optional, so a reply without them is still a reply. */
const SOURCE_QUOTES_SCHEMA = {
  type: "array",
  maxItems: 60,
  items: {
    type: "object",
    additionalProperties: false,
    properties: { url: { type: "string" }, quote: { type: "string" } },
    required: ["url", "quote"]
  }
};

/** Every checkable statement of the note, tagged with its page or its inputs; optional, so a reply without it is still a reply. */
const CLAIMS_SCHEMA = {
  type: "array",
  maxItems: 120,
  items: {
    type: "object",
    additionalProperties: false,
    properties: {
      text: { type: "string" },
      url: { type: "string" },
      basis: { type: "string", enum: ["source", "estimate"] },
      from: { type: "array", maxItems: 12, items: { type: "string" } }
    },
    required: ["text", "url", "basis", "from"]
  }
};

/** The sentences of the old conclusion that were not copied (`n` counts from 1). */
const changesSchema = (unfound: boolean): unknown => ({
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    properties: {
      n: { type: "integer" },
      what: { type: "string", enum: ["changed", ...(unfound ? ["unfound"] : []), "removed"] },
      text: { type: "string" },
      why: { type: "string" }
    },
    required: ["n", "what", "text", "why"]
  }
});

/** Where the note's pictures belong; every field is required so strict schema modes accept it. */
const PICTURE_SLOTS_SCHEMA = {
  type: "array",
  maxItems: MAX_PICTURE_SLOTS,
  items: {
    type: "object",
    additionalProperties: false,
    properties: { section: { type: "string" }, after: { type: "string" }, want: { type: "string" } },
    required: ["section", "after", "want"]
  }
};

const PAGE_PICTURES_SCHEMA = {
  type: "array",
  maxItems: MAX_PICTURE_SLOTS,
  items: {
    type: "object",
    additionalProperties: false,
    properties: {
      picture: { type: "integer" },
      section: { type: "string" },
      after: { type: "string" },
      caption: { type: "string" }
    },
    required: ["picture", "section", "after", "caption"]
  }
};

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
    return {
      type: "string",
      description: inLanguage(
        answersDepthQuestion(context) ? PREVIEW_POINTS_DESCRIPTION : PREVIEW_DESCRIPTION,
        language
      )
    };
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
  const base = localizedResponseSchema(language);
  if (deepSummaryWanted(context))
    base.properties = {
      ...base.properties,
      summary: { type: "string", description: inLanguage(KEPT_SUMMARY_DESCRIPTION, language) }
    };
  // Only what the prompt asks for is required; the other list field stays allowed, so a reply that has it is not refused either.
  const asked: Record<string, boolean> = replyFieldsOf(context);
  const responseSchema = { ...base, required: base.required.filter(field => asked[field] !== false) };
  // A card research with the map tree may propose map changes; at standard and deep it writes its plan first (the program ignores the outline).
  const tree = mapTreeWanted(context);
  const planned = tree && outlineWanted(context);
  // Required, because models skip an optional field; the parser still accepts a reply without it
  // (the note falls back to the summary), though a CLI that checks the schema first makes the model send the reply again.
  const preview = wantsNotePreview(context);
  const points = cardPointsWanted(context);
  // Research editor: the figures this card owns.
  const names = [...new Set(context.planFigureNames ?? [])];
  const pictures = pictureSlotsWanted(context);
  const listed = pagePicturesWanted(context);
  const quotes = sourceQuotesWanted(context);
  const claims = claimsWanted(context);
  const changes = !!summaryBase(context);
  const check = checkAnswerWanted(context);
  if (
    !tree &&
    !preview &&
    !pictures &&
    !listed &&
    !quotes &&
    !claims &&
    !changes &&
    !check &&
    !context.titleCheck &&
    !names.length
  )
    return { schema: responseSchema };
  return {
    schema: {
      ...responseSchema,
      properties: {
        ...(planned ? { outline: { type: "string" } } : {}),
        ...responseSchema.properties,
        ...(changes ? { changes: changesSchema(unfoundWanted(context)) } : {}),
        ...(check ? { checkAnswer: { type: "string" } } : {}),
        // Optional (not in `required`): a reply without it keeps the note; the proofread then finds no sentence to check.
        ...(quotes ? { sourceQuotes: SOURCE_QUOTES_SCHEMA } : {}),
        ...(claims ? { claims: CLAIMS_SCHEMA } : {}),
        ...(points ? { points: CARD_POINTS_SCHEMA } : {}),
        ...(preview ? { preview: previewSchema(context, language) } : {}),
        ...(tree ? { treeProposals: TREE_PROPOSALS_SCHEMA } : {}),
        ...(pictures ? { pictureSlots: PICTURE_SLOTS_SCHEMA } : {}),
        ...(listed ? { pagePictures: PAGE_PICTURES_SCHEMA } : {}),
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
          : {}),
        ...(names.length ? { figures: figuresSchema(names) } : {})
      },
      required: [
        ...(planned ? ["outline"] : []),
        ...responseSchema.required,
        ...(changes ? ["changes"] : []),
        ...(check ? ["checkAnswer"] : []),
        ...(points ? ["points"] : []),
        ...(preview ? ["preview"] : []),
        ...(tree ? ["treeProposals"] : []),
        ...(pictures ? ["pictureSlots"] : []),
        ...(listed ? ["pagePictures"] : [])
      ]
    },
    ...(tree ? { treeProposals: true } : {}),
    ...(pictures ? { pictureSlots: true } : {}),
    ...(listed ? { pagePictures: context.lookup?.pagePictures?.length } : {}),
    ...(names.length ? { planFigureNames: names } : {})
  };
}
