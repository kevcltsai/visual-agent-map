import { joinLooseRoots } from "./single-root";
import { escapeRegExp } from "../../escape-regexp";
import { localDate } from "../../map-chat-transcript";
import { normalizeProgress, type MapChatProgress } from "../../map-chat-progress";
import {
  MAP_CHAT_COMPARISON_LIMIT,
  type MapChatComparison,
  type MapChatComparisonValue
} from "../../map-chat-comparison";
import { estimateMapChatTokens } from "../../map-chat-tokens";
import { IGNORE_EXTRA_FIELDS } from "../../../ai/runtime/output-schema";
import { instructionLanguageOf, isUiLanguage, translate, type ContentLanguage } from "../../../i18n";
import type { ReasoningLevel } from "../../../ai/types";
import { EDITOR_RULES, inLanguage, languageVariables } from "../_shared/fragments";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { ANCHOR_LIMIT, ANCHOR_RELATION_LIMIT, NOTE_LIMIT } from "../../../experiences/visual-map/canvas-items";
import type { MapChatContext, MapChatImageScope, MapChatRelation } from "../../map-chat-context";
import { changesBrief, parseChange, type PlanEditChange } from "../book-pipeline/plan-edit";
import type { ChatStructureItem } from "../../book-pipeline/structure-edit";
import {
  RELATION_DESCRIPTION_MAX_LENGTH,
  TOPIC_RELATION_KINDS,
  relationAllowed,
  type TopicRelation,
  type TopicRelationKind
} from "../../../map-model";
import { TOPIC_COLORS, TOPIC_STYLES, type TopicColor, type TopicStyle } from "../../../topic-colors";
import { TOPIC_MARKERS, type TopicMarker } from "../../../topic-markers";
import {
  HYPOTHESIS_LEANINGS,
  HYPOTHESIS_STRENGTHS,
  TOPIC_KINDS,
  type HypothesisLeaning,
  type HypothesisStrength,
  type TopicKind
} from "../../../note-values";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import steerTemplate from "./steer.en.md";
import templateEn from "./prompt.en.md";
import templateZh from "./prompt.zh.md";
import { contextSections } from "./context-sections";
import conciseEn from "./style.concise.en.md";
import conciseZh from "./style.concise.zh.md";
import finalQuestionEn from "./final-question.en.md";
import finalQuestionNewEn from "./final-question-new.en.md";
import finalQuestionNewZh from "./final-question-new.zh.md";
import finalQuestionZh from "./final-question.zh.md";

export const MAP_CHAT_ACTION_KINDS = [
  "add_child",
  "rename_topic",
  "update_summary",
  "edit_topic_note",
  "move_topic",
  "delete_topic",
  "edit_md_file",
  "create_md_file",
  "select_topics",
  "run_map_action",
  "create_map",
  "open_map",
  "collapse_topic",
  "expand_topic",
  "auto_layout",
  "focus_topic",
  "set_topic_kind",
  "ask_topic_kind",
  "add_relation",
  "remove_relation",
  "set_appearance",
  "rename_map",
  "reorder_topics",
  "add_anchor",
  "link_anchor",
  "read_md_file",
  "edit_book_plan",
  "edit_book_thread",
  "place_image",
  "move_anchor",
  "set_image_note",
  "set_goal",
  "clear_goal"
] as const;
export type MapChatActionKind = (typeof MAP_CHAT_ACTION_KINDS)[number];
/** The kinds that change a book plan's structure or text: grouped into `edit_book_structure` (the first four) or dropped while the plan is being re-planned. */
const BOOK_PLAN_STRUCTURE_KINDS: ReadonlySet<string> = new Set([
  "add_child",
  "delete_topic",
  "move_topic",
  "rename_topic"
]);
const BOOK_PLAN_BUSY_KINDS: ReadonlySet<string> = new Set([
  ...BOOK_PLAN_STRUCTURE_KINDS,
  "reorder_topics",
  "edit_book_plan",
  "edit_book_thread"
]);
/** At most this many structure items in one reply (the whole-book plan's own cap). */
const BOOK_STRUCTURE_ITEM_LIMIT = 6;
export const MAP_RUN_ACTIONS = ["research_standard", "expand", "synthesize", "merge", "find_images"] as const;
export type MapRunAction = (typeof MAP_RUN_ACTIONS)[number];
/** Research modes a reply may name; "" (not named) is read as the map's remembered mode by the view. */
export const MAP_CHAT_RESEARCH_MODES = ["quick", "standard"] as const;
export type MapChatResearchMode = (typeof MAP_CHAT_RESEARCH_MODES)[number];
/** The depths of reply version 5 and earlier: still accepted, and read as Standard (D-2026-10-231). */
const LEGACY_RESEARCH_DEPTHS = ["fast", "normal", "deep"] as const;
export const MAP_CHAT_MAX_ACTIONS = 100;
/** Prefix of a temporary id a reply gives to an anchor it places itself; `ref: "p1"` on `add_anchor` is named `anchor:p1` by later `link_anchor`s. */
export const MAP_CHAT_ANCHOR_PREFIX = "anchor:";
/** A kind a reply may still name (an AI card setup): always refused as a bad value, never offered. */
const RETIRED_KIND = "configure_ai_card";
/** Prefix of a temporary id a reply gives to a card it creates itself; `ref: "n1"` is named `new:n1` by later actions. */
export const MAP_CHAT_NEW_PREFIX = "new:";
const REF_FORMAT = /^[A-Za-z0-9_-]{1,40}$/;
/**
 * Most tokens a map chat prompt (with its schema) may be estimated at; a larger one is refused before sending (`over_budget`).
 * The model reads 200k tokens ({@link MAP_CHAT_MODEL_WINDOW}); the other 50k are left for the CLI's own system prompt and the
 * reply. Measured with {@link estimateMapChatTokens}, which counts Chinese as Chinese.
 */
export const MAP_CHAT_TOKEN_BUDGET = 150_000;
/** The context window of the models map chat runs on, in tokens. */
export const MAP_CHAT_MODEL_WINDOW = 200_000;
export { estimateMapChatTokens, MAP_CHAT_CJK_TOKENS_PER_CHAR } from "../../map-chat-tokens";

/** The longest brief a final question keeps. */
const QUESTION_MAX_CHARS = 2_000;

export type MapChatAction =
  /**
   * `parentId` "" = a new root card; `new:<ref>` = a card created earlier in this reply. `ref` names this card for later actions
   * (absent = none). `topicKind` (absent = an ordinary topic), `leaning` and `strength` (only with a hypothesis) are its type.
   */
  | {
      kind: "add_child";
      parentId: string;
      title: string;
      summary: string;
      ref?: string;
      topicKind?: TopicKind;
      leaning?: HypothesisLeaning;
      strength?: HypothesisStrength;
      /** A final question's brief (from `detail` with `conclusion`), kept as the note's prompt. */
      question?: string;
      /** The selected annotated picture this card stands for (its image root); the first such card of a reply only. */
      imageId?: string;
    }
  | { kind: "rename_topic"; nodeId: string; title: string }
  | { kind: "update_summary"; nodeId: string; summary: string }
  | { kind: "edit_topic_note"; nodeId: string; detail: string }
  /**
   * `beforeId` (absent = none) puts the card in front of that child of `newParentId`, which also reorders cards that keep their
   * parent; without it the card goes under `newParentId` as before.
   */
  | { kind: "move_topic"; nodeId: string; newParentId: string; beforeId?: string }
  /** Puts the listed children of `parentId` in this order (first to last) among their siblings; the cards stay under `parentId`. */
  | { kind: "reorder_topics"; parentId: string; nodeIds: string[] }
  | { kind: "delete_topic"; nodeId: string; branch: boolean }
  | { kind: "edit_md_file"; path: string; find: string; replace: string }
  | { kind: "create_md_file"; path: string; content: string }
  | { kind: "read_md_file"; path: string }
  /** Changes to the brief fields of existing cards of a book plan under review (only when the context has `bookPlan`); a change to covers, points or previous carries its whole new checklist. Never adds, removes or moves a card. */
  | { kind: "edit_book_plan"; changes: PlanEditChange[] }
  /** The structure changes of a book plan under review (only when the context has `bookPlan`): the parser's grouping of add_child, move_topic, delete_topic and rename_topic, always last in the reply. */
  | { kind: "edit_book_structure"; items: ChatStructureItem[] }
  /** The whole new thread of the book plan under review (only when the context has `bookPlan`). */
  | { kind: "edit_book_thread"; content: string }
  /** `all` is true when the reply asked for every card; `nodeIds` then lists them all. */
  | { kind: "select_topics"; nodeIds: string[]; all: boolean }
  | {
      kind: "run_map_action";
      action: MapRunAction;
      /** Targets; empty = the current selection. */
      nodeIds: string[];
      /** merge: title of the merged card. */
      title: string;
      /** expand: optional direction. research_standard: extra requirements for the research. find_images: the search words ("" = the target card's title, decided by the view). */
      direction: string;
      /**
       * expand: the levels the user named; absent = not named (a card with a parent then grows one level, a root card its whole
       * tree), -1 = the whole branch, N = that many levels. Ignored by every other action.
       */
      levels?: number;
      /**
       * expand, set by the program only (never read from a reply): the user pressed "Grow each branch of X one more level"; the
       * one target is X, and every card at the end of its branches grows one level, as one undo step.
       */
      each?: true;
      /** research_standard: the mode the user asked for; "" = not named (the view uses the map's remembered mode). Ignored by every other action. */
      mode: MapChatResearchMode | "";
      /** research_standard: true = also search for images (Standard only; a Quick research never does). Ignored by every other action. */
      images: boolean;
      /** research_standard: the model says this research needs the web (unfamiliar or recent topic, or its reply says it will search). Present only when true; a missing or non-boolean-true field in the reply is false. */
      needsWeb?: true;
      /** research_standard: the user said "not this time" for pictures: this one research finds none, whatever the setting says. Present only when true; never changes a setting. */
      imagesOff?: true;
      /** research_standard: the user asked for videos in words: this one research asks for them (Standard), whatever the setting says. Present only when true; never changes a setting. */
      videos?: true;
      /** research_standard: the user said "not this time" for videos: this one research adds none, whatever the setting says. Present only when true; never changes a setting. */
      videosOff?: true;
      /** research_standard: true = retry the targets on the other provider (this run only); the view honours it only for targets that offer `retryWith`. Present only when true. */
      otherProvider?: true;
      /** research_standard: true = the user explicitly asked for the whole note to be rewritten; the write-back replaces it ("fresh", with a backup) for this run only. Present only when true. */
      rewrite?: true;
    }
  /**
   * Looks for one picture on the web and puts it on the canvas as an annotated image (not into a card: that is `find_images`).
   * `direction` is the search words. At most one per reply; the view does the search and the placement.
   */
  | { kind: "place_image"; direction: string }
  /** Always the first action: a new map, opened for the rest of the reply. */
  | { kind: "create_map"; title: string }
  /** Always the last action: switch to the map the title names (matched by the view, not the model). */
  | { kind: "open_map"; title: string }
  /** Always the first action: names the map the user is talking in (an empty map still waiting for its name); no other map is made. */
  | { kind: "rename_map"; title: string }
  | { kind: "collapse_topic"; nodeId: string }
  | { kind: "expand_topic"; nodeId: string }
  /**
   * Sets or changes the map's goal: `goal` is what the reader wants from the map, `nodeIds` the nearest first-layer branch
   * and, optionally, one second-nearest. The other first-layer branches are folded (display only, content kept) and the
   * lines into the near branches are drawn thick. Changing the goal is the same action again.
   */
  | { kind: "set_goal"; goal: string; nodeIds: string[] }
  /** Removes the goal; what the goal folded is given back. */
  | { kind: "clear_goal" }
  | { kind: "auto_layout" }
  | { kind: "focus_topic"; nodeId: string }
  /**
   * Sets the topic type of one or more cards: only the note's frontmatter, never the title, the note body, the id, the parent or
   * the relations. `leaning` and `strength` (only with a hypothesis; absent = keep it, or undecided and none for a card that becomes one) are its evidence state.
   */
  | {
      kind: "set_topic_kind";
      nodeIds: string[];
      topicKind: TopicKind;
      leaning?: HypothesisLeaning;
      strength?: HypothesisStrength;
      /** With `conclusion` and exactly one card: the final question's brief, kept as its prompt. */
      question?: string;
    }
  /**
   * The user's words could mean only the type, or also new content (for example "make it atomic knowledge": a new type, or one
   * single concept). Nothing is applied: the view offers the choices under the answer and acts on the one the user picks.
   */
  | { kind: "ask_topic_kind"; nodeIds: string[]; topicKind: TopicKind }
  /**
   * Adds one relation `fromId` (A) -> `toId` (B) of `relationKind` (`related` has no direction), with an optional one-line
   * `description` (absent = none). Either end may be a `new:<ref>` card of this reply. Same rules as a relation added by hand.
   */
  | {
      kind: "add_relation";
      fromId: string;
      toId: string;
      relationKind: TopicRelationKind;
      description?: string;
    }
  /** Removes the one relation between two cards (a pair holds at most one, of any kind and in either direction). */
  | { kind: "remove_relation"; fromId: string; toId: string }
  /**
   * Sets or clears the appearance of one or more cards, with the same rules as the topic panel. `color` absent keeps the
   * colour, "none" clears it. `markers` / `formats` (card styles) are turned on, `removeMarkers` / `removeFormats` off ("all" = every one).
   * The text size keeps one value. Absent lists change nothing.
   */
  | {
      kind: "set_appearance";
      nodeIds: string[];
      color?: TopicColor | "none";
      markers?: TopicMarker[];
      removeMarkers?: (TopicMarker | "all")[];
      formats?: TopicStyle[];
      removeFormats?: (TopicStyle | "all")[];
    }
  /**
   * Places one anchor on the selected annotated image `imageId` at the relative position `x`, `y` (0-1) with a one-line `note`
   * (at most {@link NOTE_LIMIT} characters, "" = none). `ref` names it for later `link_anchor`s as `anchor:<ref>`; the view
   * makes the real anchor id.
   */
  | { kind: "add_anchor"; imageId: string; ref: string; x: number; y: number; note: string }
  /**
   * Links one anchor of that image (`anchorId`: an existing anchor id or `anchor:<ref>`) to a card (`nodeId`: an existing card or
   * `new:<ref>`) with `relationKind` and an optional one-line `description`. The relation runs from the anchor to the card.
   */
  | {
      kind: "link_anchor";
      imageId: string;
      anchorId: string;
      nodeId: string;
      relationKind: TopicRelationKind;
      description?: string;
    }
  /**
   * Suggests moving one existing anchor (`anchorId`) of the selected annotated image to the relative position `x`, `y` (0-1, never
   * clamped: a value outside 0-1 is refused). Always a plan: it is written only after the user confirms.
   */
  | {
      kind: "move_anchor";
      imageId: string;
      anchorId: string;
      x: number;
      y: number;
      /** Set by the parser from the selected picture's file path, never from the reply: a picture replaced before Apply is stale. */
      imageRef?: string;
    }
  /**
   * The AI's one-line draft of what the selected picture shows (at most {@link NOTE_LIMIT} characters). Only when the picture has no
   * note or only the AI's own draft: a note the user wrote is never rewritten. A plain picture becomes one with a note.
   */
  | { kind: "set_image_note"; imageId: string; note: string };

export type MapChatRejectCode =
  | "bad_item"
  | "unknown_kind"
  | "unknown_node"
  | "missing_field"
  | "bad_value"
  | "cycle"
  | "too_many"
  /** A `ref` that is malformed or repeated, or a `new:` id that no earlier kept action defines (or one used where it cannot be). */
  | "bad_ref"
  /** Book plan only: the plan is being re-planned, so no book or structure action is taken. */
  | "book_busy"
  /** Book plan only: reorder_topics is not done (move_topic is). */
  | "book_reorder"
  /** Book plan only: a card changed by an earlier edit_book_plan of the reply, or a second thread. */
  | "book_duplicate"
  /** A topic type on a map that has none (AIM). An `add_child` that carries one is kept as an ordinary topic and counted here too. */
  | "no_topic_kinds"
  /** A relation action on a map that has no relations (AIM). */
  | "no_relations"
  /** A relation the map does not allow (a self link, a second link on a pair, a derivation or prerequisite cycle). */
  | "relation_not_allowed"
  /** A remove_relation for two cards that hold no relation. */
  | "unknown_relation"
  /** A move_topic whose `beforeId`, or a reorder_topics card, is not a child of the target parent (at that point of the reply). */
  | "not_sibling"
  /** An appearance change on a map whose cards have none to edit (AIM). */
  | "no_appearance"
  /** An anchor action whose `imageId` is not the annotated image selected in this turn (none selected, an ordinary image, or another image). */
  | "no_image";
export interface MapChatRejection {
  index: number;
  code: MapChatRejectCode;
}
export interface MapChatResult {
  reply: string;
  actions: MapChatAction[];
  /** What is still to do after this reply, one line of at most {@link MAP_CHAT_REMAINING_LIMIT} characters; "" = everything asked is done (or a reply that has no such field). The program continues on its own when it is not empty. */
  remaining: string;
  /**
   * The model's judgement that the user's message explicitly asks to change the map (add, edit, delete, build, tidy up and the like).
   * Absent, not `true` or a reply that could not be read = not asked (decision 2026-11-28-vam-v3-3#33): every write is then a plan.
   */
  changeRequested?: boolean;
  /** The steps of a whole multi-step instruction and where it stands; absent or malformed = none (never fails the reply). */
  progress?: MapChatProgress;
  /** Items that were dropped (never applied) or, for `no_topic_kinds`, applied without their type; shown only as a count. */
  rejected: MapChatRejection[];
  /** Set by the service: a StructuredOutput call the provider did not take had more actions than this reply (work may be lost). */
  droppedOnRetry?: boolean;
  /** Relations the model suggests (V3.3 P4.4): never applied with the reply, only one by one when the user adopts it; absent = none. */
  suggestions?: MapChatRelationSuggestion[];
  /** A comparison table of cards (V3.3 P4.5): shown read only under the reply, never written; absent = none. */
  comparison?: MapChatComparison;
  /** After a tree was built (only on a reply with nothing `remaining`): next steps the user can send with one click; absent = none. */
  upgrades?: MapChatUpgrade[];
}
/** At most this many upgrade offers are kept from one reply (the first valid ones). */
export const MAP_CHAT_UPGRADE_LIMIT = 3;
/** One offer to improve the tree just built: the button's words and the message a click sends as the user's. Nothing is done before. */
export interface MapChatUpgrade {
  label: string;
  message: string;
}
export { MAP_CHAT_COMPARISON_LIMIT };
/** At most this many relation suggestions are kept from one reply (the first valid ones). */
export const MAP_CHAT_SUGGESTION_LIMIT = 5;
/** One suggested relation between two existing cards of this map, with why (`reason`) and where that comes from (`source`). */
export interface MapChatRelationSuggestion {
  fromId: string;
  toId: string;
  relationKind: TopicRelationKind;
  reason: string;
  source: string;
}
export class MapChatError extends Error {
  constructor(
    readonly code: "empty" | "over_budget" | "stopped" | "invalid",
    message: string
  ) {
    super(message);
    this.name = "MapChatError";
  }
}

export interface MapChatRequest {
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  message: string;
  context: MapChatContext;
  language: ContentLanguage;
  /** Language of the prompt and model output; defaults to `language`. */
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  /** Trusted: the selected image as a data URL, for the runtime's image input only; never serialized into a prompt, never stored. */
  imageDataUrl?: string;
  /** The local date (YYYY-MM-DD) the prompt states; absent: today's date from the machine's clock. */
  today?: string;
}

/** Characters of `remaining` kept: it is read by the next round, it is not knowledge content. */
export const MAP_CHAT_REMAINING_LIMIT = 500;
/**
 * The `remaining` of a reply: a missing field or a value that is not a string (an older reply, version 17 and before) is "" (nothing
 * left, no continuation); a string is trimmed, squeezed to one line and cut to {@link MAP_CHAT_REMAINING_LIMIT} characters.
 */
export function normalizeRemaining(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > MAP_CHAT_REMAINING_LIMIT ? characters.slice(0, MAP_CHAT_REMAINING_LIMIT).join("") : text;
}

const STRING = { type: "string" };
export const MAP_CHAT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    reply: STRING,
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        // parseMapChat reads only the named fields, so a stray one (a context key copied over) must not fail the whole reply.
        [IGNORE_EXTRA_FIELDS]: true,
        properties: {
          kind: {
            type: "string",
            enum: [...MAP_CHAT_ACTION_KINDS]
          },
          nodeId: STRING,
          ref: STRING,
          parentId: STRING,
          newParentId: STRING,
          beforeId: STRING,
          title: STRING,
          summary: STRING,
          detail: STRING,
          path: STRING,
          find: STRING,
          replace: STRING,
          content: STRING,
          nodeIds: { type: "array", items: STRING },
          all: { type: "boolean" },
          branch: { type: "boolean" },
          action: {
            type: "string",
            enum: [...MAP_RUN_ACTIONS, ""]
          },
          direction: STRING,
          levels: { type: "number" },
          mode: { type: "string", enum: [...MAP_CHAT_RESEARCH_MODES, ""] },
          images: { type: "boolean" },
          needsWeb: { type: "boolean" },
          otherProvider: { type: "boolean" },
          rewrite: { type: "boolean" },
          imagesOff: { type: "boolean" },
          videos: { type: "boolean" },
          videosOff: { type: "boolean" },
          topicKind: { type: "string", enum: [...TOPIC_KINDS, ""] },
          leaning: { type: "string", enum: [...HYPOTHESIS_LEANINGS, ""] },
          strength: { type: "string", enum: [...HYPOTHESIS_STRENGTHS, ""] },
          fromId: STRING,
          toId: STRING,
          relationKind: { type: "string", enum: [...TOPIC_RELATION_KINDS, ""] },
          description: STRING,
          color: { type: "string", enum: [...TOPIC_COLORS, "none", ""] },
          markers: { type: "array", items: { type: "string", enum: [...TOPIC_MARKERS] } },
          removeMarkers: { type: "array", items: { type: "string", enum: [...TOPIC_MARKERS, "all"] } },
          formats: { type: "array", items: { type: "string", enum: [...TOPIC_STYLES] } },
          removeFormats: { type: "array", items: { type: "string", enum: [...TOPIC_STYLES, "all"] } },
          imageId: STRING,
          anchorId: STRING,
          x: { type: "number" },
          y: { type: "number" },
          note: STRING,
          // edit_book_plan only: one entry per card to change; an empty string or list keeps that field.
          changes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                id: STRING,
                covers: STRING,
                points: { type: "array", items: STRING },
                entry: STRING,
                handoff: STRING,
                previous: STRING,
                checklist: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: { type: { type: "string", enum: ["structure", "fact"] }, text: STRING },
                    required: ["type", "text"]
                  }
                }
              },
              required: ["id", "covers", "points", "entry", "handoff", "previous", "checklist"]
            }
          }
        },
        // Only these two: the Claude CLI sends the whole reply back to be written again when one action lacks a required field, and
        // unused fields written out empty were most of a long reply. The parser reads a missing field as empty. "imagesOff" is required
        // because a fast model that said "no pictures this time" set only images:false and left it out, and the picture search still ran.
        required: ["kind", "imagesOff"]
      }
    },
    remaining: STRING,
    changeRequested: { type: "boolean" },
    progress: {
      type: "object",
      additionalProperties: false,
      properties: {
        steps: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: { name: STRING, status: { type: "string", enum: ["done", "current", "todo"] } },
            required: ["name", "status"]
          }
        },
        current: { type: "integer" }
      },
      required: ["steps"]
    },
    comparison: {
      type: "object",
      additionalProperties: false,
      properties: {
        attributes: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: { name: STRING, unit: STRING },
            required: ["name"]
          }
        },
        rows: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              nodeId: STRING,
              values: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: { value: { type: ["string", "null"] }, unit: { type: ["string", "null"] } },
                  required: ["value"]
                }
              }
            },
            required: ["nodeId", "values"]
          }
        }
      },
      required: ["attributes", "rows"]
    },
    suggestions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          fromId: STRING,
          toId: STRING,
          relationKind: { type: "string", enum: [...TOPIC_RELATION_KINDS] },
          reason: STRING,
          source: STRING
        },
        required: ["fromId", "toId", "relationKind", "reason", "source"]
      }
    },
    upgrades: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { label: STRING, message: STRING },
        required: ["label", "message"]
      }
    }
  },
  required: ["reply", "actions", "remaining"]
};

const invalid = (detail: string): MapChatError => new MapChatError("invalid", `Map chat reply is not valid: ${detail}`);

/** Marker ids older versions offered (priority, progress, flag, face): a model that still names one has it left out, nothing else. */
const RETIRED_MARKER =
  /^(?:priority-[1-5]|progress-(?:0|25|50|75|100)|flag-(?:red|yellow|green|blue)|smile|neutral|sad|question)$/;

class Dropped extends Error {
  constructor(readonly code: MapChatRejectCode) {
    super(code);
  }
}

/**
 * A new card's summary that names a note the user showed the chat by its path ("source: Reading/Notes.md") gets a wikilink
 * ("[[Reading/Notes]]") instead, so the source can be clicked and the note lists the card as a backlink. Text already inside
 * a wikilink is left alone.
 */
export function linkSources(summary: string, paths: readonly string[] | undefined): string {
  if (!summary || !paths?.length) return summary;
  let out = summary;
  for (const path of paths) {
    if (!/\.md$/i.test(path)) continue;
    const target = path.replace(/\.md$/i, "");
    const escaped = escapeRegExp(path);
    const pattern = new RegExp("`?" + escaped + "`?", "g");
    out = out
      .split(/(\[\[[^\]]*\]\])/)
      .map(part => (part.startsWith("[[") ? part : part.replace(pattern, `[[${target}]]`)))
      .join("");
  }
  return out;
}

/**
 * Parser. A reply that is not a JSON object with a string `reply` and an `actions` array rejects the whole reply with
 * {@link MapChatError}. Inside `actions` each item is judged alone: one that is not an object, has an unknown kind, names a
 * card that is not in the supplied context, misses a field its kind needs, or would put a card under itself is dropped and
 * counted in `rejected`. Nothing dropped is applied; strings are trimmed, and unused fields are ignored.
 *
 * A reply may build a tree in one go: an `add_child` with `ref: "n1"` can be named `new:n1` by `parentId`, `newParentId`,
 * `nodeIds` and the view operations that follow it. Only a ref defined by an earlier item that was kept counts; a repeated,
 * malformed, forward or undefined ref (also one whose defining item was dropped) drops the item as `bad_ref`. A `new:` id has no
 * baseline, so rename, summary, note and delete actions refuse it. `parentId: ""` on `add_child` is a new root card.
 * `create_map` is only valid as the first item and `open_map` only as the last; after `create_map` the cards of the old map are
 * out of reach. With `noEditableMap` the reply must start with `create_map` (a lone `open_map` is also fine): any other first item (and everything before the
 * create) is dropped.
 */
export function parseMapChat(
  raw: string,
  context: Pick<MapChatContext, "nodeIds" | "parents"> & {
    bookPlan?: Pick<NonNullable<MapChatContext["bookPlan"]>, "unlocked" | "ranges"> & { busy?: boolean };
    sourcePaths?: readonly string[];
    noEditableMap?: boolean;
    aim?: boolean;
    relations?: readonly MapChatRelation[];
    selectedImage?: MapChatImageScope;
    /** Ids of this map's knowledge references (V3.3 P4.4): one end of an add_relation or a suggestion, never both. */
    refIds?: readonly string[];
  }
): MapChatResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw invalid("JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("object");
  const body = value as Record<string, unknown>;
  if (typeof body.reply !== "string") throw invalid("reply");
  if (!Array.isArray(body.actions)) throw invalid("actions");
  const known = new Set(context.nodeIds);
  const referenceIds = new Set((context.refIds ?? []).filter(id => !known.has(id)));
  // Parent links of the supplied cards, plus those of the cards this reply creates, as each kept move leaves them (for the
  // cycle check and the `beforeId` of a move).
  const parents: Record<string, string | null | undefined> = { ...context.parents };
  const refs = new Set<string>();
  // The map's relations as the reply goes: an add or a remove changes it for the items after it (reversing = remove, then add).
  let relations: TopicRelation[] = (context.relations ?? []).map(link => ({
    kind: link.kind,
    from: link.from,
    to: link.to
  }));
  const samePair = (link: { from: string; to: string }, a: string, b: string): boolean =>
    (link.from === a && link.to === b) || (link.from === b && link.to === a);
  // The selected image as the reply goes: its anchors and relations, plus those earlier kept actions add (for the limits and the pair check).
  const shown = context.selectedImage;
  const anchorRefs = new Set<string>();
  let anchorCount = shown?.anchorIds.length ?? 0;
  const anchorLinks: { from: string; to: string }[] = [...(shown?.relations ?? [])];
  let created = false;
  const underOrSame = (id: string, ancestor: string): boolean => {
    for (let at: string | null | undefined = id, hops = 0; at && hops < 10_000; at = parents[at], hops++)
      if (at === ancestor) return true;
    return false;
  };
  const total = body.actions.length;
  const actions: MapChatAction[] = [];
  const rejected: MapChatRejection[] = [];
  // A book plan under review: the structure items of the reply (grouped into one action, last), the cards an edit_book_plan already
  // changed, and whether a thread was already kept.
  const items: ChatStructureItem[] = [];
  let placedImage = false;
  const planned = new Set<string>();
  let threaded = false;
  body.actions.forEach((entry: unknown, index: number) => {
    try {
      if (index >= MAP_CHAT_MAX_ACTIONS) throw new Dropped("too_many");
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Dropped("bad_item");
      const item = entry as Record<string, unknown>;
      /** `allowEmpty`: the field must be present as a string, but an empty one is a value (clearing a note body), not a missing field. */
      const text = (key: string, required = true, allowEmpty = false): string => {
        const field = item[key];
        if (field === undefined || field === null) {
          if (required) throw new Dropped("missing_field");
          return "";
        }
        if (typeof field !== "string") throw new Dropped("bad_value");
        const trimmed = field.trim();
        if (required && !allowEmpty && !trimmed) throw new Dropped("missing_field");
        return trimmed;
      };
      const rawText = (key: string): string => {
        const field = item[key];
        if (field === undefined || field === null) return "";
        if (typeof field !== "string") throw new Dropped("bad_value");
        return field;
      };
      const flag = (key: string): boolean => item[key] === true;
      /** The topic type an item names; "" when none. An unknown one drops the item. */
      const topicKind = (): TopicKind | "" => {
        const given = text("topicKind", false);
        if (given && !(TOPIC_KINDS as readonly string[]).includes(given)) throw new Dropped("bad_value");
        return given as TopicKind | "";
      };
      /** A hypothesis strength; "" when none. An unknown one drops the item; one next to another type is ignored. */
      const strength = (kind: TopicKind | ""): HypothesisStrength | "" => {
        const given = text("strength", false);
        if (given && !(HYPOTHESIS_STRENGTHS as readonly string[]).includes(given)) throw new Dropped("bad_value");
        return kind === "hypothesis" ? (given as HypothesisStrength | "") : "";
      };
      /** A hypothesis leaning; "" when none. An unknown one drops the item; one next to another type is ignored. */
      const leaning = (kind: TopicKind | ""): HypothesisLeaning | "" => {
        const given = text("leaning", false);
        if (given && !(HYPOTHESIS_LEANINGS as readonly string[]).includes(given)) throw new Dropped("bad_value");
        return kind === "hypothesis" ? (given as HypothesisLeaning | "") : "";
      };
      /** One card id: a supplied card, or (when `allowNew`) a `new:` ref an earlier kept item defined. */
      const resolve = (id: string, allowNew: boolean): string => {
        if (id.startsWith(MAP_CHAT_NEW_PREFIX)) {
          if (!allowNew || !refs.has(id.slice(MAP_CHAT_NEW_PREFIX.length))) throw new Dropped("bad_ref");
          return id;
        }
        // A bare string that is no supplied card but names a ref an earlier kept item defined reads as `new:<ref>` (haiku drops the prefix).
        if (allowNew && refs.has(id) && (created || !known.has(id))) return `${MAP_CHAT_NEW_PREFIX}${id}`;
        if (created || !known.has(id)) throw new Dropped("unknown_node");
        return id;
      };
      const node = (key: string, allowNew = false): string => resolve(text(key), allowNew);
      const list = (key: string): string[] => {
        const field = item[key];
        if (field === undefined || field === null) return [];
        if (!Array.isArray(field) || field.some(id => typeof id !== "string")) throw new Dropped("bad_value");
        const ids = [...new Set((field as string[]).map(id => id.trim()).filter(Boolean))];
        return ids.map(id => resolve(id, true));
      };
      const kind = item.kind;
      if (kind === RETIRED_KIND) throw new Dropped("bad_value");
      if (typeof kind !== "string" || !(MAP_CHAT_ACTION_KINDS as readonly string[]).includes(kind))
        throw new Dropped("unknown_kind");
      if (context.noEditableMap && !created && kind !== "create_map" && kind !== "open_map")
        throw new Dropped("bad_value");
      // A book plan being re-planned takes nothing; one under review takes structure changes only as `items` (below), never a reorder.
      if (context.bookPlan?.busy && BOOK_PLAN_BUSY_KINDS.has(kind)) throw new Dropped("book_busy");
      if (context.bookPlan && kind === "reorder_topics") throw new Dropped("book_reorder");
      const book = !!context.bookPlan && BOOK_PLAN_STRUCTURE_KINDS.has(kind);
      if (book && items.length >= BOOK_STRUCTURE_ITEM_LIMIT) throw new Dropped("too_many");
      /** The one annotated image a reply may act on: the one selected in this turn. */
      const image = (): void => {
        if (!shown || shown.kind !== "annotated" || text("imageId") !== shown.id) throw new Dropped("no_image");
        if (context.aim) throw new Dropped("no_relations");
      };
      /** A coordinate: a finite number, clamped to 0-1 (the canvas's own rule for an anchor). */
      const unit = (key: string): number => {
        const field = item[key];
        if (typeof field !== "number" || !Number.isFinite(field)) throw new Dropped("bad_value");
        return Math.min(1, Math.max(0, field));
      };
      switch (kind as MapChatActionKind) {
        case "add_child": {
          // Plain `content` is ignored; one that is not text still drops the action.
          text("content", false);
          if (book) {
            // Under a chapter or the book (an existing card); a `new:` parent is not possible here. `note` is the reason.
            const parentId = node("parentId");
            const title = text("title");
            const given = text("beforeId", false);
            const beforeId = given ? node("beforeId") : "";
            if (beforeId && parents[beforeId] !== parentId) throw new Dropped("not_sibling");
            const reason = text("note", false);
            items.push({
              kind: "add",
              parentId,
              title,
              summary: linkSources(text("summary", false), context.sourcePaths),
              ...(beforeId ? { beforeId } : {}),
              ...(reason ? { reason } : {})
            });
            break;
          }
          const given = text("parentId", false);
          const parentId = given ? resolve(given, true) : "";
          const title = text("title");
          const ref = text("ref", false);
          if (ref && (!REF_FORMAT.test(ref) || refs.has(ref))) throw new Dropped("bad_ref");
          const typed = topicKind();
          const power = strength(typed);
          const lean = leaning(typed);
          // An AIM map has no types: the card is still added, as an ordinary topic, and its type is counted as skipped.
          const keepType = !context.aim && typed !== "" && typed !== "topic";
          if (context.aim && typed !== "" && typed !== "topic") rejected.push({ index, code: "no_topic_kinds" });
          const question =
            keepType && typed === "conclusion" && !parentId ? text("detail", false).slice(0, QUESTION_MAX_CHARS) : "";
          // The card that stands for the selected picture: one per picture, never a part made in this reply's own tree. Anything else
          // with an imageId is an ordinary card.
          const imageRoot =
            shown?.kind === "annotated" &&
            text("imageId", false) === shown.id &&
            !shown.topicId &&
            !context.aim &&
            !parentId.startsWith(MAP_CHAT_NEW_PREFIX) &&
            !actions.some(action => action.kind === "add_child" && action.imageId)
              ? shown.id
              : "";
          actions.push({
            kind: "add_child",
            parentId,
            title,
            summary: linkSources(text("summary", false), context.sourcePaths),
            ...(ref ? { ref } : {}),
            ...(keepType ? { topicKind: typed as TopicKind } : {}),
            ...(keepType && lean ? { leaning: lean } : {}),
            ...(keepType && power ? { strength: power } : {}),
            ...(question ? { question } : {}),
            ...(imageRoot ? { imageId: imageRoot } : {})
          });
          if (ref) {
            refs.add(ref);
            parents[`${MAP_CHAT_NEW_PREFIX}${ref}`] = parentId || null;
          }
          break;
        }
        case "rename_topic":
          if (book) {
            const nodeId = node("nodeId");
            const title = text("title");
            const reason = text("note", false);
            items.push({ kind: "rename", nodeId, title, ...(reason ? { reason } : {}) });
            break;
          }
          actions.push({ kind: "rename_topic", nodeId: node("nodeId"), title: text("title") });
          break;
        case "update_summary":
          actions.push({ kind: "update_summary", nodeId: node("nodeId"), summary: text("summary", true, true) });
          break;
        case "edit_topic_note":
          actions.push({ kind: "edit_topic_note", nodeId: node("nodeId"), detail: text("detail", true, true) });
          break;
        case "move_topic": {
          const nodeId = node("nodeId"),
            newParentId = node("newParentId", true);
          if (underOrSame(newParentId, nodeId)) throw new Dropped("cycle");
          const given = text("beforeId", false);
          const beforeId = given ? resolve(given, true) : "";
          // The card to go before must already sit under the target parent (as the earlier items of this reply left it).
          if (beforeId && (beforeId === nodeId || parents[beforeId] !== newParentId)) throw new Dropped("not_sibling");
          if (book) {
            const reason = text("note", false);
            items.push({
              kind: "move",
              nodeId,
              newParentId,
              ...(beforeId ? { beforeId } : {}),
              ...(reason ? { reason } : {})
            });
          } else actions.push({ kind: "move_topic", nodeId, newParentId, ...(beforeId ? { beforeId } : {}) });
          parents[nodeId] = newParentId;
          break;
        }
        case "reorder_topics": {
          const parentId = resolve(text("parentId"), true);
          const nodeIds = list("nodeIds");
          if (nodeIds.length < 2) throw new Dropped("missing_field");
          // Every listed card must already sit under the parent (as the earlier items of this reply left them).
          if (nodeIds.some(id => parents[id] !== parentId)) throw new Dropped("not_sibling");
          actions.push({ kind: "reorder_topics", parentId, nodeIds });
          break;
        }
        case "delete_topic":
          if (book) {
            const nodeId = node("nodeId");
            const reason = text("note", false);
            items.push({
              kind: "remove",
              nodeId,
              ...(flag("branch") ? { branch: true } : {}),
              ...(reason ? { reason } : {})
            });
            break;
          }
          actions.push({ kind: "delete_topic", nodeId: node("nodeId"), branch: flag("branch") });
          break;
        case "edit_md_file": {
          const path = text("path");
          const find = rawText("find");
          if (!find) throw new Dropped("missing_field");
          actions.push({ kind: "edit_md_file", path, find, replace: rawText("replace") });
          break;
        }
        case "create_md_file": {
          const path = text("path");
          const content = rawText("content");
          if (!content.trim()) throw new Dropped("missing_field");
          actions.push({ kind: "create_md_file", path, content });
          break;
        }
        case "edit_book_plan": {
          // Only while a book plan is under review (the context sent one): the cards it may name are the unlocked ones it listed.
          const plan = context.bookPlan;
          if (!plan) throw new Dropped("bad_value");
          if (!Array.isArray(item.changes)) throw new Dropped("missing_field");
          const known = new Set(plan.unlocked);
          const seen = new Set<string>();
          const changes: PlanEditChange[] = [];
          const codes: MapChatRejectCode[] = [];
          for (const one of item.changes) {
            const change = parseChange(one, known, new Map(Object.entries(plan.ranges ?? {})));
            // A card with a bad shape, an unknown or locked id, or a repeated id is dropped on its own; so is a change to covers, points or
            // previous that comes without the checklist written for it (the old checklist would describe the old ideas).
            if (!change || seen.has(change.id)) codes.push("bad_value");
            else if (planned.has(change.id)) codes.push("book_duplicate");
            else if (changesBrief(change) && !change.checklist) codes.push("missing_field");
            else {
              seen.add(change.id);
              changes.push(change);
            }
          }
          if (!changes.length) throw new Dropped(codes[0] ?? "missing_field");
          for (const code of codes) rejected.push({ index, code });
          for (const change of changes) planned.add(change.id);
          actions.push({ kind: "edit_book_plan", changes });
          break;
        }
        case "edit_book_thread": {
          if (!context.bookPlan) throw new Dropped("bad_value");
          const content = text("content");
          if (threaded) throw new Dropped("book_duplicate");
          threaded = true;
          actions.push({ kind: "edit_book_thread", content });
          break;
        }
        case "read_md_file":
          actions.push({ kind: "read_md_file", path: text("path") });
          break;
        case "select_topics": {
          const all = flag("all");
          if (all && created) throw new Dropped("bad_value");
          const nodeIds = all ? [...known] : list("nodeIds");
          if (!nodeIds.length) throw new Dropped("missing_field");
          actions.push({ kind: "select_topics", nodeIds, all });
          break;
        }
        case "run_map_action": {
          const action = text("action");
          if (!(MAP_RUN_ACTIONS as readonly string[]).includes(action)) throw new Dropped("bad_value");
          const nodeIds = list("nodeIds");
          const title = text("title", false);
          if (action === "merge" && !title) throw new Dropped("missing_field");
          // find_images: one or more cards (an existing card or a `new:<ref>`); empty means every selected card (the view checks).
          // mode and images only mean something to a research; every other action ignores them. A reply of version 5 or earlier
          // has `depth` instead of `mode`: a named depth reads as Standard, an empty one as not named.
          const research = action === "research_standard";
          let given = research ? text("mode", false) : "";
          if (given && !(MAP_CHAT_RESEARCH_MODES as readonly string[]).includes(given)) throw new Dropped("bad_value");
          if (research && !given && item.mode === undefined) {
            const legacy = text("depth", false);
            if (legacy && !(LEGACY_RESEARCH_DEPTHS as readonly string[]).includes(legacy))
              throw new Dropped("bad_value");
            if (legacy) given = "standard";
          }
          const mode = given as MapChatResearchMode | "";
          // expand only: a whole number; anything else (missing, 0, a string) is "not named", never a dropped action.
          const levels = action === "expand" && Number.isInteger(item.levels) ? (item.levels as number) : 0;
          actions.push({
            kind: "run_map_action",
            action: action as MapRunAction,
            nodeIds,
            title,
            direction: text("direction", false),
            ...(levels ? { levels: levels > 5 ? -1 : Math.max(-1, levels) } : {}),
            mode,
            images: research && flag("images") && !flag("imagesOff"),
            // Only a boolean `true` counts: a missing field (an older reply) or a string "true" is false.
            ...(research && flag("needsWeb") ? { needsWeb: true as const } : {}),
            ...(research && flag("otherProvider") ? { otherProvider: true as const } : {}),
            ...(research && flag("rewrite") ? { rewrite: true as const } : {}),
            // "Not this time" wins over "this time": an action that says both is read as the stricter, off.
            ...(research && mode !== "quick" && flag("imagesOff") ? { imagesOff: true as const } : {}),
            ...(research && mode !== "quick" && flag("videos") && !flag("videosOff") ? { videos: true as const } : {}),
            ...(research && mode !== "quick" && flag("videosOff") ? { videosOff: true as const } : {})
          });
          break;
        }
        case "place_image": {
          // The search words come from the model: one picture per reply, the rest is dropped.
          const direction = text("direction");
          if (placedImage) throw new Dropped("too_many");
          placedImage = true;
          actions.push({ kind: "place_image", direction });
          break;
        }
        case "create_map": {
          if (index !== 0) throw new Dropped("bad_value");
          actions.push({ kind: "create_map", title: text("title") });
          created = true;
          break;
        }
        case "rename_map": {
          if (index !== 0) throw new Dropped("bad_value");
          actions.push({ kind: "rename_map", title: text("title") });
          break;
        }
        case "open_map": {
          if (index !== total - 1 || created) throw new Dropped("bad_value");
          actions.push({ kind: "open_map", title: text("title") });
          break;
        }
        case "set_goal": {
          const goal = text("description");
          const nodeIds = list("nodeIds");
          if (!nodeIds.length) throw new Dropped("missing_field");
          if (nodeIds.length > 2 || nodeIds.some(id => id.startsWith(MAP_CHAT_NEW_PREFIX)))
            throw new Dropped("bad_value");
          actions.push({ kind: "set_goal", goal, nodeIds });
          break;
        }
        case "clear_goal":
          actions.push({ kind: "clear_goal" });
          break;
        case "collapse_topic":
          actions.push({ kind: "collapse_topic", nodeId: node("nodeId", true) });
          break;
        case "expand_topic":
          actions.push({ kind: "expand_topic", nodeId: node("nodeId", true) });
          break;
        case "auto_layout":
          actions.push({ kind: "auto_layout" });
          break;
        case "focus_topic":
          actions.push({ kind: "focus_topic", nodeId: node("nodeId", true) });
          break;
        case "set_topic_kind":
        case "ask_topic_kind": {
          const typed = topicKind();
          if (!typed) throw new Dropped("missing_field");
          const nodeIds = list("nodeIds");
          if (!nodeIds.length) throw new Dropped("missing_field");
          if (context.aim) throw new Dropped("no_topic_kinds");
          if (kind === "ask_topic_kind") {
            actions.push({ kind: "ask_topic_kind", nodeIds, topicKind: typed });
            break;
          }
          const power = strength(typed);
          const lean = leaning(typed);
          const question =
            typed === "conclusion" && nodeIds.length === 1 && !context.bookPlan
              ? text("detail", false).slice(0, QUESTION_MAX_CHARS)
              : "";
          actions.push({
            kind: "set_topic_kind",
            nodeIds,
            topicKind: typed,
            ...(lean ? { leaning: lean } : {}),
            ...(power ? { strength: power } : {}),
            ...(question ? { question } : {})
          });
          break;
        }
        case "set_appearance": {
          const nodeIds = list("nodeIds");
          if (!nodeIds.length) throw new Dropped("missing_field");
          /** A list of known values; an unknown one drops the item. Values matching `retired` are left out silently. */
          const values = <T extends string>(key: string, known: readonly string[], retired?: RegExp): T[] => {
            const field = item[key];
            if (field === undefined || field === null) return [];
            if (!Array.isArray(field) || field.some(value => typeof value !== "string")) throw new Dropped("bad_value");
            const given = [
              ...new Set((field as string[]).map(value => value.trim()).filter(value => value && !retired?.test(value)))
            ];
            if (given.some(value => !known.includes(value))) throw new Dropped("bad_value");
            return given as T[];
          };
          const color = text("color", false);
          if (color && color !== "none" && !(TOPIC_COLORS as readonly string[]).includes(color))
            throw new Dropped("bad_value");
          const markers = values<TopicMarker>("markers", TOPIC_MARKERS, RETIRED_MARKER);
          const removeMarkers = values<TopicMarker | "all">("removeMarkers", [...TOPIC_MARKERS, "all"], RETIRED_MARKER);
          const formats = values<TopicStyle>("formats", TOPIC_STYLES);
          const removeFormats = values<TopicStyle | "all">("removeFormats", [...TOPIC_STYLES, "all"]);
          // One text size, as the panel allows; a value both on and off is unclear.
          if (formats.includes("text-small") && formats.includes("text-large")) throw new Dropped("bad_value");
          if (markers.some(id => removeMarkers.includes(id)) || formats.some(id => removeFormats.includes(id)))
            throw new Dropped("bad_value");
          if (!color && !markers.length && !removeMarkers.length && !formats.length && !removeFormats.length)
            throw new Dropped("missing_field");
          if (context.aim) throw new Dropped("no_appearance");
          actions.push({
            kind: "set_appearance",
            nodeIds,
            ...(color ? { color: color as TopicColor | "none" } : {}),
            ...(markers.length ? { markers } : {}),
            ...(removeMarkers.length ? { removeMarkers } : {}),
            ...(formats.length ? { formats } : {}),
            ...(removeFormats.length ? { removeFormats } : {})
          });
          break;
        }
        case "add_relation": {
          // A bare string that is no supplied card but names a ref an earlier kept add_child defined reads as `new:<ref>`.
          const end = (key: string): string => {
            const id = text(key);
            if (!id.startsWith(MAP_CHAT_NEW_PREFIX) && !created && !known.has(id) && refs.has(id))
              return `${MAP_CHAT_NEW_PREFIX}${id}`;
            if (!created && referenceIds.has(id)) return id;
            return resolve(id, true);
          };
          const fromId = end("fromId"),
            toId = end("toId");
          // A reference of this map may be one end, not both (it is read-only and the relation belongs to this map).
          if (referenceIds.has(fromId) && referenceIds.has(toId)) throw new Dropped("relation_not_allowed");
          const given = text("relationKind");
          if (!(TOPIC_RELATION_KINDS as readonly string[]).includes(given)) throw new Dropped("bad_value");
          const relationKind = given as TopicRelationKind;
          // One line, the same limit as the description field of a relation added by hand; a longer one is not cut, it is refused.
          const description = text("description", false).replace(/\s+/g, " ");
          if ([...description].length > RELATION_DESCRIPTION_MAX_LENGTH) throw new Dropped("bad_value");
          if (context.aim) throw new Dropped("no_relations");
          if (!relationAllowed(relations, { kind: relationKind, from: fromId, to: toId }))
            throw new Dropped("relation_not_allowed");
          relations = [...relations, { kind: relationKind, from: fromId, to: toId }];
          actions.push({ kind: "add_relation", fromId, toId, relationKind, ...(description ? { description } : {}) });
          break;
        }
        case "add_anchor": {
          image();
          const ref = text("ref");
          if (!REF_FORMAT.test(ref) || anchorRefs.has(ref)) throw new Dropped("bad_ref");
          const x = unit("x"),
            y = unit("y");
          // The same cleaning as the canvas's own note: control characters become spaces, one line, at most NOTE_LIMIT characters.
          const note = [...rawText("note")]
            .map(char => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
            .join("")
            .trim()
            .slice(0, NOTE_LIMIT)
            .trim();
          if (anchorCount >= ANCHOR_LIMIT) throw new Dropped("too_many");
          anchorCount++;
          anchorRefs.add(ref);
          actions.push({ kind: "add_anchor", imageId: text("imageId"), ref, x, y, note });
          break;
        }
        case "set_image_note": {
          image();
          if (shown?.noteLocked) throw new Dropped("bad_value");
          const note = [...rawText("note")]
            .map(char => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
            .join("")
            .trim()
            .slice(0, NOTE_LIMIT)
            .trim();
          if (!note) throw new Dropped("missing_field");
          // One draft per reply: a second one is dropped.
          if (actions.some(done => done.kind === "set_image_note")) throw new Dropped("bad_value");
          actions.push({ kind: "set_image_note", imageId: text("imageId"), note });
          break;
        }
        case "link_anchor": {
          image();
          const anchorId = text("anchorId");
          if (anchorId.startsWith(MAP_CHAT_ANCHOR_PREFIX)) {
            if (!anchorRefs.has(anchorId.slice(MAP_CHAT_ANCHOR_PREFIX.length))) throw new Dropped("bad_ref");
          } else if (!shown?.anchorIds.includes(anchorId)) throw new Dropped("unknown_node");
          const nodeId = node("nodeId", true);
          // Empty is the plain link: which part a dot belongs to must not be lost for a missing word.
          const kindGiven = text("relationKind", false) || "related";
          if (!(TOPIC_RELATION_KINDS as readonly string[]).includes(kindGiven)) throw new Dropped("bad_value");
          const description = text("description", false).replace(/\s+/g, " ");
          if ([...description].length > RELATION_DESCRIPTION_MAX_LENGTH) throw new Dropped("bad_value");
          if (anchorLinks.length >= ANCHOR_RELATION_LIMIT) throw new Dropped("too_many");
          // A pair holds at most one relation, of any kind and in either direction.
          if (anchorLinks.some(link => samePair(link, anchorId, nodeId))) throw new Dropped("relation_not_allowed");
          anchorLinks.push({ from: anchorId, to: nodeId });
          actions.push({
            kind: "link_anchor",
            imageId: text("imageId"),
            anchorId,
            nodeId,
            relationKind: kindGiven as TopicRelationKind,
            ...(description ? { description } : {})
          });
          break;
        }
        case "move_anchor": {
          if (!shown || shown.kind !== "annotated") throw new Dropped("no_image");
          // An empty imageId means the selected picture; a different one is refused.
          const imageId = text("imageId", false) || shown.id;
          if (imageId !== shown.id) throw new Dropped("no_image");
          if (context.aim) throw new Dropped("no_relations");
          const anchorId = text("anchorId");
          if (!shown.anchorIds.includes(anchorId)) throw new Dropped("unknown_node");
          const [x, y] = ["x", "y"].map(key => {
            const field = item[key];
            if (typeof field !== "number" || !Number.isFinite(field) || field < 0 || field > 1)
              throw new Dropped("bad_value");
            return field;
          });
          actions.push({
            kind: "move_anchor",
            imageId,
            anchorId,
            x,
            y,
            ...(shown.path ? { imageRef: shown.path } : {})
          });
          break;
        }
        case "remove_relation": {
          // An end may be a knowledge reference of this map, as in add_relation (the writer allows it).
          const end = (key: string): string => {
            const id = text(key);
            return !created && referenceIds.has(id) ? id : resolve(id, true);
          };
          const fromId = end("fromId"),
            toId = end("toId");
          if (context.aim) throw new Dropped("no_relations");
          if (!relations.some(link => samePair(link, fromId, toId))) throw new Dropped("unknown_relation");
          relations = relations.filter(link => !samePair(link, fromId, toId));
          actions.push({ kind: "remove_relation", fromId, toId });
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof Dropped)) throw error;
      rejected.push({ index, code: error.code });
    }
  });
  if (created) joinLooseRoots(actions, refs, MAP_CHAT_NEW_PREFIX);
  // The thread goes in before the briefs that follow it, and the structure last (the apply order).
  const thread = actions.findIndex(action => action.kind === "edit_book_thread");
  const firstBrief = actions.findIndex(action => action.kind === "edit_book_plan");
  if (thread > firstBrief && firstBrief >= 0) actions.splice(firstBrief, 0, ...actions.splice(thread, 1));
  if (items.length) actions.push({ kind: "edit_book_structure", items });
  const progress = normalizeProgress(body.progress);
  const comparison = parseComparison(body.comparison, known);
  const suggestions = Array.isArray(body.suggestions)
    ? relationSuggestions(body.suggestions, known, referenceIds, context.relations ?? [], context.aim === true)
    : undefined;
  const remaining = normalizeRemaining(body.remaining);
  // Offered only once the work is done: a reply that leaves something for the next round offers nothing yet.
  const upgrades = remaining ? [] : upgradeOffers(body.upgrades);
  return {
    reply: body.reply,
    actions,
    rejected,
    remaining,
    changeRequested: body.changeRequested === true,
    ...(progress ? { progress } : {}),
    ...(suggestions ? { suggestions } : {}),
    ...(comparison ? { comparison } : {}),
    ...(upgrades.length ? { upgrades } : {})
  };
}

/** A button label is one line of at most this many characters; the message it sends, at most {@link UPGRADE_MESSAGE_MAX}. */
const UPGRADE_LABEL_MAX = 40;
const UPGRADE_MESSAGE_MAX = 500;
/** The first {@link MAP_CHAT_UPGRADE_LIMIT} offers that have both a label and a message, each squeezed to one line and cut. */
function upgradeOffers(value: unknown): MapChatUpgrade[] {
  if (!Array.isArray(value)) return [];
  const line = (text: unknown, max: number): string =>
    typeof text === "string" ? [...text.replace(/\s+/g, " ").trim()].slice(0, max).join("") : "";
  const kept: MapChatUpgrade[] = [];
  for (const item of value) {
    if (kept.length >= MAP_CHAT_UPGRADE_LIMIT) break;
    if (!item || typeof item !== "object") continue;
    const label = line((item as Record<string, unknown>).label, UPGRADE_LABEL_MAX);
    const message = line((item as Record<string, unknown>).message, UPGRADE_MESSAGE_MAX);
    if (label && message) kept.push({ label, message });
  }
  return kept;
}

/** One comparison cell or name is one line of at most this many characters. */
const COMPARISON_TEXT_MAX = 200;
/**
 * The comparison of a reply, checked: only cards of this map in this turn's context stay as rows (once each), at most
 * {@link MAP_CHAT_COMPARISON_LIMIT} rows and attributes (what is over is counted in `truncated`), a missing, blank or non-text value is
 * null, a short row is filled with null. Undefined when it has no attribute or no valid row, or is not an object: never fails the reply.
 */
function parseComparison(raw: unknown, known: ReadonlySet<string>): MapChatComparison | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.attributes) || !Array.isArray(body.rows)) return undefined;
  const line = (value: unknown): string =>
    typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, COMPARISON_TEXT_MAX).join("") : "";
  const objects = (list: readonly unknown[]): Record<string, unknown>[] =>
    list.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
  const named = objects(body.attributes).flatMap(entry => {
    const name = line(entry.name);
    const unit = line(entry.unit);
    return name ? [{ name, ...(unit ? { unit } : {}) }] : [];
  });
  const seen = new Set<string>();
  const valid = objects(body.rows).filter(entry => {
    const nodeId = typeof entry.nodeId === "string" ? entry.nodeId.trim() : "";
    if (!known.has(nodeId) || seen.has(nodeId)) return false;
    seen.add(nodeId);
    return true;
  });
  if (!named.length || !valid.length) return undefined;
  const attributes = named.slice(0, MAP_CHAT_COMPARISON_LIMIT);
  const rows = valid.slice(0, MAP_CHAT_COMPARISON_LIMIT).map(entry => {
    const values = Array.isArray(entry.values) ? objects(entry.values) : [];
    return {
      nodeId: (entry.nodeId as string).trim(),
      values: attributes.map((_, at): MapChatComparisonValue => {
        const cell = values[at];
        const value = cell ? line(cell.value) : "";
        const unit = cell ? line(cell.unit) : "";
        return value ? { value, ...(unit ? { unit } : {}) } : { value: null };
      })
    };
  });
  const cutRows = valid.length - rows.length;
  const cutAttributes = named.length - attributes.length;
  return {
    attributes,
    rows,
    ...(cutRows || cutAttributes ? { truncated: { rows: cutRows, attributes: cutAttributes } } : {})
  };
}

/**
 * The first {@link MAP_CHAT_SUGGESTION_LIMIT} usable suggestions, in reply order. One is left out when it lacks a reason or a source
 * (or either is longer than one relation description), when an end is not a card or a knowledge reference of this map (or both ends are references), when the map could not hold it
 * beside its present relations (`relationAllowed`), or when an earlier kept one is on the same pair. None on an AIM map.
 */
function relationSuggestions(
  raw: readonly unknown[],
  known: ReadonlySet<string>,
  referenceIds: ReadonlySet<string>,
  relations: readonly MapChatRelation[],
  aim: boolean
): MapChatRelationSuggestion[] {
  if (aim) return [];
  const present: TopicRelation[] = relations.map(link => ({ kind: link.kind, from: link.from, to: link.to }));
  const kept: MapChatRelationSuggestion[] = [];
  const line = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
  for (const entry of raw) {
    if (kept.length >= MAP_CHAT_SUGGESTION_LIMIT) break;
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const fromId = line(item.fromId),
      toId = line(item.toId),
      reason = line(item.reason),
      source = line(item.source);
    const kind = line(item.relationKind);
    if (
      !reason ||
      !source ||
      !(known.has(fromId) || referenceIds.has(fromId)) ||
      !(known.has(toId) || referenceIds.has(toId))
    )
      continue;
    if (referenceIds.has(fromId) && referenceIds.has(toId)) continue;
    if ([...reason].length > RELATION_DESCRIPTION_MAX_LENGTH || [...source].length > RELATION_DESCRIPTION_MAX_LENGTH)
      continue;
    if (!(TOPIC_RELATION_KINDS as readonly string[]).includes(kind)) continue;
    const relationKind = kind as TopicRelationKind;
    if (!relationAllowed(present, { kind: relationKind, from: fromId, to: toId })) continue;
    const pair = (other: MapChatRelationSuggestion): boolean =>
      (other.fromId === fromId && other.toId === toId) || (other.fromId === toId && other.toId === fromId);
    if (kept.some(pair)) continue;
    kept.push({ fromId, toId, relationKind, reason, source });
  }
  return kept;
}

/**
 * The message sent into a turn that is already running, when the user adds to the request. English in every interface
 * language; the text is embedded as a JSON string so it cannot change the instructions.
 */
export function renderMapChatSteer(text: string): string {
  return renderTemplate(steerTemplate, { text: JSON.stringify(text) });
}

/** One conversation turn: the user's message plus the context the panel gathered. The reply is JSON; actions are applied by the view. */
export const mapChatStep: StepDefinition<MapChatRequest, MapChatResult> = {
  id: "map-chat",
  version: 51,
  render: request => {
    const language = request.contentLanguage ?? request.language;
    const zh = instructionLanguageOf(language) === "zh";
    const template = zh ? templateZh : templateEn;
    return renderTemplate(template, {
      styleInstruction: zh ? conciseZh : conciseEn,
      editorRules: inLanguage(EDITOR_RULES, language).replace(/\n/g, " "),
      ...contextSections(request.context, zh),
      finalQuestionRule: request.context.hasFinalQuestion
        ? zh
          ? finalQuestionZh
          : finalQuestionEn
        : zh
          ? finalQuestionNewZh
          : finalQuestionNewEn,
      languageInstruction: renderTemplate(
        zh ? languageZh : languageEn,
        languageVariables(language, { language: "region" }, language, undefined, {
          kind: "question",
          text: request.message
        })
      ),
      today: `Today's date: ${request.today ?? localDate(new Date())}.\n\n`,
      context: request.context.json,
      message: JSON.stringify(request.message)
    });
  },
  schema: MAP_CHAT_SCHEMA,
  policy: (prompt, request) => {
    if (!request.message.trim()) throw new MapChatError("empty", "Map chat message is empty");
    if (estimateMapChatTokens(prompt + JSON.stringify(MAP_CHAT_SCHEMA)) > MAP_CHAT_TOKEN_BUDGET)
      throw new MapChatError("over_budget", "Map chat context is too large");
  },
  parse: (raw, request) => {
    const language = request.contentLanguage ?? request.language;
    return withUpgradeRecommendation(
      withDefaultUpgrades(parseMapChat(raw, request.context), request.message, language),
      language
    );
  }
};

/** A new tree needs at least this many add_child (a new root among them) before a reply without offers gets the default ones. */
const DEFAULT_UPGRADE_MIN_CARDS = 5;
/** The kind of tree a request builds, from the user's words: the same four kinds as prompt rule 8. */
export const BOOK_REQUEST = /圖文書|图文书|繪本|绘本|圖解書|图解书|插圖書|插图书|picture book|illustrated book/i;
const ATOMIC_REQUEST = /原子(?:概念|化|想法|筆記|笔记)|atomic (?:idea|note|concept)/i;
const DECISION_REQUEST =
  /要不要|該不該|该不该|分析樹|分析树|決策(?!力)|决策(?!力)|取捨|取舍|抉擇|抉择|來判斷|来判断|幫我判斷|帮我判断|\bshould (?:i|we)\b|\bwhether\b|\bdecision\b|\bdecide\b|\bpros and cons\b/i;
/**
 * The program's own offers for a tree that was just built, when the model sent none (the product's default model leaves `upgrades` out about
 * one reply in three): two fixed offers of the tree's kind in the reply's language. Only for a finished new tree: nothing left in
 * `remaining`, changes requested (otherwise the actions are only suggestions), a new root and at least {@link DEFAULT_UPGRADE_MIN_CARDS}
 * cards. A language without a dictionary gets none. An offer the model sent is never replaced, and a reply that fails any condition is unchanged.
 */
export function withDefaultUpgrades(result: MapChatResult, message: string, language: ContentLanguage): MapChatResult {
  if (result.upgrades?.length || result.remaining || !result.changeRequested || !isUiLanguage(language)) return result;
  const cards = result.actions.filter(action => action.kind === "add_child");
  if (
    cards.length < DEFAULT_UPGRADE_MIN_CARDS ||
    !cards.some(action => action.kind === "add_child" && !action.parentId)
  )
    return result;
  const decided = cards.some(action => action.kind === "add_child" && action.topicKind === "conclusion");
  const kind = BOOK_REQUEST.test(message)
    ? "book"
    : ATOMIC_REQUEST.test(message)
      ? "atomic"
      : decided || DECISION_REQUEST.test(message)
        ? "decision"
        : "knowledge";
  const upgrades = ([1, 2] as const).map(number => ({
    label: translate(language, `ui.map_chat_default_upgrade_${kind}_${number}_label` as const),
    message: translate(language, `ui.map_chat_default_upgrade_${kind}_${number}_message` as const)
  }));
  return { ...result, upgrades };
}

/** Wording that recommends one offer (not any mention of "suggest" or "recommendation" in the topic): the reply already has its recommendation. */
const RECOMMENDS =
  /(推薦|推荐)(你)?(先|從|从|第|「|『|：|:)|建議(你)?(先|從|優先)|建议(你)?(先|从|优先)|最值得先|\bI (would |'d )?(recommend|suggest)\b|\brecommend(ed)? (starting|that you|the|you)\b|\bstart(ing)? with ["“]/i;
/** The words of an offer's label without its marks, such as "（推薦）": a reply that names the offer already recommends it. */
const labelCore = (label: string): string => label.replace(/[（(][^）)]*[）)]/g, "").replace(/[\s「」『』"“”]/g, "");
/** Whether a reply already recommends: it uses recommending wording, or it names the first offer (so "建議選「…」" counts). The eval check shares this. */
export function replyRecommends(reply: string, firstLabel: string): boolean {
  const core = labelCore(firstLabel);
  return RECOMMENDS.test(reply) || (!!core && reply.replace(/[\s「」『』"“”]/g, "").includes(core));
}
/**
 * The model cannot both keep a one-sentence reply and write a recommendation (they pull against each other), so the program writes it:
 * a reply with upgrade offers and no recommendation gets one sentence naming the first offer (the prompt puts the recommended one first).
 * Only in an interface language (the ones with a dictionary); an output-only language, or one that follows the input, keeps the reply.
 */
export function withUpgradeRecommendation(result: MapChatResult, language: ContentLanguage): MapChatResult {
  const first = result.upgrades?.[0];
  if (!first || !isUiLanguage(language)) return result;
  const reply = result.reply.trimEnd();
  if (replyRecommends(reply, first.label)) return result;
  const zh = instructionLanguageOf(language) === "zh";
  const stop = /[。.!?！？…」』"”)）]$/.test(reply) ? "" : zh ? "。" : ".";
  return {
    ...result,
    reply: `${reply}${stop}${zh ? "" : " "}${translate(language, "ui.map_chat_upgrade_recommend", first.label)}`
  };
}
