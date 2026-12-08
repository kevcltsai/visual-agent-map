import {
  BOOK_SETTING_FIELDS,
  clampBookTokenLimit,
  type BookSettings,
  type BookSourceCheck
} from "../../book-pipeline/model";
import { bookKindOf, type BookKind } from "../../book-pipeline/book-kind";
import { clampReadingMinutes } from "../../book-pipeline/length-plan";
import { singleLine } from "../../book-pipeline/text";
import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { exactKeys, fail, languageInstruction, overBudget, parseJson, type BookStepBase } from "./base";
import { plainSuggestion } from "./suggest-settings";
import { runPlanStep } from "./run";
import template from "./edit-settings.md";

/** One earlier exchange of the start card's talk with the chief editor. */
export interface EditSettingsTurn {
  owner: string;
  editor: string;
}
/** What the start card sends: the owner's message, the six settings as the card shows them, and the earlier turns. Nothing else. */
export interface EditSettingsRequest extends BookStepBase {
  message: string;
  settings: BookSettings;
  /** The book's source check as the card shows it now; absent = summary. */
  sourceCheck?: BookSourceCheck;
  /** The book's token limit (in tokens) as the card shows it now; absent = automatic. */
  tokenLimit?: number;
  /** The reading time (minutes) the card shows now; absent = not shown. */
  readingMinutes?: number;
  /** The kind of book the card holds now, told to the editor as read-only context (it is chosen in the card, never by the editor); absent = illustrated. */
  kind?: BookKind;
  turns: readonly EditSettingsTurn[];
}
export interface EditSettingsResult {
  /** One line, at most {@link EDIT_REPLY_CHARS} characters. */
  reply: string;
  /** Only the settings that really change: an unchanged or empty one is absent. */
  changes: BookSettings;
  /** Set only when the owner's message changes the source check to a value other than the current one. */
  sourceCheck?: BookSourceCheck;
  /** Set only when the message changes the token limit: "auto" (back to automatic) or a number of tokens (the told 10-thousands, held to the allowed range), other than the current one. */
  tokenLimit?: "auto" | number;
  /** Set only when the message changes the reading time to a value other than the current one (whole minutes, held to 10-600). */
  readingMinutes?: number;
}

/** The owner counts tokens in 10-thousands (wan); the model is told and answers in that unit. */
export const TOKENS_PER_WAN = 10_000;
export const EDIT_MESSAGE_CHARS = 500;
export const EDIT_MAX_TURNS = 6;
export const EDIT_VALUE_CHARS = 200;
export const EDIT_REPLY_CHARS = 300;

export const EDIT_SETTINGS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    reply: { type: "string" },
    changes: {
      type: "object",
      additionalProperties: false,
      properties: {
        ...Object.fromEntries(BOOK_SETTING_FIELDS.map(field => [field, { type: "string" }])),
        sourceCheck: { type: "string", enum: ["", "summary", "open"] },
        tokenLimit: { type: "string" },
        readingMinutes: { type: "string" }
      },
      required: [...BOOK_SETTING_FIELDS, "sourceCheck", "tokenLimit", "readingMinutes"]
    }
  },
  required: ["reply", "changes"]
};

/** A number of characters or words for a chapter in the owner's own message ("每章 1500 字", "字數 1500", "800 words"); a number of hours or chapters is not one. */
const CHAPTER_LENGTH = [
  /[\d０-９一二兩两三四五六七八九十百千萬万]\s*[多來来個个]?\s*文?字/,
  /字[數数][^。\n]{0,12}[\d０-９一二兩两三四五六七八九十百千萬万]/,
  /每一?章[^。\n]{0,10}\d{3,}/,
  /(?:\dk?|hundred|thousand)\s*(?:words?|characters?)\b/i,
  /\b(?:words?|characters?)\b[^.\n]{0,20}\d{3,}/i
];
const namesChapterLength = (message: string): boolean => CHAPTER_LENGTH.some(pattern => pattern.test(message));

/** The reply as one plain line (at most 300 characters) and the changes that differ from the current values; any other shape is refused. */
export function parseEditSettings(
  raw: string,
  request?: {
    settings: BookSettings;
    sourceCheck?: BookSourceCheck;
    tokenLimit?: number;
    readingMinutes?: number;
    message?: string;
  }
): EditSettingsResult {
  const item = parseJson(raw);
  exactKeys(item, ["reply", "changes"]);
  if (typeof item.reply !== "string") return fail("reply must be a string");
  const reply = singleLine(item.reply, EDIT_REPLY_CHARS);
  if (!reply) return fail("reply must not be empty");
  const raws = item.changes;
  if (!raws || typeof raws !== "object" || Array.isArray(raws)) return fail("changes must be an object");
  const record = raws as Record<string, unknown>;
  // Older reply shapes lack sourceCheck, tokenLimit and/or readingMinutes; they still parse and leave those alone.
  exactKeys(record, [
    ...BOOK_SETTING_FIELDS,
    ...(["sourceCheck", "tokenLimit", "readingMinutes"] as const).filter(key => key in record)
  ]);
  const changes: BookSettings = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = record[field];
    if (typeof value !== "string") return fail("changes must be strings");
    const line = plainSuggestion(value);
    if (line && line !== singleLine(request?.settings[field] ?? "", EDIT_VALUE_CHARS)) changes[field] = line;
  }
  // The reading time sets the length of the book; a per-chapter length is changed only when the owner's own message names one.
  if (changes.length && request?.message !== undefined && !namesChapterLength(request.message)) delete changes.length;
  const check = "sourceCheck" in record ? record.sourceCheck : "";
  if (check !== "" && check !== "summary" && check !== "open") return fail("sourceCheck must be a known mode");
  const limit = "tokenLimit" in record ? record.tokenLimit : "";
  if (typeof limit !== "string" || !/^(|auto|\d{1,9})$/.test(limit)) return fail("tokenLimit must be auto or a number");
  // The model works in 10-thousands of tokens (the owner's unit); the number held here is tokens.
  const tokenLimit =
    limit === "auto"
      ? request?.tokenLimit === undefined
        ? undefined
        : "auto"
      : limit === ""
        ? undefined
        : clampBookTokenLimit(Number(limit) * TOKENS_PER_WAN);
  const told = "readingMinutes" in record ? record.readingMinutes : "";
  if (typeof told !== "string" || !/^(|\d{1,6})$/.test(told)) return fail("readingMinutes must be minutes or empty");
  const readingMinutes = told === "" ? undefined : clampReadingMinutes(Number(told));
  return {
    reply,
    changes,
    ...(check !== "" && check !== (request?.sourceCheck ?? "summary") ? { sourceCheck: check } : {}),
    ...(tokenLimit !== undefined && tokenLimit !== request?.tokenLimit ? { tokenLimit } : {}),
    ...(readingMinutes !== undefined && readingMinutes !== request?.readingMinutes ? { readingMinutes } : {})
  };
}

/** Told to the editor for a book that is not an illustrated one: the kind is the owner's choice in the card, so the settings must not name or change it. */
const KIND_NOTE = `\n\nKind of book (chosen by the owner in the card; read-only context): {{kind}}. "figures" means each point is explained by a drawn figure with short text; "atlas" means the book is a sequence of pictures with a short note on each. This choice is not one of your settings: do not change it, do not write the kind of book or any of these words into style or any other setting only because of it, and do not add a field for it.`;

const cap = (value: string, max: number): string => singleLine(value, max);
/** The start card's talk with the chief editor: one text-only call per owner message. */
export const editSettingsStep: StepDefinition<EditSettingsRequest, EditSettingsResult> = {
  id: "book-pipeline.edit-settings",
  version: 1,
  render: request =>
    renderTemplate(template, {
      languageInstruction: languageInstruction(request.language, ""),
      message: JSON.stringify(cap(request.message, EDIT_MESSAGE_CHARS)),
      settings: JSON.stringify(
        Object.fromEntries(
          BOOK_SETTING_FIELDS.map(field => [field, cap(request.settings[field] ?? "", EDIT_VALUE_CHARS)])
        )
      ),
      sourceCheck: request.sourceCheck ?? "summary",
      tokenLimit: request.tokenLimit === undefined ? "auto" : String(Math.round(request.tokenLimit / TOKENS_PER_WAN)),
      readingMinutes: request.readingMinutes === undefined ? "not shown" : String(request.readingMinutes),
      // An illustrated book (the default) adds nothing to the prompt.
      kindNote:
        bookKindOf(request.kind) === "illustrated" ? "" : KIND_NOTE.replace("{{kind}}", bookKindOf(request.kind)),
      turns: JSON.stringify(
        request.turns.slice(-EDIT_MAX_TURNS).map(turn => ({
          owner: cap(turn.owner, EDIT_MESSAGE_CHARS),
          editor: cap(turn.editor, EDIT_REPLY_CHARS)
        }))
      )
    }),
  schema: EDIT_SETTINGS_SCHEMA,
  policy: prompt => overBudget(prompt, EDIT_SETTINGS_SCHEMA),
  parse: (raw, request) => parseEditSettings(raw, request)
};

export function runEditSettings(
  aiCalls: AiCalls,
  request: EditSettingsRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<EditSettingsResult> {
  return runPlanStep(aiCalls, editSettingsStep, request, run);
}
