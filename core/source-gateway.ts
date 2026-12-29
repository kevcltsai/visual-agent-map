import { contextTokens, SOURCE_CONTEXT_TOKEN_BUDGET, sourceBudgetTokens } from "../ai/context-builder";
import {
  REFERENCE_BATCH_CHARACTER_LIMIT,
  referenceBatches,
  referenceCatalog,
  referenceChunks,
  type ReferenceGroup
} from "../ai/reference-materials";
import type { TaskContext } from "../ai/types";
import { abortError } from "./abort";
import { isOverloaded } from "./overload-retry";
import { sourceRegistry } from "./steps/task/fragments";

/**
 * The one exit every AI feature uses to get the map's data sources (pure: no Obsidian, no I/O of its own).
 * It reads the sources (a stop is not swallowed), scrubs them, and decides between sending the documents as they are
 * and condensing them first, by whether the FULL request fits the downstream budget.
 */

/** What a condensing reads: not the notes the program picked, which go in as they are. Picked notes alone that do not fit are condensed. */
export function condensable(groups: readonly ReferenceGroup[]): ReferenceGroup[] {
  const others = groups.filter(group => !group.picked);
  return others.length < groups.length && others.some(group => group.documents.length)
    ? others
    : (groups as ReferenceGroup[]);
}
/** The picked notes in full, to go after the condensed findings of the others; "" when they were condensed themselves. */
export function pickedText(groups: readonly ReferenceGroup[]): string {
  return condensable(groups).some(group => group.picked)
    ? ""
    : referenceChunks([...groups], undefined, true).join("\n\n");
}
/** Findings of a condensing with the picked notes after them. */
export const withPicked = (groups: readonly ReferenceGroup[], findings: string): string =>
  [findings, pickedText(groups)].filter(Boolean).join("\n\n");

/** The request that condenses a map's sources: only the title, the sources and the usage field differ between callers. */
export function condenseRequest(
  title: string,
  referenceGroups: ReferenceGroup[],
  usage: Pick<TaskContext, "usageMapPath">
): TaskContext {
  return {
    title,
    summary: "",
    rules: "",
    detail: "",
    task: "",
    ancestors: "",
    referenceGroups: condensable(referenceGroups),
    mode: "task",
    researchMode: "local",
    researchDepth: "fast",
    visualMode: "off",
    ...usage
  };
}

/** The request parts the downstream budget step counts (everything except the sources themselves). */
export type SourceRequestParts = Pick<
  TaskContext,
  | "title"
  | "summary"
  | "rules"
  | "detail"
  | "task"
  | "ancestors"
  | "workingFindings"
  | "sourceContext"
  | "anchorContext"
  | "planBrief"
  | "subtreeOutline"
  | "mapTree"
  | "nearCards"
  | "conceptCards"
>;

const REQUEST_PART_KEYS = [
  "title",
  "summary",
  "rules",
  "detail",
  "task",
  "ancestors",
  "workingFindings",
  "sourceContext",
  "anchorContext",
  "planBrief",
  "subtreeOutline",
  "mapTree",
  "nearCards",
  "conceptCards"
] as const satisfies readonly (keyof SourceRequestParts)[];

/** Most model requests one condensing may send (extract + reduce), checked before sending and again while running. */
export const MAX_CONDENSE_CALLS = 16;
/** The condensed evidence is final once it is at most this many characters; longer is reduced again. */
export const CONDENSED_FINDINGS_CHARACTER_LIMIT = 18_000;

export type SourceDelivery = { kind: "none" } | { kind: "direct"; text: string; whole?: true } | { kind: "condense" };

/**
 * Claude, one card: the documents still go in whole while the WHOLE request (every part, nothing cut) stays under this
 * many tokens by {@link claudeTokens}. Claude models take 200k; the rest is for the CLI's own prompt, the step's
 * instructions, web results and the reply. One request reading the documents is faster and uses fewer tokens than
 * extraction rounds plus the main request.
 */
export const CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT = 140_000;

/**
 * A token count that does not undercount: one token per CJK character, one per 2.5 other characters (a 448k-character
 * English and Markdown prompt measured 167k input tokens, 2.7 characters per token).
 */
export function claudeTokens(value: string | undefined): number {
  const text = value || "";
  const cjk = text.match(/[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g)?.length ?? 0;
  return cjk + Math.ceil(((text.length - cjk) * 2) / 5);
}

/** The tokens the service lets the request use: the source budget minus the outline, the map tree, the near cards and the concept cards that are counted separately. */
export function requestBudget(
  parts: Pick<SourceRequestParts, "subtreeOutline" | "mapTree" | "nearCards" | "conceptCards">
): number {
  return [parts.subtreeOutline, parts.mapTree, parts.nearCards, parts.conceptCards].reduce(
    (left, part) => left - sourceBudgetTokens(part),
    SOURCE_CONTEXT_TOKEN_BUDGET
  );
}

/**
 * The parts the budget step cannot give up. It cuts the old detail, the working findings and the ancestors before it touches
 * the source context (a designed order that keeps the sources whole), so those three do not count against sending the documents.
 */
function fixedParts(parts: SourceRequestParts): SourceRequestParts {
  return { ...parts, detail: "", workingFindings: "", ancestors: "" };
}

/**
 * Direct when the whole request (cards, rules, task, the caller's own source text, the source documents and the source
 * catalog; not the three parts the budget step cuts first) fits the budget the service applies; otherwise condense. The source characters alone decide
 * nothing: a small source can still overflow next to large cards.
 */
export function planSourceDelivery(
  groups: readonly ReferenceGroup[],
  parts: SourceRequestParts,
  allowDirect = true,
  wholeTokenLimit?: number
): SourceDelivery {
  return planWithBatches(groups, parts, allowDirect, () => referenceBatches([...groups]), wholeTokenLimit);
}

function planWithBatches(
  groups: readonly ReferenceGroup[],
  parts: SourceRequestParts,
  allowDirect: boolean,
  batches: () => string[],
  wholeTokenLimit?: number
): SourceDelivery {
  if (!groups.some(group => group.documents.length)) return { kind: "none" };
  if (!allowDirect) return { kind: "condense" };
  const text = batches().join("\n\n");
  const full = sourceText(groups, text, parts.sourceContext);
  const total = contextTokens({ ...fixedParts(parts), sourceContext: full });
  if (total <= requestBudget(parts)) return { kind: "direct", text };
  if (wholeTokenLimit === undefined) return { kind: "condense" };
  const whole = REQUEST_PART_KEYS.reduce(
    (sum, key) => sum + claudeTokens(key === "sourceContext" ? full : parts[key]),
    0
  );
  return whole <= wholeTokenLimit ? { kind: "direct", text, whole: true } : { kind: "condense" };
}

/**
 * Worst-case request count of condensing: one extract request per batch, then reduce rounds while the findings
 * (each assumed as long as the final limit allows) would still not fit the final limit.
 */
export function estimateCondenseCalls(groups: readonly ReferenceGroup[]): number {
  return condenseCallsForBatches(referenceBatches(condensable(groups)).length);
}

function condenseCallsForBatches(findings: number): number {
  let calls = findings;
  while (findings > 1) {
    findings = Math.max(
      1,
      Math.ceil((findings * CONDENSED_FINDINGS_CHARACTER_LIMIT) / REFERENCE_BATCH_CHARACTER_LIMIT)
    );
    calls += findings;
    if (calls > MAX_CONDENSE_CALLS) break;
  }
  return calls;
}

/** The source text a request carries: direct documents or condensed findings, then the catalog. */
export function sourceText(groups: readonly ReferenceGroup[], body: string, extra?: string): string {
  return [extra, body, sourceRegistry(referenceCatalog([...groups]))].filter(Boolean).join("\n\n");
}

export interface ResolveSourcesInput {
  groups: readonly ReferenceGroup[];
  parts: SourceRequestParts;
  /** Callers that must send the documents themselves when they fit (merge, synthesize). Others always condense. */
  allowDirect: boolean;
  /** Findings a caller already condensed; used as they are. */
  prepared?: string;
  /** Condenses the groups (one extraction run); called at most once, after the call estimate is under the cap. */
  condense: () => Promise<string>;
  /** Thrown when the estimate is over the cap, before anything is sent. */
  overBudget: () => Error;
  /** Sends the documents whole above the usual budget while the whole request fits this many tokens ({@link claudeTokens}). */
  wholeTokenLimit?: number;
  /** Called when the documents go in whole above the usual budget: nothing in the request may be cut afterwards. */
  onWhole?: () => void;
}

/** Returns the text to put in the request's source context before the catalog, or "" when there are no sources. */
export async function resolveSourceDelivery(input: ResolveSourcesInput): Promise<string> {
  let packed: string[] | undefined;
  const batches = () => (packed ??= referenceBatches([...input.groups]));
  const plan = planWithBatches(
    input.groups,
    input.parts,
    input.allowDirect && input.prepared === undefined,
    batches,
    input.wholeTokenLimit
  );
  if (plan.kind === "none") return "";
  if (input.prepared !== undefined) return withPicked(input.groups, input.prepared);
  if (plan.kind === "direct") {
    if (plan.whole) input.onWhole?.();
    return plan.text;
  }
  const read = condensable(input.groups);
  const batchCount = (read === input.groups ? batches() : referenceBatches(read)).length;
  if (condenseCallsForBatches(batchCount) > MAX_CONDENSE_CALLS) throw input.overBudget();
  return withPicked(input.groups, await input.condense());
}

/** Applies `scrub` to the body of every document of every group (vault and external alike). */
export function scrubReferenceGroups(groups: ReferenceGroup[], scrub: (text: string) => string): ReferenceGroup[] {
  return groups.map(group => ({
    ...group,
    documents: group.documents.map(document => ({
      ...document,
      content: scrub(document.content),
      ...(document.forCards
        ? { forCards: Object.fromEntries(Object.entries(document.forCards).map(([id, text]) => [id, scrub(text)])) }
        : {})
    }))
  }));
}

/** An aborted read must stay an abort; any other read failure means no sources. */
export async function readSourceGroups(
  read: (signal: AbortSignal) => Promise<ReferenceGroup[]>,
  signal: AbortSignal
): Promise<ReferenceGroup[]> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  try {
    return await read(signal);
  } catch (error) {
    if (signal.aborted || (error as { name?: string } | null)?.name === "AbortError") throw error;
    return [];
  }
}

/** The map's groups first, then the caller's own; a group whose id the map's groups already carry is not added twice. */
export function withMapSources(
  mapGroups: readonly ReferenceGroup[],
  own: readonly ReferenceGroup[] = []
): ReferenceGroup[] {
  const ids = new Set(mapGroups.map(group => group.id));
  return [...mapGroups, ...own.filter(group => !ids.has(group.id))];
}

/**
 * One condensing for a whole batch. Every child still decides for itself, with its own full request (cards, rules, task), whether
 * the documents go in whole; the children that must condense all call the returned function, the first starts the condensing and
 * the others wait for it (a failure fails each of them, nothing is sent again). Only an overloaded server is forgotten: the children
 * ask again after their wait and share one new condensing. A child that is stopped leaves the others waiting; the condensing
 * stops with the last of them, and a child that asks later starts a new one. `undefined` for a single child.
 */
export function sharedSourceFindings(
  childCount: number,
  condense: (signal: AbortSignal) => Promise<string>
): ((signal: AbortSignal) => Promise<string>) | undefined {
  if (childCount <= 1) return undefined;
  let shared: { findings: Promise<string>; stop: AbortController; waiting: number } | undefined;
  const start = (): NonNullable<typeof shared> => {
    const stop = new AbortController();
    const run = { findings: condense(stop.signal), stop, waiting: 0 };
    run.findings.catch((error: unknown) => {
      if (shared === run && isOverloaded(error)) shared = undefined;
    });
    return run;
  };
  return signal => {
    if (signal.aborted) return Promise.reject(abortError());
    const run = (shared ??= start());
    run.waiting++;
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        reject(abortError());
        if (--run.waiting) return;
        if (shared === run) shared = undefined;
        run.stop.abort();
      };
      signal.addEventListener("abort", leave, { once: true });
      run.findings.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
    });
  };
}
