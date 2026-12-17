import type { ContentLanguage } from "../../../i18n";
import { renderTemplate } from "../../../core/step-runner";
import { inLanguage, type FragmentPair } from "../../../core/steps/_shared/fragments";
import ThinkingOriginLabelTemplate from "./thinking-origin-label.md";
import ThinkingOriginSourceTemplate from "./thinking-origin-source.md";
import LabelCurrentSummaryZH from "./label-current-summary.zh.md";
import LabelCurrentSummaryEN from "./label-current-summary.en.md";
import LabelFullKnowledgeZH from "./label-full-knowledge.zh.md";
import LabelFullKnowledgeEN from "./label-full-knowledge.en.md";
import LabelOldFindingsZH from "./label-old-findings.zh.md";
import LabelOldFindingsEN from "./label-old-findings.en.md";
import LabelVisualReferencesZH from "./label-visual-references.zh.md";
import LabelVisualReferencesEN from "./label-visual-references.en.md";
import NoSummaryYetZH from "./no-summary-yet.zh.md";
import NoSummaryYetEN from "./no-summary-yet.en.md";
import ResearchTopicZH from "./research-topic.zh.md";
import ResearchTopicEN from "./research-topic.en.md";
import SynthesisDirectionsZH from "./synthesis-directions.zh.md";
import SynthesisDirectionsEN from "./synthesis-directions.en.md";
import SynthesisGoalZH from "./synthesis-goal.zh.md";
import SynthesisGoalEN from "./synthesis-goal.en.md";
import MergeGoalZH from "./merge-goal.zh.md";
import MergeGoalEN from "./merge-goal.en.md";
import PromptIntegrationDefaultZH from "./prompt-integration-default.zh.md";
import PromptIntegrationDefaultEN from "./prompt-integration-default.en.md";

/**
 * Task text that Visual Map builds into the task of an AI request (expand, synthesize, research). Markdown files next to
 * this module; a trailing file newline is removed so the text equals the string it replaced. The model call itself is
 * made by the general task step in core/steps/task.
 */
const text = (template: string): string => renderTemplate(template, {});
const pair = (zh: string, en: string): FragmentPair => ({ zh: text(zh), en: text(en) });

const LABEL_CURRENT_SUMMARY: FragmentPair = pair(LabelCurrentSummaryZH, LabelCurrentSummaryEN);
const LABEL_FULL_KNOWLEDGE: FragmentPair = pair(LabelFullKnowledgeZH, LabelFullKnowledgeEN);
const LABEL_OLD_FINDINGS: FragmentPair = pair(LabelOldFindingsZH, LabelOldFindingsEN);
const LABEL_VISUAL_REFERENCES: FragmentPair = pair(LabelVisualReferencesZH, LabelVisualReferencesEN);
const NO_SUMMARY_YET: FragmentPair = pair(NoSummaryYetZH, NoSummaryYetEN);
const RESEARCH_TOPIC: FragmentPair = { zh: ResearchTopicZH, en: ResearchTopicEN };
const SYNTHESIS_DIRECTIONS: FragmentPair = pair(SynthesisDirectionsZH, SynthesisDirectionsEN);
const SYNTHESIS_GOAL: FragmentPair = pair(SynthesisGoalZH, SynthesisGoalEN);
const MERGE_GOAL: FragmentPair = pair(MergeGoalZH, MergeGoalEN);
const PROMPT_INTEGRATION_DEFAULT: FragmentPair = pair(PromptIntegrationDefaultZH, PromptIntegrationDefaultEN);

export const researchTopicTask = (language: ContentLanguage, title: string): string =>
  renderTemplate(inLanguage(RESEARCH_TOPIC, language), { title });

export const synthesisDirectionsTask = (language: ContentLanguage): string =>
  inLanguage(SYNTHESIS_DIRECTIONS, language);
export const synthesisGoalTask = (language: ContentLanguage): string => inLanguage(SYNTHESIS_GOAL, language);
/** The task of an AI merge of selected sibling topics into one (prompt.merge_goal). */
export const mergeGoalTask = (language: ContentLanguage): string => inLanguage(MERGE_GOAL, language);
/** The direction of a Prompt topic's integration: the note's own Prompt, then the default instruction (evidence, for and against, contradictions; no conclusion unless the Prompt asks). */
export const promptIntegrationTask = (language: ContentLanguage, prompt: string): string =>
  `${prompt.trim()}\n\n${inLanguage(PROMPT_INTEGRATION_DEFAULT, language)}`;
export const noSummaryYet = (language: ContentLanguage): string => inLanguage(NO_SUMMARY_YET, language);
export const labelCurrentSummary = (language: ContentLanguage): string => inLanguage(LABEL_CURRENT_SUMMARY, language);
export const labelVisualReferences = (language: ContentLanguage): string =>
  inLanguage(LABEL_VISUAL_REFERENCES, language);
export const labelFullKnowledge = (language: ContentLanguage): string => inLanguage(LABEL_FULL_KNOWLEDGE, language);
export const labelOldFindings = (language: ContentLanguage): string => inLanguage(LABEL_OLD_FINDINGS, language);

/** Source-context blocks that carry a note's Thinking Origin to the model as unverified data. */
export const thinkingOriginBlock = (origin: string): string => renderTemplate(ThinkingOriginSourceTemplate, { origin });
export const thinkingOriginDocumentBlock = (origin: string): string =>
  renderTemplate(ThinkingOriginLabelTemplate, { origin });
