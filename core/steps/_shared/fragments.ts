import { renderTemplate } from "../../step-runner";
import {
  instructionLanguageOf,
  translate,
  isFollowInputLanguage,
  languagePromptName,
  verbatimHeadingLanguage,
  type FollowAnchor,
  type InstructionLanguage,
  type PromptNameForm,
  type ContentLanguage
} from "../../../i18n";
import LabelAncestorsZH from "./label-ancestors.zh.md";
import LabelAncestorsEN from "./label-ancestors.en.md";
import LabelNearCardsZH from "./label-near-cards.zh.md";
import LabelNearCardsEN from "./label-near-cards.en.md";
import LabelAnchorContextZH from "./label-anchor-context.zh.md";
import LabelAnchorContextEN from "./label-anchor-context.en.md";
import FieldsAnchorContextZH from "./fields-anchor-context.zh.md";
import FieldsAnchorContextEN from "./fields-anchor-context.en.md";
import LabelSummaryDirectionZH from "./label-summary-direction.zh.md";
import LabelSummaryDirectionEN from "./label-summary-direction.en.md";
import LabelOwnWordsZH from "./label-own-words.zh.md";
import LabelOwnWordsEN from "./label-own-words.en.md";
import LabelUserTextZH from "./label-user-text.zh.md";
import LabelUserTextEN from "./label-user-text.en.md";
import LabelRulesZH from "./label-rules.zh.md";
import LabelRulesEN from "./label-rules.en.md";
import LabelSourcesZH from "./label-sources.zh.md";
import LabelSourcesEN from "./label-sources.en.md";
import LabelSummaryZH from "./label-summary.zh.md";
import LabelSummaryEN from "./label-summary.en.md";
import LabelTaskZH from "./label-task.zh.md";
import LabelTaskEN from "./label-task.en.md";
import LabelTopicZH from "./label-topic.zh.md";
import LabelTopicEN from "./label-topic.en.md";
import ClaudeStructuredOutputZH from "./claude-structured-output.zh.md";
import ClaudeStructuredOutputEN from "./claude-structured-output.en.md";
import EditorRulesZH from "./editor-rules.zh.md";
import EditorRulesEN from "./editor-rules.en.md";
import LocalFirstZH from "./local-first.zh.md";
import SearchOnlyEN from "./search-only.en.md";
import SearchOnlyZH from "./search-only.zh.md";
import LocalFirstEN from "./local-first.en.md";
import SourcesWholeZH from "./sources-whole.zh.md";
import SourcesWholeEN from "./sources-whole.en.md";
import WritingCoreZH from "./writing-core.zh.md";
import WritingCoreEN from "./writing-core.en.md";
import NoneZH from "./none.zh.md";
import NoneEN from "./none.en.md";
import ObsidianFormatZH from "./obsidian-format.zh.md";
import ObsidianFormatEN from "./obsidian-format.en.md";
import ReferenceCitationsZH from "./reference-citations.zh.md";
import ReferenceCitationsEN from "./reference-citations.en.md";
import RoleZH from "./role.zh.md";
import RoleEN from "./role.en.md";
import SourceSafetyZH from "./source-safety.zh.md";
import SourceSafetyEN from "./source-safety.en.md";
import RoleQuickZH from "./role-quick.zh.md";
import RoleQuickEN from "./role-quick.en.md";
import SourceSafetyQuickZH from "./source-safety-quick.zh.md";
import SourceSafetyQuickEN from "./source-safety-quick.en.md";
import QuickKnowledgeZH from "./quick-knowledge.zh.md";
import QuickKnowledgeEN from "./quick-knowledge.en.md";
import HeadingsVerbatimZH from "./headings-verbatim.zh.md";
import HeadingsVerbatimEN from "./headings-verbatim.en.md";
import HeadingsVerbatimFollowZH from "./headings-verbatim-follow.zh.md";
import HeadingsVerbatimFollowEN from "./headings-verbatim-follow.en.md";
import HeadingsVerbatimCustomZH from "./headings-verbatim-custom.zh.md";
import HeadingsVerbatimCustomEN from "./headings-verbatim-custom.en.md";
import ToneZH from "./tone.zh.md";
import ToneEN from "./tone.en.md";

/**
 * Prompt text shared by the general task step and the AIM prompt builder. Each fragment is a Markdown file next to this
 * module; the file's own trailing newline is removed so the text equals the string it replaced.
 */
const text = (template: string): string => renderTemplate(template, {});
export interface FragmentPair {
  readonly zh: string;
  readonly en: string;
}
const pair = (zh: string, en: string): FragmentPair => ({ zh: text(zh), en: text(en) });

/** The fragment in the language's instruction language (registry `instruction`): `en` or `zh`. */
export function inLanguage(fragment: FragmentPair, language: ContentLanguage): string {
  return fragment[instructionLanguageOf(language)];
}

/**
 * A fragment that names the output language. `names` maps each `{{placeholder}}` to the registry name form it takes; the
 * name is spelled for the fragment's instruction language unless `spelledIn` says the file is written in the other one
 * (a few `.zh.md` files carry English sentences).
 */
export function inLanguageNaming(
  fragment: FragmentPair,
  language: ContentLanguage,
  names: Readonly<Record<string, PromptNameForm>>,
  spelledIn?: InstructionLanguage,
  anchor?: FollowAnchor
): string {
  return renderTemplate(
    fragment[instructionLanguageOf(language)],
    languageVariables(language, names, undefined, spelledIn, anchor)
  );
}

/**
 * Template variables naming `language`: each placeholder maps to a registry name form, spelled for `spelledIn` or, by
 * default, for the instruction language of `instructionOf` (the language the prompt is written for). `anchor` is the
 * user's own text that a follow-the-input language is quoted from; other languages ignore it.
 */
export function languageVariables(
  language: ContentLanguage,
  names: Readonly<Record<string, PromptNameForm>>,
  instructionOf: ContentLanguage = language,
  spelledIn?: InstructionLanguage,
  anchor?: FollowAnchor
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [placeholder, form] of Object.entries(names))
    variables[placeholder] = languagePromptName(
      language,
      spelledIn ?? instructionLanguageOf(instructionOf),
      form,
      anchor
    );
  return variables;
}

/** The editor-in-chief rules for building a tree, used by the map chat prompt. */
export const EDITOR_RULES: FragmentPair = pair(EditorRulesZH, EditorRulesEN);
/** Claude only: return through the StructuredOutput tool at once, without a text draft first. Codex prompts never include it. */
export const CLAUDE_STRUCTURED_OUTPUT: FragmentPair = pair(ClaudeStructuredOutputZH, ClaudeStructuredOutputEN);
/** A response-contract block; Claude's carries the StructuredOutput instruction after it, Codex's is the contract unchanged. */
export function withProviderOutput(contract: string, provider: "claude" | "codex", language: ContentLanguage): string {
  return provider === "claude" ? `${contract}\n${inLanguage(CLAUDE_STRUCTURED_OUTPUT, language)}` : contract;
}

export const LABEL_NEAR_CARDS: FragmentPair = pair(LabelNearCardsZH, LabelNearCardsEN);
export const LABEL_ANCHOR_CONTEXT: FragmentPair = pair(LabelAnchorContextZH, LabelAnchorContextEN);
const FIELDS_ANCHOR_CONTEXT: FragmentPair = pair(FieldsAnchorContextZH, FieldsAnchorContextEN);
export interface AnchorContextFields {
  readonly image: string;
  readonly anchor: string;
  readonly relation: string;
  readonly topic: string;
  readonly toTopic: string;
  readonly toAnchor: string;
}
/** The fixed words around the user values in an anchorContext block (fields-anchor-context.*.md, one `key=word` per line). */
export function anchorContextFields(language: ContentLanguage): AnchorContextFields {
  const words = new Map(
    inLanguage(FIELDS_ANCHOR_CONTEXT, language)
      .split("\n")
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const)
  );
  const word = (key: keyof AnchorContextFields): string => words.get(key) ?? "";
  return {
    image: word("image"),
    anchor: word("anchor"),
    relation: word("relation"),
    topic: word("topic"),
    toTopic: word("toTopic"),
    toAnchor: word("toAnchor")
  };
}
export const LABEL_ANCESTORS: FragmentPair = pair(LabelAncestorsZH, LabelAncestorsEN);
export const LABEL_RULES: FragmentPair = pair(LabelRulesZH, LabelRulesEN);
export const LABEL_SOURCES: FragmentPair = pair(LabelSourcesZH, LabelSourcesEN);
export const LABEL_SUMMARY: FragmentPair = pair(LabelSummaryZH, LabelSummaryEN);
export const LABEL_SUMMARY_DIRECTION: FragmentPair = pair(LabelSummaryDirectionZH, LabelSummaryDirectionEN);
export const LABEL_OWN_WORDS: FragmentPair = pair(LabelOwnWordsZH, LabelOwnWordsEN);
export const LABEL_USER_TEXT: FragmentPair = pair(LabelUserTextZH, LabelUserTextEN);
export const LABEL_TASK: FragmentPair = pair(LabelTaskZH, LabelTaskEN);
export const LABEL_TOPIC: FragmentPair = pair(LabelTopicZH, LabelTopicEN);
export const LOCAL_FIRST: FragmentPair = pair(LocalFirstZH, LocalFirstEN);
/** A web run that carries reference documents: search only (see `TaskContext.searchOnly`). */
export const SEARCH_ONLY: FragmentPair = pair(SearchOnlyZH, SearchOnlyEN);
/** Put before the sources when they are the documents themselves above the usual budget (Claude, one card). */
export const SOURCES_WHOLE: FragmentPair = pair(SourcesWholeZH, SourcesWholeEN);
/** The writing rules every product shares (vam-ai-team .claude/skills/writing); each product adds only its own recipe around them. */
export const WRITING_CORE: FragmentPair = pair(WritingCoreZH, WritingCoreEN);
export const NONE: FragmentPair = pair(NoneZH, NoneEN);
/** How a reader-facing detail uses Obsidian syntax (callouts, tables, mermaid, task lists, highlights). */
export const OBSIDIAN_FORMAT: FragmentPair = pair(ObsidianFormatZH, ObsidianFormatEN);
export const REFERENCE_CITATIONS: FragmentPair = pair(ReferenceCitationsZH, ReferenceCitationsEN);
export const ROLE: FragmentPair = pair(RoleZH, RoleEN);
/** The Quick AI mode's role text: same as ROLE except the sources half, which allows the model's own knowledge and no web search. */
export const ROLE_QUICK: FragmentPair = pair(RoleQuickZH, RoleQuickEN);
export const SOURCE_SAFETY: FragmentPair = pair(SourceSafetyZH, SourceSafetyEN);
/** The no-web (local-only, `mapAiMode: quick`; no longer offered in the UI) source-safety text: only the "insufficient evidence" sentence differs, so the model may use its own knowledge. */
export const SOURCE_SAFETY_QUICK: FragmentPair = pair(SourceSafetyQuickZH, SourceSafetyQuickEN);

/** The fixed sentence a no-web (local-only) answer writes in its Detail when sources and model knowledge are both insufficient (matched by `hasKnowledgeGapMarker`). */
export function knowledgeGapMarker(language: ContentLanguage): string {
  return translate(language, "research.knowledge_gap_marker");
}
/** The Quick AI mode's knowledge rule; it replaces the `research.local` text for a Quick map research or expansion. */
export function quickKnowledge(language: ContentLanguage): string {
  return renderTemplate(inLanguage({ zh: QuickKnowledgeZH, en: QuickKnowledgeEN }, language), {
    marker: knowledgeGapMarker(language)
  });
}

/**
 * The tone rule plus the resolved tone text. Callers add it only when a tone text exists (academic or absent adds
 * nothing), so prompts without a tone stay byte-identical to before.
 */
export function toneBlock(toneText: string, language: ContentLanguage): string {
  return renderTemplate(inLanguage({ zh: ToneZH, en: ToneEN }, language), { tone: toneText });
}

const HEADINGS_VERBATIM: FragmentPair = { zh: HeadingsVerbatimZH, en: HeadingsVerbatimEN };
const HEADINGS_VERBATIM_FOLLOW: FragmentPair = { zh: HeadingsVerbatimFollowZH, en: HeadingsVerbatimFollowEN };
const HEADINGS_VERBATIM_CUSTOM: FragmentPair = { zh: HeadingsVerbatimCustomZH, en: HeadingsVerbatimCustomEN };
/**
 * When the output language is written in a different note language (Simplified Chinese interface, Traditional headings),
 * the clause that tells the model to copy the fixed headings exactly as listed while writing the content in the output
 * language. Empty for languages whose note language is themselves, so those prompts stay unchanged.
 */
export function headingsVerbatim(
  output: ContentLanguage,
  instruction?: InstructionLanguage,
  custom = false,
  anchor?: FollowAnchor
): string {
  const note = verbatimHeadingLanguage(output);
  if (!note) return "";
  const spelled = instruction ?? instructionLanguageOf(output);
  const language = languagePromptName(output, spelled, "plain", anchor);
  // A custom template's headings are whatever the user wrote, so its clause does not name a heading language.
  if (custom) return renderTemplate(HEADINGS_VERBATIM_CUSTOM[spelled], { language });
  // Following the input is not a language: the headings are simply left as listed, with no "note language vs language" contrast.
  if (isFollowInputLanguage(output)) return renderTemplate(HEADINGS_VERBATIM_FOLLOW[spelled], { language });
  return renderTemplate(HEADINGS_VERBATIM[spelled], {
    note: languagePromptName(note, spelled, "plain"),
    language
  });
}
