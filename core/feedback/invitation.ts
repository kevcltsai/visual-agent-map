import { normalizeAnswers, type SurveyAnswers } from "./questions";

/**
 * Who is invited to the survey, and when. The rules read numbers and dates only (how many cards a map has, when it was last
 * edited); nothing here is ever sent. The thresholds are assumptions to be checked against the first answers.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
/** A map with fewer cards was only tried out. */
const MIN_CARDS = 5;
const MIN_MAPS = 3;
/** "Has used VAM for a while": at least this many separate days, spread over at least this many days. */
const MIN_USE_DAYS = 3;
const MIN_USE_SPAN = 14;
const MAX_INVITATIONS = 2;
const ASK_AGAIN_DAYS = 14;

/** What this device remembers about the survey (in data.json, never sent). Dates are local `YYYY-MM-DD`. */
export interface FeedbackState {
  firstSeen?: string;
  lastSeen?: string;
  /** Separate days a map was opened, counted up to what the rule needs. */
  days?: number;
  /** Invitations shown so far. */
  asked?: number;
  lastAsked?: string;
  /** "No thanks" was pressed or the survey was handed over: never invite again. */
  closed?: true;
  /** Answers of a survey that was closed half-way; the next invitation goes on from them. */
  answers?: SurveyAnswers;
  /** Send was pressed for these answers but failed: this vault offers them again, however often the others asked, unless one of them ended it. */
  unsent?: true;
}

export interface FeedbackMap {
  title: string;
  mapPath: string;
  topicCount: number;
  modified: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

/** The local calendar day of `time`. */
export function dayOf(time: number): string {
  const date = new Date(time);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** The saved state with every field checked; nothing left = no key. */
export function normalizeFeedbackState(value: unknown): FeedbackState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const saved = value as Record<string, unknown>;
  const answers = normalizeAnswers(saved.answers);
  const kept: FeedbackState = {
    ...(isDay(saved.firstSeen) ? { firstSeen: saved.firstSeen } : {}),
    ...(isDay(saved.lastSeen) ? { lastSeen: saved.lastSeen } : {}),
    ...(isCount(saved.days) ? { days: saved.days } : {}),
    ...(isCount(saved.asked) ? { asked: saved.asked } : {}),
    ...(isDay(saved.lastAsked) ? { lastAsked: saved.lastAsked } : {}),
    ...(saved.closed === true ? { closed: true as const } : {}),
    ...(answers ? { answers } : {}),
    ...(answers && saved.unsent === true ? { unsent: true as const } : {})
  };
  return Object.keys(kept).length ? kept : undefined;
}

/**
 * `state` of this vault with what all vaults on this computer share, so that nobody is asked once per vault. Only the
 * invitations are shared: never answers, and nothing about a vault.
 */
export function withShared(state: FeedbackState, shared: FeedbackState): FeedbackState {
  if (shared.closed) return { ...state, closed: true };
  if (state.unsent || !shared.asked) return state;
  const lastAsked = [state.lastAsked ?? "", shared.lastAsked ?? ""].sort()[1];
  return { ...state, asked: Math.max(state.asked ?? 0, shared.asked), ...(lastAsked ? { lastAsked } : {}) };
}
/** What the vaults share after `state`; an invitation is never taken back. Null: nothing new. */
export function newShared(state: FeedbackState, shared: FeedbackState): FeedbackState | null {
  const { asked, lastAsked, closed } = withShared(
    { asked: state.asked, lastAsked: state.lastAsked, closed: state.closed },
    shared
  );
  if (closed === shared.closed && asked === shared.asked && lastAsked === shared.lastAsked) return null;
  return { asked, lastAsked, closed };
}

/** Whether an invitation may still come one day; when not, nothing needs to be counted or read any more. */
export function mayStillInvite(state: FeedbackState): boolean {
  return !state.closed && (state.asked ?? 0) < MAX_INVITATIONS;
}

/** The state after a map was opened at `now`; the same object when this day was already counted. */
export function countUseDay(state: FeedbackState, now: number): FeedbackState {
  const today = dayOf(now);
  if (state.lastSeen === today && state.firstSeen) return state;
  return {
    ...state,
    firstSeen: state.firstSeen ?? today,
    lastSeen: today,
    days: Math.min(MIN_USE_DAYS, (state.days ?? 0) + 1)
  };
}

/** The maps the user really worked on, the latest edited first. */
export function workedOnMaps<T extends FeedbackMap>(maps: readonly T[]): T[] {
  return maps.filter(map => map.topicCount >= MIN_CARDS).sort((a, b) => b.modified - a.modified);
}

function usedForAWhile(state: FeedbackState, maps: readonly FeedbackMap[]): boolean {
  // What the maps show, so someone who has used VAM for months need not start counting at the update.
  const edited = maps.map(map => map.modified).filter(time => time > 0);
  const span = (Math.max(...edited) - Math.min(...edited)) / DAY_MS;
  if (new Set(edited.map(dayOf)).size >= MIN_USE_DAYS && span >= MIN_USE_SPAN) return true;
  // What this device counted: a sync can set every file to one date.
  return (
    (state.days ?? 0) >= MIN_USE_DAYS &&
    !!state.firstSeen &&
    !!state.lastSeen &&
    daysBetween(state.firstSeen, state.lastSeen) >= MIN_USE_SPAN
  );
}

/** Whether the invitation is due now. The caller also checks that no AI task runs and that the user is not in the middle of something. */
export function invitationDue(state: FeedbackState, maps: readonly FeedbackMap[], now: number): boolean {
  if (!mayStillInvite(state)) return false;
  if (state.lastAsked && daysBetween(state.lastAsked, dayOf(now)) < ASK_AGAIN_DAYS) return false;
  const own = workedOnMaps(maps);
  return own.length >= MIN_MAPS && usedForAWhile(state, own);
}

/** The state once an invitation is on screen; written before it opens, so a crash cannot bring it back. */
export function invitationShown(state: FeedbackState, now: number): FeedbackState {
  return { ...state, asked: (state.asked ?? 0) + 1, lastAsked: dayOf(now), unsent: undefined };
}
