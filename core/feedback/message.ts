import { getUiLanguage, translate, type TranslationKey, type UiLanguage } from "../../i18n";
import { FEEDBACK_QUESTIONS, SURVEY_VERSION, surveyPages, type FeedbackChoices } from "./questions";

/** What a delivery hands over: exactly the text the window can show. */
export interface FeedbackMessage {
  subject: string;
  body: string;
}

export interface SurveyAnswers {
  choices: FeedbackChoices;
  willing: boolean;
  /** Only a delivery that cannot see the sender's address asks for one. */
  replyAddress?: string;
  more: string;
}

/**
 * Fixed words of a mail are always English: in a link one Chinese character takes nine places, and the limit is low (see
 * delivery.ts). The window shows the same lines in the interface language, and the mail itself on request.
 */
export const MAIL_LANGUAGE = "en";
const line = (locale: UiLanguage, label: string, value: string): string =>
  translate(locale, "ui.feedback_line_0_1", label, value);
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Whether anything was answered; an empty survey is not worth sending. */
export function hasAnswers(answers: SurveyAnswers): boolean {
  return Object.values(answers.choices).some(chosen => chosen.length > 0) || !!oneLine(answers.more);
}

/**
 * The survey as text. It is built from the fixed options, the plugin version, the interface language and the one free-text
 * field; it takes no map, so a map's name, cards or path cannot get into it. In the mail an option is its short English
 * code; in another language it is the wording followed by that code, so the two can be compared line by line.
 */
function surveyText(answers: SurveyAnswers, version: string, locale: UiLanguage): FeedbackMessage {
  const say = (key: TranslationKey, ...values: unknown[]): string => translate(locale, key, ...values);
  const mail = locale === MAIL_LANGUAGE;
  const subject = `${say("ui.feedback_survey_tag")} v${version} · ${getUiLanguage()} · ${say("ui.feedback_survey_version_0", SURVEY_VERSION)}`;
  const lines = [subject];
  const add = (label: TranslationKey, chosen: readonly (readonly [string, TranslationKey])[]): void => {
    const codes = chosen.map(([code]) => code.replace(/_/g, " ")).join(", ");
    const words = chosen.map(([, key]) => say(key)).join(say("ui.feedback_list_join"));
    lines.push(line(locale, say(label), mail ? codes : `${words} (${codes})`));
  };
  for (const id of surveyPages(answers.choices).flat()) {
    const question = FEEDBACK_QUESTIONS[id];
    const chosen = question.options.filter(([code]) => answers.choices[id]?.includes(code));
    // A skipped question has no line.
    if (chosen.length) add(question.label, chosen);
  }
  add("ui.feedback_willing_label", [answers.willing ? ["yes", "ui.feedback_yes"] : ["no", "ui.feedback_no"]]);
  const address = oneLine(answers.replyAddress ?? "");
  if (answers.willing && address) lines.push(line(locale, say("ui.feedback_reply_address"), address));
  const more = oneLine(answers.more);
  if (more) lines.push(line(locale, say("ui.feedback_more_label"), more));
  return { subject, body: lines.join("\n") };
}
export const surveyMessage = (answers: SurveyAnswers, version: string): FeedbackMessage =>
  surveyText(answers, version, MAIL_LANGUAGE);
/** The same lines in the interface language, for reading before the mail is sent. */
export const surveyPreview = (answers: SurveyAnswers, version: string): string =>
  surveyText(answers, version, getUiLanguage()).body;

export const REPORT_TEXT_LIMIT = 200;

/** A line that goes along with a problem report: `shown` in the interface language, `sent` the same in the mail's English. */
export interface ReportFact {
  id: "versions" | "language" | "ai" | "error" | "feature";
  shown: string;
  sent: string;
}

/** What VAM knows about the problem. `error` answers in the asked language and must be safe to send (see error-text.ts). */
export interface ReportContext {
  version: string;
  obsidianVersion: string;
  system: string;
  aiTool: { name: string; found: boolean };
  error?: (locale: UiLanguage) => string;
  feature?: TranslationKey;
}

export function reportFacts(context: ReportContext): ReportFact[] {
  const { aiTool, error, feature } = context;
  const versions = [`VAM ${context.version}`, `Obsidian ${context.obsidianVersion}`, context.system];
  const fact = (id: ReportFact["id"], label: TranslationKey, value: (locale: UiLanguage) => string): ReportFact => {
    const text = (locale: UiLanguage): string => line(locale, translate(locale, label), value(locale));
    return { id, shown: text(getUiLanguage()), sent: text(MAIL_LANGUAGE) };
  };
  return [
    fact("versions", "ui.feedback_report_versions", locale =>
      versions.join(translate(locale, "ui.feedback_list_join"))
    ),
    fact("language", "ui.feedback_report_language", () => getUiLanguage()),
    fact("ai", "ui.feedback_report_ai", locale =>
      translate(locale, aiTool.found ? "ui.feedback_report_ai_found_0" : "ui.feedback_report_ai_missing_0", aiTool.name)
    ),
    ...(error ? [fact("error", "ui.feedback_report_error", error)] : []),
    ...(feature ? [fact("feature", "ui.feedback_report_feature", locale => translate(locale, feature))] : [])
  ];
}

export function reportMessage(what: string, facts: readonly ReportFact[], version: string): FeedbackMessage {
  const say = (key: TranslationKey): string => translate(MAIL_LANGUAGE, key);
  const subject = `${say("ui.feedback_report_tag")} v${version} · ${getUiLanguage()}`;
  return {
    subject,
    body: [
      subject,
      line(MAIL_LANGUAGE, say("ui.feedback_report_what_label"), what.trim() || say("ui.feedback_blank")),
      ...facts.map(fact => fact.sent)
    ].join("\n")
  };
}
