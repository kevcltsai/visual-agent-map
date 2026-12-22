import type { TranslationKey } from "../../i18n";

/** Raise it when a question or an option changes its meaning: every reply names the version it answers. */
export const SURVEY_VERSION = 1;
export const TEXT_LIMIT = 2000;

type Option = readonly [code: string, text: TranslationKey];
/** What VAM does besides building a map, in the words of its own screens. */
const FEATURES: readonly Option[] = [
  ["book", "ui.feedback_work_book"],
  ["image", "ui.feedback_work_image"],
  ["chat", "ui.feedback_work_chat"],
  ["research", "ui.feedback_work_research"]
];
export const featureText = (code: string | undefined): TranslationKey | undefined =>
  FEATURES.find(([feature]) => feature === code)?.[1];

export type SurveyQuestionId =
  | "most"
  | "trouble"
  | "kind"
  | "trust"
  | "amount"
  | "find"
  | "least"
  | "why"
  | "after"
  | "learn"
  | "change"
  | "missing";
/** The code of the pressed answer, or what was typed. */
export type SurveyAnswers = Partial<Record<SurveyQuestionId, string>>;

export interface SurveyQuestion {
  id: SurveyQuestionId;
  text: TranslationKey;
  /** Left out: this one is answered in the user's own words. */
  options?: (answers: SurveyAnswers) => readonly Option[];
  /** Left out: everyone is asked. */
  when?: (answers: SurveyAnswers) => boolean;
}

const fixed =
  (...options: Option[]) =>
  (): readonly Option[] =>
    options;

/**
 * One question per page, one press per question, the most useful ones first, as people may stop at any page. Each answer
 * decides something VAM would do differently; nobody is asked about something they have not used.
 */
export const SURVEY_QUESTIONS: readonly SurveyQuestion[] = [
  { id: "most", text: "ui.feedback_q_most", options: fixed(...FEATURES, ["only", "ui.feedback_most_only"]) },
  {
    id: "trouble",
    text: "ui.feedback_q_trouble",
    options: fixed(
      ["connect", "ui.feedback_trouble_connect"],
      ["map", "ui.feedback_trouble_map"],
      ["research", "ui.feedback_work_research"],
      ["chat", "ui.feedback_work_chat"],
      ["find", "ui.feedback_trouble_find"],
      ["make", "ui.feedback_trouble_make"],
      ["other", "ui.feedback_other"],
      ["smooth", "ui.feedback_trouble_smooth"]
    )
  },
  {
    id: "kind",
    text: "ui.feedback_q_kind",
    when: ({ trouble }) => !!trouble && trouble !== "smooth",
    options: fixed(
      ["error", "ui.feedback_kind_error"],
      ["slow", "ui.feedback_kind_slow"],
      ["result", "ui.feedback_kind_result"],
      ["how", "ui.feedback_kind_how"],
      ["other", "ui.feedback_other"]
    )
  },
  {
    id: "trust",
    text: "ui.feedback_q_trust",
    options: fixed(
      ["yes", "ui.feedback_trust_yes"],
      ["some", "ui.feedback_trust_some"],
      ["most", "ui.feedback_trust_most"],
      ["no", "ui.feedback_trust_no"],
      ["unused", "ui.feedback_trust_unused"]
    )
  },
  {
    id: "amount",
    text: "ui.feedback_q_amount",
    when: ({ trust }) => trust !== "unused",
    options: fixed(
      ["1", "ui.feedback_amount_1"],
      ["2", "ui.feedback_amount_2"],
      ["3", "ui.feedback_amount_3"],
      ["4", "ui.feedback_amount_4"],
      ["5", "ui.feedback_amount_5"]
    )
  },
  {
    id: "find",
    text: "ui.feedback_q_find",
    options: fixed(
      ["fast", "ui.feedback_find_fast"],
      ["some", "ui.feedback_find_some"],
      ["often", "ui.feedback_find_often"],
      ["small", "ui.feedback_find_small"]
    )
  },
  {
    id: "least",
    text: "ui.feedback_q_least",
    options: ({ most }) => [...FEATURES.filter(([code]) => code !== most), ["none", "ui.feedback_least_none"]]
  },
  {
    id: "why",
    text: "ui.feedback_q_why_0",
    when: ({ least }) => !!featureText(least),
    options: fixed(
      ["unknown", "ui.feedback_why_unknown"],
      ["when", "ui.feedback_why_when"],
      ["result", "ui.feedback_why_result"],
      ["slow", "ui.feedback_why_slow"],
      ["need", "ui.feedback_why_need"]
    )
  },
  {
    id: "after",
    text: "ui.feedback_q_after",
    options: fixed(
      ["self", "ui.feedback_after_self"],
      ["write", "ui.feedback_after_write"],
      ["share", "ui.feedback_after_share"],
      ["decide", "ui.feedback_after_decide"],
      ["rarely", "ui.feedback_after_rarely"]
    )
  },
  {
    id: "learn",
    text: "ui.feedback_q_learn",
    options: fixed(
      ["connect", "ui.feedback_trouble_connect"],
      ["ask", "ui.feedback_learn_ask"],
      ["buttons", "ui.feedback_learn_buttons"],
      ["deeper", "ui.feedback_learn_deeper"],
      ["still", "ui.feedback_learn_still"],
      ["fast", "ui.feedback_learn_fast"]
    )
  },
  { id: "change", text: "ui.feedback_q_change" },
  { id: "missing", text: "ui.feedback_q_missing" }
];

/** The questions this user is asked, given the answers so far. */
export const surveyQuestions = (answers: SurveyAnswers): SurveyQuestion[] =>
  SURVEY_QUESTIONS.filter(({ when }) => !when || when(answers));

/** `answers` with one more: an answer it makes pointless (the reason for something no longer chosen) is dropped. */
export function withAnswer(answers: SurveyAnswers, id: SurveyQuestionId, value: string): SurveyAnswers {
  const next: SurveyAnswers = { ...answers, [id]: value };
  if (id === "trouble" && value !== answers.trouble) delete next.kind;
  if (next.least === next.most) delete next.least;
  if (next.least !== answers.least) delete next.why;
  for (const question of SURVEY_QUESTIONS) if (question.when && !question.when(next)) delete next[question.id];
  return next;
}

/** Saved answers with everything unknown dropped; nothing left = undefined. */
export function normalizeAnswers(value: unknown): SurveyAnswers | undefined {
  if (!value || typeof value !== "object") return undefined;
  const saved = value as Record<string, unknown>;
  const kept: SurveyAnswers = {};
  for (const { id, options, when } of SURVEY_QUESTIONS) {
    const answer = saved[id];
    if (typeof answer !== "string" || !answer || (when && !when(kept))) continue;
    if (!options) kept[id] = answer.slice(0, TEXT_LIMIT);
    else if (options(kept).some(([code]) => code === answer)) kept[id] = answer;
  }
  return Object.keys(kept).length ? kept : undefined;
}
