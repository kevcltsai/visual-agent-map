import { createHash } from "node:crypto";

/**
 * AI card freshness, in one place: which parts of a card count as its material (what a reader goes stale on), whether a
 * card is valid, stale or has nothing yet, and the two marks the writer leaves so its own products never count as new
 * material. Anything the writer adds to a card afterwards is marked here and discounted here.
 */

export type LivingValidity = "none" | "valid" | "stale";

/** Hash of the card-face summary the AI last wrote (never the text), so a later run knows it may replace it. */
const SUMMARY_HASH_KEY = "living-node-summary-hash";
/** Hashes of the mermaid blocks the background chart step added to the current output; a commit that changes the output drops it. */
const CHART_BLOCKS_KEY = "living-node-chart-blocks";
const MERMAID_BLOCK = /^[ \t]*```mermaid\b[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm;

const hash = (content: string): string => createHash("sha256").update(content).digest("hex");
const chartBlockHash = (block: string): string => hash(block.trim());

/**
 * `text` without the diagrams the chart step added to the note with this frontmatter, whitespace collapsed: an output before and
 * after the chart step reads the same, while a mermaid block the AI wrote itself still counts.
 */
function withoutAddedCharts(text: string, fm: Record<string, unknown>): string {
  const listed = fm[CHART_BLOCKS_KEY];
  const hashes = new Set(
    Array.isArray(listed) ? listed.filter((item): item is string => typeof item === "string") : []
  );
  const stripped = hashes.size
    ? text.replace(MERMAID_BLOCK, block => (hashes.has(chartBlockHash(block)) ? "" : block))
    : text;
  return stripped.replace(/\s+/g, " ").trim();
}

/** Whether `summary` (trimmed) is the card-face summary the AI last wrote to the note with this frontmatter. */
export const livingSummaryIsAiWritten = (fm: Record<string, unknown>, summary: string): boolean =>
  fm[SUMMARY_HASH_KEY] === hash(summary);

/** Writer mark: the card-face summary the AI just wrote. */
export const livingSummaryMark = (summary: string): Record<string, string> => ({
  [SUMMARY_HASH_KEY]: hash(summary.trim())
});

/** Writer mark for a new output: it is all AI text, so no diagram in it is the chart step's any more. */
export const livingChartsCleared = (): Record<string, null> => ({ [CHART_BLOCKS_KEY]: null });

/** Writer mark for the chart step: the mermaid blocks in `after` that `before` did not have. */
export function livingChartsMark(before: string, after: string): Record<string, string[] | null> {
  const had = new Set((before.match(MERMAID_BLOCK) ?? []).map(chartBlockHash));
  const added = [...new Set((after.match(MERMAID_BLOCK) ?? []).map(chartBlockHash))].filter(item => !had.has(item));
  return { [CHART_BLOCKS_KEY]: added.length ? added : null };
}

/**
 * A card's own note as material for its own input revision. The latest summary a commit wrote from this card's own output
 * (D1-x9), or the reply's own card-face summary, is not new user material: it must not make the card stale again. The
 * diagrams the chart step added later to that output are not either.
 */
export function livingSelfMaterial<N extends { summary?: string }>(
  note: N,
  fm: Record<string, unknown>,
  output: string
): N {
  const summary = note.summary?.trim() ?? "";
  const own =
    summary &&
    ((output.trim() && withoutAddedCharts(summary, fm) === withoutAddedCharts(output, fm)) ||
      livingSummaryIsAiWritten(fm, summary));
  return own ? { ...note, summary: "" } : note;
}

/**
 * The text a reader's revision of an AI source card is taken from (`fm` is that card's frontmatter, `ownText` its own user
 * material, `view` its model view): a reader goes stale on the card's content, not on its region revision or the diagrams
 * the chart step added later.
 */
export function livingSourceRevisionText(
  fm: Record<string, unknown>,
  ownText: string,
  view: { revision?: unknown; output: { text: string } }
): string {
  const { revision: _revision, ...rest } = view;
  const uncharted = (value: string): string => withoutAddedCharts(value, fm);
  const unchartedView = { ...rest, output: { ...rest.output, text: uncharted(rest.output.text) } };
  return uncharted(ownText) + "\n\n" + JSON.stringify(unchartedView);
}

/**
 * Whether a card's knowledge is current: none without knowledge, stale when its base is empty, an upstream card is not
 * valid (`pending`), or the note's last success was for other inputs or other knowledge.
 */
export function livingValidity(
  fm: Record<string, unknown>,
  card: { hasKnowledge: boolean; baseRevision: string; inputRevision: string; pending?: boolean }
): LivingValidity {
  if (!card.hasKnowledge) return "none";
  if (card.baseRevision === "empty") return "stale";
  return !card.pending &&
    fm["living-node-input-revision"] === card.inputRevision &&
    fm["living-node-success-knowledge"] === card.baseRevision
    ? "valid"
    : "stale";
}

/** What the card shows: damaged knowledge is stale whatever the inspection said. */
export const livingShownValidity = (
  validity: LivingValidity | undefined,
  damaged: boolean | undefined
): LivingValidity | undefined => (damaged ? "stale" : validity);
