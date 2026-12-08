import type { BookRole, BookSettings } from "../../book-pipeline/model";
import type { ChecklistType } from "../../book-pipeline/plan-text";
import { singleLine } from "../../book-pipeline/text";
import { estimateTokens } from "../../../ai/context-builder";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import {
  BOOK_STEP_TOKEN_BUDGET,
  arrayOf,
  fail,
  languageInstruction,
  overBudget,
  parseJson,
  type BookStepBase,
  type Rec
} from "./base";
import { MAX_CHECKLIST, MAX_POINTS, MIN_POINTS, POINT_MAX, SUBJECTIVE, unconditionalPicture } from "./card-plan";
import template from "./plan-edit.md";
import pointsTemplate from "./plan-edit-points.md";

/** One card as the chief editor reads it: its place and the brief fields as stored in its Prompt (empty when the Prompt has none). */
export interface PlanEditCard {
  id: string;
  /** {@link placeText} of the card. */
  place: string;
  role: BookRole;
  title: string;
  covers: string;
  points: readonly string[];
  entry: string;
  handoff: string;
  previous: string;
  next: string;
  checklist: readonly string[];
  /** With a length plan: how many points this card plans (from its ceiling). Absent = 3 to 6. */
  pointsRange?: { min: number; max: number };
  /** True = the card's plan is not the program's to change (kept or hand-edited, or no readable plan): the editor leaves it alone. */
  locked?: boolean;
}
/** One structure change the editor already made to this book before the pass (add, remove, merge, move, rename), with its reason. */
export interface PlanEditStructureChange {
  kind: string;
  title: string;
  reason: string;
}
export interface PlanEditRequest extends BookStepBase {
  bookTitle: string;
  thread: string;
  /** The structure changes already applied in this run, so the opening can say why the book is shaped as it is. Absent = none. */
  structureChanges?: readonly PlanEditStructureChange[];
  settings: BookSettings;
  /** True = a picture atlas: its preface and chapter pages are short openings beside the cover, with no route and no how-to-read. */
  atlas?: boolean;
  /** Every card of the book, in reading order. */
  cards: readonly PlanEditCard[];
}
/** The fields of one card the editor changed; an absent field is kept. */
export interface PlanEditChange {
  id: string;
  covers?: string;
  points?: string[];
  entry?: string;
  handoff?: string;
  previous?: string;
  checklist?: { type: ChecklistType; text: string }[];
}
/** What one pass returns: the card changes, and the chief editor's opening words to the author (absent when the reply had none). */
export interface PlanEditResult {
  changes: PlanEditChange[];
  opening?: string;
}

/** Longest each field is shown (and accepted back); a field over its cap is cut. */
export const PLAN_EDIT_TEXT_CHARS = 400;
export const PLAN_EDIT_CHECK_CHARS = 200;
/** Longest the opening is accepted (a longer one is cut). */
export const PLAN_EDIT_OPENING_CHARS = 900;
const FIELDS = ["id", "covers", "points", "entry", "handoff", "previous", "checklist"] as const;

export const PLAN_EDIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    opening: { type: "string" },
    changes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1 },
          covers: { type: "string" },
          points: { type: "array", items: { type: "string", minLength: 1 } },
          entry: { type: "string" },
          handoff: { type: "string" },
          previous: { type: "string" },
          checklist: {
            type: "array",
            maxItems: MAX_CHECKLIST,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                type: { type: "string", enum: ["structure", "fact"] },
                text: { type: "string", minLength: 1 }
              },
              required: ["type", "text"]
            }
          }
        },
        required: ["id"]
      }
    }
  },
  required: ["changes"]
};

const cap = (value: string, max: number): string => singleLine(value, max);
export const shown = (card: PlanEditCard): Rec => ({
  id: card.id,
  place: card.place,
  role: card.role,
  title: cap(card.title, 200),
  covers: cap(card.covers, PLAN_EDIT_TEXT_CHARS),
  points: card.points.slice(0, MAX_POINTS).map(point => cap(point, POINT_MAX)),
  entry: cap(card.entry, PLAN_EDIT_TEXT_CHARS),
  handoff: cap(card.handoff, PLAN_EDIT_TEXT_CHARS),
  previous: cap(card.previous, PLAN_EDIT_TEXT_CHARS),
  next: cap(card.next, PLAN_EDIT_TEXT_CHARS),
  checklist: card.checklist.slice(0, MAX_CHECKLIST).map(item => cap(item, PLAN_EDIT_CHECK_CHARS)),
  ...(card.pointsRange ? { pointsRange: `${card.pointsRange.min} to ${card.pointsRange.max}` } : {}),
  ...(card.locked ? { locked: true } : {})
});
/** An atlas in place of the preface's four parts, and of the checklist items its cards are told not to have (as in its card plan). */
const ATLAS_TEMPLATE = template
  .replace(
    /^- The preface \(role intro\) covers .*$/m,
    "- This book is a picture atlas (圖集): the preface and each chapter page is one concrete scene beside its cover picture that holds the question, and each other card thinks one idea through. Do not add a route, a list of chapters or sections, definitions or how to read the book to any card, and add no points or checklist items beyond its one idea."
  )
  .replace(
    /2 to 8 items, the same rules as the card briefs follow \(structure or fact only, each checkable by quoting the chapter's text;.*?\)\. A checklist returned/,
    "1 to 3 items (structure or fact only, each checkable by quoting the chapter's text), only about the card's one scene or idea: none about the earlier ideas or the closing paragraph. A checklist returned"
  );
const render = (request: PlanEditRequest): string =>
  renderTemplate(request.atlas ? ATLAS_TEMPLATE : template, {
    pointsList: request.cards.some(card => card.pointsRange)
      ? pointsTemplate.trim()
      : `${MIN_POINTS} to ${MAX_POINTS} headings`,
    pointMax: String(POINT_MAX),
    languageInstruction: languageInstruction(request.language, request.cards[0]?.title ?? request.bookTitle),
    title: JSON.stringify(cap(request.bookTitle, 200)),
    thread: JSON.stringify(cap(request.thread, 1200)),
    settings: JSON.stringify(request.settings),
    structure: JSON.stringify(
      (request.structureChanges ?? []).map(change => ({
        kind: cap(change.kind, 20),
        title: cap(change.title, 200),
        reason: cap(change.reason, 200)
      }))
    ),
    cards: JSON.stringify(request.cards.map(shown))
  });
/** Whether the whole book's briefs fit one request (the runner asks before the call; a book that does not fit gets no pass and no call). */
export const planEditFits = (request: PlanEditRequest): boolean =>
  estimateTokens(render(request) + JSON.stringify(PLAN_EDIT_SCHEMA)) <= BOOK_STEP_TOKEN_BUDGET;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" ? cap(value, max) : undefined;

/** A change to covers, points or previous leaves the old checklist describing the old ideas: it must come with its replacement. */
export const changesBrief = (change: PlanEditChange): boolean =>
  change.covers !== undefined || change.points !== undefined || change.previous !== undefined;

/** One change, or undefined when its shape is wrong (the change is dropped, never the reply). */
export function parseChange(
  entry: unknown,
  known: ReadonlySet<string>,
  /** Cards whose point count is not 3 to 6 (a run with a length plan). */
  ranges?: ReadonlyMap<string, { min: number; max: number }>
): PlanEditChange | undefined {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
  const item = entry as Rec;
  if (Object.keys(item).some(key => !(FIELDS as readonly string[]).includes(key))) return undefined;
  if (typeof item.id !== "string" || !known.has(item.id)) return undefined;
  const change: PlanEditChange = { id: item.id };
  for (const key of ["covers", "entry", "handoff", "previous"] as const) {
    if (item[key] === undefined) continue;
    const value = text(item[key], PLAN_EDIT_TEXT_CHARS);
    if (value === undefined) return undefined;
    if (value) change[key] = value;
  }
  if (item.points !== undefined) {
    if (!Array.isArray(item.points) || item.points.some(point => typeof point !== "string")) return undefined;
    const points = (item.points as string[]).map(point => cap(point, POINT_MAX).replace(/·/g, "・")).filter(Boolean);
    if (points.length) {
      const range = ranges?.get(item.id) ?? { min: MIN_POINTS, max: MAX_POINTS };
      if (points.length < range.min) return undefined;
      change.points = points.slice(0, range.max);
    }
  }
  // A checklist belongs to the ideas it was written for: it is kept only with a new covers, points or previous (and then replaces the whole list).
  if (item.checklist !== undefined) {
    if (!Array.isArray(item.checklist)) return undefined;
    const list: { type: ChecklistType; text: string }[] = [];
    for (const raw of item.checklist) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
      const one = raw as Rec;
      if (Object.keys(one).length !== 2 || (one.type !== "structure" && one.type !== "fact")) return undefined;
      const body = text(one.text, PLAN_EDIT_CHECK_CHARS);
      if (!body) return undefined;
      if (!SUBJECTIVE.test(body) && !unconditionalPicture(body)) list.push({ type: one.type, text: body });
    }
    if (changesBrief(change) && list.length) change.checklist = list.slice(0, MAX_CHECKLIST);
  }
  return Object.keys(change).length > 1 ? change : undefined;
}

/**
 * Reads `changes` and the optional `opening` (anything else is a failure, retried). A change with an unknown id, a repeated id, an unknown
 * field or a wrong shape is dropped on its own; the valid ones are returned in the reply's order. An opening that is not a string is ignored.
 */
export function parsePlanEdit(raw: string, request: PlanEditRequest): PlanEditResult {
  const value = parseJson(raw);
  if (!("changes" in value) || Object.keys(value).some(key => key !== "changes" && key !== "opening"))
    fail("The reply has unexpected fields");
  const known = new Set(request.cards.filter(card => !card.locked).map(card => card.id));
  const ranges = new Map(
    request.cards.flatMap(card => (card.pointsRange ? [[card.id, card.pointsRange] as const] : []))
  );
  const seen = new Set<string>();
  const out: PlanEditChange[] = [];
  for (const entry of arrayOf(value.changes, "changes")) {
    const change = parseChange(entry, known, ranges);
    if (!change || seen.has(change.id)) continue;
    seen.add(change.id);
    out.push(change);
  }
  const opening = typeof value.opening === "string" ? value.opening.trim().slice(0, PLAN_EDIT_OPENING_CHARS) : "";
  return opening ? { changes: out, opening } : { changes: out };
}

/** The chief editor's one pass over every card's brief: one text-only call (no web, no tools). */
export const planEditStep: StepDefinition<PlanEditRequest, PlanEditResult> = {
  id: "book-pipeline.plan-edit",
  version: 3,
  render,
  schema: PLAN_EDIT_SCHEMA,
  policy: (prompt, request) => {
    if (request.cards.length < 3) fail("A plan edit needs three cards");
    if (!planEditFits(request)) fail("The plans are too long for one request");
    overBudget(prompt, PLAN_EDIT_SCHEMA);
  },
  parse: parsePlanEdit
};
