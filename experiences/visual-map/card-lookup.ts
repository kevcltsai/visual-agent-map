import { answersDepthQuestion, explainsCard, isLightResearch } from "../../ai/task-policy";
import type { TaskContext } from "../../ai/types";
import {
  inLanguage,
  LABEL_ANCESTORS,
  LABEL_ANCHOR_CONTEXT,
  LABEL_NEAR_CARDS,
  LABEL_SUMMARY,
  LABEL_USER_TEXT,
  type FragmentPair
} from "../../core/steps/_shared/fragments";
import { namedPages } from "../../core/steps/research-pages/named";
import type { ResearchLookupRequest } from "../../core/steps/research-lookup/step";
import { briefWithoutSearch } from "../../core/research-plan";
import { LABEL_DETAIL, LABEL_FINDINGS } from "../../core/steps/task/fragments";
import { nearCardsWanted } from "../../core/steps/task/prompt-policy";
import type { UiLanguage } from "../../i18n";
import type { StagedResearch } from "./topic-run-ports";
import viewsEn from "../../core/steps/research-lookup/views.en.md";
import viewsZh from "../../core/steps/research-lookup/views.zh.md";

/** What a 深度研究 that answers its own question looks up besides the points of its card. */
const VIEWS: FragmentPair = { zh: viewsZh, en: viewsEn };

const part = (context: TaskContext, language: UiLanguage, label: FragmentPair, text: string | undefined): string =>
  text?.trim() ? `${inLanguage(label, context.outputLanguage ?? language)}:\n${text}` : "";
const joined = (parts: Array<string | undefined>): string => parts.filter(Boolean).join("\n\n");

/**
 * A card no flow settles: one look-up, then the writing call from what it found. The look-up reads the note as it is, so "check
 * this note" works; it never gets the user's documents. Material that does not fit one writing request: one call on the look-up
 * model does both.
 */
export function lookThenWrite(context: TaskContext, language: UiLanguage): StagedResearch {
  const scope = joined([
    // The way to this card is part of the question: the summaries of the cards above say more than their titles. Not beside a plan:
    // it says what is this card's and what is another's, and the writing gets titles only there too.
    explainsCard(context) && context.ancestors && !context.planBrief
      ? part(context, language, LABEL_ANCESTORS, context.ancestors)
      : context.ancestorPath,
    context.planBrief,
    part(context, language, LABEL_SUMMARY, context.summary),
    part(context, language, LABEL_DETAIL, context.detail)
  ]);
  return {
    look: async (lookUp, signal) => ({
      lookup: await lookUp({ scope, known: "" }, signal),
      ...(context.planBrief ? { planBrief: briefWithoutSearch(context.planBrief) } : {})
    }),
    maySave: async () => true,
    present: () => Promise.resolve({}),
    saved: () => []
  };
}

/** What a card's look-up is asked: its task and what `about` adds, with the user's own words and the findings so far. */
export function lookupRequest(
  context: TaskContext,
  about: { scope: string; known: string },
  language: UiLanguage
): ResearchLookupRequest {
  const named = context.researchDepth === "fast" ? [] : namedPages(context);
  return {
    title: context.title,
    scope: joined([
      context.task,
      about.scope,
      answersDepthQuestion(context) && !isLightResearch(context)
        ? inLanguage(VIEWS, context.outputLanguage ?? language).trimEnd()
        : "",
      part(context, language, LABEL_USER_TEXT, context.userTexts),
      part(context, language, LABEL_ANCHOR_CONTEXT, context.anchorContext),
      part(context, language, LABEL_FINDINGS, context.workingFindings),
      nearCardsWanted(context) ? part(context, language, LABEL_NEAR_CARDS, context.nearCards) : ""
    ]),
    known: about.known,
    ...(named.length ? { named } : {}),
    ...(nearCardsWanted(context) ? { nearCards: true } : {}),
    language,
    ...(context.outputLanguage ? { contentLanguage: context.outputLanguage } : {}),
    ...(context.usageMapPath ? { usageMapPath: context.usageMapPath } : {}),
    researchDepth: context.researchDepth,
    ...(context.researchDepth === "fast" ? { searchOnly: true } : {}),
    ...(context.aiSections === "decide" ? { outline: true } : {}),
    ...(explainsCard(context) ? { explains: true as const } : {}),
    pictures: context.visualMode === "on",
    videos: context.videoMode === "on"
  };
}
