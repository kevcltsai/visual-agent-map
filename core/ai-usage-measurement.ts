/** Provider token facts. An absent field is unavailable, not a reported zero. Cache fields are subsets/components of input, never added twice. */
export interface ReportedAiUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  /** Part of the call is known to be missing (stopped after a web search: the search model's tokens come only with the result). */
  incomplete?: true;
}

/**
 * All tokens over the main model's alone, for a run that searches the web with Claude: 98,312 / 53,507 on the one run recorded with
 * both counts (vam-ai-team reports/onboarding-guidance-688-v5/results.md, 2026-12-22, a small map and one quick research). Every measurement before
 * that date counted the main model only, so the estimates built on them are multiplied by this. Drop it for a figure measured with
 * {@link claudeResultUsage} as soon as there is one.
 */
export const ALL_MODELS_FACTOR = 98_312 / 53_507;

export function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function facts(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Keep only valid numeric facts; do not manufacture missing values or retain arbitrary provider fields. */
export function normalizeReportedUsage(value: unknown): ReportedAiUsage | undefined {
  const row = facts(value);
  const result: ReportedAiUsage = {};
  for (const key of ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheWriteInputTokens"] as const) {
    const count = row[key];
    if (isTokenCount(count)) result[key] = count;
  }
  if (!Object.keys(result).length) return undefined;
  return row.incomplete === true ? { ...result, incomplete: true } : result;
}

/** Claude's uncached input and separately reported cache read/write tokens make up its total input. */
export function claudeReportedUsage(value: unknown): ReportedAiUsage | undefined {
  const row = facts(value);
  const input = row.input_tokens;
  const read = row.cache_read_input_tokens;
  const write = row.cache_creation_input_tokens;
  const validOptional = (count: unknown): boolean => count === undefined || isTokenCount(count);
  const total =
    isTokenCount(input) && validOptional(read) && validOptional(write)
      ? input + (isTokenCount(read) ? read : 0) + (isTokenCount(write) ? write : 0)
      : undefined;
  return normalizeReportedUsage({
    inputTokens: total,
    outputTokens: row.output_tokens,
    cacheReadInputTokens: read,
    cacheWriteInputTokens: write
  });
}

const totalTokens = (usage: ReportedAiUsage): number => (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);

/**
 * What a whole call used, from Claude's `result` record. Its `usage` covers the main model's own turn only; `modelUsage` has one
 * running total per model, the main one included, so it also counts the smaller model that carries out web searches and page
 * reads. The two overlap and are never added together. An older CLI has no `modelUsage`; an unreadable or smaller one (a crash can
 * zero it) is not used either.
 */
export function claudeResultUsage(record: unknown): ReportedAiUsage | undefined {
  const { usage, modelUsage } = facts(record);
  const main = claudeReportedUsage(usage);
  const all = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const models = Object.values(facts(modelUsage)).map(facts);
  for (const model of models) {
    const row = {
      input_tokens: model.inputTokens,
      output_tokens: model.outputTokens,
      cache_read_input_tokens: model.cacheReadInputTokens ?? 0,
      cache_creation_input_tokens: model.cacheCreationInputTokens ?? 0
    };
    for (const key of Object.keys(all) as (keyof typeof all)[]) {
      const count = row[key];
      if (!isTokenCount(count)) return main;
      all[key] += count;
    }
  }
  const every = models.length ? claudeReportedUsage(all) : undefined;
  if (!every) return main;
  return main && totalTokens(main) > totalTokens(every) ? main : every;
}

/** Codex's cumulative inputTokens already includes cached input. */
export function codexReportedUsage(value: unknown): ReportedAiUsage | undefined {
  const row = facts(value);
  return normalizeReportedUsage({
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadInputTokens: row.cachedInputTokens,
    cacheWriteInputTokens: row.cacheWriteInputTokens
  });
}

/** Compatibility with the numeric usage-store totals: missing sides contribute no known tokens, with an explicit incompleteness flag. */
export function reportedUsageSubtotal(
  usage: ReportedAiUsage | undefined
): { inputTokens: number; outputTokens: number; incomplete?: true } | undefined {
  const input = usage?.inputTokens;
  const output = usage?.outputTokens;
  if (!isTokenCount(input) && !isTokenCount(output)) return undefined;
  return {
    inputTokens: isTokenCount(input) ? input : 0,
    outputTokens: isTokenCount(output) ? output : 0,
    ...(usage?.incomplete || !isTokenCount(input) || !isTokenCount(output) ? { incomplete: true as const } : {})
  };
}
