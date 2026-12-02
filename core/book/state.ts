/**
 * Reading and writing the book's small stored state: Map.md `bookPipeline` (absent / usable v2 / legacy v1 / unusable), the chapter and
 * root-note frontmatter fields, the budget and the result fence. Pure.
 */
import {
  BOOK_PHASES,
  BOOK_ROLES,
  BOOK_SETTING_FIELDS,
  CHAPTER_STATES,
  FAILURE_CODE,
  PIPELINE_ISSUE_MAX,
  PIPELINE_STAGES,
  type BookRead,
  type BookRole,
  type BookRoleBy,
  type BookRunData,
  type BookSettings,
  type BookSettingsPatch,
  type PipelineFields,
  type PipelineFieldsPatch,
  type PipelineStage
} from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);

// ── frontmatter (keys as v1; `pipeline-role` / `pipeline-seam` are neither read into the fields nor written; see roleIsOwners) ──
export const readPipelineStage = (v: unknown): PipelineStage | undefined => PIPELINE_STAGES.find(s => s === v);
export const readBookRole = (v: unknown): BookRole | undefined => BOOK_ROLES.find(r => r === v);
const readRoleBy = (v: unknown): BookRoleBy | undefined => (v === "owner" || v === "ai" ? v : undefined);
/** One line of plain text, at most {@link PIPELINE_ISSUE_MAX} characters; empty or non-string reads as absent. */
export function plainPipelineLine(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const line = value.replace(/\s+/g, " ").trim();
  return line ? Array.from(line).slice(0, PIPELINE_ISSUE_MAX).join("") : undefined;
}
/**
 * Whether a chapter's role is the owner's: `book-role-by: owner`, or a legacy v1 note with no `book-role-by` whose `pipeline-role`
 * (the pipeline's own choice) is present and differs from `book-role` (the owner changed it by hand). Once `book-role-by` is written
 * it decides alone: v2 never updates the stale `pipeline-role` line. Reads the raw frontmatter: the fields do not carry `pipeline-role`.
 */
export function roleIsOwners(fm: Record<string, unknown>): boolean {
  const raw = fm["book-role-by"];
  const by = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
  if (by !== undefined && by !== null && by !== "") return by === "owner" || by === true;
  const legacy = fm["pipeline-role"];
  return legacy !== undefined && legacy !== null && legacy !== "" && legacy !== fm["book-role"];
}
export function readPipelineFields(fm: Record<string, unknown>): PipelineFields {
  const stage = readPipelineStage(fm["pipeline-stage"]);
  const role = readBookRole(fm["book-role"]);
  const by = readRoleBy(fm["book-role-by"]);
  const issue = plainPipelineLine(fm["pipeline-issue"]);
  return {
    ...(stage ? { pipelineStage: stage } : {}),
    ...(role ? { bookRole: role } : {}),
    ...(by ? { bookRoleBy: by } : {}),
    ...(issue ? { pipelineIssue: issue } : {})
  };
}
/** The frontmatter values for a patch: `undefined` leaves a key alone, `null` or an invalid value removes it. */
export function pipelineFrontmatter(patch: PipelineFieldsPatch): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  const set = (key: string, value: unknown, clean: (v: unknown) => string | undefined): void => {
    if (value !== undefined) values[key] = value === null ? null : (clean(value) ?? null);
  };
  set("pipeline-stage", patch.pipelineStage, readPipelineStage);
  set("book-role", patch.bookRole, readBookRole);
  set("book-role-by", patch.bookRoleBy, readRoleBy);
  set("pipeline-issue", patch.pipelineIssue, plainPipelineLine);
  return values;
}
export function readBookSettings(fm: Record<string, unknown>): BookSettings {
  const settings: BookSettings = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = fm[`book-${field}`];
    if (typeof value === "string" && value.trim()) settings[field] = value.replace(/\s+/g, " ").trim();
    else if (typeof value === "number" && Number.isFinite(value)) settings[field] = String(value);
  }
  return settings;
}
export function bookSettingsFrontmatter(patch: BookSettingsPatch): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  for (const field of BOOK_SETTING_FIELDS) {
    const value = patch[field];
    if (value !== undefined)
      values[`book-${field}`] = value === null ? null : value.replace(/\s+/g, " ").trim() || null;
  }
  return values;
}

// ── Map.md bookPipeline ──
/** The first problem of a v2 value, or undefined when it is well formed. */
function problem(raw: Record<string, unknown>): string | undefined {
  if (!isText(raw.runId)) return "runId";
  if (!BOOK_PHASES.includes(raw.phase as never)) return "phase";
  if (raw.status !== "running" && raw.status !== "stopped") return "status";
  if (raw.pauseReason !== undefined && !["budget", "failed", "map"].includes(raw.pauseReason as string))
    return "pauseReason";
  if (raw.failureCode !== undefined && !(typeof raw.failureCode === "string" && FAILURE_CODE.test(raw.failureCode)))
    return "failureCode";
  const changed = raw.changed;
  if (
    changed !== undefined &&
    !(
      isObject(changed) &&
      Array.isArray(changed.added) &&
      Array.isArray(changed.missing) &&
      (changed.added as unknown[]).concat(changed.missing as unknown[]).every(x => typeof x === "string")
    )
  )
    return "changed";
  for (const key of ["stopEpoch", "revision", "bibleRev"] as const) if (!isCount(raw[key])) return key;
  const budget = raw.budget;
  if (!isObject(budget) || !isCount(budget.used) || !isCount(budget.limit) || budget.limit < 1) return "budget";
  if (!isTexts(raw.order) || new Set(raw.order).size !== raw.order.length) return "order";
  for (const key of ["accepted", "ignored"] as const) if (raw[key] !== undefined && !isTexts(raw[key])) return key;
  const chapters = raw.chapters;
  if (!isObject(chapters)) return "chapters";
  for (const c of Object.values(chapters)) {
    if (
      !isObject(c) ||
      typeof c.title !== "string" ||
      typeof c.path !== "string" ||
      !isCount(c.rev) ||
      !isCount(c.attempts)
    )
      return "chapters";
    if (
      !CHAPTER_STATES.includes(c.state as never) ||
      (c.fp !== undefined && typeof c.fp !== "string") ||
      (c.autoRole !== undefined && c.autoRole !== true)
    )
      return "chapters";
  }
  if (typeof raw.factsKey !== "string") return "factsKey";
  if (raw.gateTrace !== undefined && !(Array.isArray(raw.gateTrace) && raw.gateTrace.every(l => typeof l === "string")))
    return "gateTrace";
  if (typeof raw.startedAt !== "string" || typeof raw.phaseStartedAt !== "string") return "timestamps";
  const ed = raw.editor;
  if (
    ed !== undefined &&
    !(
      isObject(ed) &&
      typeof ed.key === "string" &&
      isCount(ed.attempts) &&
      Array.isArray(ed.open) &&
      ed.open.every(
        o =>
          isObject(o) && typeof o.chapterId === "string" && typeof o.quote === "string" && typeof o.problem === "string"
      )
    )
  )
    return "editor";
  const proof = raw.proof;
  if (
    proof !== undefined &&
    !(
      isObject(proof) &&
      Object.values(proof).every(p => isObject(p) && typeof p.key === "string" && isCount(p.attempts))
    )
  )
    return "proof";
  const edit = raw.structureEdit;
  if (
    edit !== undefined &&
    !(
      isObject(edit) &&
      typeof edit.runId === "string" &&
      Array.isArray(edit.applied) &&
      Array.isArray(edit.rejected) &&
      isObject(edit.before)
    )
  )
    return "structureEdit";
  return undefined;
}

/**
 * `map.bookPipeline`: no key reads as absent; `v:2` well formed is usable; `v:1` unfinished is legacy (notice and abandon only), `v:1` done
 * reads as absent (no book to show; a new start overwrites it); anything else is unusable and must be saved back as it was.
 */
export function readBookRun(map: { bookPipeline?: unknown }): BookRead {
  const raw = map.bookPipeline;
  if (raw === undefined) return { kind: "absent" };
  if (!isObject(raw)) return { kind: "unusable" };
  if (raw.v === 1) return raw.phase === "done" ? { kind: "absent" } : { kind: "legacy" };
  return raw.v === 2 && !problem(raw) ? { kind: "usable", data: raw as unknown as BookRunData } : { kind: "unusable" };
}
/** A run that was "running" when the app closed is read as stopped (nothing is running any more). */
export const stoppedOnLoad = (data: BookRunData): BookRunData =>
  data.status === "running" ? { ...data, status: "stopped" } : data;

/**
 * What a book takes from the map's cards while it owns the map: card AI until done, structure edits except at the gate. A stopped
 * book still owns the map (until it continues to done or is given up); `stopped` lets the reason say so.
 */
export function bookCardLock(
  phase: BookRunData["phase"] | undefined,
  stopped = false
): { ai: boolean; structure: boolean; stopped?: true } {
  if (phase === undefined || phase === "done") return { ai: false, structure: false };
  return { ai: true, structure: phase !== "gate", ...(stopped ? { stopped: true as const } : {}) };
}
/** The chapters the run works on: `order` without the removed ones. */
export const effectiveOrder = (data: Pick<BookRunData, "order" | "chapters">): string[] =>
  data.order.filter(id => data.chapters[id]?.state !== "removed");
/** How the map's cards differ from what the run accepted: new cards, and chapters of the run that are gone. */
export function mapDifference(data: BookRunData, mapIds: readonly string[]): { added: string[]; missing: string[] } {
  const accepted = new Set(data.accepted ?? data.order);
  const onMap = new Set(mapIds);
  return { added: mapIds.filter(id => !accepted.has(id)), missing: effectiveOrder(data).filter(id => !onMap.has(id)) };
}
/** Takes one call from the budget, or null when none is left. */
export const reserveBudget = (b: BookRunData["budget"]): BookRunData["budget"] | null =>
  b.used >= b.limit ? null : { used: b.used + 1, limit: b.limit };
/** Gives back `n` reserved calls (never below zero). */
export const refundBudget = (b: BookRunData["budget"], n = 1): BookRunData["budget"] => ({
  used: Math.max(0, b.used - n),
  limit: b.limit
});

/** What a result carries from when it was sent. */
export interface Fence {
  runId: string;
  stopEpoch: number;
  /** With a chapter: the chapter and its `rev`. */
  chapterId?: string;
  rev?: number;
}
/** A result may be used only if the run, the stop epoch and (for a chapter) its rev are all still the ones it started under. */
export function fenceHolds(data: BookRunData | undefined, fence: Fence): boolean {
  if (!data || data.runId !== fence.runId || data.stopEpoch !== fence.stopEpoch || data.status !== "running")
    return false;
  if (fence.chapterId === undefined) return true;
  const chapter = data.chapters[fence.chapterId];
  return !!chapter && chapter.state !== "removed" && chapter.rev === fence.rev;
}
