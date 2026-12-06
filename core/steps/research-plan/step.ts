import { estimateTokens } from "../../../ai/context-builder";
import type { ContentLanguage } from "../../../i18n";
import { inLanguageNaming } from "../_shared/fragments";
import type { ReasoningLevel } from "../../../ai/types";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { buildStructureReviewNodes } from "../structure-review/step";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import retryTemplate from "./retry-reason.md";
import template from "./prompt.md";

export const RESEARCH_PLAN_MIN_POINTS = 2;
export const RESEARCH_PLAN_MAX_POINTS = 6;
export const RESEARCH_PLAN_TOKEN_BUDGET = 32_000;
const FIELD_LIMIT = 1200;
const NAME_LIMIT = 80;

/** How a card takes part in this batch: researched alone, written by integrating the cards below it, or context only. */
export type PlanRole = "research" | "integrate" | "outside";
export interface PlanTreeNode {
  id: string;
  title: string;
  summary: string;
  parentId: string | null;
  depth: number;
  role: PlanRole;
}
export interface ResearchPlanRequest {
  /** Trusted: the map file for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  rootQuestion: string;
  nodes: PlanTreeNode[];
  /** The batch requirements; the original text goes only into this request. */
  requirements: string;
  /** What the user said in the conversation so far. */
  userWords: string[];
  language: ContentLanguage;
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  /** Set by the service on the second try: why the first reply was refused (fixed words and card codes only, never model text). */
  retryReason?: string;
}
export interface PlanAssumption {
  name: string;
  value: string;
  from: "user" | "editor";
}
/** A number or calculation and the one card that reports it. There is deliberately no value: the editor cannot pre-fill answers. */
export interface PlanFigure {
  name: string;
  owner: string;
}
export interface PlanCard {
  id: string;
  question: string;
  points: string[];
  needs: string[];
  ask: string;
}
export interface ResearchPlan {
  assumptions: PlanAssumption[];
  figures: PlanFigure[];
  common: string;
  cards: PlanCard[];
}
export class ResearchPlanError extends Error {
  constructor(
    readonly code: "empty" | "over_budget" | "stopped" | "invalid" | "failed",
    message: string,
    /** For `invalid`: the short program-written reason, safe to show the model again. */
    readonly detail?: string
  ) {
    super(message);
    this.name = "ResearchPlanError";
  }
}

const text = (extra: Record<string, unknown> = {}) => ({ type: "string", ...extra });
export const RESEARCH_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    assumptions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: text({ minLength: 1 }),
          value: text({ minLength: 1 }),
          from: text({ enum: ["user", "editor"] })
        },
        required: ["name", "value", "from"]
      }
    },
    figures: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { name: text({ minLength: 1 }), owner: text({ minLength: 1 }) },
        required: ["name", "owner"]
      }
    },
    common: text(),
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: text({ minLength: 1 }),
          question: text({ minLength: 1 }),
          points: { type: "array", items: text({ minLength: 1 }) },
          needs: { type: "array", items: text() },
          ask: text()
        },
        required: ["id", "question", "points", "needs", "ask"]
      }
    }
  },
  required: ["assumptions", "figures", "common", "cards"]
};

/**
 * One clean line for a model-written field: whitespace collapsed, comment and link markers removed, no leading heading or
 * quote mark, clipped. Whatever the field says, it cannot open a heading, a quote, a comment or a new managed block.
 */
export function cleanPlanField(value: string, limit: number = FIELD_LIMIT): string {
  let result = String(value).replace(/\s+/g, " ");
  for (let previous = ""; previous !== result;) {
    previous = result;
    result = result.replace(/<!--|-->|%%|\[\[|\]\]/g, "");
  }
  result = result.replace(/^[\s#>]+/, "").trim();
  const characters = [...result];
  return characters.length > limit
    ? `${characters
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`
    : result;
}

/** The planner's view of the tree: ids, titles, short summaries, and each card's role in this batch. */
export function buildResearchPlanNodes(
  nodes: ReadonlyArray<{ id: string; parentId: string | null }>,
  describe: (id: string) => { title: string; summary: string } | undefined,
  modes: ReadonlyMap<string, "research" | "integrate">,
  scopeRootId?: string | null
): PlanTreeNode[] {
  return buildStructureReviewNodes(
    nodes,
    id => {
      const info = describe(id);
      return info ? { title: info.title, summary: info.summary, status: "" } : undefined;
    },
    scopeRootId
  ).map(node => ({
    id: node.id,
    title: node.title,
    summary: node.summary,
    parentId: node.parentId,
    depth: node.depth,
    role: modes.get(node.id) ?? "outside"
  }));
}

const invalid = (detail: string): ResearchPlanError =>
  new ResearchPlanError("invalid", `The research plan could not be used: ${detail}`, detail);

/** The short code each card of the request goes by in the plan prompt (c1, c2... in tree order): the model never copies a real id. */
export function planCodes(nodes: ReadonlyArray<{ id: string }>): {
  codeOf: Map<string, string>;
  idOf: Map<string, string>;
} {
  const codeOf = new Map(nodes.map((node, index) => [node.id, `c${index + 1}`]));
  return { codeOf, idOf: new Map([...codeOf].map(([id, code]) => [code, id])) };
}

/** Characters that end a link in prose: space, quotes, brackets, full-width punctuation. A balanced `(…)` group is part of a link (`Foo_(bar)`). */
const URL_STOP = "\\s<>\"'`，。、；：！？（）「」『』《》【】〔〕“”‘’()\\]\\u3000-\\u303f\\uff00-\\uffef";
const CJK_TEXT = "\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff";
const URL_GROUP = "\\([^\\s()]*\\)";
/** The link as written, Chinese path included. */
export const URL_FULL = new RegExp(`https?://(?:[^${URL_STOP}]|${URL_GROUP})+`, "g");
/** The link cut where Chinese text starts: what a link followed by a Chinese sentence is when the Chinese is prose. */
export const URL_PATTERN = new RegExp(`https?://(?:[^${URL_STOP}${CJK_TEXT}]|${URL_GROUP})+`, "g");
const URL_SHORT_AT_START = new RegExp(`^${URL_PATTERN.source}`);
const trimUrl = (url: string): string => url.replace(/[.,;:!?]+$/, "");

/** One link of a text: as written (`full`) and cut before the Chinese that follows its ASCII part (`short`; the same when none follows). */
export interface UrlRef {
  full: string;
  short: string;
}

/** The links of a text with both readings. `https://x/wiki/咖啡` is a path; `https://x/a的成本` is a link and prose: the text alone cannot tell. */
export const urlRefsOf = (text: string): UrlRef[] =>
  (text.match(URL_FULL) ?? []).map(raw => {
    const full = trimUrl(raw);
    return { full, short: trimUrl(full.match(URL_SHORT_AT_START)?.[0] ?? full) };
  });

/** The links of a text, each cut where prose resumes (full-width punctuation, quotes, brackets, the Chinese right after it) and without trailing punctuation. */
export const urlsOf = (text: string): string[] => urlRefsOf(text).map(ref => ref.short);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether an ask carries a link of the requirements: it holds the link as written, or its cut form not followed by more Chinese.
 * The second reading keeps a correct copy of `請讀https://x/a的成本` (ask: `…/a 的成本`) while `…/wiki/茶` can never stand for `…/wiki/咖啡`.
 * A link the model made up is carried by nothing; `exact` asks for the whole link instead of a prefix of it. The cost: an ask that glues other Chinese right behind the cut form is turned down (the plan is retried).
 */
export function askCarriesUrl(ask: string, ref: UrlRef, exact = false): boolean {
  // Exact (what a card is trusted with): the ask holds the very link, as written or in its cut form; a longer address is another address.
  if (exact) return urlRefsOf(ask).some(item => item.full === ref.full || item.full === ref.short);
  if (ref.full === ref.short) return ask.includes(ref.short);
  return ask.includes(ref.full) || new RegExp(`${escapeRegExp(ref.short)}(?![${CJK_TEXT}])`).test(ask);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Strict parser. A reply that breaks the shape or the division of labour rejects the whole plan (the service retries once):
 * not JSON, extra or missing keys, a figure with a value, a card missing, repeated, unknown or outside the batch, a figure name
 * repeated, a figure whose owner is not a card in mode research, points outside 2..6, a needs entry that names no batch card, or
 * a URL of the requirements that no card's ask carries. A needs entry on the card itself or on an integrating card is dropped.
 * Every text field is cleaned with {@link cleanPlanField}.
 */
export function parseResearchPlan(raw: string, request: ResearchPlanRequest): ResearchPlan {
  const fail = (detail: string): never => {
    throw invalid(detail);
  };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return fail("JSON");
  }
  if (!isRecord(value)) return fail("object");
  const keys = Object.keys(value).sort().join(",");
  if (
    keys !== "assumptions,cards,common,figures" ||
    !Array.isArray(value.assumptions) ||
    !Array.isArray(value.figures) ||
    !Array.isArray(value.cards) ||
    typeof value.common !== "string"
  )
    return fail("keys");
  const roles = new Map(request.nodes.map(node => [node.id, node.role]));
  const { codeOf, idOf } = planCodes(request.nodes);
  const codeText = (id: string): string => codeOf.get(id) ?? id;
  const realId = (code: unknown): string => (typeof code === "string" ? (idOf.get(code.trim()) ?? "") : "");
  const batch = request.nodes.filter(node => node.role !== "outside").map(node => node.id);
  const str = (item: Record<string, unknown>, key: string, where: string, limit = FIELD_LIMIT): string => {
    if (typeof item[key] !== "string") return fail(`${where} ${key}`);
    return cleanPlanField(item[key], limit);
  };
  const entries = (list: unknown[], where: string, allowed: string[]): Record<string, unknown>[] =>
    list.map((entry, index) => {
      if (!isRecord(entry)) return fail(`${where} #${index + 1}`);
      if (Object.keys(entry).some(key => !allowed.includes(key))) return fail(`${where} #${index + 1} extra field`);
      return entry;
    });

  const assumptions: PlanAssumption[] = [];
  entries(value.assumptions, "assumption", ["name", "value", "from"]).forEach((item, index) => {
    const name = str(item, "name", `assumption #${index + 1}`, NAME_LIMIT);
    const assumed = str(item, "value", `assumption #${index + 1}`);
    if (item.from !== "user" && item.from !== "editor") fail(`assumption #${index + 1} from`);
    if (!name || !assumed) fail(`assumption #${index + 1}`);
    if (!assumptions.some(existing => existing.name === name))
      assumptions.push({ name, value: assumed, from: item.from as "user" | "editor" });
  });

  const figures: PlanFigure[] = [];
  entries(value.figures, "figure", ["name", "owner"]).forEach((item, index) => {
    const name = str(item, "name", `figure #${index + 1}`, NAME_LIMIT);
    const owner = realId(item.owner);
    if (!name) fail(`figure #${index + 1} name`);
    if (figures.some(existing => existing.name === name)) fail(`figure #${index + 1} duplicate`);
    if (roles.get(owner) !== "research") fail(`figure #${index + 1} owner`);
    figures.push({ name, owner });
  });

  const seen = new Set<string>();
  const cards: PlanCard[] = entries(value.cards, "card", ["id", "question", "points", "needs", "ask"]).map(
    (item, index) => {
      const where = `card #${index + 1}`;
      const id = realId(item.id);
      if (!roles.has(id) || roles.get(id) === "outside") fail(`${where} id`);
      if (seen.has(id)) fail(`${where} duplicate`);
      seen.add(id);
      const question = str(item, "question", where);
      if (!question) fail(`${where} question`);
      if (!Array.isArray(item.points) || item.points.some(point => typeof point !== "string")) fail(`${where} points`);
      const points = (item.points as string[]).map(point => cleanPlanField(point)).filter(Boolean);
      if (points.length < RESEARCH_PLAN_MIN_POINTS || points.length > RESEARCH_PLAN_MAX_POINTS) fail(`${where} points`);
      if (!Array.isArray(item.needs) || item.needs.some(need => typeof need !== "string")) fail(`${where} needs`);
      const needs: string[] = [];
      for (const rawNeed of item.needs as string[]) {
        const need = realId(rawNeed);
        if (!roles.has(need)) fail(`${where} needs`);
        if (need === id || roles.get(need) !== "research" || needs.includes(need)) continue;
        needs.push(need);
      }
      return { id, question, points, needs, ask: str(item, "ask", where) };
    }
  );
  const missing = batch.find(id => !seen.has(id));
  if (missing !== undefined) fail(`missing card ${codeText(missing)}`);
  // A link must reach a card that is researched (an integrating card reads no page); a tree with no such card takes any card.
  const readers = cards.filter(card => roles.get(card.id) === "research");
  const carriers = readers.length ? readers : cards;
  const lost = urlRefsOf(request.requirements).find(ref => !carriers.some(card => askCarriesUrl(card.ask, ref)));
  if (lost !== undefined) fail("link missing from every ask");
  return { assumptions, figures, common: cleanPlanField(value.common), cards };
}

/** Plan the division of labour for one tree. Input is titles, summaries and roles only; the reply is strict JSON. */
export const researchPlanStep: StepDefinition<ResearchPlanRequest, ResearchPlan> = {
  id: "research-plan",
  version: 1,
  render: request => {
    const { codeOf } = planCodes(request.nodes);
    const prompt = renderTemplate(template, {
      languageInstruction: inLanguageNaming(
        { zh: languageZh, en: languageEn },
        request.contentLanguage ?? request.language,
        { language: "region" },
        "en",
        { kind: "question", text: request.rootQuestion }
      ),
      minPoints: String(RESEARCH_PLAN_MIN_POINTS),
      maxPoints: String(RESEARCH_PLAN_MAX_POINTS),
      question: JSON.stringify(request.rootQuestion),
      tree: JSON.stringify(
        request.nodes.map(({ id, title, summary, parentId, depth, role }) => ({
          id: codeOf.get(id),
          title,
          summary,
          parentId: parentId === null ? null : (codeOf.get(parentId) ?? null),
          depth,
          role
        }))
      ),
      requirements: JSON.stringify(request.requirements),
      userWords: JSON.stringify(request.userWords)
    });
    return request.retryReason
      ? `${prompt}\n\n${renderTemplate(retryTemplate.trim(), { reason: request.retryReason })}`
      : prompt;
  },
  schema: RESEARCH_PLAN_SCHEMA,
  policy: (prompt, request) => {
    if (!request.nodes.some(node => node.role !== "outside"))
      throw new ResearchPlanError("empty", "There is no card to plan.");
    if (estimateTokens(prompt + JSON.stringify(RESEARCH_PLAN_SCHEMA)) > RESEARCH_PLAN_TOKEN_BUDGET)
      throw new ResearchPlanError("over_budget", "The tree is too large to plan in one call.");
  },
  parse: (raw, request) => parseResearchPlan(raw, request)
};
