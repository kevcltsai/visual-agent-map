import type { TranslationKey } from "../../i18n";

/** Raise it when a question or an option changes its meaning: every answer names the version it was given to. */
export const SURVEY_VERSION = 1;
export const MORE_TEXT_LIMIT = 80;

export type FeedbackQuestionId =
  "purpose" | "next" | "where" | "without" | "compared" | "why_less" | "features" | "wish" | "problems";

export interface FeedbackQuestion {
  id: FeedbackQuestionId;
  text: TranslationKey;
  /** The question's short name in the text that is sent. */
  label: TranslationKey;
  multi: boolean;
  /** The most options that can be chosen (multi only). */
  max?: number;
  /** The option that rules out all others ("none"). */
  alone?: string;
  /** `[code, wording]`: the code is what the author sorts by, the same in every language. */
  options: readonly (readonly [string, TranslationKey])[];
}

export const FEEDBACK_QUESTIONS: Readonly<Record<FeedbackQuestionId, FeedbackQuestion>> = {
  purpose: {
    id: "purpose",
    text: "ui.feedback_q_purpose",
    label: "ui.feedback_q_purpose_label",
    multi: false,
    options: [
      ["overview", "ui.feedback_a_purpose_overview"],
      ["detour", "ui.feedback_a_purpose_detour"],
      ["work", "ui.feedback_a_purpose_work"],
      ["writing", "ui.feedback_a_purpose_writing"],
      ["planning", "ui.feedback_a_purpose_planning"],
      ["trying", "ui.feedback_a_purpose_trying"],
      ["other", "ui.feedback_a_purpose_other"]
    ]
  },
  next: {
    id: "next",
    text: "ui.feedback_q_next",
    label: "ui.feedback_q_next_label",
    multi: false,
    options: [
      ["deeper", "ui.feedback_a_next_deeper"],
      ["related", "ui.feedback_a_next_related"],
      ["different", "ui.feedback_a_next_different"],
      ["none", "ui.feedback_a_next_none"]
    ]
  },
  where: {
    id: "where",
    text: "ui.feedback_q_where",
    label: "ui.feedback_q_where_label",
    multi: true,
    options: [
      ["same_map", "ui.feedback_a_where_same_map"],
      ["new_map", "ui.feedback_a_where_new_map"],
      ["ai_chat", "ui.feedback_a_where_ai_chat"],
      ["notebooklm", "ui.feedback_a_where_notebooklm"],
      ["own_notes", "ui.feedback_a_where_own_notes"],
      ["search", "ui.feedback_a_where_search"],
      ["undecided", "ui.feedback_a_where_undecided"]
    ]
  },
  without: {
    id: "without",
    text: "ui.feedback_q_without",
    label: "ui.feedback_q_without_label",
    multi: false,
    options: [
      ["very_disappointed", "ui.feedback_a_without_very_disappointed"],
      ["a_little_disappointed", "ui.feedback_a_without_a_little_disappointed"],
      ["not_disappointed", "ui.feedback_a_without_not_disappointed"],
      ["rarely_use", "ui.feedback_a_without_rarely_use"]
    ]
  },
  compared: {
    id: "compared",
    text: "ui.feedback_q_compared",
    label: "ui.feedback_q_compared_label",
    multi: true,
    options: [
      ["structure", "ui.feedback_a_compared_structure"],
      ["follow_up", "ui.feedback_a_compared_follow_up"],
      ["in_notes", "ui.feedback_a_compared_in_notes"],
      ["sources", "ui.feedback_a_compared_sources"],
      ["same", "ui.feedback_a_compared_same"],
      ["hassle", "ui.feedback_a_compared_hassle"],
      ["other", "ui.feedback_a_compared_other"]
    ]
  },
  why_less: {
    id: "why_less",
    text: "ui.feedback_q_why_less",
    label: "ui.feedback_q_why_less_label",
    multi: true,
    max: 2,
    options: [
      ["start", "ui.feedback_a_why_less_start"],
      ["setup", "ui.feedback_a_why_less_setup"],
      ["quality", "ui.feedback_a_why_less_quality"],
      ["slow", "ui.feedback_a_why_less_slow"],
      ["no_need", "ui.feedback_a_why_less_no_need"],
      ["other_tool", "ui.feedback_a_why_less_other_tool"],
      ["notes_changed", "ui.feedback_a_why_less_notes_changed"]
    ]
  },
  features: {
    id: "features",
    text: "ui.feedback_q_features",
    label: "ui.feedback_q_features_label",
    multi: true,
    options: [
      ["split", "ui.feedback_a_features_split"],
      ["research", "ui.feedback_a_features_research"],
      ["chat", "ui.feedback_a_features_chat"],
      ["book", "ui.feedback_a_features_book"],
      ["image", "ui.feedback_a_features_image"],
      ["issue_tree", "ui.feedback_a_features_issue_tree"],
      ["by_hand", "ui.feedback_a_features_by_hand"],
      ["share", "ui.feedback_a_features_share"]
    ]
  },
  wish: {
    id: "wish",
    text: "ui.feedback_q_wish",
    label: "ui.feedback_q_wish_label",
    multi: false,
    options: [
      ["export", "ui.feedback_a_wish_export"],
      ["book_layouts", "ui.feedback_a_wish_book_layouts"],
      ["mobile", "ui.feedback_a_wish_mobile"],
      ["ai_tools", "ui.feedback_a_wish_ai_tools"],
      ["organize", "ui.feedback_a_wish_organize"],
      ["together", "ui.feedback_a_wish_together"],
      ["other", "ui.feedback_a_wish_other"]
    ]
  },
  problems: {
    id: "problems",
    text: "ui.feedback_q_problems",
    label: "ui.feedback_q_problems_label",
    multi: true,
    alone: "none",
    options: [
      ["connect", "ui.feedback_a_problems_connect"],
      ["waiting", "ui.feedback_a_problems_waiting"],
      ["accuracy", "ui.feedback_a_problems_accuracy"],
      ["unclear", "ui.feedback_a_problems_unclear"],
      ["layout", "ui.feedback_a_problems_layout"],
      ["notes_lost", "ui.feedback_a_problems_notes_lost"],
      ["allowance", "ui.feedback_a_problems_allowance"],
      ["none", "ui.feedback_a_problems_none"]
    ]
  }
};

/** The chosen codes by question; a question left out was skipped. */
export type FeedbackChoices = Partial<Record<FeedbackQuestionId, readonly string[]>>;

/** What follows "if VAM stopped working": someone who would not miss it is asked why, everyone else what is different. */
function followUpOf(choices: FeedbackChoices): FeedbackQuestionId | null {
  const without = choices.without?.[0];
  if (!without) return null;
  return without === "not_disappointed" || without === "rarely_use" ? "why_less" : "compared";
}

/** The three pages of the survey, given what was chosen so far. */
export function surveyPages(choices: FeedbackChoices): FeedbackQuestionId[][] {
  const followUp = followUpOf(choices);
  return [
    ["purpose", "next", "where"],
    ["without", ...(followUp ? [followUp] : []), "features"],
    ["wish", "problems"]
  ];
}

/** The choices after `code` was pressed: single choices replace each other, a full multiple choice takes no more. */
export function toggleChoice(choices: FeedbackChoices, id: FeedbackQuestionId, code: string): FeedbackChoices {
  const question = FEEDBACK_QUESTIONS[id];
  const chosen = choices[id] ?? [];
  let next: string[];
  if (chosen.includes(code)) next = chosen.filter(item => item !== code);
  else if (!question.multi || code === question.alone) next = [code];
  else {
    const others = chosen.filter(item => item !== question.alone);
    if (question.max !== undefined && others.length >= question.max) return choices;
    next = [...others, code];
  }
  return { ...choices, [id]: next };
}
