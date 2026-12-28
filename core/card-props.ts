/**
 * Which property of a card's note belongs where, once its map keeps its own data (core/card-data.ts). A property that tells which card
 * the note is, that the user set, or that a person can read stays in the note. The rest is the program's own record: it moves to the
 * map file. Every property VAM writes is listed here: tests/steps-card-data.cjs fails for one that is not.
 */
export const KEPT_PROPS: readonly string[] = [
  // Which card this is.
  "agent-map-node",
  "node-id",
  "agent-map-id",
  "topic-state",
  // What the card says.
  "summary",
  "cssclasses",
  "source-notes",
  "reference-materials",
  "research-retrieved-at",
  "cover",
  "cover-credit",
  "cover-source",
  "topic-cover",
  "topic-cover-source",
  "topic-cover-credit",
  "topic-cover-kept",
  "topic-cover-frame",
  "topic-cover-size",
  "topic-cover-position",
  "book-cover",
  // What the user chose.
  "topic-color",
  "topic-style",
  "topic-markers",
  "topic-links",
  "topic-kind",
  "hypothesis-leaning",
  "hypothesis-strength",
  "ai-locked",
  "tone",
  "detail-template",
  "note-style",
  "visual-mode",
  "content-language",
  "book-kind",
  "book-token-limit",
  "book-source-check",
  "book-reading-minutes",
  "book-role",
  "book-role-by"
];

/** The program's own record, in the order it is shown when it is joined to a note. */
export const MOVED_PROPS: readonly string[] = [
  "status",
  "last-error",
  "model",
  "model-source",
  "research-mode",
  "preview-initialized",
  "preview-auto-hash",
  "detail-ai-hash",
  "summary-ai-hash",
  "summary-text-hash",
  "aligned-to",
  "research-overview",
  "research-outline",
  "points-from",
  "researched-as",
  "research-checked",
  "research-unsourced",
  "web-basis",
  "detail-format-issues",
  "title-suggestion",
  "title-suggestion-reason",
  "title-suggestion-for",
  "pipeline-stage",
  "pipeline-role",
  "pipeline-issue",
  "pipeline-seam"
];
/** The records of the rewritten versions have the tab's name at their end. */
export const MOVED_PREFIX = "plain-";

/** What the note says elsewhere, or nobody reads: no longer written. */
export const DROPPED_PROPS: readonly string[] = [
  "agent-map-references",
  "title",
  "updated",
  "topic-id",
  "reasoning-level"
];

/** Names other plugins use too: a value of theirs stays in the note, beside what the map keeps under the same name. */
export const SHARED_PROPS: readonly string[] = ["status", "model"];

/** Any of these makes a note an AI card of an older version: it is never changed, as they are what keeps the AI off it. */
const LEGACY_AI = /^(?:ai-card$|living-node-|ai-update-mode$|ai-run-)/;
export const isLegacyAiProps = (keys: Iterable<string>): boolean => [...keys].some(key => LEGACY_AI.test(key));

const moved = new Set(MOVED_PROPS);
const dropped = new Set(DROPPED_PROPS);

/** The user typed the text themselves: without this value an AI may replace it, so it stays where every version of VAM reads it. */
const MANUAL = "manual";
const STATUSES = ["idea", "running", "completed", "error", "review", "accepted"];

/** What tells VAM's own value of a name other plugins use too from somebody else's. */
export interface NoteFacts {
  /** All properties of the note. */
  readonly props: Readonly<Record<string, unknown>>;
  /** The text of its first `# ` heading, if it has one. */
  readonly heading: string | undefined;
}

/** Where a property of a card's note goes. A value VAM would not have written is the user's: it stays. */
export function placeOf(key: string, { props, heading }: NoteFacts): "note" | "map" | "nowhere" {
  const value = props[key];
  if (key.startsWith(MOVED_PREFIX)) return "map";
  if (moved.has(key)) {
    if (key === "status") return STATUSES.includes(value as string) ? "map" : "note";
    if (key === "model") return props["model-source"] === undefined ? "note" : "map";
    if (key === "summary-text-hash" || key === "preview-auto-hash") return value === MANUAL ? "note" : "map";
    return "map";
  }
  if (!dropped.has(key)) return "note";
  // Only what the heading says again: a title that is not in the text is nowhere else.
  if (key === "title") return heading !== undefined && String(value) === heading ? "nowhere" : "note";
  if (key === "updated")
    return (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) ||
      value instanceof Date
      ? "nowhere"
      : "note";
  if (key === "topic-id") return value !== undefined && value === props["agent-map-id"] ? "nowhere" : "note";
  return "nowhere";
}

/** Whether the note has a value of somebody else's under a name VAM uses too. */
export const isShared = (key: string, facts: NoteFacts): boolean =>
  SHARED_PROPS.includes(key) && facts.props[key] !== undefined && placeOf(key, facts) === "note";

/** Whether VAM's own time of writing is in the note: a card of a map that keeps its own data has none. */
export const hasOwnStamp = (props: Readonly<Record<string, unknown>>): boolean =>
  props.updated !== undefined && placeOf("updated", { props, heading: undefined }) !== "note";

const order = new Map(MOVED_PROPS.map((key, index) => [key, index]));
/** One fixed order, so a note joined twice is the same text. */
export const byPropOrder = (a: string, b: string): number =>
  (order.get(a) ?? MOVED_PROPS.length) - (order.get(b) ?? MOVED_PROPS.length) || (a < b ? -1 : a > b ? 1 : 0);
