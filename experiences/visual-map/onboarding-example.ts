// The finished example the opening screen offers (no Obsidian import: tests and, later, onboarding/coverage.json can read it).
// TEST DATA: hand-made from the owner's coffee-sourness topic as a minimal stand-in, not a recording of a real AI run. It is
// shown as "test example" on screen. The real example (a recorded run) replaces the JSON; the shape stays.
// Test data cannot ship: scripts/check-artifacts.mjs refuses a release build that holds an example with `testData` true.
import coffeeSourness from "./onboarding-example.zh-TW.json";
/** One card of the example tree: `note` is the text shown when the card is opened. */
export interface ExampleCard {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  note: string;
  /** Markdown of the finished note (the Detail part) of a researched card; without it the card shows `note` only. */
  fullNote?: string;
  /** The card's trust level (core/card-trust.ts) when the example was recorded, for the frame the real map gives it. */
  trust?: 1 | 2 | 3;
}
export interface OnboardingExample {
  id: string;
  /** Interface language the example is written in; no other language shows the entry line. */
  language: "zh-TW";
  /** True while the content is hand-made test data and not a recorded run: labelled on screen, refused in a release build. */
  testData: boolean;
  /** The sentence that makes the example, as the user would type it; `slot` is the part to replace with their own topic. */
  firstSentence: string;
  slot: string;
  /** The map that this one sentence makes, nothing added by a later message. */
  cards: ExampleCard[];
}

/** Test data lives next to this file as JSON (the recorded example replaces it with the same shape). */
export const ONBOARDING_EXAMPLES: readonly OnboardingExample[] = [coffeeSourness as OnboardingExample];
/** The example for an interface language, or undefined: the opening screen then shows no entry line. */
export function exampleForLanguage(language: string): OnboardingExample | undefined {
  return ONBOARDING_EXAMPLES.find(example => example.language === language);
}
