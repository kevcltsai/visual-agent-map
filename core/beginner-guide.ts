// Beginner tips: what was shown, what was closed, and the one rule for the example entry line. No Obsidian import, so tests reach it.
/** What the beginner tips remember. Only `seen.example` is used so far (step 1b); `ring`, `ready` and `pendingQuestion` are for steps 1a and 2. */
export interface BeginnerGuideState {
  /** The "Beginner tips" switch in settings: true = all tips off. */
  off: boolean;
  seen: { example: boolean; ring: boolean; ready: boolean };
  /** A question the user typed that could not be sent yet. Kept on this machine only; not used by step 1b. */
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
/** The one line under the opening screen's tiles: only on the opening screen, in a language that has an example, never after it was seen or closed. */
export function showExampleEntry(state: BeginnerGuideState, input: { hero: boolean; hasExample: boolean }): boolean {
  return input.hero && input.hasExample && !state.off && !state.seen.example;
}
