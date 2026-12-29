/**
 * This folder: what a card's own research has to make understood: its title and every thing its summary says (`Settings.followSummary`). One text
 * for every way a research starts, for the look-up and for the writing, so no entry can leave the summary out.
 */
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { renderTemplate } from "../../step-runner";
import { inLanguage, type FragmentPair } from "../_shared/fragments";
import questionZh from "./question.zh.md";
import questionEn from "./question.en.md";
import questionPlanZh from "./question-plan.zh.md";
import questionPlanEn from "./question-plan.en.md";
import goalShallowZh from "./goal-shallow.zh.md";
import goalShallowEn from "./goal-shallow.en.md";
import goalDeepZh from "./goal-deep.zh.md";
import goalDeepEn from "./goal-deep.en.md";
import shallowZh from "./shallow.zh.md";
import shallowEn from "./shallow.en.md";
import deepZh from "./deep.zh.md";
import deepEn from "./deep.en.md";
import explainZh from "./explain.zh.md";
import explainEn from "./explain.en.md";
import outlinePointsZh from "./outline-points.zh.md";
import outlinePointsEn from "./outline-points.en.md";
import foundOnlyZh from "./found-only.zh.md";
import foundOnlyEn from "./found-only.en.md";
import labelConceptsZh from "./label-concepts.zh.md";
import labelConceptsEn from "./label-concepts.en.md";
import swapsZh from "./swaps.zh.md";
import swapsEn from "./swaps.en.md";

const pair = (zh: string, en: string): FragmentPair => ({ zh: zh.trimEnd(), en: en.trimEnd() });
const QUESTION = pair(questionZh, questionEn);
const QUESTION_PLAN = pair(questionPlanZh, questionPlanEn);
const GOAL = { shallow: pair(goalShallowZh, goalShallowEn), deep: pair(goalDeepZh, goalDeepEn) };
const DEPTH = { shallow: pair(shallowZh, shallowEn), deep: pair(deepZh, deepEn) };
const EXPLAIN = pair(explainZh, explainEn);
export const OUTLINE_POINTS = pair(outlinePointsZh, outlinePointsEn);
/** For a look-up that sees search results only: what the model remembers may not go under an address. */
export const FOUND_ONLY = pair(foundOnlyZh, foundOnlyEn);
export const LABEL_CONCEPTS = pair(labelConceptsZh, labelConceptsEn);

export type CardQuestionDepth = "shallow" | "deep";

/** The task of the run. The title, the summary and the cards above stand in blocks of their own: this text points at them. */
export function cardQuestion(
  language: ContentLanguage,
  about: { title: string; depth: CardQuestionDepth; planned: boolean }
): string {
  return [
    renderTemplate(inLanguage(QUESTION, language), {
      title: about.title,
      goal: inLanguage(GOAL[about.depth], language)
    }),
    about.planned ? inLanguage(QUESTION_PLAN, language) : ""
  ]
    .filter(Boolean)
    .join("\n");
}

/** How deep to go and how to write it: explain first, then report. */
export const explainGuidance = (language: ContentLanguage, depth: CardQuestionDepth): string =>
  `${inLanguage(DEPTH[depth], language)}\n${inLanguage(EXPLAIN, language)}\n`;

/** Each `- old` / `+ new` of the file: the sentences that forbid an explanation no page states, and what stands there instead. */
const parseSwaps = (file: string): readonly (readonly [string, string])[] =>
  file
    .trim()
    .split(/\n{2,}/)
    .map(entry => {
      const [was, now] = entry.split("\n+ ");
      return [was.slice(2), now] as const;
    });
export const EXPLAIN_SWAPS = { zh: parseSwaps(swapsZh), en: parseSwaps(swapsEn) };

/** One of the program's own rule texts, with the sentences that would contradict {@link explainGuidance} replaced. Never for a text of the user's. */
export const allowExplaining = (rule: string, language: ContentLanguage): string =>
  EXPLAIN_SWAPS[instructionLanguageOf(language)].reduce((text, [was, now]) => text.replace(was, () => now), rule);
