import type { ChosenPicture, PagePicture } from "../core/page-pictures";
import type { PictureSlot } from "../core/picture-slots";
import type { CountIssue, DetailTemplate } from "./detail-templates";
import type { ContentLanguage } from "../i18n";
import type { ReferenceGroup } from "./reference-types";
import type { UpdateMode } from "./note-style-recipe";
import type { AdmissionContext } from "../core/admission";
import type { ResearchProofOutcome } from "../core/steps/research-proof/outcome";
import type { ResearchImageOutcome } from "../core/steps/research-image/outcome";

export type ReasoningLevel = "low" | "medium" | "high";
export type ResearchMode = "local" | "research";
export type ResearchDepth = "fast" | "normal" | "deep";
export type VisualMode = "auto" | "on" | "off";
/** Standard research only: "on" asks for 1–2 opened YouTube videos, "off" asks for none and drops new embeds; absent adds no instruction and keeps the existing filter. */
export type VideoMode = "on" | "off";
/** The map's two AI modes: Quick (no web, the model's own knowledge) and Standard (web, images). The helpers live next to the map view's dialogs. */
export type MapAiMode = "quick" | "standard";
/** One chosen block. `body` is an inline text for a block outside the registry (a tone text from an old style file). */
export interface BlockChoice {
  readonly id: string;
  readonly body?: string;
  /** The file the body was read from, named in an issue when the body cannot be read. */
  readonly fileName?: string;
}
export interface StyleSelection {
  /**
   * `body` is the sections text when the choice is not the unchanged built-in (a format rules zone in it is not read). `adaptive`: the detail has no fixed sections, the plugin's adaptive structure text stands in for the
   * sections.
   */
  readonly template: BlockChoice & {
    readonly adaptive?: boolean;
  };
  /** Academic rigor (the empty tone) is the default. */
  readonly tone: BlockChoice;
  /**
   * The format rules: a built-in id (standard, lean, rich), or a `body` (a format rules file, blank lines at both ends
   * removed; an empty body adds no format text). Absent is the standard format.
   */
  readonly format?: BlockChoice;
}
export interface VisualReference {
  title: string;
  imageUrl: string;
  sourceUrl: string;
  description: string;
  palette: string[];
  formula: string;
}

export interface Suggestion {
  title: string;
  task: string;
  contribution: string;
  parentTitle?: string;
  thinkingOriginBaseline?: string;
}
/** One proposal to improve the map as the card research reply wrote it: refs are the tree's own (n1, n2…), unchecked. */
export interface TreeProposalDraft {
  kind: "merge" | "split" | "move" | "add";
  ref: string;
  toRef: string;
  titles: string[];
  reason: string;
}
export type AiTaskKind = "task" | "synthesize" | "merge";
/** One figure a research card reported for the plan it owns. */
export interface PlanFigureReport {
  name: string;
  value: string;
  note: string;
}
export interface ResearchSwitches {
  web: boolean;
  charts: boolean;
  /** 「先做企劃再查」 is on for this run; absent: off. */
  plan?: boolean;
  /** 快速研究 pressed by the user: its brief notes get the chart step too (a new card's overview does not); absent: off. */
  briefCharts?: boolean;
  /** 快速研究 pressed by the user, with finding pictures on: pictures of the pages its search found may be used; absent: off. */
  briefPictures?: boolean;
  /** 快速研究 with the user's 「寫完自動核對」 on: its notes are compared with the pages they cite, as a full research; absent: off. */
  briefProof?: boolean;
  /** The user asked for this run to be compared with its pages after it is written: 「再查一次」 of sentences without a source, or 「核對」 in the words of a chat message. */
  check?: true;
  /**
   * Each depth answers its own question (`Settings.depthQuestions`): 淺研究 what the title asks, looked up and written in one call,
   * 深度研究 what each side says, with no proofread after it; absent: off.
   */
  depthQuestions?: true;
}
/**
 * Whether the writer puts down what a comparison with the pages needs: a link beside each sentence, the page's own words, the claims.
 * A full research does unless it answers its own question, a quick one only when the user turned the check on.
 */
export const writesForCheck = (run: Pick<TaskContext, "researchDepth" | "switches">): boolean =>
  run.researchDepth !== "fast"
    ? run.switches?.depthQuestions !== true
    : run.switches?.briefProof === true && run.switches.web;
/**
 * Whether the text is compared with its pages as soon as it is written: only 淺研究 with 「寫完自動核對」 on, or when the user's press
 * asked for it (`check`). After any other 深度研究 the user decides, with 「核對」 (the owner, 2026-12-28).
 */
export const checksAfterWriting = (run: Pick<TaskContext, "researchDepth" | "switches">): boolean =>
  (run.researchDepth === "fast" || run.switches?.check === true) && writesForCheck(run);
export interface TaskContext {
  title: string;
  summary: string;
  /** The points in `summary` were written without looking anything up (core/unchecked-points.ts): a reply without points drops them. */
  uncheckedPoints?: true;
  rules: string;
  detail: string;
  task: string;
  ancestors: string;
  /**
   * The root and path titles of `ancestors`, one "- title" line each. Essential: the context builder never cuts them (it drops
   * the summaries in `ancestors` first) and rejects the request when they alone do not fit. Absent: `ancestors` stays all-optional.
   */
  ancestorPath?: string;
  /** Text nodes the user wrote under this topic (read-only context); empty or absent adds nothing to the prompt. */
  userTexts?: string;
  /**
   * The sentences the user wrote in this card. The program puts back every one the answer leaves out, so the model need not write them
   * again; empty or absent adds nothing.
   */
  ownWords?: string;
  /** Summary brackets under this topic: framed child titles and the user's conclusion text, read-only; empty or absent adds nothing. */
  summaryDirections?: string;
  /**
   * Anchors of annotated images that relate to this topic (built by the map's anchor-context module): user-written, unverified,
   * read-only data, never a source to cite. Research and expand only; empty or absent adds nothing.
   */
  anchorContext?: string;
  /**
   * The research editor's division-of-labour text for this card (built by core/research-plan): trusted-format data, counted in the
   * budget and never cut. Empty or absent adds nothing.
   */
  planBrief?: string;
  /**
   * Trusted (never serialized as given): what the card's look-up call found, and the web events that call made. The text is
   * program-made (`lookUp`), counted in the budget and never cut; the writing call has no web tool and the events stand in for
   * the pages it opened, so the source check still knows which addresses were opened. It never travels in `sourceContext` or
   * `referenceGroups`, where an address counts as known.
   */
  lookup?: {
    text: string;
    webEvents: readonly WebSearchEvent[];
    /**
     * The page sentences the look-up handed in, each under an address its own web events show opened. Never sent to the writing call
     * (it has no page text): the program adds them to `AiResult.sourceQuotes`, where the proofread checks them against the page.
     */
    quotes?: readonly { url: string; quote: string }[];
    /** `text` opens with the sections the look-up drafted from the card's question; the writing call follows them. */
    outlined?: true;
    /** Set by a search-only look-up (淺研究), which opens no page: the pages its facts named. The program lists them at the end of the note. */
    searchedPages?: readonly { url: string; title: string }[];
    /** The pictures of those pages, as `text` numbers them (快速研究; read by the program). */
    pagePictures?: readonly PagePicture[];
  };
  /**
   * A planned card only: the lines of the user's original requirements that hold a link this card's ask copied (other links removed).
   * Never sent to the model; it only vouches for a pasted video, a known source and a full-text request, like the task text of an unplanned card.
   */
  planUserText?: string;
  /** The figure names this card owns under its plan: when non-empty, the reply schema gains an optional `figures` field limited to these names. */
  planFigureNames?: readonly string[];
  /**
   * Synthesize only: the outline of the topics below the direct subtopics (titles, short summaries, unresearched marks) and the
   * unresearched list, built by the topic chat's integration. Read-only, not a reference group; empty or absent adds nothing. Counted in the 32k budget.
   */
  subtreeOutline?: string;
  /**
   * Card research only: the bounded map tree with this card marked (built by the map's card-tree module), read-only data. Empty or
   * absent adds nothing: no tree text, no outline step. Counted in the 32k budget like `subtreeOutline`.
   */
  mapTree?: string;
  /**
   * Card research that opens pages only: what the cards next to this one (parent, siblings, subtopics) say now, one line each, read-only
   * data. The look-up and the writing call both get it, so a conclusion that contradicts the map is not written unnoticed. Counted in
   * the 32k budget like `mapTree`.
   */
  nearCards?: string;
  workingFindings?: string;
  sourceContext?: string;
  referenceGroups?: ReferenceGroup[];
  /** The documents in `sourceContext` are whole, above the usual budget (Claude, one card): the prompt says to read every one. */
  sourcesWhole?: true;
  /** Set by AiTaskService: a web run with reference documents may search but not open pages, so a page URL cannot carry their text out. */
  searchOnly?: true;
  /** "direct" (merge and synthesize): send the reference documents themselves when they fit one batch, instead of extracting findings first. */
  referenceDelivery?: "direct";
  /** Findings the caller already condensed from `referenceGroups` (AiTaskService.condenseReferences): used as they are, no extraction runs. The catalog still comes from `referenceGroups`. */
  preparedReferenceFindings?: string;
  /** A batch's one shared condensing: a request whose own full content does not fit the sources direct awaits this instead of condensing again. */
  sharedReferenceCondense?: (signal: AbortSignal) => Promise<string>;
  onProgress?: (message: string) => void;
  /** Called once with the Working Findings text that was actually put in the prompt, after the context budget step (a count repair does not call it). */
  onWorkingFindingsSent?: (sent: string) => void;
  signal?: AbortSignal;
  /** The output content language (a `ContentLanguage`): names the language in prompts; the note language is `noteLanguageOf(...)` of it. */
  outputLanguage?: ContentLanguage;
  mode?: AiTaskKind;
  /** How a write-back treats the existing Detail (trusted, never serialized); absent means merge. */
  updateMode?: UpdateMode;
  /** Let a task choose its Markdown structure while retaining the structured result contract. */
  detailFormat?: "adaptive";
  /**
   * "AI suggested" note style (trusted, never serialized): the AI decides the sections of a first research ("decide"), keeps
   * the note's own ("follow"), or the general sections stand in because the note's cannot be used ("general"). Absent for every
   * other style.
   */
  aiSections?: "decide" | "follow" | "general";
  /** Trusted (never serialized): a note that follows the look-up's outline is written by the shared writing rules. Set by the service from its option. */
  writingCore?: true;
  /**
   * Trusted (never serialized): this card's own research makes its title and summary understood before it reports what was found
   * (`Settings.followSummary`). Acted on where `explainsCard` allows it.
   */
  followSummary?: true;
  /** What other cards of the map say about the concepts this card names, one line each. Untrusted, no evidence. */
  conceptCards?: string;
  /** The detail is intermediate evidence for a later call, never shown to the reader: no Obsidian syntax rules. */
  intermediateDetail?: boolean;
  /** Content template for fixed-section details (trusted; Standard when absent). */
  detailTemplate?: DetailTemplate;
  /**
   * The template and tone the prompt assembler uses (trusted, never serialized). Absent: the assembler derives the
   * selection from `detailTemplate` and `toneText`.
   */
  styleSelection?: StyleSelection;
  /** Resolved writing-tone text (trusted). Absent for the default academic tone, so prompts stay unchanged. */
  toneText?: string;
  /** Trusted flag: after the note is written, run the chart step once. Never serialized into a prompt. */
  addCharts?: boolean;
  /**
   * Trusted opt-in (never serialized): the reply may carry an optional `preview`, the longer converged content for the card's
   * preview. Set only by the research, child synthesis, multi-select synthesis and AI merge requests; a count repair
   * never asks for it, whatever this says.
   */
  notePreview?: true;
  /**
   * Trusted (never serialized): the reply writes the points on the right of the card beside its text (core/card-points-reply.ts). Only with
   * `notePreview`, and absent where the user wrote those points.
   */
  cardPoints?: true;
  /** Trusted: the run carries a request of the user's own beside the topic, which may be to check the cards: the reply then has a field for that answer. */
  extraRequest?: true;
  /** internal: this request is the single count repair. */
  countRepair?: boolean;
  /**
   * Trusted flag (never serialized): this research reply may carry a corrected claim-title (`titleSuggestion`). Set only for a plain
   * research run; the count repair clears it.
   */
  titleCheck?: true;
  /** Bounded timeout override for this task only. */
  timeoutMs?: number;
  researchMode?: ResearchMode;
  researchDepth?: ResearchDepth;
  /** Trusted: the map's AI mode for a research or expansion request. Quick (with local research) swaps in the Quick prompt text; never serialized. */
  mapAiMode?: MapAiMode;
  visualMode?: VisualMode;
  videoMode?: VideoMode;
  /** Trusted: the map file this request belongs to, for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  /** Trusted: reserves one call before each provider request of this task (including its repair and reference passes); never serialized. Absent: no admission. */
  admission?: AdmissionContext;
  /** Trusted: the exchange log keeps this task's metadata but never its prompt or reply (the picture-book pipeline's owner text); never serialized. */
  noContentLog?: boolean;
  /** Trusted: a research call that may search but is not failed when it made no web retrieval (the picture-book's in-place fix of a chapter it already researched); never serialized. */
  searchOptional?: boolean;
  /** Trusted: the research switches as they were when this run started; absent: the service reads the settings. `web` also means the run must search. Never serialized. */
  switches?: ResearchSwitches;
  /** Trusted: the local date (YYYY-MM-DD) the prompt states; the service fills it from the machine's clock when absent; never serialized. */
  today?: string;
  /** Trusted: a picture-book research call's source-check mode ("summary": urls a web search returned are vouched; "open": urls the call did not open are dropped); absent = the unchanged marking; never serialized. */
  sourceCheck?: "summary" | "open";
  /** Trusted: the picture-book pipeline places a chapter's pictures itself, so a rewrite's "dropped" pictures and videos are not put back by the generic restore; never serialized. */
  bookPictures?: boolean;
}
/** Provider-neutral web activity event; Claude events are translated into the Codex App Server shape. */
export interface WebSearchEvent {
  method: "item/started" | "item/completed";
  params: unknown;
}
/** What a research did with one sentence of the summary the card had (core/conclusion-base.ts). */
export interface SummaryChange {
  /** "unfound": kept, but nothing found speaks for or against it. "unexplained": gone, and the reply does not say why. "cut": copied by the reply, but there was no room. "kept": the reply gave it up with a reason, but it stays. "detail": an example of the Detail, given up with a reason. */
  kind: "changed" | "removed" | "unfound" | "unexplained" | "cut" | "detail" | "kept";
  was: string;
  now?: string;
  why?: string;
}

export interface AiResult {
  summary: string;
  /** What became of the summary the card had, for the update log; absent when nothing changed or there was none. */
  summaryChanges?: SummaryChange[];
  /** What the user's request to check the cards came to. The summary does not say it: it stays the conclusion of the topic. */
  checkAnswer?: string;
  /** With `checkAnswer`: another conclusion the reply wrote, which the card did not take. For the update log. */
  summaryAside?: string;
  detail: string;
  suggestions: Suggestion[];
  visualReferences: VisualReference[];
  /** Card research with the map tree only: the reply's proposals, as written (0-3, well-formed items only). */
  treeProposals?: TreeProposalDraft[];
  /** Research that asked for them: where the note's pictures belong, searched for after the write. */
  pictureSlots?: PictureSlot[];
  /** 快速研究: the pictures of the source pages the writer chose, put in before the write. */
  chosenPictures?: ChosenPicture[];
  /** The reply's optional longer preview (only when the request asked for it and it is non-empty text); absent otherwise. */
  preview?: string;
  /** The list in `summary` is the points of `detail`, written in the same reply (core/card-points-reply.ts). */
  cardPoints?: true;
  /**
   * Web searches and page fetches the provider made for this answer. Set only on a standard research (Research mode);
   * 0 means it answered without the web. Absent on every other result.
   */
  retrievals?: number;
  /** How many of `retrievals` were searches; the others opened a page. */
  searches?: number;
  /**
   * Standard and deep web research only: the page sentences the writer said each cited page rests on, as sent (one line each,
   * clipped). Never shown as written: the proofread keeps only a sentence it finds word for word in the page it fetched itself.
   */
  sourceQuotes?: { url: string; quote: string }[];
  /** Full web research: the statements of the note the writer tagged with their page or inputs; the proofread checks each against the page it fetched. */
  claims?: { text: string; url: string; basis: "source" | "estimate"; from: string[] }[];
  /** 淺研究 that looked up and wrote in one call: the pages it cited that its search really returned, whose pictures may be used. */
  citedPages?: string[];
  /** Reader-facing task results: the web addresses this run opened, got from its search or was given (the proofread fetches only cited ones among them). */
  sourceUrls?: string[];
  /** Title-check runs only: a corrected claim-title with its reason, already cleaned; never an applied rename. Absent otherwise. */
  titleSuggestion?: { title: string; reason: string };
  /** Plan-owned figures the reply reported (only names in the request's `planFigureNames`, single line, clipped). Absent when none were asked or reported. */
  figures?: PlanFigureReport[];
  /** Sections still off their template count after the repair request; present only when the context had counts. */
  formatIssues?: CountIssue[];
  /**
   * "AI suggested" first research only: the template made from the sections the AI wrote (with a sources section), the one
   * the write-back, the note update and the chart job use. Absent otherwise.
   */
  decidedTemplate?: DetailTemplate;
  /** "AI suggested" first research only: the AI's sections were not usable and the Standard sections stand in. */
  aiSectionsFallback?: true;
  /** Card research only, set by the shared research run after the note was written: what the proofread came to. Absent for Quick, the book and every other run. */
  proof?: ResearchProofOutcome;
  /** What the one picture search of a researched card without a picture came to; absent when none was made or allowed. */
  image?: ResearchImageOutcome;
}
export interface AiRunMetrics {
  provider: string;
  model: string;
  mode: AiTaskKind | "task";
  estimatedInputTokens: number;
  contextBreakdown: Record<string, number>;
  contextBuildMs: number;
  providerMs?: number;
  totalMs?: number;
  sessionStrategy: string;
}
export interface PreparedTaskContext {
  context: TaskContext;
  metrics: AiRunMetrics;
}
