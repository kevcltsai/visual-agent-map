import { getUiLanguage, t } from "../../i18n";
import { FEEDBACK_QUESTIONS, SURVEY_VERSION, surveyPages, type FeedbackChoices } from "./questions";

/** What a delivery hands over: exactly the text the user saw. */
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

const line = (label: string, value: string): string => t("ui.feedback_line_0_1", label, value);
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Whether anything was answered; an empty survey is not worth sending. */
export function hasAnswers(answers: SurveyAnswers): boolean {
  return Object.values(answers.choices).some(chosen => chosen.length > 0) || !!oneLine(answers.more);
}

/**
 * The survey as text. It is built from the fixed option wordings, the plugin version, the interface language and the one
 * free-text field; it takes no map, so a map's name, cards or path cannot get into it.
 */
export function surveyMessage(answers: SurveyAnswers, version: string): FeedbackMessage {
  const subject = `${t("ui.feedback_survey_tag")} v${version} · ${getUiLanguage()} · ${t("ui.feedback_survey_version_0", SURVEY_VERSION)}`;
  const lines = [subject];
  for (const id of surveyPages(answers.choices).flat()) {
    const question = FEEDBACK_QUESTIONS[id];
    const chosen = question.options.filter(([code]) => answers.choices[id]?.includes(code));
    // A skipped question has no line: a mail link holds little, and Chinese text takes nine characters of it per character.
    if (!chosen.length) continue;
    const words = chosen.map(([, key]) => t(key)).join(t("ui.feedback_list_join"));
    lines.push(line(t(question.label), `${words} (${chosen.map(([code]) => code).join(",")})`));
  }
  lines.push(line(t("ui.feedback_willing_label"), t(answers.willing ? "ui.feedback_yes" : "ui.feedback_no")));
  const address = oneLine(answers.replyAddress ?? "");
  if (answers.willing && address) lines.push(line(t("ui.feedback_reply_address"), address));
  const more = oneLine(answers.more);
  if (more) lines.push(line(t("ui.feedback_more_label"), more));
  return { subject, body: lines.join("\n") };
}

export const REPORT_TEXT_LIMIT = 200;

/** A line that goes along with a problem report; its text is both what the window shows and what is sent. */
export interface ReportFact {
  id: "versions" | "language" | "ai" | "error" | "feature";
  text: string;
}

/** What VAM knows about the problem. `error` must already be safe to send (see error-text.ts). */
export interface ReportContext {
  version: string;
  obsidianVersion: string;
  system: string;
  language: string;
  aiTool: { name: string; found: boolean };
  error?: string;
  feature?: string;
}

export function reportFacts(context: ReportContext): ReportFact[] {
  const ai = context.aiTool;
  const versions = [`VAM ${context.version}`, `Obsidian ${context.obsidianVersion}`, context.system];
  return [
    { id: "versions", text: line(t("ui.feedback_report_versions"), versions.join(t("ui.feedback_list_join"))) },
    { id: "language", text: line(t("ui.feedback_report_language"), context.language) },
    {
      id: "ai",
      text: line(
        t("ui.feedback_report_ai"),
        t(ai.found ? "ui.feedback_report_ai_found_0" : "ui.feedback_report_ai_missing_0", ai.name)
      )
    },
    ...(context.error ? [{ id: "error" as const, text: line(t("ui.feedback_report_error"), context.error) }] : []),
    ...(context.feature
      ? [{ id: "feature" as const, text: line(t("ui.feedback_report_feature"), context.feature) }]
      : [])
  ];
}

export function reportMessage(what: string, facts: readonly ReportFact[], version: string): FeedbackMessage {
  const subject = `${t("ui.feedback_report_tag")} v${version} · ${getUiLanguage()}`;
  return {
    subject,
    body: [
      subject,
      line(t("ui.feedback_report_what_label"), what.trim() || t("ui.feedback_blank")),
      ...facts.map(fact => fact.text)
    ].join("\n")
  };
}
