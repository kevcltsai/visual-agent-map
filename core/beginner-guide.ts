// Beginner tips: what was shown, what was closed, and the one rule for the example entry line. No Obsidian import, so tests reach it.
/** What the beginner tips remember. `seen.example` is the example line (step 1b), `seen.ring` the first-card tip (step 1a); `ready` and `pendingQuestion` are for step 2. */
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
/** The one line over the opening screen's tiles: only on the opening screen, in a language that has an example, never after it was closed or a first message was sent. */
export function showExampleEntry(state: BeginnerGuideState, input: { hero: boolean; hasExample: boolean }): boolean {
  return input.hero && input.hasExample && !state.off && !state.seen.example;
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
