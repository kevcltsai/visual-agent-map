// Beginner tips: what was shown, what was closed, and the one rule for the example entry line. No Obsidian import, so tests reach it.
/** What the beginner tips remember. `seen.example` is the example line (step 1b), `seen.ring` the first-card tip (step 1a); `ready` says a first message went out, which ends step 2 (the kept question). */
export interface BeginnerGuideState {
  /** The "Beginner tips" switch in settings: true = all tips off. */
  off: boolean;
  seen: { example: boolean; ring: boolean; ready: boolean };
  /** The opening screen's question that could not be sent because no AI tool was found; "" = none. The user's own words, in the plugin's data.json. */
  pendingQuestion: string;
}
export const PENDING_QUESTION_MAX = 2000;
/** A saved value of any shape (missing, old, damaged) becomes a complete state; anything but `true` is "not seen". */
export function normalizeBeginnerGuide(saved: unknown): BeginnerGuideState {
  const raw = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  const seen = raw.seen && typeof raw.seen === "object" ? (raw.seen as Record<string, unknown>) : {};
  return {
    off: raw.off === true,
    seen: { example: seen.example === true, ring: seen.ring === true, ready: seen.ready === true },
    pendingQuestion: typeof raw.pendingQuestion === "string" ? raw.pendingQuestion.slice(0, PENDING_QUESTION_MAX) : ""
  };
}
/** The kept question that is in force: none while tips are off, and none after a first message went out. */
export function heldQuestion(state: BeginnerGuideState): string {
  return state.off || state.seen.ready ? "" : state.pendingQuestion.trim();
}
/** Keeps the latest question. One over the limit is not kept (half a question must not come back as if it were whole). */
export function holdQuestion(state: BeginnerGuideState, text: string): BeginnerGuideState {
  const question = text.trim();
  if (state.off || state.seen.ready || !question) return state;
  return withQuestion(state, question.length > PENDING_QUESTION_MAX ? "" : question);
}
export function dropQuestion(state: BeginnerGuideState): BeginnerGuideState {
  return withQuestion(state, "");
}
/** A message of the user's went out to an AI: they know how, so step 2 is over for good. */
export function questionWentOut(state: BeginnerGuideState): BeginnerGuideState {
  const next = dropQuestion(state);
  return next.seen.ready ? next : { ...next, seen: { ...next.seen, ready: true } };
}
/** The "Beginner tips" switch: off also forgets a kept question. */
export function switchTips(state: BeginnerGuideState, on: boolean): BeginnerGuideState {
  return { ...(on ? state : dropQuestion(state)), off: !on };
}
function withQuestion(state: BeginnerGuideState, pendingQuestion: string): BeginnerGuideState {
  return state.pendingQuestion === pendingQuestion ? state : { ...state, pendingQuestion };
}
/** The one line over the opening screen's tiles: only on the opening screen, in a language that has an example, never after it was closed or a first message was sent, and never beside a kept question's line. */
export function showExampleEntry(state: BeginnerGuideState, input: { hero: boolean; hasExample: boolean }): boolean {
  return input.hero && input.hasExample && !state.off && !state.seen.example && !heldQuestion(state);
}
/** The first-card tip: once, for a reply that made every card of the map (the map was empty before it), while tips are on. */
export function showFirstCardGuide(
  state: BeginnerGuideState,
  input: { created: readonly string[]; mapNodeIds: readonly string[] }
): boolean {
  const made = new Set(input.created);
  return !state.off && !state.seen.ring && input.mapNodeIds.length > 0 && input.mapNodeIds.every(id => made.has(id));
}
/** The tips on screen now, each by the function that takes it away: turning the switch off closes them at once. */
export const tipsOnScreen = new Set<() => void>();
export function closeTipsOnScreen(): void {
  for (const close of [...tipsOnScreen]) close();
}
