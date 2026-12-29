import { renderTemplate } from "../../step-runner";
import type { ContentLanguage } from "../../../i18n";
import { inLanguage, languageVariables, WRITING_CORE, type FragmentPair } from "../_shared/fragments";
import {
  instructionLanguageOf,
  isFollowInputLanguage,
  OUTPUT_LANGUAGES,
  verbatimHeadingLanguage,
  type FollowAnchor
} from "../../../i18n";
import SourceRegistryTemplate from "./source-registry.md";
import PremiseLineTemplate from "./premise-line.md";
import KnowledgeBriefZH from "./knowledge-brief.zh.md";
import KnowledgeBriefEN from "./knowledge-brief.en.md";
import AdaptiveDetailStructureZH from "./adaptive-detail-structure.zh.md";
import AdaptiveDetailStructureEN from "./adaptive-detail-structure.en.md";
import AiDecidedFigureMissingZH from "./ai-decided-figure-missing.zh.md";
import AiDecidedFigureMissingEN from "./ai-decided-figure-missing.en.md";
import AiDecidedFigureSearchedZH from "./ai-decided-figure-searched.zh.md";
import AiDecidedFigureSearchedEN from "./ai-decided-figure-searched.en.md";
import AiDecidedFigureListedZH from "./ai-decided-figure-listed.zh.md";
import AiDecidedFigureListedEN from "./ai-decided-figure-listed.en.md";
import AiDecidedOutlineZH from "./ai-decided-outline.zh.md";
import AiDecidedOutlineEN from "./ai-decided-outline.en.md";
import AiDecidedOutlinePlainZH from "./ai-decided-outline-plain.zh.md";
import AiDecidedOutlinePlainEN from "./ai-decided-outline-plain.en.md";
import AiDecidedSectionsZH from "./ai-decided-sections.zh.md";
import AiDecidedSectionsEN from "./ai-decided-sections.en.md";
import AiDecidedNormsZH from "./ai-decided-norms.zh.md";
import AiDecidedNormsEN from "./ai-decided-norms.en.md";
import AiDecidedClosingZH from "./ai-decided-closing.zh.md";
import AiDecidedClosingEN from "./ai-decided-closing.en.md";
import AiDecidedClosingFreshZH from "./ai-decided-closing-fresh.zh.md";
import AiDecidedClosingFreshEN from "./ai-decided-closing-fresh.en.md";
import AiDecidedNamesZH from "./ai-decided-names.zh.md";
import AiDecidedNamesEN from "./ai-decided-names.en.md";
import AiFollowedSectionsZH from "./ai-followed-sections.zh.md";
import AiFollowedSectionsEN from "./ai-followed-sections.en.md";
import CustomDetailStructureZH from "./custom-detail-structure.zh.md";
import CustomDetailStructureEN from "./custom-detail-structure.en.md";
import CustomRuleLogZH from "./custom-detail-rule-log.zh.md";
import CustomRuleLogEN from "./custom-detail-rule-log.en.md";
import CustomRuleDescriptionZH from "./custom-detail-rule-description.zh.md";
import CustomRuleDescriptionEN from "./custom-detail-rule-description.en.md";
import CustomRuleExactZH from "./custom-detail-rule-exact.zh.md";
import CustomRuleExactEN from "./custom-detail-rule-exact.en.md";
import CustomRuleMinZH from "./custom-detail-rule-min.zh.md";
import CustomRuleMinEN from "./custom-detail-rule-min.en.md";
import OmitEmptyDetailStructureZH from "./omit-empty-detail-structure.zh.md";
import OmitEmptyDetailStructureEN from "./omit-empty-detail-structure.en.md";
import IntroDetailStructureZH from "./intro-detail-structure.zh.md";
import IntroDetailStructureEN from "./intro-detail-structure.en.md";
import CustomRuleCalloutZH from "./custom-detail-rule-callout.zh.md";
import CustomRuleCalloutEN from "./custom-detail-rule-callout.en.md";
import VoiceBaselineZH from "./voice-baseline.zh.md";
import VoiceBaselineEN from "./voice-baseline.en.md";
import VoiceBaselineTaiwanZH from "./voice-baseline-taiwan.zh.md";
import VoiceBaselineTaiwanEN from "./voice-baseline-taiwan.en.md";
import TextbookDetailStructureZH from "./textbook-detail-structure.zh.md";
import TextbookDetailStructureEN from "./textbook-detail-structure.en.md";
import RepairCountsZH from "./repair-counts.zh.md";
import RepairCountsEN from "./repair-counts.en.md";
import DefaultTaskZH from "./default-task.zh.md";
import DefaultTaskEN from "./default-task.en.md";
import DetailStructureZH from "./detail-structure.zh.md";
import DetailStructureEN from "./detail-structure.en.md";
import GeneralTaskZH from "./general-task.zh.md";
import GeneralTaskEN from "./general-task.en.md";
import GeneralTaskTopZH from "./general-task-top.zh.md";
import GeneralTaskTopEN from "./general-task-top.en.md";
import GeneralTaskFreshZH from "./general-task-fresh.zh.md";
import GeneralTaskFreshEN from "./general-task-fresh.en.md";
import ConflictRuleZH from "./conflict-rule.zh.md";
import ConflictRuleEN from "./conflict-rule.en.md";
import PlanConflictRuleZH from "./plan-conflict-rule.zh.md";
import PlanConflictRuleEN from "./plan-conflict-rule.en.md";
import PlanTopValuesZH from "./plan-top-values.zh.md";
import PlanTopValuesEN from "./plan-top-values.en.md";
import LabelAncestorsPlanZH from "./label-ancestors-plan.zh.md";
import LabelAncestorsPlanEN from "./label-ancestors-plan.en.md";
import SynthesizeTopZH from "./synthesize-top.zh.md";
import SynthesizeTopEN from "./synthesize-top.en.md";
import SynthesizeFreshZH from "./synthesize-fresh.zh.md";
import SynthesizeFreshEN from "./synthesize-fresh.en.md";
import SynthesizePlanZH from "./synthesize-plan.zh.md";
import SynthesizePlanEN from "./synthesize-plan.en.md";
import SynthesizePlanTopZH from "./synthesize-plan-top.zh.md";
import SynthesizePlanTopEN from "./synthesize-plan-top.en.md";
import SynthesizePlanFreshZH from "./synthesize-plan-fresh.zh.md";
import SynthesizePlanFreshEN from "./synthesize-plan-fresh.en.md";
import LookupRulesZH from "./lookup-rules.zh.md";
import LookupRulesEN from "./lookup-rules.en.md";
import LabelLookupZH from "./label-lookup.zh.md";
import LabelLookupEN from "./label-lookup.en.md";
import VisualLookupZH from "./visual-lookup.zh.md";
import VisualLookupEN from "./visual-lookup.en.md";
import VideoLookupZH from "./video-lookup.zh.md";
import VideoLookupEN from "./video-lookup.en.md";
import LabelPlanBriefZH from "./label-plan-brief.zh.md";
import LabelPlanBriefEN from "./label-plan-brief.en.md";
import DeepSummaryRuleZH from "./deep-summary-rule.zh.md";
import DeepSummaryRuleEN from "./deep-summary-rule.en.md";
import CheckAnswerZH from "./check-answer.zh.md";
import CheckAnswerEN from "./check-answer.en.md";
import BaseRuleZH from "./base-rule.zh.md";
import BaseRuleEN from "./base-rule.en.md";
import BaseUnfoundZH from "./base-unfound.zh.md";
import BaseUnfoundEN from "./base-unfound.en.md";
import BaseDetailZH from "./base-detail.zh.md";
import BaseDetailEN from "./base-detail.en.md";
import BaseExamplesZH from "./base-examples.zh.md";
import BaseExamplesEN from "./base-examples.en.md";
import LabelBaseZH from "./label-base.zh.md";
import LabelBaseEN from "./label-base.en.md";
import KeptSummaryDescriptionZH from "./schema-kept-summary.zh.md";
import KeptSummaryDescriptionEN from "./schema-kept-summary.en.md";
import DetailSummaryRuleZH from "./detail-summary-rule.zh.md";
import DetailSummaryRuleEN from "./detail-summary-rule.en.md";
import PlanBriefRulesZH from "./plan-brief-rules.zh.md";
import PlanBriefRulesEN from "./plan-brief-rules.en.md";
import PlanFiguresZH from "./plan-figures.zh.md";
import PlanFiguresEN from "./plan-figures.en.md";
import SourceQuotesZH from "./source-quotes.zh.md";
import SourceQuotesEN from "./source-quotes.en.md";
import ClaimsZH from "./claims.zh.md";
import ClaimsEN from "./claims.en.md";
import OwnWordsZH from "./own-words.zh.md";
import OwnWordsEN from "./own-words.en.md";
import LabelDetailTopZH from "./label-detail-top.zh.md";
import LabelDetailTopEN from "./label-detail-top.en.md";
import JsonZH from "./json.zh.md";
import JsonEN from "./json.en.md";
import JsonVisualZH from "./json-visual.zh.md";
import JsonVisualEN from "./json-visual.en.md";
import JsonParentZH from "./json-parent.zh.md";
import JsonParentEN from "./json-parent.en.md";
import JsonPreviewZH from "./json-preview.zh.md";
import JsonPreviewEN from "./json-preview.en.md";
import JsonPreviewPointsZH from "./json-preview-points.zh.md";
import JsonPreviewPointsEN from "./json-preview-points.en.md";
import PreviewPointsDescriptionZH from "./schema-preview-points-description.zh.md";
import PreviewPointsDescriptionEN from "./schema-preview-points-description.en.md";
import ShallowResearchZH from "./shallow-research.zh.md";
import ShallowResearchEN from "./shallow-research.en.md";
import ShallowSearchZH from "./shallow-search.zh.md";
import ShallowSearchEN from "./shallow-search.en.md";
import DeepViewsZH from "./deep-views.zh.md";
import DeepViewsEN from "./deep-views.en.md";
import JsonCardPointsZH from "./json-card-points.zh.md";
import JsonCardPointsEN from "./json-card-points.en.md";
import JsonCardPointsTopZH from "./json-card-points-top.zh.md";
import JsonCardPointsTopEN from "./json-card-points-top.en.md";
import JsonPreviewTopZH from "./json-preview-top.zh.md";
import JsonPreviewTopEN from "./json-preview-top.en.md";
import PreviewDescriptionZH from "./schema-preview-description.zh.md";
import PreviewDescriptionEN from "./schema-preview-description.en.md";
import PreviewKnownDescriptionZH from "./schema-preview-known-description.zh.md";
import PreviewKnownDescriptionEN from "./schema-preview-known-description.en.md";
import PreviewFindingsDescriptionZH from "./schema-preview-findings-description.zh.md";
import PreviewFindingsDescriptionEN from "./schema-preview-findings-description.en.md";
import LabelDetailFreshZH from "./label-detail-fresh.zh.md";
import LabelDetailFreshEN from "./label-detail-fresh.en.md";
import IntegrationRuleZH from "./integration-rule.zh.md";
import IntegrationRuleEN from "./integration-rule.en.md";
import LabelDetailZH from "./label-detail.zh.md";
import LabelDetailEN from "./label-detail.en.md";
import LabelFindingsZH from "./label-findings.zh.md";
import LabelFindingsEN from "./label-findings.en.md";
import OutputLanguageZH from "./output-language.zh.md";
import OutputLanguageEN from "./output-language.en.md";
import HeadingRuleUiZH from "./heading-rule-ui.zh.md";
import HeadingRuleUiEN from "./heading-rule-ui.en.md";
import HeadingRuleFollowZH from "./heading-rule-follow.zh.md";
import HeadingRuleFollowEN from "./heading-rule-follow.en.md";
import HeadingRuleNoteZH from "./heading-rule-note.zh.md";
import HeadingRuleNoteEN from "./heading-rule-note.en.md";
import MergeZH from "./merge.zh.md";
import MergeEN from "./merge.en.md";
import MergeRepairZH from "./merge-repair.zh.md";
import MergeRepairEN from "./merge-repair.en.md";
import SynthesizeZH from "./synthesize.zh.md";
import SynthesizeEN from "./synthesize.en.md";
import LabelNearCardsZH from "./label-near-cards.zh.md";
import LabelNearCardsEN from "./label-near-cards.en.md";
import LabelMapTreeZH from "./label-map-tree.zh.md";
import LabelMapTreeEN from "./label-map-tree.en.md";
import MapTreeRuleZH from "./map-tree-rule.zh.md";
import MapTreeRuleEN from "./map-tree-rule.en.md";
import ResearchOutlineZH from "./research-outline.zh.md";
import ResearchOutlineEN from "./research-outline.en.md";
import TitleCheckZH from "./title-check.zh.md";
import TitleCheckEN from "./title-check.en.md";
import VisualAutoZH from "./visual-auto.zh.md";
import VisualAutoEN from "./visual-auto.en.md";
import VisualEmbedZH from "./visual-embed.zh.md";
import VisualEmbedEN from "./visual-embed.en.md";
import VisualNoneZH from "./visual-none.zh.md";
import VisualNoneEN from "./visual-none.en.md";
import VisualOnZH from "./visual-on.zh.md";
import VisualOnEN from "./visual-on.en.md";
import VideoOffZH from "./video-off.zh.md";
import VideoOffEN from "./video-off.en.md";
import VideoOnZH from "./video-on.zh.md";
import VideoOnEN from "./video-on.en.md";
import VisualPreserveZH from "./visual-preserve.zh.md";
import VisualPreserveEN from "./visual-preserve.en.md";
import PictureSlotsZH from "./picture-slots.zh.md";
import PictureSlotsEN from "./picture-slots.en.md";
import PagePicturesZH from "./page-pictures.zh.md";
import PagePicturesEN from "./page-pictures.en.md";

/** Prompt text of the general task step and its visual guidance; Markdown files next to this module. */
const text = (template: string): string => renderTemplate(template, {});
const pair = (zh: string, en: string): FragmentPair => ({ zh: text(zh), en: text(en) });

export const ADAPTIVE_DETAIL_STRUCTURE: FragmentPair = pair(AdaptiveDetailStructureZH, AdaptiveDetailStructureEN);
const AI_DECIDED_OUTLINE: FragmentPair = { zh: AiDecidedOutlineZH, en: AiDecidedOutlineEN };
const AI_DECIDED_OUTLINE_PLAIN: FragmentPair = { zh: AiDecidedOutlinePlainZH, en: AiDecidedOutlinePlainEN };
const FIGURE_MISSING: FragmentPair = pair(AiDecidedFigureMissingZH, AiDecidedFigureMissingEN);
const FIGURE_SEARCHED: FragmentPair = pair(AiDecidedFigureSearchedZH, AiDecidedFigureSearchedEN);
const FIGURE_LISTED: FragmentPair = pair(AiDecidedFigureListedZH, AiDecidedFigureListedEN);
const AI_DECIDED_SECTIONS: FragmentPair = { zh: AiDecidedSectionsZH, en: AiDecidedSectionsEN };
const AI_DECIDED_NORMS: FragmentPair = pair(AiDecidedNormsZH, AiDecidedNormsEN);
const AI_DECIDED_CLOSING: FragmentPair = pair(AiDecidedClosingZH, AiDecidedClosingEN);
const AI_DECIDED_CLOSING_FRESH: FragmentPair = pair(AiDecidedClosingFreshZH, AiDecidedClosingFreshEN);
/**
 * "AI suggested" style, first research: the AI decides the sections, or follows the outline the look-up drafted from the card's
 * question (`outlined`). A figure that cannot be laid out in words is named as missing, or, when the note gets a picture search
 * afterwards (`pictures: "searched"`), left to that search, or taken from the pages the look-up named (`"listed"`). `log`: the writer adds the update log (a whole rewrite gets it from the plugin).
 * `plain`: the outline is written by the shared writing rules (`WRITING_CORE`), which places the norms itself; every other line is that of AI_DECIDED_OUTLINE.
 * What every note keeps whatever its sections (AI_DECIDED_NORMS) is one text for both; tests/steps-note-norms.cjs holds the list.
 */
export const aiDecidedSections = (
  language: ContentLanguage,
  {
    outlined,
    pictures,
    log,
    plain
  }: { outlined: boolean; pictures: "searched" | "listed" | "none"; log: boolean; plain?: boolean }
): string =>
  renderTemplate(
    inLanguage(!outlined ? AI_DECIDED_SECTIONS : plain ? AI_DECIDED_OUTLINE_PLAIN : AI_DECIDED_OUTLINE, language),
    {
      ...(outlined && plain
        ? { core: inLanguage(WRITING_CORE, language) }
        : { norms: inLanguage(AI_DECIDED_NORMS, language) }),
      closing: inLanguage(log ? AI_DECIDED_CLOSING : AI_DECIDED_CLOSING_FRESH, language),
      ...(outlined
        ? {
            no_layout: inLanguage(
              { searched: FIGURE_SEARCHED, listed: FIGURE_LISTED, none: FIGURE_MISSING }[pictures],
              language
            ).trimEnd()
          }
        : {})
    }
  );
const AI_DECIDED_NAMES: FragmentPair = { zh: AiDecidedNamesZH, en: AiDecidedNamesEN };
/** The list above is English; in a language without its own list the AI's own section names follow the text. */
export const aiDecidedNames = (language: ContentLanguage, anchor: FollowAnchor): string =>
  OUTPUT_LANGUAGES.some(row => row.id === language)
    ? renderTemplate(
        inLanguage(AI_DECIDED_NAMES, language),
        languageVariables(language, { language: "plain" }, language, undefined, anchor)
      )
    : "";
/** The AI keeps the note's own sections (later research). */
export const AI_FOLLOWED_SECTIONS: FragmentPair = pair(AiFollowedSectionsZH, AiFollowedSectionsEN);
export const DEFAULT_TASK: FragmentPair = pair(DefaultTaskZH, DefaultTaskEN);
/** A template, not text: {@link detailStructure} fills its `{{headings}}` placeholder. */
const DETAIL_STRUCTURE_TEMPLATE: FragmentPair = { zh: DetailStructureZH, en: DetailStructureEN };
export const GENERAL_TASK: FragmentPair = pair(GeneralTaskZH, GeneralTaskEN);
/** Update-mode fragments (note style recipe): merge keeps GENERAL_TASK/SYNTHESIZE plus the conflict rule; top and fresh replace them. */
export const CONFLICT_RULE: FragmentPair = pair(ConflictRuleZH, ConflictRuleEN);
/** A planned run states each figure once with this run's value, so it gets this rule in place of the keep-both one. */
export const PLAN_CONFLICT_RULE: FragmentPair = pair(PlanConflictRuleZH, PlanConflictRuleEN);
export const PLAN_TOP_VALUES: FragmentPair = pair(PlanTopValuesZH, PlanTopValuesEN);
export const LABEL_ANCESTORS_PLAN: FragmentPair = pair(LabelAncestorsPlanZH, LabelAncestorsPlanEN);
/** A template, not text: {@link voiceBaseline} fills its `{{terms}}` placeholder (the zh file only). */
const VOICE_BASELINE_TEMPLATE: FragmentPair = { zh: VoiceBaselineZH, en: VoiceBaselineEN };
const VOICE_BASELINE_TAIWAN: FragmentPair = pair(VoiceBaselineTaiwanZH, VoiceBaselineTaiwanEN);
/**
 * The writing baseline every voice shares (no filler transitions, no hype, concrete numbers), added after the voice text of a
 * topic prompt. The Taiwan wording sentence is added only when the output is Traditional Chinese: a Chinese prompt whose
 * output language is its own note language (Simplified Chinese is not).
 */
export function voiceBaseline(language: ContentLanguage): string {
  const template = inLanguage(VOICE_BASELINE_TEMPLATE, language);
  if (instructionLanguageOf(language) !== "zh") return renderTemplate(template, {});
  return renderTemplate(template, {
    terms: verbatimHeadingLanguage(language) === null ? inLanguage(VOICE_BASELINE_TAIWAN, language) : ""
  });
}
/** Added after the step text only when the run carries `titleCheck`: the reply may name a corrected claim-title. */
export const TITLE_CHECK: FragmentPair = pair(TitleCheckZH, TitleCheckEN);
export const GENERAL_TASK_TOP: FragmentPair = pair(GeneralTaskTopZH, GeneralTaskTopEN);
export const GENERAL_TASK_FRESH: FragmentPair = pair(GeneralTaskFreshZH, GeneralTaskFreshEN);
export const SYNTHESIZE_TOP: FragmentPair = pair(SynthesizeTopZH, SynthesizeTopEN);
export const SYNTHESIZE_FRESH: FragmentPair = pair(SynthesizeFreshZH, SynthesizeFreshEN);
export const INTEGRATION_RULE: FragmentPair = pair(IntegrationRuleZH, IntegrationRuleEN);
export const LABEL_DETAIL_FRESH: FragmentPair = pair(LabelDetailFreshZH, LabelDetailFreshEN);
/** Research editor: the integration text of a card whose children were planned (conclusions, comparisons and relations only), one per update mode. */
export const SYNTHESIZE_PLAN: FragmentPair = pair(SynthesizePlanZH, SynthesizePlanEN);
export const SYNTHESIZE_PLAN_TOP: FragmentPair = pair(SynthesizePlanTopZH, SynthesizePlanTopEN);
export const SYNTHESIZE_PLAN_FRESH: FragmentPair = pair(SynthesizePlanFreshZH, SynthesizePlanFreshEN);
/** Research editor: the label and the fixed rules around a card's brief. */
export const LOOKUP_RULES: FragmentPair = pair(LookupRulesZH, LookupRulesEN);
export const LABEL_LOOKUP: FragmentPair = pair(LabelLookupZH, LabelLookupEN);
export const VISUAL_LOOKUP: FragmentPair = pair(VisualLookupZH, VisualLookupEN);
export const VIDEO_LOOKUP: FragmentPair = pair(VideoLookupZH, VideoLookupEN);
export const LABEL_PLAN_BRIEF: FragmentPair = pair(LabelPlanBriefZH, LabelPlanBriefEN);
export const DEEP_SUMMARY_RULE: FragmentPair = pair(DeepSummaryRuleZH, DeepSummaryRuleEN);
/** The `summary` field of the response schema for either form, in place of "one sentence". */
export const KEPT_SUMMARY_DESCRIPTION: FragmentPair = pair(KeptSummaryDescriptionZH, KeptSummaryDescriptionEN);
/** The same rule for a 詳細摘要 written as one paragraph. */
export const DETAIL_SUMMARY_RULE: FragmentPair = pair(DetailSummaryRuleZH, DetailSummaryRuleEN);
/** The new conclusion starts from the one the card has (see core/conclusion-base.ts); BASE_EXAMPLES is a template. */
export const BASE_RULE: FragmentPair = pair(BaseRuleZH, BaseRuleEN);
export const BASE_UNFOUND: FragmentPair = pair(BaseUnfoundZH, BaseUnfoundEN);
export const BASE_DETAIL: FragmentPair = pair(BaseDetailZH, BaseDetailEN);
export const BASE_EXAMPLES: FragmentPair = { zh: BaseExamplesZH.trim(), en: BaseExamplesEN.trim() };
/** A run with a request of the user's own: a check is answered in a field of its own, not in the conclusion. */
export const CHECK_ANSWER: FragmentPair = pair(CheckAnswerZH, CheckAnswerEN);
export const LABEL_BASE: FragmentPair = pair(LabelBaseZH, LabelBaseEN);
export const PLAN_BRIEF_RULES: FragmentPair = pair(PlanBriefRulesZH, PlanBriefRulesEN);
/** A template, not text: assemble fills its `<<names>>` with the JSON array of the figure names the card owns. */
export const PLAN_FIGURES: FragmentPair = pair(PlanFiguresZH, PlanFiguresEN);
/** Standard and deep web research: the page sentence each cited page rests on, in the optional `sourceQuotes` array. */
export const SOURCE_QUOTES: FragmentPair = pair(SourceQuotesZH, SourceQuotesEN);
/** Full web research: every checkable statement tagged as quoted from a page ("source") or worked out of page numbers ("estimate"), in the `claims` array. */
export const CLAIMS: FragmentPair = pair(ClaimsZH, ClaimsEN);
/** Full web research: the writer labels its own judgement, in the form core/own-view.ts recognises. */
export const OWN_WORDS: FragmentPair = pair(OwnWordsZH, OwnWordsEN);
export const LABEL_DETAIL_TOP: FragmentPair = pair(LabelDetailTopZH, LabelDetailTopEN);
/** A template, not text: {@link jsonContractFor} (assemble.ts) fills `{{shape}}` and `{{notes}}`. */
export const JSON_CONTRACT: FragmentPair = { zh: JsonZH, en: JsonEN };
export const JSON_NOTE_VISUAL: FragmentPair = pair(JsonVisualZH, JsonVisualEN);
export const JSON_NOTE_PARENT: FragmentPair = pair(JsonParentZH, JsonParentEN);
/** Added after the JSON contract only for a request that asks for the preview (see wantsNotePreview). */
export const JSON_PREVIEW: FragmentPair = pair(JsonPreviewZH, JsonPreviewEN);
/** The points on the right of the card, written in the same reply. A template: `{{aim}}` is what they are for (quick-points/aim). */
export const JSON_CARD_POINTS: FragmentPair = { zh: JsonCardPointsZH, en: JsonCardPointsEN };
/** One more line when Detail returns only new findings: the points are still those of the whole card. */
export const JSON_CARD_POINTS_TOP: FragmentPair = pair(JsonCardPointsTopZH, JsonCardPointsTopEN);
/** The same as a list of points: a research whose depth answers its own question. */
export const JSON_PREVIEW_POINTS: FragmentPair = pair(JsonPreviewPointsZH, JsonPreviewPointsEN);
export const PREVIEW_POINTS_DESCRIPTION: FragmentPair = pair(PreviewPointsDescriptionZH, PreviewPointsDescriptionEN);
/** What a 淺研究 and a 深度研究 answer, each its own question; SHALLOW_SEARCH (a template) when the 淺研究 also looks up in that call. */
export const SHALLOW_RESEARCH: FragmentPair = pair(ShallowResearchZH, ShallowResearchEN);
export const SHALLOW_SEARCH: FragmentPair = { zh: ShallowSearchZH, en: ShallowSearchEN };
export const DEEP_VIEWS: FragmentPair = pair(DeepViewsZH, DeepViewsEN);
/** The same when Detail returns only new findings: the preview still covers the existing note (see previewCoversExistingNote). */
export const JSON_PREVIEW_TOP: FragmentPair = pair(JsonPreviewTopZH, JsonPreviewTopEN);
/** The schema's description of the preview field; the model follows it more reliably than the prompt rule alone. */
export const PREVIEW_DESCRIPTION: FragmentPair = pair(PreviewDescriptionZH, PreviewDescriptionEN);
/** The two parts of the preview of a new-findings update (see previewCoversExistingNote). */
export const PREVIEW_KNOWN_DESCRIPTION: FragmentPair = pair(PreviewKnownDescriptionZH, PreviewKnownDescriptionEN);
export const PREVIEW_FINDINGS_DESCRIPTION: FragmentPair = pair(
  PreviewFindingsDescriptionZH,
  PreviewFindingsDescriptionEN
);
export const LABEL_DETAIL: FragmentPair = pair(LabelDetailZH, LabelDetailEN);
export const LABEL_FINDINGS: FragmentPair = pair(LabelFindingsZH, LabelFindingsEN);
/** A template, not text: {@link outputLanguage} fills its `{{language}}` and `{{headingRule}}` placeholders. */
const OUTPUT_LANGUAGE: FragmentPair = { zh: OutputLanguageZH, en: OutputLanguageEN };
const HEADING_RULE_UI: FragmentPair = pair(HeadingRuleUiZH, HeadingRuleUiEN);
const HEADING_RULE_FOLLOW: FragmentPair = { zh: HeadingRuleFollowZH, en: HeadingRuleFollowEN };
const HEADING_RULE_NOTE: FragmentPair = { zh: HeadingRuleNoteZH, en: HeadingRuleNoteEN };
/**
 * The output-language paragraph. The standard Detail headings follow the interface language when it is also the note
 * language; when they differ (Simplified Chinese), they stay in the note language and only the content follows the output.
 */
export function outputLanguage(language: ContentLanguage, anchor?: FollowAnchor, sectionsFixed = true): string {
  const note = verbatimHeadingLanguage(language);
  const names = languageVariables(language, { language: "plain" }, language, undefined, anchor);
  // Following the input has no language to contrast the fixed headings with: they are simply copied as listed.
  // "AI suggested" styles (decide, follow) do not use the six standard headings: no sentence about them.
  const headingRule = !sectionsFixed
    ? ""
    : isFollowInputLanguage(language)
      ? renderTemplate(inLanguage(HEADING_RULE_FOLLOW, language), names)
      : note
        ? renderTemplate(inLanguage(HEADING_RULE_NOTE, language), {
            ...names,
            ...languageVariables(note, { note: "plain" }, language)
          })
        : inLanguage(HEADING_RULE_UI, language);
  return renderTemplate(inLanguage(OUTPUT_LANGUAGE, language), { language: names.language, headingRule });
}
/** Merge mode: organize only what the sources say (no synthesis of agreements, tradeoffs or open questions). */
export const MERGE: FragmentPair = pair(MergeZH, MergeEN);
export const SYNTHESIZE: FragmentPair = pair(SynthesizeZH, SynthesizeEN);
/** Card research with the map tree: the block label, the leave-it-to-the-owning-card rule, and (standard and deep) the outline-first step. */
/** The writer has no web any more, so it gets its own words: what to do when the material and a near card differ. */
export const LABEL_NEAR_CARDS_WRITE: FragmentPair = pair(LabelNearCardsZH, LabelNearCardsEN);
export const LABEL_MAP_TREE: FragmentPair = pair(LabelMapTreeZH, LabelMapTreeEN);
export const MAP_TREE_RULE: FragmentPair = pair(MapTreeRuleZH, MapTreeRuleEN);
export const RESEARCH_OUTLINE: FragmentPair = pair(ResearchOutlineZH, ResearchOutlineEN);
export const VISUAL_AUTO: FragmentPair = pair(VisualAutoZH, VisualAutoEN);
export const VISUAL_EMBED: FragmentPair = pair(VisualEmbedZH, VisualEmbedEN);
export const VIDEO_OFF: FragmentPair = pair(VideoOffZH, VideoOffEN);
export const VIDEO_ON: FragmentPair = pair(VideoOnZH, VideoOnEN);
export const VISUAL_NONE: FragmentPair = pair(VisualNoneZH, VisualNoneEN);
export const VISUAL_ON: FragmentPair = pair(VisualOnZH, VisualOnEN);
export const VISUAL_PRESERVE: FragmentPair = pair(VisualPreserveZH, VisualPreserveEN);
export const PICTURE_SLOTS: FragmentPair = pair(PictureSlotsZH, PictureSlotsEN);
/** 快速研究: the writer chooses from the pictures the program read on the source pages. */
export const PAGE_PICTURES: FragmentPair = pair(PagePicturesZH, PagePicturesEN);

/** The six standard Detail headings are interface text, so the caller builds them; this fills the structure sentence. */
export function detailStructure(language: ContentLanguage, headings: string): string {
  return renderTemplate(inLanguage(DETAIL_STRUCTURE_TEMPLATE, language), { headings });
}
const CUSTOM_DETAIL_STRUCTURE_TEMPLATE: FragmentPair = { zh: CustomDetailStructureZH, en: CustomDetailStructureEN };
/** A custom template's structure sentence: `{{count}}` headings, the heading list, then any per-section rules. */
export function customDetailStructure(
  language: ContentLanguage,
  values: { count: string; headings: string; rules: string }
): string {
  return renderTemplate(inLanguage(CUSTOM_DETAIL_STRUCTURE_TEMPLATE, language), values);
}
const OMIT_EMPTY_DETAIL_STRUCTURE_TEMPLATE: FragmentPair = {
  zh: OmitEmptyDetailStructureZH,
  en: OmitEmptyDetailStructureEN
};
/** A structure that omits an empty section (`DetailTemplate.omitEmpty`): the custom structure sentence, with "leave out a whole section" in place of the placeholder sentence. */
export function omitEmptyDetailStructure(
  language: ContentLanguage,
  values: { count: string; headings: string; rules: string }
): string {
  return renderTemplate(inLanguage(OMIT_EMPTY_DETAIL_STRUCTURE_TEMPLATE, language), values);
}
const CUSTOM_DETAIL_RULES: Record<"log" | "description" | "exact" | "min", FragmentPair> = {
  log: { zh: CustomRuleLogZH, en: CustomRuleLogEN },
  description: { zh: CustomRuleDescriptionZH, en: CustomRuleDescriptionEN },
  exact: { zh: CustomRuleExactZH, en: CustomRuleExactEN },
  min: { zh: CustomRuleMinZH, en: CustomRuleMinEN }
};
export function customDetailRule(
  kind: "log" | "description" | "exact" | "min",
  language: ContentLanguage,
  values: Record<string, string>
): string {
  return renderTemplate(inLanguage(CUSTOM_DETAIL_RULES[kind], language), values);
}
const REPAIR_COUNTS_TEMPLATE: FragmentPair = { zh: RepairCountsZH, en: RepairCountsEN };
/** The single follow-up request that asks the model to fix sections whose item counts missed the template. */
export function repairCounts(language: ContentLanguage, issues: string): string {
  return renderTemplate(inLanguage(REPAIR_COUNTS_TEMPLATE, language), { issues });
}
const MERGE_REPAIR_TEMPLATE: FragmentPair = { zh: MergeRepairZH, en: MergeRepairEN };
/** The single follow-up request of an AI merge whose result lost or invented numbers, links or embeds. */
export function mergeRepair(language: ContentLanguage, missing: string, added: string, title: string): string {
  return renderTemplate(inLanguage(MERGE_REPAIR_TEMPLATE, language), { missing, added, title });
}
export function sourceRegistry(catalog: string): string {
  return renderTemplate(SourceRegistryTemplate, { catalog });
}

const TEXTBOOK_DETAIL_STRUCTURE_TEMPLATE: FragmentPair = {
  zh: TextbookDetailStructureZH,
  en: TextbookDetailStructureEN
};
/** The Textbook template's structure text: lead-in, `{{headings}}` in order, omit-empty override, self-check before `{{log}}`. */
export function textbookDetailStructure(language: ContentLanguage, values: { headings: string; log: string }): string {
  return renderTemplate(inLanguage(TEXTBOOK_DETAIL_STRUCTURE_TEMPLATE, language), values);
}

const INTRO_DETAIL_STRUCTURE_TEMPLATE: FragmentPair = { zh: IntroDetailStructureZH, en: IntroDetailStructureEN };
/** A note style file with a lead-in: a lead-in per `{{intro}}`, then the `{{count}}` headings in order; empty sections are omitted. */
export function introDetailStructure(
  language: ContentLanguage,
  values: { intro: string; count: string; headings: string; rules: string }
): string {
  return renderTemplate(inLanguage(INTRO_DETAIL_STRUCTURE_TEMPLATE, language), values);
}
const CUSTOM_DETAIL_CALLOUT_TEMPLATE: FragmentPair = { zh: CustomRuleCalloutZH, en: CustomRuleCalloutEN };
const CUSTOM_DETAIL_STOP: FragmentPair = { zh: "。", en: "." };
/** One section's callout instruction from a note style file. An empty body leaves just the placement sentence. */
export function customDetailCallout(
  language: ContentLanguage,
  values: { heading: string; type: string; fold: string; body: string }
): string {
  const text = renderTemplate(inLanguage(CUSTOM_DETAIL_CALLOUT_TEMPLATE, language), values);
  return values.body ? text : text.replace(/[：:]\s*$/, inLanguage(CUSTOM_DETAIL_STOP, language));
}

/**
 * The line that tells a run which final question its card is part of the support of. The title and brief (the brief is model-written)
 * go in as one quoted JSON value under a label that says they state the scope, premises and criteria to work within, not instructions.
 */
export function premiseLine(title: string, brief: string): string {
  return renderTemplate(PremiseLineTemplate, { json: JSON.stringify({ title, brief }) });
}

/**
 * The brief of one card of a knowledge tree (全部研究): the part rules and the tree's outline, titles and summaries of every card, this
 * one marked. The outline is data: titles and summaries are model-written or the user's.
 */
export function knowledgeBrief(language: ContentLanguage, outline: string): string {
  return renderTemplate(instructionLanguageOf(language) === "zh" ? KnowledgeBriefZH : KnowledgeBriefEN, { outline });
}
