// What the opening screen remembers for a first-time user, and the one rule for its example line. No Obsidian import, so tests reach it.
export interface BeginnerGuideState {
  /** The user pressed ✕ on the example line: it never shows again. */
  exampleClosed: boolean;
  /** The opening screen's question that could not be sent because no AI tool was found; "" = none. The user's own words, in the plugin's data.json. */
  pendingQuestion: string;
}
export const PENDING_QUESTION_MAX = 2000;
/** A saved value of any shape (missing, old, damaged) becomes a complete state. */
export function normalizeBeginnerGuide(saved: unknown): BeginnerGuideState {
  const raw = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  return {
    exampleClosed: raw.exampleClosed === true,
    pendingQuestion: typeof raw.pendingQuestion === "string" ? raw.pendingQuestion.slice(0, PENDING_QUESTION_MAX) : ""
  };
}
/** Keeps the latest question. One over the limit is not kept (half a question must not come back as if it were whole). */
export function holdQuestion(state: BeginnerGuideState, text: string): BeginnerGuideState {
  const question = text.trim();
  return question ? withQuestion(state, question.length > PENDING_QUESTION_MAX ? "" : question) : state;
}
export function dropQuestion(state: BeginnerGuideState): BeginnerGuideState {
  return withQuestion(state, "");
}
function withQuestion(state: BeginnerGuideState, pendingQuestion: string): BeginnerGuideState {
  return state.pendingQuestion === pendingQuestion ? state : { ...state, pendingQuestion };
}
/** The example line is for someone who has no AI yet. Only facts of now count, so a send that was held back does not take it away. */
export function showExampleEntry(
  state: BeginnerGuideState,
  now: { hero: boolean; hasExample: boolean; usageAgreed: boolean; aiMissing: boolean }
): boolean {
  return now.hero && now.hasExample && now.aiMissing && !now.usageAgreed && !state.exampleClosed;
}
