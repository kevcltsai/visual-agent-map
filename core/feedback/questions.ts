import type { TranslationKey } from "../../i18n";

/** Raise it when a question or an option changes its meaning: every reply names the version it answers. */
export const SURVEY_VERSION = 2;
export const TEXT_LIMIT = 2000;
/** Nobody is asked more than this; shown before the first answer decides which questions follow. */
export const MOST_QUESTIONS = 10;

type Option = readonly [code: string, text: TranslationKey];

export type SurveyQuestionId =
  | "use"
  | "last"
  | "want"
  | "end"
  | "map"
  | "next"
  | "book"
  | "fix"
  | "hard"
  | "first"
  | "deep"
  | "obey"
  | "trust"
  | "out"
  | "trouble"
  | "change"
  | "why"
  | "wish";

/** The codes of the pressed answers, and what was typed in the free line of the same page; at least one of the two. */
export interface SurveyAnswer {
  picked: readonly string[];
  text?: string;
}
export type SurveyAnswers = Partial<Record<SurveyQuestionId, SurveyAnswer>>;

export interface SurveyQuestion {
  id: SurveyQuestionId;
  text: TranslationKey;
  /** Left out: this one is answered in the user's own words only. */
  options?: readonly Option[];
  /** Several answers may be pressed. */
  many?: true;
  /** Left out: everyone is asked. */
  when?: (answers: SurveyAnswers) => boolean;
  /** What the empty free line suggests; left out = the usual words. */
  hint?: TranslationKey;
}

/** What VAM does, from starting a map to taking it out of VAM. */
const FEATURES: readonly Option[] = [
  ["map", "ui.feedback_use_map"],
  ["research", "ui.feedback_use_research"],
  ["chat", "ui.feedback_use_chat"],
  ["image", "ui.feedback_use_image"],
  ["book", "ui.feedback_use_book"],
  ["share", "ui.feedback_use_share"]
];
/** Research and AI chat happen in one sitting with the map, so the latest use cannot be told apart between them. */
const kindOfUse = (feature: string): string => (feature === "research" || feature === "chat" ? "map" : feature);

const picked = (answers: SurveyAnswers, id: SurveyQuestionId): readonly string[] => answers[id]?.picked ?? [];
const has = (answers: SurveyAnswers, id: SurveyQuestionId, code: string): boolean => picked(answers, id).includes(code);
const kindsUsed = (answers: SurveyAnswers): string[] => [...new Set(picked(answers, "use").map(kindOfUse))];
const latest = (answers: SurveyAnswers): string | undefined => {
  const kinds = kindsUsed(answers);
  return kinds.length === 1 ? kinds[0] : picked(answers, "last")[0];
};
const remembers = (answers: SurveyAnswers): boolean => !has(answers, "end", "forgot");
const latestWas = (answers: SurveyAnswers, kind: string): boolean => remembers(answers) && latest(answers) === kind;
/** The reasons follow the part that was called the hardest, so every reason belongs to a problem the user really had. */
const hardest =
  (code: string) =>
  (answers: SurveyAnswers): boolean =>
    has(answers, "hard", code);

/**
 * All about the latest time VAM was used: what the user wanted, whether they got it, and where it went wrong. One question per
 * page, options in an order a reader can follow (first to last, or best to worst), and room for own words on every page.
 */
export const SURVEY_QUESTIONS: readonly SurveyQuestion[] = [
  { id: "use", text: "ui.feedback_q_use", many: true, options: FEATURES },
  {
    id: "last",
    text: "ui.feedback_q_last",
    when: answers => kindsUsed(answers).length > 1,
    options: [
      ["map", "ui.feedback_last_map"],
      ["image", "ui.feedback_use_image"],
      ["book", "ui.feedback_use_book"],
      ["share", "ui.feedback_use_share"]
    ]
  },
  {
    id: "want",
    text: "ui.feedback_q_want",
    hint: "ui.feedback_hint_want",
    options: [
      ["look", "ui.feedback_want_look"],
      ["learn", "ui.feedback_want_learn"],
      ["tidy", "ui.feedback_want_tidy"],
      ["decide", "ui.feedback_want_decide"],
      ["make", "ui.feedback_want_make"]
    ]
  },
  {
    id: "end",
    text: "ui.feedback_q_end",
    options: [
      ["applied", "ui.feedback_end_applied"],
      ["got", "ui.feedback_end_got"],
      ["shifted", "ui.feedback_end_shifted"],
      ["later", "ui.feedback_end_later"],
      ["unsure", "ui.feedback_end_unsure"],
      ["stuck", "ui.feedback_end_stuck"],
      ["forgot", "ui.feedback_end_forgot"]
    ]
  },
  {
    id: "map",
    text: "ui.feedback_q_map",
    when: answers => latestWas(answers, "map"),
    options: [
      ["glance", "ui.feedback_map_glance"],
      ["some", "ui.feedback_map_some"],
      ["studied", "ui.feedback_map_studied"],
      ["grown", "ui.feedback_map_grown"],
      ["own", "ui.feedback_map_own"]
    ]
  },
  {
    id: "next",
    text: "ui.feedback_q_next",
    // Left out for the few who would otherwise get an eleventh question.
    when: answers => latestWas(answers, "map") && (kindsUsed(answers).length === 1 || has(answers, "use", "book")),
    options: [
      ["lost", "ui.feedback_next_lost"],
      ["order", "ui.feedback_next_order"],
      ["mine", "ui.feedback_next_mine"],
      ["doubt", "ui.feedback_next_doubt"],
      ["ask", "ui.feedback_next_ask"]
    ]
  },
  {
    id: "book",
    text: "ui.feedback_q_book",
    when: answers => latestWas(answers, "book"),
    options: [
      ["plan", "ui.feedback_book_plan"],
      ["wait", "ui.feedback_book_wait"],
      ["part", "ui.feedback_book_part"],
      ["read", "ui.feedback_book_read"],
      ["gave", "ui.feedback_book_gave"]
    ]
  },
  {
    id: "fix",
    text: "ui.feedback_q_fix",
    many: true,
    when: answers => latestWas(answers, "book") && !has(answers, "book", "plan") && !has(answers, "book", "wait"),
    options: [
      ["order", "ui.feedback_fix_order"],
      ["wrong", "ui.feedback_fix_wrong"],
      ["shallow", "ui.feedback_fix_shallow"],
      ["deep", "ui.feedback_fix_deep"],
      ["voice", "ui.feedback_fix_voice"],
      ["picture", "ui.feedback_fix_picture"],
      ["none", "ui.feedback_fix_none"]
    ]
  },
  {
    id: "hard",
    text: "ui.feedback_q_hard",
    hint: "ui.feedback_hint_hard",
    when: remembers,
    options: [
      ["first", "ui.feedback_hard_first"],
      ["deep", "ui.feedback_hard_deep"],
      ["obey", "ui.feedback_hard_obey"],
      ["trust", "ui.feedback_hard_trust"],
      ["out", "ui.feedback_hard_out"],
      ["trouble", "ui.feedback_hard_trouble"],
      ["none", "ui.feedback_hard_none"]
    ]
  },
  {
    id: "first",
    text: "ui.feedback_q_first",
    many: true,
    when: hardest("first"),
    options: [
      ["words", "ui.feedback_first_words"],
      ["where", "ui.feedback_first_where"],
      ["known", "ui.feedback_first_known"],
      ["off", "ui.feedback_first_off"],
      ["gap", "ui.feedback_first_gap"]
    ]
  },
  {
    id: "deep",
    text: "ui.feedback_q_deep",
    many: true,
    when: hardest("deep"),
    options: [
      ["long", "ui.feedback_deep_long"],
      ["hard", "ui.feedback_deep_hard"],
      ["shallow", "ui.feedback_deep_shallow"],
      ["miss", "ui.feedback_deep_miss"],
      ["more", "ui.feedback_deep_more"]
    ]
  },
  {
    id: "obey",
    text: "ui.feedback_q_obey",
    when: hardest("obey"),
    options: [
      ["how", "ui.feedback_obey_how"],
      ["heard", "ui.feedback_obey_heard"],
      ["talk", "ui.feedback_obey_talk"],
      ["extra", "ui.feedback_obey_extra"],
      ["bad", "ui.feedback_obey_bad"]
    ]
  },
  {
    id: "trust",
    text: "ui.feedback_q_trust",
    many: true,
    when: hardest("trust"),
    options: [
      ["skip", "ui.feedback_trust_skip"],
      ["stop", "ui.feedback_trust_stop"],
      ["how", "ui.feedback_trust_how"],
      ["ask", "ui.feedback_trust_ask"],
      ["self", "ui.feedback_trust_self"],
      ["person", "ui.feedback_trust_person"]
    ]
  },
  {
    id: "out",
    text: "ui.feedback_q_out",
    many: true,
    when: hardest("out"),
    options: [
      ["open", "ui.feedback_out_open"],
      ["miss", "ui.feedback_out_miss"],
      ["small", "ui.feedback_out_small"],
      ["long", "ui.feedback_out_long"],
      ["voice", "ui.feedback_out_voice"]
    ]
  },
  {
    id: "trouble",
    text: "ui.feedback_q_trouble",
    when: hardest("trouble"),
    options: [
      ["find", "ui.feedback_trouble_find"],
      ["slow", "ui.feedback_trouble_slow"],
      ["still", "ui.feedback_trouble_still"],
      ["error", "ui.feedback_trouble_error"],
      ["lost", "ui.feedback_trouble_lost"]
    ]
  },
  {
    id: "change",
    text: "ui.feedback_q_change",
    hint: "ui.feedback_hint_change",
    when: remembers,
    options: [
      ["yes", "ui.feedback_change_yes"],
      ["no", "ui.feedback_change_no"]
    ]
  },
  {
    id: "why",
    text: "ui.feedback_q_why",
    when: answers => picked(answers, "use").length > 0 && !has(answers, "use", "book"),
    options: [
      ["unknown", "ui.feedback_why_unknown"],
      ["when", "ui.feedback_why_when"],
      ["wait", "ui.feedback_why_wait"],
      ["tried", "ui.feedback_why_tried"],
      ["bad", "ui.feedback_why_bad"],
      ["need", "ui.feedback_why_need"]
    ]
  },
  { id: "wish", text: "ui.feedback_q_wish" }
];

/** The options this user can choose from: the latest use can only be something they have used. */
export function surveyOptions({ id, options = [] }: SurveyQuestion, answers: SurveyAnswers): readonly Option[] {
  return id === "last" ? options.filter(([code]) => kindsUsed(answers).includes(code)) : options;
}

/** The questions this user is asked, given the answers so far. */
export const surveyQuestions = (answers: SurveyAnswers): SurveyQuestion[] =>
  SURVEY_QUESTIONS.filter(({ when }) => !when || when(answers));

/** The most questions it can still become. It only ever shrinks: a survey that grows while it is answered loses people. */
export function surveyLength(answers: SurveyAnswers): number {
  if (!answers.use) return MOST_QUESTIONS;
  const kinds = kindsUsed(answers);
  // The latest use is not known yet: count its longest way.
  const ways =
    kinds.length > 1 && !answers.last ? kinds.map(kind => ({ ...answers, last: { picked: [kind] } })) : [answers];
  const reason = remembers(answers) && !answers.hard;
  return Math.max(...ways.map(way => surveyQuestions(way).length)) + Number(reason);
}

/** A page that names a problem waits after the press, so the user can add a word about it. */
export const invitesWords = (id: SurveyQuestionId, code: string): boolean =>
  id === "change" ? code === "yes" : ["hard", "obey", "trouble"].includes(id) && code !== "none";

/** Pressing a choice where several can stay on; "nothing" never stands beside another choice. */
export const toggled = (picked: readonly string[], code: string): string[] =>
  picked.includes(code)
    ? picked.filter(other => other !== code)
    : code === "none"
      ? [code]
      : [...picked.filter(other => other !== "none"), code];

/** `answers` with this page's answer; nothing pressed and nothing typed = not answered. Answers it makes pointless are dropped. */
export function withAnswer(answers: SurveyAnswers, id: SurveyQuestionId, answer: SurveyAnswer): SurveyAnswers {
  const next: SurveyAnswers = { ...answers, [id]: answer };
  if (!answer.picked.length && !answer.text?.trim()) delete next[id];
  return normalizeAnswers(next) ?? {};
}

/** Saved answers with everything unknown, or no longer asked, dropped; nothing left = undefined. */
export function normalizeAnswers(value: unknown): SurveyAnswers | undefined {
  if (!value || typeof value !== "object") return undefined;
  const saved = value as Record<string, unknown>;
  const kept: SurveyAnswers = {};
  for (const question of SURVEY_QUESTIONS) {
    const answer = saved[question.id];
    if (!answer || typeof answer !== "object" || (question.when && !question.when(kept))) continue;
    const { picked: codes, text } = answer as Record<string, unknown>;
    const known = surveyOptions(question, kept).filter(([code]) => Array.isArray(codes) && codes.includes(code));
    const words = typeof text === "string" ? text.slice(0, TEXT_LIMIT) : "";
    if (!known.length && !words.trim()) continue;
    kept[question.id] = {
      picked: (question.many ? known : known.slice(0, 1)).map(([code]) => code),
      ...(words ? { text: words } : {})
    };
  }
  return Object.keys(kept).length ? kept : undefined;
}
