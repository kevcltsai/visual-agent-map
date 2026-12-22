import { getUiLanguage, translate, type TranslationKey, type UiLanguage } from "../../i18n";
import { SURVEY_VERSION, featureText, surveyQuestions, type SurveyAnswers } from "./questions";

/** The mails are read by VAM's author: fixed words are in this language, whatever the user's interface speaks. */
export const READER_LANGUAGE: UiLanguage = "zh-TW";
const say = (key: TranslationKey, ...values: unknown[]): string => translate(READER_LANGUAGE, key, ...values);
const line = (label: TranslationKey, value: string): string => `${say(label)}：${value}`;

/** One reply on its way to the VAM mailbox. */
export interface FeedbackMessage {
  kind: "survey" | "report";
  subject: string;
  body: string;
  /** Empty: the user left no address. */
  replyTo: string;
  attachment?: { name: string; bytes: Uint8Array };
}

/** The survey as a mail. It takes no map, so a map's name, cards or path cannot get into it. */
export function surveyMessage(answers: SurveyAnswers, email: string, version: string): FeedbackMessage {
  const lines = surveyQuestions(answers).flatMap(({ id, text, options }) => {
    const answer = answers[id]?.trim();
    if (!answer) return [];
    const chosen = options?.(answers).find(([code]) => code === answer);
    if (options && !chosen) return [];
    const feature = featureText(answers.least);
    return [`${say(text, feature ? say(feature) : "")}\n${chosen ? `${say(chosen[1])} (${id}=${answer})` : answer}`];
  });
  lines.push(`VAM ${version} · ${getUiLanguage()} · ${say("ui.feedback_survey_version_0", SURVEY_VERSION)}`);
  return {
    kind: "survey",
    subject: `${say("ui.feedback_survey_tag")} v${version}`,
    body: lines.join("\n\n"),
    replyTo: email.trim()
  };
}

export interface ReportText {
  what: string;
  email: string;
}
export function reportMessage(
  { what, email }: ReportText,
  version: string,
  attachment: NonNullable<FeedbackMessage["attachment"]>
): FeedbackMessage {
  return {
    kind: "report",
    subject: `${say("ui.feedback_report_tag")} v${version}`,
    body: `${what.trim()}\n\nVAM ${version} · ${getUiLanguage()}\n${line("ui.feedback_attached_label", attachment.name)}`,
    replyTo: email.trim(),
    attachment
  };
}

/** Good enough to answer to; an empty field is fine, as the address is optional. */
export const isAddress = (text: string): boolean =>
  !text.trim() || /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(text.trim());
