import { getUiLanguage, translate, type TranslationKey, type UiLanguage } from "../../i18n";
import { SURVEY_VERSION, surveyOptions, surveyQuestions, type SurveyAnswers } from "./questions";

/** The mails are read by VAM's author: fixed words are in this language, whatever the user's interface speaks. */
export const READER_LANGUAGE: UiLanguage = "zh-TW";
const say = (key: TranslationKey, ...values: unknown[]): string => translate(READER_LANGUAGE, key, ...values);

/** One reply on its way to the VAM mailbox. */
export interface FeedbackMessage {
  kind: "survey" | "report";
  subject: string;
  body: string;
  /** Empty: the user left no address. */
  replyTo: string;
  attachment?: { name: string; bytes: Uint8Array };
  /** What the receiver may show in a public GitHub issue. Only a report has it: survey answers are never public. */
  issue?: { text: string; error: string };
}

/** The survey as a mail. It takes no map, so a map's name, cards or path cannot get into it. */
export function surveyMessage(answers: SurveyAnswers, email: string, version: string): FeedbackMessage {
  const lines = surveyQuestions(answers).flatMap(question => {
    const { id, text } = question;
    const answer = answers[id];
    if (!answer) return [];
    const chosen = surveyOptions(question, answers).filter(([code]) => answer.picked.includes(code));
    const words = answer.text?.trim();
    return [
      [say(text), ...chosen.map(([code, option]) => `${say(option)} (${id}=${code})`), ...(words ? [words] : [])].join(
        "\n"
      )
    ];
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
  /** The failure on screen in a form that is safe to publish (describeError); empty: none, or not recognized. */
  error: string;
}
export function reportMessage(
  { what, email, error }: ReportText,
  version: string,
  attachment: NonNullable<FeedbackMessage["attachment"]>
): FeedbackMessage {
  return {
    kind: "report",
    subject: `${say("ui.feedback_report_tag")} v${version}`,
    body: `${what.trim()}\n\nVAM ${version} · ${getUiLanguage()}`,
    replyTo: email.trim(),
    attachment,
    issue: { text: what.trim(), error }
  };
}

/** Good enough to answer to; an empty field is fine, as the address is optional. */
export const isAddress = (text: string): boolean =>
  !text.trim() || /^[^\s@,;<>"]+@[^\s@,;<>"][^\s@,;<>".]*\.[^\s@,;<>"]+$/.test(text.trim());
