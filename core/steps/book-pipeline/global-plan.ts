import {
  BOOK_ROLES,
  BOOK_SETTING_FIELDS,
  type BookLengthPlan,
  type BookRole,
  type BookSettings
} from "../../book-pipeline/model";
import {
  READING_MINUTES_MAX,
  READING_MINUTES_MIN,
  WEIGHT_MAX,
  WEIGHT_MIN,
  titleBookChapters,
  MIN_TITLE_CHAPTERS
} from "../../book-pipeline/length-plan";
import { MAX_STRUCTURE_ADDS, type StructureOp } from "../../book-pipeline/structure-edit";
import { singleLine } from "../../book-pipeline/text";
import { estimateTokens } from "../../../ai/context-builder";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import {
  BOOK_STEP_TOKEN_BUDGET,
  arrayOf,
  exactKeys,
  fail,
  languageInstruction,
  overBudget,
  parseJson,
  recordOf,
  textOf,
  type BookStepBase
} from "./base";
import template from "./global-plan.md";
import childrenTemplate from "./global-plan-children.md";
import sourcesTemplate from "./global-plan-sources.md";
import legacyTemplate from "./global-plan-legacy.md";
import lengthTemplate from "./global-plan-length.md";
import completeTemplate from "./global-plan-complete.md";

export interface GlobalPlanCard {
  id: string;
  /** Where the card is in the book: `preface`, `chapter 2`, `section 1 of 3 in chapter 2`. */
  place: string;
  title: string;
  summary: string;
  /** True when the owner's hand is in this card (or the root): the editor may not remove, merge, move or rename it. */
  locked?: true;
  /** Titles of the card's child cards on the map, in reading order (titles only). */
  children?: readonly string[];
  /** The research cards this card is built on (title and summary only, never the body), in the order the owner would meet them. */
  sources?: readonly GlobalPlanSource[];
  /** Research cards of this card that are not listed (the run's own cap, or no room): said to the editor so it does not claim to have read them. */
  moreSources?: number;
}
export interface GlobalPlanSource {
  title: string;
  summary: string;
}
/** A research card of the same tree that the owner did not pick for the book: a gap is filled from these first. */
export interface GlobalPlanSpare extends GlobalPlanSource {
  id: string;
}
export interface GlobalPlanRequest extends BookStepBase {
  bookTitle: string;
  /** The settings the owner has filled in (current values); the model decides only the empty ones. */
  settings: BookSettings;
  cards: readonly GlobalPlanCard[];
  /** The owner's reading time (the run's length plan): the editor also decides how big the book is. Absent = a run without one. */
  lengthPlan?: Pick<BookLengthPlan, "minutes" | "unit" | "total">;
  /** The editor makes one complete book of whatever is there: as many added chapters as it needs, and a closing one. */
  complete?: true;
  /** With `complete`: the research cards the owner left out of a hand-picked book. */
  spare?: readonly GlobalPlanSpare[];
}
export interface GlobalPlanResult {
  thread: string;
  /** Every request card once, in reading order. `weight` (1-3) only with a length plan, and only when the reply gave a usable one. */
  cards: { id: string; role: BookRole; weight?: number }[];
  /** With a length plan: the reading time the material can carry, at most the requested time; absent when the reply gave no usable one. */
  minutes?: number;
  /** `home`: the id of the card that owns the material (one scene or example belongs to one card); an empty string when unsure. */
  materials: { name: string; use: string; home: string }[];
  /** Only fields the owner left empty. */
  decisions: BookSettings;
  /** Structure changes the editor proposes (shape checked here; whether each one may apply is `simulateStructure`'s call). Default `[]`. */
  structure: StructureOp[];
}

export const MAX_MATERIALS = 40;
/** A reply may leave out every card (one remove each) and make this many other changes; more proposals are not read (the caps themselves are enforced by `simulateStructure`). */
const MAX_STRUCTURE_READ = 6 + MAX_STRUCTURE_ADDS;
const STRUCTURE_KINDS = ["add", "remove", "merge", "move", "rename"] as const;
const STRUCTURE_FIELDS = [
  "id",
  "kind",
  "reason",
  "card",
  "into",
  "title",
  "summary",
  "parent",
  "after",
  "ref",
  "role",
  "from"
] as const;
export const GLOBAL_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    thread: { type: "string", minLength: 1 },
    cards: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        properties: { id: { type: "string", minLength: 1 }, role: { type: "string", enum: [...BOOK_ROLES] } },
        required: ["id", "role"]
      }
    },
    materials: {
      type: "array",
      maxItems: MAX_MATERIALS,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 1 },
          use: { type: "string", minLength: 1 },
          home: { type: "string" }
        },
        required: ["name", "use", "home"]
      }
    },
    decisions: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(BOOK_SETTING_FIELDS.map(field => [field, { type: "string" }])),
      required: [...BOOK_SETTING_FIELDS]
    },
    structure: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1 },
          kind: { type: "string", enum: [...STRUCTURE_KINDS] },
          reason: { type: "string" },
          card: { type: "string" },
          into: { type: "string" },
          title: { type: "string" },
          summary: { type: "string" },
          parent: { type: "string" },
          after: { type: "string" },
          ref: { type: "string" },
          role: { type: "string" },
          from: { type: "array", items: { type: "string" } }
        },
        required: ["id", "kind", "reason"]
      }
    }
  },
  required: ["thread", "cards", "materials", "decisions", "structure"]
};

/** The schema of a run with a length plan: every card also carries its weight, and the reply gives `minutes`. */
const cardsSchema = GLOBAL_PLAN_SCHEMA.properties.cards;
export const GLOBAL_PLAN_LENGTH_SCHEMA = {
  ...GLOBAL_PLAN_SCHEMA,
  properties: {
    ...GLOBAL_PLAN_SCHEMA.properties,
    cards: {
      ...cardsSchema,
      items: {
        ...cardsSchema.items,
        properties: {
          ...cardsSchema.items.properties,
          weight: { type: "integer", minimum: WEIGHT_MIN, maximum: WEIGHT_MAX }
        },
        required: ["id", "role", "weight"]
      }
    },
    minutes: { type: "integer", minimum: READING_MINUTES_MIN, maximum: READING_MINUTES_MAX }
  },
  required: [...GLOBAL_PLAN_SCHEMA.required, "minutes"]
};

const need = (one: Record<string, unknown>, key: string): string | undefined => {
  const value = one[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
};
/** One proposed change, or undefined when it is not the shape of its kind (a bad item is dropped, never fails the reply). */
function structureOpOf(entry: unknown): StructureOp | undefined {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
  const one = entry as Record<string, unknown>;
  if (Object.keys(one).some(key => !(STRUCTURE_FIELDS as readonly string[]).includes(key))) return undefined;
  const id = need(one, "id");
  const reason = typeof one.reason === "string" ? one.reason : undefined;
  if (!id || reason === undefined) return undefined;
  const base = { id, reason };
  const after = need(one, "after");
  if (one.after !== undefined && one.after !== "" && !after) return undefined;
  switch (one.kind) {
    case "add": {
      const [title, rawSummary, parent, ref] = ["title", "summary", "parent", "ref"].map(key => need(one, key));
      const summary = rawSummary?.replace(/\s+/g, " ").trim().slice(0, 500);
      const from = Array.isArray(one.from) ? one.from.filter(card => typeof card === "string" && !!card.trim()) : [];
      return title && summary && parent && ref
        ? {
            ...base,
            kind: "add",
            title,
            summary,
            parent,
            ref,
            ...(after ? { after } : {}),
            ...(one.role === "closing" ? { role: "closing" as const } : {}),
            ...(from.length ? { from: [...new Set(from as string[])] } : {})
          }
        : undefined;
    }
    case "remove": {
      const card = need(one, "card");
      return card ? { ...base, kind: "remove", card } : undefined;
    }
    case "merge": {
      const [card, into] = [need(one, "card"), need(one, "into")];
      return card && into ? { ...base, kind: "merge", card, into } : undefined;
    }
    case "move": {
      const [card, parent] = [need(one, "card"), need(one, "parent")];
      return card && parent ? { ...base, kind: "move", card, parent, ...(after ? { after } : {}) } : undefined;
    }
    case "rename": {
      const [card, title] = [need(one, "card"), need(one, "title")];
      return card && title ? { ...base, kind: "rename", card, title } : undefined;
    }
    default:
      return undefined;
  }
}
function structureOf(value: unknown, cards: number): StructureOp[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const ops: StructureOp[] = [];
  for (const entry of value.slice(0, cards + MAX_STRUCTURE_READ)) {
    const op = structureOpOf(entry);
    if (!op || ids.has(op.id)) continue;
    ids.add(op.id);
    ops.push(op);
  }
  return ops;
}

export function parseGlobalPlan(raw: string, request: GlobalPlanRequest): GlobalPlanResult {
  const item = parseJson(raw);
  const withLength = !!request.lengthPlan;
  exactKeys(Object.fromEntries(Object.entries(item).filter(([key]) => key !== "structure")), [
    "thread",
    "cards",
    "materials",
    "decisions",
    ...(withLength && "minutes" in item ? ["minutes"] : [])
  ]);
  const thread = singleLine(textOf(item.thread, "thread"), 1200);
  const wanted = new Set(request.cards.map(card => card.id));
  const seen = new Set<string>();
  const cards = arrayOf(item.cards, "cards").map(entry => {
    const one = recordOf(entry, "card");
    exactKeys(one, withLength && "weight" in one ? ["id", "role", "weight"] : ["id", "role"]);
    const id = textOf(one.id, "card id");
    if (!wanted.has(id)) return fail("Reply names an unknown card");
    if (seen.has(id)) return fail("The reply names a card twice");
    seen.add(id);
    if (!(BOOK_ROLES as readonly unknown[]).includes(one.role)) return fail("unknown role");
    // A weight that is not a whole number from 1 to 3 is not kept (the card then weighs the default); it never fails the plan.
    const weight = one.weight;
    const usable =
      typeof weight === "number" && Number.isInteger(weight) && weight >= WEIGHT_MIN && weight <= WEIGHT_MAX;
    return { id, role: one.role as BookRole, ...(withLength && usable ? { weight } : {}) };
  });
  if (cards.length !== wanted.size) fail("The reply leaves a card out");
  const materials = arrayOf(item.materials, "materials")
    .slice(0, MAX_MATERIALS)
    .map(entry => {
      const one = recordOf(entry, "material");
      // `home` is new: an older reply or saved result without it still reads (an empty home).
      exactKeys(one, "home" in one ? ["name", "use", "home"] : ["name", "use"]);
      const home =
        one.home === undefined || one.home === null
          ? ""
          : typeof one.home === "string"
            ? one.home.trim()
            : fail("material home must be a string");
      return {
        name: singleLine(textOf(one.name, "material name"), 120),
        use: singleLine(textOf(one.use, "material use"), 240),
        // A home that is not a card of this book (an invented id) is not kept.
        home: wanted.has(home) ? home : ""
      };
    });
  const raws = recordOf(item.decisions, "decisions");
  exactKeys(raws, [...BOOK_SETTING_FIELDS]);
  const decisions: BookSettings = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = raws[field];
    if (typeof value !== "string") return fail("decisions must be strings");
    // With a reading time the length is not decided here (the time and the cards' ceilings are).
    if (withLength && field === "length") continue;
    const line = singleLine(value, 300);
    if (line && !request.settings[field]?.trim()) decisions[field] = line;
  }
  // The time the material can carry: a whole number of at least the shortest book, at most what was asked; a missing or unusable value is not kept.
  const asked = request.lengthPlan?.minutes;
  const said = item.minutes;
  const minutes =
    asked !== undefined && typeof said === "number" && Number.isFinite(said) && Math.round(said) >= READING_MINUTES_MIN
      ? Math.min(asked, Math.round(said))
      : undefined;
  const structure = structureOf(item.structure, request.cards.length);
  if (request.complete && request.cards.length === 1 && !structure.some(op => op.kind === "add"))
    fail("The reply plans no chapter");
  return {
    thread,
    cards,
    materials,
    decisions,
    structure,
    ...(minutes === undefined ? {} : { minutes })
  };
}

const cap = (value: string, max: number): string => singleLine(value, max);
/** A child title in the request is at most this long. */
export const GLOBAL_CHILD_TITLE_MAX = 80;
/** All child titles together are cut to about this many tokens (the existing estimate), in reading order. */
export const GLOBAL_CHILD_TOKENS = 3000;
/** All listed research cards together are cut to about this many tokens (the existing estimate), one card of each chapter in turn. */
export const GLOBAL_SOURCE_TOKENS = 10000;
export const GLOBAL_SOURCE_TITLE_MAX = 80;
export const GLOBAL_SOURCE_SUMMARY_MAX = 160;
type CardEntry = {
  id: string;
  place: string;
  title: string;
  summary: string;
  locked?: true;
  children?: string[];
  moreChildren?: number;
  sources?: GlobalPlanSource[];
  moreSources?: number;
};
const sourceOf = (source: GlobalPlanSource): GlobalPlanSource => ({
  title: cap(source.title, GLOBAL_SOURCE_TITLE_MAX),
  summary: cap(source.summary, GLOBAL_SOURCE_SUMMARY_MAX)
});
const entriesOf = (
  request: GlobalPlanRequest,
  shown: ReadonlyMap<number, number>,
  sourcesShown: ReadonlyMap<number, number>
): CardEntry[] =>
  request.cards.map((card, at) => {
    const entry: CardEntry = {
      id: card.id,
      place: card.place,
      title: cap(card.title, 200),
      summary: cap(card.summary, 500),
      ...(card.locked ? { locked: true as const } : {})
    };
    const sources = card.sources ?? [];
    if (sources.length || card.moreSources) {
      const j = sourcesShown.get(at) ?? 0;
      if (j) entry.sources = sources.slice(0, j).map(sourceOf);
      const more = sources.length - j + (card.moreSources ?? 0);
      if (more > 0) entry.moreSources = more;
    }
    const all = (card.children ?? []).map(title => cap(title, GLOBAL_CHILD_TITLE_MAX));
    if (!all.length) return entry;
    const k = shown.get(at) ?? 0;
    if (k) entry.children = all.slice(0, k);
    if (k < all.length) entry.moreChildren = all.length - k;
    return entry;
  });
/** The blocks of a template: a `[key]` line and the text under it. */
const blocksOf = (source: string): ((key: string) => string) => {
  const blocks = new Map(
    source
      .split(/^\[([a-z-]+)\]\n/m)
      .slice(1)
      .reduce<[string, string][]>(
        (all, part, at, parts) => (at % 2 ? all : [...all, [part, parts[at + 1].replace(/(?<!\n)\n+$/, "")]]),
        []
      )
  );
  return key => blocks.get(key) ?? "";
};
const lengthBlock = blocksOf(lengthTemplate);
/** What a run without a length plan has in the places the length variant words differently (the text the template had before it). */
const legacyBlock = blocksOf(legacyTemplate);
const variantFields = (block: (key: string) => string): Record<string, string> => ({
  decisionFields: block("decisions"),
  structureLimits: block("limits"),
  removeNote: block("remove"),
  mergeNote: block("merge"),
  cardShape: block("card"),
  extraField: block("extra")
});
const lengthVariables = (request: GlobalPlanRequest): Record<string, string> => {
  const plan = request.lengthPlan;
  if (!plan) return { length: "", ...variantFields(legacyBlock) };
  return {
    length:
      "\n\n" +
      renderTemplate(lengthBlock("main"), {
        minutes: String(plan.minutes),
        total: String(plan.total),
        unit: plan.unit
      }),
    ...variantFields(lengthBlock)
  };
};
const completeBlock = blocksOf(completeTemplate);
/** At most this many cards the owner left out are shown (the first ones in reading order). */
export const GLOBAL_SPARE_CARDS = 40;
/** What a book that must come out complete adds to the prompt. */
const completeRules = (request: GlobalPlanRequest): string => {
  if (!request.complete) return "";
  const parts = [completeBlock("book")];
  const plan = request.lengthPlan;
  if (request.cards.length === 1)
    parts.push(
      renderTemplate(completeBlock("title"), {
        count: String(plan ? titleBookChapters(plan.total, plan.unit) : MIN_TITLE_CHAPTERS)
      })
    );
  if (request.spare?.length)
    parts.push(
      renderTemplate(completeBlock("spare"), {
        spare: JSON.stringify(
          request.spare.slice(0, GLOBAL_SPARE_CARDS).map(card => ({ id: card.id, ...sourceOf(card) }))
        )
      })
    );
  return `\n\n${parts.join("\n\n")}`;
};
/** The count sentence of the limits: a book that must come out complete adds what it is missing, however many that is. */
const FEW_CHANGES = "At most 6 items, of which at most 3 add a card.";
const render = (
  request: GlobalPlanRequest,
  shown: ReadonlyMap<number, number>,
  rule: boolean,
  sourcesShown: ReadonlyMap<number, number>,
  sourceRule: boolean
): string =>
  renderTemplate(template, {
    languageInstruction: languageInstruction(request.language, request.bookTitle),
    bookTitle: JSON.stringify(cap(request.bookTitle, 200)),
    settings: JSON.stringify(request.settings),
    cards: JSON.stringify(entriesOf(request, shown, sourcesShown)),
    ...limitsFor(request, lengthVariables(request))
  }) +
  completeRules(request) +
  (rule ? `\n\n${childrenTemplate}` : "") +
  (sourceRule ? `\n\n${sourcesTemplate}` : "");
function limitsFor(request: GlobalPlanRequest, fields: Record<string, string>): Record<string, string> {
  if (!request.complete) return fields;
  return { ...fields, structureLimits: fields.structureLimits.replace(FEW_CHANGES, completeBlock("count")) };
}
const schemaOf = (request: GlobalPlanRequest): unknown =>
  request.lengthPlan ? GLOBAL_PLAN_LENGTH_SCHEMA : GLOBAL_PLAN_SCHEMA;
/** The request as it will be sent: child titles in reading order, then research cards (one of each chapter in turn), each up to its token cap and the room the step's budget leaves. */
function fitGlobalPlan(request: GlobalPlanRequest): string {
  const none = new Map<number, number>();
  const fit = fitOf(request);
  if (!fit) return render(request, none, false, none, false);
  return render(request, fit.shown, fit.withChildren, fit.sourcesShown, fit.withSources);
}
/** How many research cards of each card (by id) the request really carries, after the token cap: what the owner is told the editor read. */
export function shownSources(request: GlobalPlanRequest): Map<string, number> {
  const fit = fitOf(request);
  return new Map(
    request.cards.flatMap((card, at) => {
      const count = fit?.sourcesShown.get(at) ?? 0;
      return count ? [[card.id, count] as [string, number]] : [];
    })
  );
}
function fitOf(request: GlobalPlanRequest):
  | {
      shown: Map<number, number>;
      sourcesShown: Map<number, number>;
      withChildren: boolean;
      withSources: boolean;
    }
  | undefined {
  const none = new Map<number, number>();
  const withChildren = request.cards.some(card => card.children?.length);
  const withSources = request.cards.some(card => card.sources?.length || card.moreSources);
  if (!withChildren && !withSources) return undefined;
  const schema = JSON.stringify(schemaOf(request));
  const shown = new Map<number, number>();
  if (withChildren) {
    const room = Math.min(
      GLOBAL_CHILD_TOKENS,
      BOOK_STEP_TOKEN_BUDGET - estimateTokens(render(request, none, true, none, withSources) + schema)
    );
    let spent = 0;
    let full = true;
    request.cards.forEach((card, at) => {
      let k = 0;
      for (const title of card.children ?? []) {
        const cost = estimateTokens(JSON.stringify(cap(title, GLOBAL_CHILD_TITLE_MAX))) + 1;
        if (!full || spent + cost > room) {
          full = false;
          break;
        }
        spent += cost;
        k++;
      }
      shown.set(at, k);
    });
  }
  const sourcesShown = new Map<number, number>();
  if (withSources) {
    const room = Math.min(
      GLOBAL_SOURCE_TOKENS,
      BOOK_STEP_TOKEN_BUDGET - estimateTokens(render(request, shown, withChildren, none, true) + schema)
    );
    let spent = 0;
    const deepest = Math.max(0, ...request.cards.map(card => card.sources?.length ?? 0));
    // One research card of each chapter in turn, so a late chapter is not left without when the room runs out.
    rounds: for (let depth = 0; depth < deepest; depth++)
      for (const [at, card] of request.cards.entries()) {
        const source = card.sources?.[depth];
        if (!source) continue;
        const cost = estimateTokens(JSON.stringify(sourceOf(source))) + 1;
        if (spent + cost > room) break rounds;
        spent += cost;
        sourcesShown.set(at, depth + 1);
      }
  }
  return { shown, sourcesShown, withChildren, withSources };
}
/** The whole-book plan: one call over every card's title and summary. Text-only. */
export const globalPlanStep: StepDefinition<GlobalPlanRequest, GlobalPlanResult> = {
  id: "book-pipeline.global-plan",
  version: 3,
  render: request => fitGlobalPlan(request),
  schema: GLOBAL_PLAN_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cards.length) fail("A book plan needs cards");
    overBudget(prompt, schemaOf(request));
  },
  parse: parseGlobalPlan
};
/** The same plan for a run with a length plan: its reply also carries the weights and the minutes, so its schema says so. */
export const globalPlanLengthStep: StepDefinition<GlobalPlanRequest, GlobalPlanResult> = {
  ...globalPlanStep,
  version: 4,
  schema: GLOBAL_PLAN_LENGTH_SCHEMA
};
