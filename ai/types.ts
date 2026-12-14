import type { PictureSlot } from "../core/picture-slots";
import type { CountIssue, DetailTemplate } from "./detail-templates";
import type { ContentLanguage } from "../i18n";
import type { ReferenceGroup } from "./reference-types";
import type { UpdateMode } from "./note-style-recipe";
import type { AdmissionContext } from "../core/admission";
import type { ResearchProofOutcome } from "../core/steps/research-proof/outcome";
import type { ResearchImageOutcome } from "../core/steps/research-image/outcome";

export type ReasoningLevel = "auto" | "low" | "medium" | "high";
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
export type AiTaskKind = "task" | "decompose" | "synthesize" | "merge";
export type AiResponseContract = "argument-evidence";
/** One evidence need the argument map asks a research call to look up; `id` is the key the reply must cite. */
export interface ArgumentEvidenceNeed {
  id: string;
  text: string;
  /** Optional scope the research must keep (for example the period and definitions the facet plan assumed); shown only when present. */
  context?: string;
}
/**
 * One reply entry of the argument-evidence contract, parsed and shape-checked only: a found entry has a claim, a quote of 12 to
 * 200 characters and an http(s) url, which the program must still prove with `verifySource`; a not-found entry carries nothing else.
 */
export type ArgumentEvidenceItem =
  | {
      need: string;
      status: "found";
      stance: "supports" | "contradicts" | "uncertain";
      claim: string;
      quote: string;
      url: string;
      /** Optional figure the page reports, as text (the chart turns it into a number later). */
      figure?: ArgumentEvidenceFigure;
      /** Optional note from the reply (shown only in the note, never trusted as evidence). */
      note?: string;
      /** Decision #64: who published the cited page. Absent when the reply omitted it (the caller then treats the source as `other`). */
      tier?: ArgumentEvidenceTier;
      /** Decision #64: a second source the reply claims agrees; only shape-checked here, the caller verifies it. */
      second?: ArgumentEvidenceSecond;
    }
  | {
      need: string;
      status: "not_found";
      /** Optional: what was found and why it was not used. */
      note?: string;
    };
export type ArgumentEvidenceTier = "primary" | "other";
export interface ArgumentEvidenceSecond {
  url: string;
  quote: string;
  claim: string;
  agrees: boolean;
}
export interface ArgumentEvidenceFigure {
  number: string;
  period: string;
  unit: string;
}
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
}
export interface TaskContext {
  title: string;
  summary: string;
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
  lookup?: { text: string; webEvents: readonly WebSearchEvent[] };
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
   * preview. Set only by the research, child synthesis, multi-select synthesis and AI merge requests; a count repair, the
   * argument-evidence contract and a decompose request never ask for it, whatever this says.
   */
  notePreview?: true;
  /** internal: this request is the single count repair. */
  countRepair?: boolean;
  /**
   * Trusted flag (never serialized): this research reply may carry a corrected claim-title (`titleSuggestion`). Set only for a plain
   * research run; the count repair clears it.
   */
  titleCheck?: true;
  /** Selects a narrow trusted response schema (the argument-evidence contract). */
  responseContract?: AiResponseContract;
  /**
   * Required with `responseContract: "argument-evidence"` (plus `researchMode: "research"`): the needs this one
   * research call must answer, shown in the prompt as JSON; the reply may only cite these ids. Trusted, never serialized elsewhere.
   */
  argumentEvidenceNeeds?: readonly ArgumentEvidenceNeed[];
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
export interface AiResult {
  summary: string;
  detail: string;
  suggestions: Suggestion[];
  visualReferences: VisualReference[];
  /** Card research with the map tree only: the reply's proposals, as written (0-3, well-formed items only). */
  treeProposals?: TreeProposalDraft[];
  /** Research that asked for them: where the note's pictures belong, searched for after the write. */
  pictureSlots?: PictureSlot[];
  /** The reply's optional longer preview (only when the request asked for it and it is non-empty text); absent otherwise. */
  preview?: string;
  /**
   * Web searches and page fetches the provider made for this answer. Set only on a standard research (Research mode);
   * 0 means it answered without the web. Absent on every other result.
   */
  retrievals?: number;
  /**
   * Source-proof input for the argument map: the URLs the provider's tool log shows it opened successfully during this call
   * (from the web events' `action.url`). Additive and optional; no existing consumer reads it. Absent when not collected.
   */
  evidence?: {
    openedUrls: string[];
    /** Queries the provider's search events show (recorded by the program, not self-reported). */ searchQueries: string[];
  };
  /** Reader-facing task results: the web addresses this run opened, got from its search or was given (the proofread fetches only cited ones among them). */
  sourceUrls?: string[];
  /** Title-check runs only: a corrected claim-title with its reason, already cleaned; never an applied rename. Absent otherwise. */
  titleSuggestion?: { title: string; reason: string };
  /** Argument-evidence contract only: the reply's per-need entries (ids already checked against the request). Absent otherwise. */
  argumentEvidence?: ArgumentEvidenceItem[];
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
