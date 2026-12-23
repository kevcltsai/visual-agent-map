// The finished example the opening screen offers (no Obsidian import: tests and, later, onboarding/coverage.json can read it).
// A recorded AI run (scripts/onboarding-recording.mjs), its texts as the AI wrote them, but for one title: 怎麼切才不會流淚
// promised more than its card says and is now 怎麼切比較不會流淚. Any other change: record again.
// Made-up data cannot ship: scripts/check-artifacts.mjs refuses a release build that holds an example with `testData` true.
import onionTears from "./onboarding-example.zh-TW.json";
/** One card of the example tree: what the card on the map shows, and the finished note of a researched card. */
export interface ExampleCard {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  /** Markdown of the finished note (the Detail part), as the research left it; without it the card has nothing to open. */
  fullNote?: string;
}
export interface OnboardingExample {
  id: string;
  /** Interface language the example is written in; no other language shows the entry line. */
  language: "zh-TW";
  /** True while the content is hand-made and not a recorded run: refused in a release build. */
  testData: boolean;
  /** One line on screen: who made it, and what was done beyond the first sentence. */
  about: string;
  /** The sentence that made the map, as the user would type it; `slot` is the part to replace with their own topic. */
  firstSentence: string;
  slot: string;
  cards: ExampleCard[];
}

export const ONBOARDING_EXAMPLES: readonly OnboardingExample[] = [onionTears as OnboardingExample];
/** The example for an interface language, or undefined: the opening screen then shows no entry line. */
export function exampleForLanguage(language: string): OnboardingExample | undefined {
  return ONBOARDING_EXAMPLES.find(example => example.language === language);
}
