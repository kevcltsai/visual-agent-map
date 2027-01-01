import type { ConclusionBase } from "../../conclusion-base";
import { answersDepthQuestion, researchGuidance } from "../../../ai/task-policy";
import type { BlockChoice, StyleSelection, TaskContext } from "../../../ai/types";
import { mayReturnVisualReferences, visualGuidance } from "../../../ai/visual-guidance";
import {
  detailStructurePrompt,
  isBuiltinTemplateId,
  standardTemplate,
  STANDARD_TEMPLATE_ID,
  textbookTemplate,
  TEXTBOOK_TEMPLATE_ID,
  type DetailTemplate
} from "../../../ai/detail-templates";
import { instructionLanguageOf, noteLanguageOf, type ContentLanguage, type FollowAnchor } from "../../../i18n";
import type { AiProviderId } from "../../../ai/providers/provider";
import { normalizeStyleContent } from "../../../ai/note-style-file";
import {
  BUILTIN_BLOCKS,
  builtinTemplateText,
  findBuiltinBlock,
  lookupBuiltinBlock,
  lookupBuiltinFormat,
  type BlockCategory
} from "../../blocks/builtin";
import { parseTemplateBlock, trimFormatBody, type TemplateNotice } from "../../blocks/template-block";
import type { NoteStyleIssue } from "../../../ai/note-style-file";
import {
  headingsVerbatim,
  inLanguage,
  LABEL_ANCESTORS,
  LABEL_ANCHOR_CONTEXT,
  LABEL_RULES,
  LABEL_SOURCES,
  LABEL_SUMMARY,
  LABEL_SUMMARY_DIRECTION,
  LABEL_TASK,
  LABEL_TOPIC,
  LABEL_OWN_WORDS,
  LABEL_USER_TEXT,
  LOCAL_FIRST,
  SEARCH_ONLY,
  NONE,
  OBSIDIAN_FORMAT,
  REFERENCE_CITATIONS,
  ROLE,
  ROLE_QUICK,
  SOURCE_SAFETY,
  SOURCE_SAFETY_QUICK,
  SOURCES_WHOLE,
  toneBlock,
  withProviderOutput
} from "../_shared/fragments";
import {
  PAGE_PICTURES,
  PICTURE_SLOTS,
  ADAPTIVE_DETAIL_STRUCTURE,
  aiDecidedSections,
  aiDecidedNames,
  AI_FOLLOWED_SECTIONS,
  customDetailCallout,
  customDetailStructure,
  customDetailRule,
  DEFAULT_TASK,
  detailStructure,
  CONFLICT_RULE,
  INTEGRATION_RULE,
  LABEL_DETAIL_FRESH,
  LABEL_ANCESTORS_PLAN,
  PLAN_CONFLICT_RULE,
  PLAN_TOP_VALUES,
  TITLE_CHECK,
  voiceBaseline,
  GENERAL_TASK,
  GENERAL_TASK_FRESH,
  GENERAL_TASK_TOP,
  JSON_CONTRACT,
  JSON_NOTE_PARENT,
  JSON_NOTE_VISUAL,
  JSON_CARD_POINTS,
  JSON_CARD_POINTS_TOP,
  JSON_PREVIEW,
  JSON_PREVIEW_POINTS,
  JSON_PREVIEW_TOP,
  LABEL_DETAIL,
  LABEL_DETAIL_TOP,
  LABEL_FINDINGS,
  LABEL_MAP_TREE,
  LABEL_NEAR_CARDS_WRITE,
  LABEL_LOOKUP,
  LABEL_PLAN_BRIEF,
  MAP_TREE_RULE,
  MERGE,
  omitEmptyDetailStructure,
  outputLanguage,
  DEEP_SUMMARY_RULE,
  DETAIL_SUMMARY_RULE,
  BASE_RULE,
  BASE_UNFOUND,
  BASE_DETAIL,
  BASE_EXAMPLES,
  LABEL_BASE,
  CHECK_ANSWER,
  PLAN_BRIEF_RULES,
  PLAN_FIGURES,
  SOURCE_QUOTES,
  CLAIMS,
  OWN_WORDS,
  RESEARCH_OUTLINE,
  SYNTHESIZE,
  SYNTHESIZE_FRESH,
  SYNTHESIZE_PLAN,
  SYNTHESIZE_PLAN_FRESH,
  SYNTHESIZE_PLAN_TOP,
  SYNTHESIZE_TOP,
  textbookDetailStructure
} from "./fragments";
import {
  isQuickTask,
  mapTreeWanted,
  pagePicturesWanted,
  nearCardsWanted,
  pictureSlotsWanted,
  cardPointsWanted,
  deepSummaryForm,
  summaryBase,
  checkAnswerWanted,
  unfoundWanted,
  outlineWanted,
  quickGuidance,
  readerFacingDetail,
  previewCoversExistingNote,
  sourceQuotesWanted,
  claimsWanted,
  wantsNotePreview
} from "./prompt-policy";
import { explainsCard } from "../../../ai/task-policy";
import { allowExplaining, LABEL_CONCEPTS } from "../card-question";
import { renderTemplate } from "../../step-runner";
import { pointsAim } from "../quick-points/step";
import SynthesizeOutlineLabelZH from "./synthesize-outline-label.zh.md";
import SynthesizeOutlineLabelEN from "./synthesize-outline-label.en.md";

/** Label (and rule) of the subtopic outline block; a synthesize prompt with an outline only. */
const LABEL_SYNTHESIZE_OUTLINE = {
  zh: renderTemplate(SynthesizeOutlineLabelZH, {}),
  en: renderTemplate(SynthesizeOutlineLabelEN, {})
};

/** Which task step a prompt is for; `default` is a request without a mode. */
export type PromptStep = "research" | "quick" | "synthesize" | "merge" | "default";

/** The zone of a template block a segment holds: its sections, or its format rules. */
export type BlockPart = "sections" | "format";

/** Where a piece of the prompt comes from: a style block, a fixed plugin part, the task's own input, or the blank line between parts. */
export type SegmentSource =
  | { kind: "block"; category: BlockCategory; id: string; part?: BlockPart }
  | { kind: "fixed"; id: string }
  | { kind: "input"; id: string }
  | { kind: "separator" };
export interface PromptSegment {
  readonly text: string;
  readonly source: SegmentSource;
}
/** The assembled prompt: `segments` joined are exactly `text`. */
export interface AssembledPrompt {
  readonly text: string;
  readonly segments: readonly PromptSegment[];
  /** Whether the style asks for charts: its sections or format rules hold a mermaid code block (never with the lean format). */
  readonly charts: boolean;
  /** Template blocks that could not be read and were replaced by the built-in one for this prompt; empty normally. */
  readonly issues: readonly BlockIssue[];
  /** Remarks that change nothing in the prompt's use of the template, for example an old format rules zone that is not read. */
  readonly notices: readonly TemplateNotice[];
}

/** A block the assembler could not read: which one (and the file it came from, when known) and what is wrong, with its line. */
export type BlockIssue = NoteStyleIssue & { category: "template"; id: string; fileName?: string };

export interface AssembleOptions {
  /** Test injection: block bodies by `category/id` (a template's body is its whole text); the real path uses the built-in registry only. */
  readonly blocks?: Readonly<Record<string, (language: ContentLanguage) => string>>;
}

const CUSTOM_LEGACY_TONE = "custom-legacy";
const DEFAULT_TONE = "academic";
const TONE_MARKER = "\u0000tone\u0000";

export function promptStepOf(context: TaskContext): PromptStep {
  if (isQuickTask(context)) return "quick";
  switch (context.mode) {
    case "task":
      return "research";
    case "synthesize":
    case "merge":
      return context.mode;
    default:
      return "default";
  }
}

const isGeneralStep = (step: PromptStep, context: TaskContext): boolean =>
  step === "research" || (step === "quick" && context.mode === "task");

/**
 * Which of the two list fields the prompt asks for. The response schema reads the same answer (`taskResponseShape`): a field the
 * schema requires but the prompt never names is left out by some models, and the CLI then makes them write the whole note again.
 */
export function replyFieldsOf(context: TaskContext): { suggestions: boolean; visualReferences: boolean } {
  return {
    suggestions: !isGeneralStep(promptStepOf(context), context),
    visualReferences: mayReturnVisualReferences(context)
  };
}

/** The tone choice a tone text stands for: nothing is academic rigor, a built-in tone's text is that tone, any other text is sent as written. */
export function toneChoiceFromText(toneText: string | undefined, language: ContentLanguage): BlockChoice {
  const builtinTone = toneText
    ? ["plain", "magazine", "picture-book", "summary", "guide", "auto"].find(
        id => lookupBuiltinBlock("tone", id, language) === toneText
      )
    : undefined;
  return !toneText
    ? { id: DEFAULT_TONE }
    : builtinTone
      ? { id: builtinTone }
      : { id: CUSTOM_LEGACY_TONE, body: toneText };
}

/** The choice today's request fields stand for: a template and a tone block, with the old style switches riding on the template. */
export function selectionFromContext(context: TaskContext, language: ContentLanguage): StyleSelection {
  const templateId = context.detailTemplate?.id ?? standardTemplate(noteLanguageOf(language)).id;
  return {
    template: {
      id: templateId,
      ...(context.detailFormat === "adaptive" ? { adaptive: true } : {})
    },
    tone: toneChoiceFromText(context.toneText, language)
  };
}

/** A piece of the sections text the template block owns: `rule` is the plugin's sentence that carries `text`, when it wraps it. */
interface OwnedText {
  readonly text: string;
  readonly rule?: string;
}

/** What the template choice contributes: its sections text. */
interface TemplateParts {
  readonly sections: string;
  /** The parts of `sections`, in order, that are the block's own words; the rest is the plugin's wrapper sentences. */
  readonly owned: readonly OwnedText[];
  /** Why the block was not used and the built-in one stands in; empty when the choice was used as written. */
  readonly issues: readonly BlockIssue[];
  readonly notices: readonly TemplateNotice[];
}

const headingOf = (name: string): string => `### ${name}`;
const descriptionRule = (section: DetailTemplate["sections"][number], language: ContentLanguage): OwnedText => ({
  text: section.description.trim(),
  rule: customDetailRule("description", language, {
    heading: headingOf(section.name),
    description: section.description.trim()
  })
});
const describedSections = (template: DetailTemplate, language: ContentLanguage): OwnedText[] =>
  template.sections.filter(section => section.description.trim()).map(section => descriptionRule(section, language));

/**
 * The sections text of a template that opens with its own words (a lead): the lead as written, then the plugin's fixed
 * structure text (heading list, count, update log, description, count and callout rules, heading-language clause), the
 * same as a template without a lead (decision 26). It never takes the Textbook id's own wording, because the lead is
 * the block's own words.
 */
function leadStructure(
  template: DetailTemplate,
  lead: string,
  language: ContentLanguage,
  anchor: FollowAnchor
): { sections: string; owned: OwnedText[] } {
  const rules: string[] = [];
  for (const section of template.sections) {
    const heading = headingOf(section.name);
    if (section.role === "log") rules.push(customDetailRule("log", language, { heading }));
    if (section.description.trim()) rules.push(descriptionRule(section, language).rule!);
    if (section.count)
      rules.push(customDetailRule(section.count.mode, language, { heading, n: String(section.count.n) }));
    for (const callout of section.callouts ?? [])
      rules.push(
        customDetailCallout(language, {
          heading,
          type: callout.type,
          fold: callout.fold,
          body: callout.body.replace(/(?:(?<!\s)\s+)?\n\s*/g, " ").trim()
        })
      );
  }
  const structure = (template.omitEmpty ? omitEmptyDetailStructure : customDetailStructure)(language, {
    count: String(template.sections.length),
    headings: template.sections.map(section => headingOf(section.name)).join(", "),
    rules: rules.length ? `\n${rules.join("\n")}` : ""
  });
  const verbatim = headingsVerbatim(language, undefined, !isBuiltinTemplateId(template.id), anchor);
  return {
    sections: [lead, structure, verbatim].filter(Boolean).join("\n"),
    owned: [{ text: lead }, ...describedSections(template, language)]
  };
}

/**
 * Resolves the template choice. A built-in template that is not modified (no body, or a body equal to the built-in
 * text) takes today's path: today's template object. A modified body goes through the parser and is
 * put together from what the text holds: a lead and the sections; the Textbook id has no part in it. The format rules are
 * a part of their own (`formatTextOf`).
 */
function templateParts(
  selection: StyleSelection,
  context: TaskContext,
  language: ContentLanguage,
  topicAnchor: FollowAnchor,
  options: AssembleOptions
): TemplateParts {
  const { id } = selection.template;
  const legacy = context.detailTemplate?.id === id;
  const body = selection.template.body ?? options.blocks?.[`template/${id}`]?.(language);
  // Without a body the id must be a built-in (or the request's own old template); a body may belong to any id.
  const builtin =
    legacy || body !== undefined
      ? BUILTIN_BLOCKS.find(block => block.category === "template" && block.id === id)
      : findBuiltinBlock("template", id);
  const unmodified =
    body === undefined ||
    (builtin !== undefined && normalizeStyleContent(body) === normalizeStyleContent(builtinTemplateText(id, language)));
  const structure = (template: DetailTemplate) =>
    detailStructurePrompt(template, language, headings => detailStructure(language, headings), topicAnchor);
  if (unmodified) {
    const today =
      context.detailTemplate ?? (id === "textbook" ? textbookTemplate : standardTemplate)(noteLanguageOf(language));
    const owned = describedSections(today, language);
    // Today's Textbook structure text is the text of its template block's lead.
    if (today.id === TEXTBOOK_TEMPLATE_ID && today.layout !== "intro") {
      const log = today.sections.find(section => section.role === "log") ?? today.sections[today.sections.length - 1];
      owned.unshift({
        text: textbookDetailStructure(language, {
          headings: today.sections.map(section => headingOf(section.name)).join(", "),
          log: headingOf(log.name)
        })
      });
    }
    return { sections: structure(today), owned, issues: [], notices: [] };
  }
  const parsed = parseTemplateBlock(body, { id, name: id });
  if (!parsed.ok) {
    // A block the user wrote that cannot be read: the built-in one stands in (the same id when it is a built-in, else
    // Standard) and the problem is reported with the prompt. The adaptive choice stays.
    const issues = parsed.issues.map((issue): BlockIssue => ({
      ...issue,
      category: "template",
      id,
      ...(selection.template.fileName ? { fileName: selection.template.fileName } : {})
    }));
    const fallbackId = BUILTIN_BLOCKS.some(block => block.category === "template" && block.id === id)
      ? id
      : STANDARD_TEMPLATE_ID;
    const { body: _body, fileName: _fileName, ...choice } = selection.template;
    const detailTemplate = context.detailTemplate?.id === id && fallbackId !== id ? undefined : context.detailTemplate;
    const fallback = templateParts(
      { ...selection, template: { ...choice, id: fallbackId } },
      { ...context, detailTemplate },
      language,
      topicAnchor,
      {}
    );
    return { ...fallback, issues, notices: [] };
  }
  // The request's own old template object in the intro layout (its lead-in is a sentence of the intro structure text) keeps
  // that structure text (decision 18 of ticket 06: the snapshots pin it).
  // This is a reference output of the old path: production never sends it (no code builds such a request; the upgrade
  // turns a lead-in into a block with a lead), and only tests/prompt-snapshots.cjs reaches it. Whether to keep the hook
  // and re-record those snapshots is the owner's decision at wrap-up.
  const introTemplate = legacy && context.detailTemplate?.layout === "intro" ? context.detailTemplate : undefined;
  // The request's own template says to omit empty sections (a built-in structure's flag): a body override of it keeps that.
  const parsedTemplate =
    legacy && context.detailTemplate?.omitEmpty ? { ...parsed.template, omitEmpty: true } : parsed.template;
  if (parsed.lead && !introTemplate)
    return {
      ...leadStructure(parsedTemplate, parsed.lead, language, topicAnchor),
      issues: [],
      notices: parsed.notices
    };
  // No lead: the standard wrapper sentence for the standard id, else the generic one. The generic one must not take the
  // Textbook id's fixed structure text, so a Textbook-named block is put together under a neutral id.
  const template =
    introTemplate ??
    (parsedTemplate.id === STANDARD_TEMPLATE_ID ? parsedTemplate : { ...parsedTemplate, id: `block-${id}` });
  return {
    sections: structure(template),
    owned: describedSections(template, language),
    issues: [],
    notices: parsed.notices
  };
}

/**
 * The format rules text of the selection. Without a format choice it is the Obsidian format fragment as it is (not
 * trimmed); a built-in id is looked up; a body loses its blank lines at both ends, and an empty result adds no text.
 */
function formatTextOf(selection: StyleSelection, language: ContentLanguage, options: AssembleOptions): string {
  const choice = selection.format;
  if (!choice) return inLanguage(OBSIDIAN_FORMAT, language);
  const body = choice.body ?? options.blocks?.[`format/${choice.id}`]?.(language);
  return body !== undefined ? trimFormatBody(body) : lookupBuiltinFormat(choice.id, language);
}

const CHART_BLOCK = "```mermaid";

/** Whether the style (sections and format rules) asks for a mermaid diagram; the lean format never does. */
export function chartsWanted(
  selection: StyleSelection,
  context: TaskContext,
  language: ContentLanguage,
  options: AssembleOptions = {}
): boolean {
  const parts = templateParts(selection, context, language, { kind: "topic", text: context.title }, options);
  return partsAskForCharts(
    parts,
    selection,
    formatTextOf(selection, language, options),
    context.aiSections === "decide"
  );
}

function partsAskForCharts(
  parts: TemplateParts,
  selection: StyleSelection,
  format: string,
  sectionsUndecided = false
): boolean {
  // The lean format draws no diagram, whatever the sections say.
  if (selection.format?.id === "lean" && selection.format.body === undefined) return false;
  // An adaptive detail, and one whose sections the AI still decides, has no fixed sections: only the format rules can ask for a chart.
  const sections = selection.template.adaptive || sectionsUndecided ? "" : parts.sections;
  return sections.includes(CHART_BLOCK) || format.includes(CHART_BLOCK);
}

const SUGGESTIONS_SHAPE = ',"suggestions":[{"title":"...","task":"...","contribution":"...","parentTitle":""}]';
const VISUAL_SHAPE =
  ',"visualReferences":[{"title":"...","imageUrl":"https://...","sourceUrl":"https://...","description":"...","palette":["navy","white"],"formula":"..."}]';
/**
 * The reply shape the task asks for. A field the mode never uses is left out (the parser needs only `summary` and `detail`):
 * a general task has no suggestions, and a task that cannot return pictures has no visualReferences.
 */
export function jsonContractFor(context: TaskContext, language: ContentLanguage): string {
  const { suggestions, visualReferences: visual } = replyFieldsOf(context);
  const template = inLanguage(JSON_CONTRACT, language);
  const english = template === JSON_CONTRACT.en;
  return renderTemplate(template, {
    shape: `${suggestions ? SUGGESTIONS_SHAPE : ""}${visual ? VISUAL_SHAPE : ""}`,
    notes: [
      visual ? inLanguage(JSON_NOTE_VISUAL, language) : "",
      suggestions ? inLanguage(JSON_NOTE_PARENT, language) : ""
    ]
      .filter(Boolean)
      .map(note => `${english ? " " : ""}${note.trim()}`)
      .join("")
  });
}

type Piece = readonly [string, SegmentSource];
const fixed = (text: string, id: string): Piece => [text, { kind: "fixed", id }];
const input = (text: string, id: string): Piece => [text, { kind: "input", id }];

/** The rule for the summary the card has, with what it needs for its examples and for a run that looked things up. */
function baseRule(base: ConclusionBase, unfound: boolean, language: ContentLanguage): string {
  const chinese = instructionLanguageOf(language) === "zh";
  const first = base.statements.length - base.examples + 1;
  const numbers = Array.from({ length: base.examples }, (_, index) => first + index).join(chinese ? "、" : ", ");
  return [
    inLanguage(BASE_RULE, language),
    ...(unfound ? [inLanguage(BASE_UNFOUND, language)] : []),
    ...(base.detail ? [inLanguage(BASE_DETAIL, language)] : []),
    ...(numbers ? [renderTemplate(inLanguage(BASE_EXAMPLES, language), { numbers })] : [])
  ].join(chinese ? "" : " ");
}

/**
 * Builds the regular task prompt from a style selection and the task's inputs. The parts and the empty-part layout are the
 * original builder's, so the default selection reproduces its text exactly; every part is also returned with its source.
 */
export function assembleTaskPrompt(
  selection: StyleSelection,
  step: PromptStep,
  context: TaskContext,
  language: ContentLanguage,
  provider: AiProviderId = "codex",
  options: AssembleOptions = {}
): AssembledPrompt {
  const bodyOf = (category: BlockCategory, id: string): string => {
    findBuiltinBlock(category, id);
    return options.blocks?.[`${category}/${id}`]?.(language) ?? lookupBuiltinBlock(category, id, language);
  };
  const updateMode = context.updateMode ?? "merge";
  const isGeneral = isGeneralStep(step, context);
  const modeFragment = isGeneral
    ? updateMode === "top"
      ? GENERAL_TASK_TOP
      : updateMode === "fresh"
        ? GENERAL_TASK_FRESH
        : GENERAL_TASK
    : step === "synthesize"
      ? updateMode === "top"
        ? context.planBrief
          ? SYNTHESIZE_PLAN_TOP
          : SYNTHESIZE_TOP
        : updateMode === "fresh"
          ? context.planBrief
            ? SYNTHESIZE_PLAN_FRESH
            : SYNTHESIZE_FRESH
          : context.planBrief
            ? SYNTHESIZE_PLAN
            : SYNTHESIZE
      : step === "merge"
        ? MERGE
        : DEFAULT_TASK;
  const quick = step === "quick";
  const none = inLanguage(NONE, language);
  const topicAnchor: FollowAnchor = { kind: "topic", text: context.title };
  // The template choice is read once: its charts answer and issues come from the same (possibly fallback) parts.
  const parts = templateParts(selection, context, language, topicAnchor, options);
  const format = formatTextOf(selection, language, options);
  // Each element is a list of pieces; elements are joined by a blank line, and an empty element still takes its place.
  const elements: Piece[][] = [];
  // A card that is explained first: the program's own rules may not forbid the explanation. The user's texts and blocks stay as written.
  const explains = explainsCard(context);
  const add = (...pieces: Piece[]) =>
    elements.push(
      explains
        ? pieces.map(([text, source]): Piece => [
            source.kind === "fixed" ? allowExplaining(text, language) : text,
            source
          ])
        : pieces
    );
  // The AI decides the sections (decide) or keeps the note's own (follow): the six standard headings are not the rule.
  const sectionsOpen =
    (context.aiSections === "decide" && isGeneral) ||
    (context.aiSections === "follow" && (isGeneral || step === "synthesize"));
  add(fixed(outputLanguage(language, topicAnchor, !sectionsOpen), "output-language"));
  add(fixed(inLanguage(quick ? ROLE_QUICK : ROLE, language), "role"));
  add(fixed(inLanguage(quick ? SOURCE_SAFETY_QUICK : SOURCE_SAFETY, language), "source-safety"));
  add(fixed(context.sourceContext ? inLanguage(REFERENCE_CITATIONS, language) : "", "reference-citations"));
  add(
    fixed(
      context.sourceContext && context.researchMode !== "local" && !context.lookup
        ? inLanguage(LOCAL_FIRST, language)
        : "",
      "local-first"
    )
  );
  if (context.searchOnly) add(fixed(inLanguage(SEARCH_ONLY, language), "search-only"));
  const jsonContract = jsonContractFor(context, language);
  add(fixed(withProviderOutput(jsonContract, provider, language), "json-contract"));
  // Research editor: the figures this card owns are reported in an optional `figures` array (the schema carries the field only then).
  const figureNames = context.planFigureNames ?? [];
  if (figureNames.length)
    add(
      fixed(
        inLanguage(PLAN_FIGURES, language).replace("<<names>>", () => JSON.stringify([...figureNames])),
        "plan-figures"
      )
    );
  if (sourceQuotesWanted(context)) add(fixed(inLanguage(SOURCE_QUOTES, language), "source-quotes"));
  if (claimsWanted(context)) {
    add(fixed(inLanguage(CLAIMS, language), "claims"));
    add(fixed(inLanguage(OWN_WORDS, language), "own-words"));
  }
  if (wantsNotePreview(context))
    add(
      previewCoversExistingNote(context)
        ? fixed(inLanguage(JSON_PREVIEW_TOP, language), "json-preview-top")
        : answersDepthQuestion(context)
          ? fixed(inLanguage(JSON_PREVIEW_POINTS, language), "json-preview-points")
          : fixed(inLanguage(JSON_PREVIEW, language), "json-preview")
    );
  if (cardPointsWanted(context))
    add(
      fixed(
        [
          renderTemplate(inLanguage(JSON_CARD_POINTS, language), { aim: pointsAim(language) }).trimEnd(),
          ...(previewCoversExistingNote(context) ? [inLanguage(JSON_CARD_POINTS_TOP, language)] : [])
        ].join("\n"),
        "json-card-points"
      )
    );
  {
    const body = selection.tone.body ?? bodyOf("tone", selection.tone.id);
    // An empty tone body (academic rigor) adds nothing, not even the tone rule sentence.
    if (body) {
      const block: SegmentSource = { kind: "block", category: "tone", id: selection.tone.id };
      const [before, after] = toneBlock(TONE_MARKER, language).split(TONE_MARKER);
      add(fixed(before ?? "", "tone-rule"), [body, block], fixed(after ?? "", "tone-rule"));
    }
  }
  // The writing baseline every voice shares follows the voice text.
  add(fixed(voiceBaseline(language), "voice-baseline"));
  // Research in a merge update adds the conflict rule; top and fresh have their own mode text (the rest is unchanged).
  // A planned run writes each figure once with this run's value, so it gets its own rule instead of the keep-both one.
  // An integration adds the integration rule last in every mode (unplanned, it replaces the conflict rule in a merge).
  const planned = !!context.planBrief;
  if (step === "synthesize") {
    const plannedRule =
      planned && updateMode === "merge"
        ? fixed(`\n\n${inLanguage(PLAN_CONFLICT_RULE, language)}`, "conflict-rule")
        : planned && updateMode === "top"
          ? fixed(`\n\n${inLanguage(PLAN_TOP_VALUES, language)}`, "plan-top-values")
          : null;
    add(
      fixed(inLanguage(modeFragment, language), "step"),
      ...(plannedRule ? [plannedRule] : []),
      fixed(`\n\n${inLanguage(INTEGRATION_RULE, language)}`, "integration-rule")
    );
  } else if (isGeneral && updateMode === "merge")
    add(
      fixed(inLanguage(modeFragment, language), "step"),
      fixed(`\n\n${inLanguage(planned ? PLAN_CONFLICT_RULE : CONFLICT_RULE, language)}`, "conflict-rule")
    );
  else if (planned && isGeneral && updateMode === "top")
    add(
      fixed(inLanguage(modeFragment, language), "step"),
      fixed(`\n\n${inLanguage(PLAN_TOP_VALUES, language)}`, "plan-top-values")
    );
  else add(fixed(inLanguage(modeFragment, language), "step"));
  if (isGeneral && context.titleCheck) add(fixed(`\n\n${inLanguage(TITLE_CHECK, language)}`, "title-check"));
  const pieces: Piece[][] = [];
  // "AI suggested" (trusted context flag): the AI decides the sections of a first research, in place of the template's.
  const aiDecides = context.aiSections === "decide" && isGeneral;
  if (selection.template.adaptive)
    pieces.push([fixed(inLanguage(ADAPTIVE_DETAIL_STRUCTURE, language), "adaptive-detail-structure")]);
  else if (aiDecides)
    pieces.push([
      fixed(
        [
          aiDecidedSections(language, {
            outlined: !!context.lookup?.outlined,
            plain: context.writingCore === true,
            pictures: pictureSlotsWanted(context) ? "searched" : pagePicturesWanted(context) ? "listed" : "none",
            // The plugin writes the update log of a whole rewrite.
            log: updateMode !== "fresh"
          }),
          aiDecidedNames(language, { kind: "topic", text: context.title })
        ]
          .filter(Boolean)
          .join("\n"),
        "ai-decided-sections"
      )
    ]);
  else pieces.push(sectionPieces(parts, selection.template.id));
  if (context.aiSections === "follow" && (isGeneral || step === "synthesize"))
    pieces.push([fixed(inLanguage(AI_FOLLOWED_SECTIONS, language), "ai-followed-sections")]);
  // A merge keeps the sources' own formatting; the syntax suggestions would invite callouts the sources lack.
  if (readerFacingDetail(context) && step !== "merge") {
    const text = format;
    if (text) pieces.push([[text, { kind: "block", category: "template", id: selection.template.id, part: "format" }]]);
  }
  add(...withSeparators(pieces));
  add(fixed(quick ? quickGuidance(context, language) : researchGuidance(context, language), "research-guidance"));
  if (mapTreeWanted(context)) add(fixed(inLanguage(MAP_TREE_RULE, language), "map-tree-rule"));
  if (outlineWanted(context)) add(fixed(inLanguage(RESEARCH_OUTLINE, language), "research-outline"));
  for (const guidance of visualGuidance(context, language)) add(fixed(guidance, "visual-guidance"));
  if (pictureSlotsWanted(context)) add(fixed(inLanguage(PICTURE_SLOTS, language), "picture-slots"));
  if (pagePicturesWanted(context)) add(fixed(inLanguage(PAGE_PICTURES, language), "page-pictures"));
  const deepForm = deepSummaryForm(context);
  if (deepForm === "points") add(fixed(inLanguage(DEEP_SUMMARY_RULE, language), "deep-summary-rule"));
  if (deepForm === "paragraph") add(fixed(inLanguage(DETAIL_SUMMARY_RULE, language), "detail-summary-rule"));
  const base = summaryBase(context);
  if (base) add(fixed(baseRule(base, unfoundWanted(context), language), "base-rule"));
  if (checkAnswerWanted(context)) add(fixed(inLanguage(CHECK_ANSWER, language), "check-answer"));
  if (context.planBrief) add(fixed(inLanguage(PLAN_BRIEF_RULES, language), "plan-brief-rules"));
  if (context.today) add(fixed(`Today's date: ${context.today}.`, "today"));
  add(input(`${inLanguage(LABEL_TOPIC, language)}:\n${context.title}`, "topic"));
  // The card's own summary is numbered, for the reply to say what it changed. Elsewhere a planned run, whose planner has read every summary, leaves it out (a 深摘要 is kept up to date, so it stays).
  if (base)
    add(
      input(
        `${inLanguage(LABEL_BASE, language)}:\n${base.statements.map((line, index) => `${index + 1}. ${line}`).join("\n")}`,
        "summary"
      )
    );
  else if (!planned || deepForm) add(input(`${inLanguage(LABEL_SUMMARY, language)}:\n${context.summary}`, "summary"));
  // A fresh integration shows the old note as one source among others; a fresh research still hides it.
  const freshSynthesis = updateMode === "fresh" && step === "synthesize";
  const detailLabel =
    updateMode === "top" && (isGeneral || step === "synthesize")
      ? LABEL_DETAIL_TOP
      : freshSynthesis
        ? LABEL_DETAIL_FRESH
        : LABEL_DETAIL;
  const hideDetail = updateMode === "fresh" && (isGeneral || (step === "synthesize" && !context.detail));
  add(input(!hideDetail ? `${inLanguage(detailLabel, language)}:\n${context.detail || none}` : "", "detail"));
  add(input(`${inLanguage(LABEL_RULES, language)}:\n${context.rules || none}`, "rules"));
  add(
    input(
      context.workingFindings ? `${inLanguage(LABEL_FINDINGS, language)}:\n${context.workingFindings}` : "",
      "findings"
    )
  );
  add(
    input(
      context.sourceContext
        ? `${context.sourcesWhole ? `${inLanguage(SOURCES_WHOLE, language)}\n\n` : ""}${inLanguage(LABEL_SOURCES, language)}:\n${context.sourceContext}`
        : "",
      "sources"
    )
  );
  // The look-up is trusted by origin (the program cleaned it and kept only addresses its web events show), but its words are still data.
  if (context.lookup?.text) add(input(`${inLanguage(LABEL_LOOKUP, language)}:\n${context.lookup.text}`, "lookup"));
  if (context.userTexts) add(input(`${inLanguage(LABEL_USER_TEXT, language)}:\n${context.userTexts}`, "user-texts"));
  if (context.ownWords) add(input(`${inLanguage(LABEL_OWN_WORDS, language)}:\n${context.ownWords}`, "own-words"));
  if (context.summaryDirections)
    add(input(`${inLanguage(LABEL_SUMMARY_DIRECTION, language)}:\n${context.summaryDirections}`, "summary-directions"));
  if (context.anchorContext)
    add(input(`${inLanguage(LABEL_ANCHOR_CONTEXT, language)}:\n${context.anchorContext}`, "anchor-context"));
  add(
    input(
      planned
        ? `${inLanguage(LABEL_ANCESTORS_PLAN, language)}:\n${context.ancestorPath || none}`
        : `${inLanguage(LABEL_ANCESTORS, language)}:\n${context.ancestors || none}`,
      "ancestors"
    )
  );
  if (explains && context.conceptCards)
    add(input(`${inLanguage(LABEL_CONCEPTS, language)}:\n${context.conceptCards}`, "concept-cards"));
  if (mapTreeWanted(context)) add(input(`${inLanguage(LABEL_MAP_TREE, language)}:\n${context.mapTree}`, "map-tree"));
  if (nearCardsWanted(context))
    add(input(`${inLanguage(LABEL_NEAR_CARDS_WRITE, language)}:\n${context.nearCards}`, "near-cards"));
  if (step === "synthesize" && context.subtreeOutline)
    add(input(`${inLanguage(LABEL_SYNTHESIZE_OUTLINE, language)}:\n${context.subtreeOutline}`, "subtree-outline"));
  if (context.planBrief) add(input(`${inLanguage(LABEL_PLAN_BRIEF, language)}:\n${context.planBrief}`, "plan-brief"));
  add(input(`${inLanguage(LABEL_TASK, language)}:\n${context.task}`, "task"));

  const segments: PromptSegment[] = [];
  elements.forEach((pieces, index) => {
    if (index > 0) segments.push({ text: "\n\n", source: { kind: "separator" } });
    for (const [text, source] of pieces) if (text) segments.push({ text, source });
  });
  return {
    text: segments.map(segment => segment.text).join(""),
    segments,
    charts: partsAskForCharts(parts, selection, format, context.aiSections === "decide" && isGeneral),
    issues: parts.issues,
    notices: parts.notices
  };
}

/**
 * The sections text as pieces: the block's own words (lead, descriptions) are block segments, the plugin's wrapper
 * sentences between them are fixed segments. The text is the same; only the cut differs.
 */
function sectionPieces(parts: TemplateParts, id: string): Piece[] {
  const text = parts.sections;
  const block = (part: string): Piece => [part, { kind: "block", category: "template", id, part: "sections" }];
  const pieces: Piece[] = [];
  let cursor = 0;
  for (const item of parts.owned) {
    if (!item.text) continue;
    const at = text.indexOf(item.rule ?? item.text, cursor);
    if (at < 0) continue;
    const start = item.rule ? at + item.rule.lastIndexOf(item.text) : at;
    if (start > cursor) pieces.push(fixed(text.slice(cursor, start), "detail-structure"));
    pieces.push(block(item.text));
    cursor = start + item.text.length;
  }
  if (!pieces.length) return [block(text)];
  if (cursor < text.length) pieces.push(fixed(text.slice(cursor), "detail-structure"));
  return pieces;
}

/** The groups of one element joined by the sections-to-format blank line. */
function withSeparators(groups: Piece[][]): Piece[] {
  return groups.flatMap((group, index): Piece[] => (index > 0 ? [["\n\n", { kind: "separator" }], ...group] : group));
}
