import type { AiTaskKind, PreparedTaskContext, TaskContext } from "./types";

/** Estimated tokens allowed for source content (about 192k characters of English, 48k of CJK; see {@link sourceBudgetTokens}). */
export const SOURCE_CONTEXT_TOKEN_BUDGET = 48_000;
/** The root and path titles alone do not fit the budget: narrow the scope. Thrown before any provider call. */
export class EssentialContextOverBudgetError extends Error {
  constructor() {
    super("The root and path context does not fit the task budget.");
    this.name = "EssentialContextOverBudgetError";
  }
}
/** The look-up material of `TaskContext.lookup` does not fit the budget even with every optional part cut (it is never cut itself). Thrown before any provider call; the caller falls back to the ordinary order. */
export class LookupOverBudgetError extends Error {
  constructor() {
    super("The look-up material does not fit the task budget.");
    this.name = "LookupOverBudgetError";
  }
}
/** By name, like `isSearchNotPerformed`: the error can cross a module boundary that has its own copy of this file. */
export const isLookupOverBudget = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { name?: unknown }).name === "LookupOverBudgetError";
export const estimateTokens = (value: string | undefined): number => Math.ceil((value || "").length / 4);
/** CJK characters (same set as `claudeTokens` in core/source-gateway.ts): about one token each, not one per 4 characters. */
const CJK_CHAR = /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const CJK_CHARS = new RegExp(CJK_CHAR.source, "g");
/** Quarter-token units: 4 per CJK character, 1 per other character. */
const tokenUnits = (text: string): number => text.length + 3 * (text.match(CJK_CHARS)?.length ?? 0);
/**
 * The source budget's token estimate: one token per CJK character, one per 4 other characters. Text with no CJK counts
 * exactly as {@link estimateTokens}; CJK text (about 1 token per character) is no longer counted 4x too low.
 */
export const sourceBudgetTokens = (value: string | undefined): number => Math.ceil(tokenUnits(value || "") / 4);
/** The longest prefix of `text` within `units` quarter-token units (see {@link sourceBudgetTokens}). */
function sliceToUnits(text: string, units: number): string {
  if (tokenUnits(text) <= units) return text;
  let used = 0;
  for (let i = 0; i < text.length; i++) {
    used += CJK_CHAR.test(text[i]) ? 4 : 1;
    if (used > units) return text.slice(0, i);
  }
  return text;
}
const dedupeRules = (value: string): string =>
  Array.from(
    new Map(
      value
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => [line.replace(/\s+/g, " ").toLowerCase(), line])
    ).values()
  ).join("\n");

/** Estimated tokens of the parts the budget step counts; the one definition of "the full request" for the budget. */
export function contextTokens(
  context: Pick<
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
    | "lookup"
  >
): number {
  return [
    context.title,
    context.summary,
    context.rules,
    context.detail,
    context.task,
    context.ancestors,
    context.workingFindings,
    context.sourceContext,
    context.anchorContext,
    context.planBrief,
    context.lookup?.text
  ].reduce((sum, value) => sum + sourceBudgetTokens(value), 0);
}

/**
 * Every root/path title line stays; the summaries under them are kept root-first while they fit the leftover budget, the
 * nearest ancestor's first to go. When the summaries cannot be matched to the titles they all go (the titles alone).
 */
function fitAncestors(essential: string, ancestors: string, otherTokens: () => number, budget: number): string {
  const titles = essential.split("\n");
  const blocks: string[][] = [];
  for (const line of ancestors.split("\n")) {
    if (/^- /.test(line) || !blocks.length) blocks.push([line]);
    else blocks[blocks.length - 1].push(line);
  }
  if (blocks.length !== titles.length) return essential;
  let room = Math.max(0, (budget - otherTokens() - sourceBudgetTokens(essential)) * 4);
  return titles
    .map((title, i) => {
      const summary = blocks[i].slice(1).join("\n");
      if (!summary || room <= 0) return title;
      const kept = sliceToUnits(summary, room);
      room -= tokenUnits(kept) + 1;
      return `${title}\n${kept}`;
    })
    .join("\n");
}

export function buildPreparedTaskContext(
  input: TaskContext,
  model: string,
  budget = SOURCE_CONTEXT_TOKEN_BUDGET,
  provider = "codex"
): PreparedTaskContext {
  const started = Date.now(),
    mode: AiTaskKind = input.mode || "task";
  const context: TaskContext = {
    ...input,
    rules: dedupeRules(input.rules),
    ancestors: input.ancestors.replace(/^\s*AI 規則：.*(?:\n|$)/gm, "").trim()
  };
  if (mode === "decompose") {
    context.detail = "";
    context.workingFindings = "";
  }
  // A fresh write-back does not show the old Detail to the model; a fresh integration does (as one source among others).
  if (input.updateMode === "fresh" && mode !== "synthesize") context.detail = "";
  // anchorContext is cut last: it is small (the data layer limits it) and it is what the user marked on purpose.
  const optional: ("sourceContext" | "workingFindings" | "detail" | "ancestors" | "anchorContext")[] = [
    "detail",
    "workingFindings",
    "ancestors",
    "sourceContext",
    "anchorContext"
  ];
  const used = (): number => contextTokens(context);
  const essential = (input.ancestorPath ?? "").replace(/^\s*AI 規則：.*(?:\n|$)/gm, "").trim();
  for (const key of optional)
    if (used() > budget && context[key]) {
      // The ancestors drop their summaries and keep the root and path titles whole.
      if (key === "ancestors" && essential) {
        if (essential.length < context.ancestors.length)
          context.ancestors = fitAncestors(
            essential,
            context.ancestors,
            () => used() - sourceBudgetTokens(context.ancestors),
            budget
          );
        continue;
      }
      context[key] = sliceToUnits(
        String(context[key]),
        Math.max(0, (budget - used() + sourceBudgetTokens(String(context[key]))) * 4)
      );
    }
  // Over budget with the titles in, but within it without them: the titles are what does not fit.
  if (essential && used() > budget && used() - sourceBudgetTokens(context.ancestors) <= budget)
    throw new EssentialContextOverBudgetError();
  const contextBreakdown = {
    task: sourceBudgetTokens(context.task),
    currentSummary: sourceBudgetTokens(context.summary),
    currentDetail: sourceBudgetTokens(context.detail),
    effectiveRules: sourceBudgetTokens(context.rules),
    ancestors: sourceBudgetTokens(context.ancestors),
    workingFindings: sourceBudgetTokens(context.workingFindings),
    sourceContext: sourceBudgetTokens(context.sourceContext),
    anchorContext: sourceBudgetTokens(context.anchorContext),
    // Counted, never in `optional`: the division of labour is not cut to make room.
    planBrief: sourceBudgetTokens(context.planBrief),
    // Counted, never cut either: a look-up that does not fit makes the request refuse (the caller falls back).
    lookup: sourceBudgetTokens(context.lookup?.text)
  };
  const estimatedInputTokens = [
    contextBreakdown.task,
    contextBreakdown.currentSummary,
    contextBreakdown.currentDetail,
    contextBreakdown.effectiveRules,
    contextBreakdown.ancestors,
    contextBreakdown.workingFindings,
    contextBreakdown.sourceContext,
    contextBreakdown.anchorContext,
    contextBreakdown.planBrief,
    contextBreakdown.lookup
  ].reduce((sum, count) => sum + count, 0);
  return {
    context,
    metrics: {
      provider,
      model,
      mode,
      estimatedInputTokens,
      contextBreakdown,
      contextBuildMs: Date.now() - started,
      sessionStrategy: "fresh-session-per-node-task"
    }
  };
}
