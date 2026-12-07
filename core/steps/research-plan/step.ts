import { estimateTokens } from "../../../ai/context-builder";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { inLanguageNaming } from "../_shared/fragments";
import type { ReasoningLevel } from "../../../ai/types";
import { findUrls } from "../../find-urls";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import {
  buildStructureReviewNodes,
  parseStructureReview,
  STRUCTURE_REVIEW_MAX_SUGGESTIONS,
  STRUCTURE_REVIEW_SCHEMA,
  type StructureNode,
  type StructureSuggestion
} from "../structure-review/step";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";
import existingTemplate from "./existing-plan.md";
import retryTemplate from "./retry-reason.md";
import template from "./prompt.md";

export const RESEARCH_PLAN_MIN_POINTS = 2;
export const RESEARCH_PLAN_MAX_POINTS = 6;
export const RESEARCH_PLAN_TOKEN_BUDGET = 32_000;
/** The most structure suggestions a plan reply gives; more are cut. */
export const RESEARCH_PLAN_MAX_STRUCTURE = 3;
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
/** What a note already holds of the plan (read from the stored block, the user's edits included); ids are real card ids. */
export interface ExistingPlan {
  assumptions: PlanAssumption[];
  /** `owner` is null when the line's link no longer reaches a card of this tree. */
  figures: Array<{ name: string; owner: string | null }>;
  /** Root lines the program did not understand; they are common requirements. */
  userCommon: string[];
  cards: Array<{ id: string; question: string; points: string[]; needs: string[]; uses?: string[] }>;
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
  /** The plan the notes already hold: only what is missing is planned, and a setting changes only when this request changes it. */
  existing?: ExistingPlan;
  /** Set by the service on the second try: why the first reply was refused (fixed words and card codes only, never model text). */
  retryReason?: string;
}
export interface PlanAssumption {
  name: string;
  value: string;
  from: "user" | "editor";
  /** Only in a reply to a request with a stored plan: the user's own words from this request that set the new value. */
  quote?: string;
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
  /** Codes (u1, u2...) of the requirement links this card reads; the program, not the model, supplies the addresses. */
  links: string[];
  /** Names of the plan's assumptions this card's numbers or conclusions depend on; always set by the parser, absent in a hand-built plan. */
  uses?: string[];
}
export interface ResearchPlan {
  assumptions: PlanAssumption[];
  figures: PlanFigure[];
  common: string;
  /** User lines of the root block that no label owns; each goes into the brief as a common requirement of its own. */
  userCommon?: string[];
  cards: PlanCard[];
  /** Up to {@link RESEARCH_PLAN_MAX_STRUCTURE} suggestions on the tree itself (real card ids); only a fresh reply has them, a stored plan never does. */
  structure?: StructureSuggestion[];
}
export class ResearchPlanError extends Error {
  constructor(
    readonly code: "empty" | "over_budget" | "stopped" | "invalid" | "failed" | "ambiguous",
    message: string,
    /** For `invalid`: the short program-written reason, safe to show the model again. For `ambiguous`: the id of the card with two plan blocks. */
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
          ask: text(),
          links: { type: "array", items: text() },
          uses: { type: "array", items: text() }
        },
        required: ["id", "question", "points", "needs", "ask", "links", "uses"]
      }
    },
    structure: STRUCTURE_REVIEW_SCHEMA.properties.suggestions
  },
  required: ["assumptions", "figures", "common", "cards", "structure"]
};

/** The schema of a request with a stored plan: the same, and an assumption carries a `quote` ("" when it is not a new value). */
export const RESEARCH_PLAN_EXISTING_SCHEMA = {
  ...RESEARCH_PLAN_SCHEMA,
  properties: {
    ...RESEARCH_PLAN_SCHEMA.properties,
    assumptions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { ...RESEARCH_PLAN_SCHEMA.properties.assumptions.items.properties, quote: text() },
        required: ["name", "value", "from", "quote"]
      }
    }
  }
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

/**
 * The key of a setting name: names are the same setting when their keys are equal (width, spaces, emphasis marks around the
 * name and letter case do not make a different setting). Used wherever a setting name is matched.
 */
export const settingKey = (name: string): string =>
  name
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/^[*_`~]+|[*_`~]+$/g, "")
    .toLowerCase();

/** Text for one written line: cleaned, one line, and never the bare text of a label. */
export const lineText = (text: string): string => {
  const clean = cleanPlanField(text);
  return /^\*\*.*\*\*$/.test(clean) ? clean.replace(/^\*+|\*+$/g, "").trim() : clean;
};

/**
 * The key of a setting name as the writer writes it (a colon in a name becomes a space, then {@link settingKey}). Every lookup
 * of a setting by name, in stored, current or written lines and between the claims of one reply, goes through this.
 */
export const nameKey = (name: string): string => settingKey(lineText(name.replace(/[:：]/g, " ")));

/** The planner's view of the tree: ids, titles, short summaries, and each card's role in this batch. */
export function buildResearchPlanNodes(
  nodes: ReadonlyArray<{ id: string; parentId: string | null }>,
  describe: (id: string) => { title: string; summary: string } | undefined,
  modes: ReadonlyMap<string, "research" | "integrate">,
  scopeRootId?: string | null
): PlanTreeNode[] {
  const build = (limit?: number): StructureNode[] =>
    buildStructureReviewNodes(
      nodes,
      id => {
        const info = describe(id);
        return info ? { title: info.title, summary: info.summary, status: "" } : undefined;
      },
      scopeRootId,
      limit
    );
  // The figures of a card often sit late in its summary: a small tree shows more of it, a big one keeps to the token budget.
  const count = build().length;
  return build(Math.max(240, Math.min(600, Math.floor(16_000 / Math.max(1, count))))).map(node => ({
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

/** A distinct link of the requirements and the code (u1, u2... in order of appearance) the plan refers to it by. */
export interface PlanLink {
  code: string;
  readings: string[];
}

export function planLinks(requirements: string): PlanLink[] {
  const seen = new Set<string>();
  const links: PlanLink[] = [];
  for (const match of findUrls(requirements)) {
    if (seen.has(match.readings[0])) continue;
    seen.add(match.readings[0]);
    links.push({ code: `u${links.length + 1}`, readings: match.readings });
  }
  return links;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Strict parser. A reply that breaks the shape or the division of labour rejects the whole plan (the service retries once):
 * not JSON, extra or missing keys, a figure with a value, a card missing, repeated, unknown or outside the batch, a figure name
 * repeated, a figure whose owner is neither a card in role research nor a card outside the batch, points outside 2..6, a needs entry that names no batch card, a
 * link code that the requirements do not have, or a link of the requirements (u1, u2...) that no researched card lists in "links". A needs entry on the card itself or on an integrating card is dropped.
 * Every text field is cleaned with {@link cleanPlanField}; a known card code in it is replaced by the card title.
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
  // `structure` may be missing (an older reply); every other key is required and nothing else is allowed.
  const keys = Object.keys(value)
    .filter(key => key !== "structure")
    .sort()
    .join(",");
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
  const linkCodes = new Set(planLinks(request.requirements).map(link => link.code));
  // A card code in a text field is written as the card title (the reader has no table of codes). A token the user's own text also holds (a model number, a street) stays.
  const userText = [
    request.requirements,
    ...request.userWords,
    ...request.nodes.flatMap(n => [n.title, n.summary])
  ].join("\n");
  // A replaced title is set off so it reads as a note title: 〈title〉 in Chinese, curly quotes elsewhere.
  const quoteTitle = (title: string): string =>
    instructionLanguageOf(request.contentLanguage ?? request.language) === "zh" ? `〈${title}〉` : `“${title}”`;
  const titleOfCode = new Map(
    request.nodes.map(node => [codeOf.get(node.id) as string, cleanPlanField(node.title, 120)])
  );
  const named = (field: string): string =>
    field.replace(/(?<![A-Za-z0-9_])c\d+(?![A-Za-z0-9_])/g, token => {
      const title = titleOfCode.get(token);
      return !title || new RegExp(`(?<![A-Za-z0-9_])${token}(?![A-Za-z0-9_])`, "i").test(userText)
        ? token
        : quoteTitle(title);
    });
  const codeText = (id: string): string => codeOf.get(id) ?? id;
  const realId = (code: unknown): string => (typeof code === "string" ? (idOf.get(code.trim()) ?? "") : "");
  const batch = request.nodes.filter(node => node.role !== "outside").map(node => node.id);
  const str = (item: Record<string, unknown>, key: string, where: string, limit = FIELD_LIMIT): string => {
    if (typeof item[key] !== "string") return fail(`${where} ${key}`);
    return cleanPlanField(named(item[key]), limit);
  };
  const entries = (list: unknown[], where: string, allowed: string[]): Record<string, unknown>[] =>
    list.map((entry, index) => {
      if (!isRecord(entry)) return fail(`${where} #${index + 1}`);
      if (Object.keys(entry).some(key => !allowed.includes(key))) return fail(`${where} #${index + 1} extra field`);
      return entry;
    });

  const assumptions: PlanAssumption[] = [];
  entries(
    value.assumptions,
    "assumption",
    request.existing ? ["name", "value", "from", "quote"] : ["name", "value", "from"]
  ).forEach((item, index) => {
    const name = str(item, "name", `assumption #${index + 1}`, NAME_LIMIT);
    const assumed = str(item, "value", `assumption #${index + 1}`);
    if (item.from !== "user" && item.from !== "editor") fail(`assumption #${index + 1} from`);
    if (!name || !assumed) fail(`assumption #${index + 1}`);
    if (item.quote !== undefined && typeof item.quote !== "string") fail(`assumption #${index + 1} quote`);
    const claim: PlanAssumption = {
      name,
      value: assumed,
      from: item.from as "user" | "editor",
      ...(typeof item.quote === "string" ? { quote: item.quote } : {})
    };
    // With a stored plan every claim counts (a later one may be the user's change): only an identical one is dropped.
    // A first plan keeps the first assumption of a name.
    const same = (existing: PlanAssumption): boolean =>
      request.existing
        ? existing.name === name &&
          existing.value === assumed &&
          existing.from === claim.from &&
          existing.quote === claim.quote
        : existing.name === name;
    if (!assumptions.some(same)) assumptions.push(claim);
  });

  const figures: PlanFigure[] = [];
  entries(value.figures, "figure", ["name", "owner"]).forEach((item, index) => {
    const name = str(item, "name", `figure #${index + 1}`, NAME_LIMIT);
    const owner = realId(item.owner);
    if (!name) fail(`figure #${index + 1} name`);
    if (figures.some(existing => existing.name === name)) fail(`figure #${index + 1} duplicate`);
    // A figure lives on a card researched in this batch, or on a card outside it that already holds it (only pointed to, never researched).
    if (roles.get(owner) !== "research" && roles.get(owner) !== "outside") fail(`figure #${index + 1} owner`);
    figures.push({ name, owner });
  });

  // A setting name the card depends on: only a name of this plan counts (the reply's or the stored one's), written as the plan has it. Anything else is dropped, never an error.
  const known = [...(request.existing?.assumptions ?? []), ...assumptions];
  const usesOf = (raw: unknown): string[] => {
    const names: string[] = [];
    if (!Array.isArray(raw)) return names;
    for (const entry of raw) {
      if (typeof entry !== "string") continue;
      const found = known.find(item => nameKey(item.name) === nameKey(cleanPlanField(named(entry), NAME_LIMIT)));
      if (found && !names.some(name => nameKey(name) === nameKey(found.name))) names.push(found.name);
    }
    return names;
  };

  const seen = new Set<string>();
  const cards: PlanCard[] = entries(value.cards, "card", [
    "id",
    "question",
    "points",
    "needs",
    "ask",
    "links",
    "uses"
  ]).map((item, index) => {
    const where = `card #${index + 1}`;
    const id = realId(item.id);
    if (!roles.has(id) || roles.get(id) === "outside") fail(`${where} id`);
    if (seen.has(id)) fail(`${where} duplicate`);
    seen.add(id);
    const question = str(item, "question", where);
    if (!question) fail(`${where} question`);
    if (!Array.isArray(item.points) || item.points.some(point => typeof point !== "string")) fail(`${where} points`);
    const points = (item.points as string[]).map(point => cleanPlanField(named(point))).filter(Boolean);
    if (points.length < RESEARCH_PLAN_MIN_POINTS || points.length > RESEARCH_PLAN_MAX_POINTS) fail(`${where} points`);
    if (!Array.isArray(item.needs) || item.needs.some(need => typeof need !== "string")) fail(`${where} needs`);
    const needs: string[] = [];
    for (const rawNeed of item.needs as string[]) {
      const need = realId(rawNeed);
      if (!roles.has(need)) fail(`${where} needs`);
      if (need === id || roles.get(need) !== "research" || needs.includes(need)) continue;
      needs.push(need);
    }
    if (!Array.isArray(item.links) || item.links.some(code => typeof code !== "string")) fail(`${where} links`);
    const links: string[] = [];
    for (const rawLink of item.links as string[]) {
      const code = rawLink.trim();
      if (!linkCodes.has(code)) fail(`${where} links`);
      if (!links.includes(code)) links.push(code);
    }
    return { id, question, points, needs, ask: str(item, "ask", where), links, uses: usesOf(item.uses) };
  });
  const missing = batch.find(id => !seen.has(id));
  if (missing !== undefined) fail(`missing card ${codeText(missing)}`);
  // A link must reach a card that is researched (an integrating card reads no page); a tree with no such card takes any card.
  const readers = cards.filter(card => roles.get(card.id) === "research");
  const carriers = readers.length ? readers : cards;
  const lost = [...linkCodes].find(code => !carriers.some(card => card.links.includes(code)));
  if (lost !== undefined)
    fail(`link ${lost} is not in the links of any card${readers.length ? " that is researched" : ""}`);
  return {
    assumptions,
    figures,
    common: cleanPlanField(named(value.common)),
    cards,
    structure: parseStructure(value.structure, request, named, realId)
  };
}

/**
 * The structure suggestions of a reply: codes become real ids, texts are cleaned, then the structure review's own parser decides.
 * Anything wrong (not a list, a broken item, an unknown kind) means no suggestions; it never fails the plan.
 */
function parseStructure(
  raw: unknown,
  request: ResearchPlanRequest,
  named: (field: string) => string,
  realId: (code: unknown) => string
): StructureSuggestion[] {
  if (!Array.isArray(raw)) return [];
  const mapped = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    // A code the tree does not have stays unmatched (the review parser then counts it as rejected).
    return value.trim() === "" ? "" : realId(value) || `?${value.trim()}`;
  };
  const items = (raw as unknown[]).slice(0, STRUCTURE_REVIEW_MAX_SUGGESTIONS).map((entry): unknown => {
    if (!isRecord(entry)) return entry;
    const clean = (value: unknown): unknown => (typeof value === "string" ? cleanPlanField(named(value)) : value);
    return {
      ...entry,
      ...("targetId" in entry ? { targetId: mapped(entry.targetId) } : {}),
      ...("newParentId" in entry ? { newParentId: mapped(entry.newParentId) } : {}),
      ...("mergeIntoId" in entry ? { mergeIntoId: mapped(entry.mergeIntoId) } : {}),
      ...("reason" in entry ? { reason: clean(entry.reason) } : {}),
      ...("title" in entry ? { title: clean(entry.title) } : {})
    };
  });
  const tree: StructureNode[] = request.nodes.map(({ id, title, summary, parentId, depth }) => ({
    id,
    title,
    summary,
    status: "",
    parentId,
    depth
  }));
  try {
    return parseStructureReview(JSON.stringify({ suggestions: items }), tree, request.language).suggestions.slice(
      0,
      RESEARCH_PLAN_MAX_STRUCTURE
    );
  } catch {
    return [];
  }
}

/** The stored plan as the planner sees it: card codes for ids, every text cleaned, nothing from the note outside a JSON string. */
function renderExisting(request: ResearchPlanRequest, codeOf: ReadonlyMap<string, string>): string {
  const existing = request.existing as ExistingPlan;
  const code = (id: string | null): string | null => (id === null ? null : (codeOf.get(id) ?? null));
  return renderTemplate(existingTemplate, {
    minPoints: String(RESEARCH_PLAN_MIN_POINTS),
    maxPoints: String(RESEARCH_PLAN_MAX_POINTS),
    existing: JSON.stringify({
      assumptions: existing.assumptions.map(({ name, value, from }) => ({
        name: cleanPlanField(name, NAME_LIMIT),
        value: cleanPlanField(value),
        from
      })),
      figures: existing.figures.map(figure => ({
        name: cleanPlanField(figure.name, NAME_LIMIT),
        owner: code(figure.owner)
      })),
      common: existing.userCommon.map(line => cleanPlanField(line)),
      cards: existing.cards.map(card => ({
        id: code(card.id),
        question: cleanPlanField(card.question),
        points: card.points.map(point => cleanPlanField(point)),
        needs: card.needs.map(code).filter(Boolean),
        uses: (card.uses ?? []).map(name => cleanPlanField(name, NAME_LIMIT))
      }))
    })
  });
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
      links: JSON.stringify(
        planLinks(request.requirements).map(link => ({
          id: link.code,
          url: link.readings[0],
          ...(link.readings[1] ? { orCutAt: link.readings[1] } : {})
        }))
      ),
      userWords: JSON.stringify(request.userWords)
    });
    const planned = request.existing ? `${prompt}\n\n${renderExisting(request, codeOf)}` : prompt;
    return request.retryReason
      ? `${planned}\n\n${renderTemplate(retryTemplate.trim(), { reason: request.retryReason })}`
      : planned;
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

/** The same step for a request with a stored plan: only its schema differs (the assumptions carry a quote). */
export const researchPlanExistingStep: StepDefinition<ResearchPlanRequest, ResearchPlan> = {
  ...researchPlanStep,
  schema: RESEARCH_PLAN_EXISTING_SCHEMA
};
