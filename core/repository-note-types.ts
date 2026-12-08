import type { NoteLanguage } from "../i18n";
import type { ReasoningLevel, ResearchMode, VisualMode } from "../ai/types";
import type { BookKind, BookSettings, BookSourceCheck, PipelineFields } from "./book-pipeline/model";
import type { HypothesisStrength, HypothesisLeaning, TopicKind } from "../note-values";
import type { TopicColor, TopicStyle } from "../topic-colors";
import type { TopicMarker } from "../topic-markers";
import type { StoredTitleSuggestion } from "./title-suggestion";

export type Status = "idea" | "running" | "completed" | "error";
export type ModelSource = "workspace" | "inherited" | "manual";
export type TopicState = "active" | "unassigned" | "archived" | "inbox";
export type TopicCollection = "Notes" | "Unassigned" | "Archive";
export interface Note extends PipelineFields {
  /** The note's stored `content-language` frontmatter, when present. */
  contentLanguage?: NoteLanguage;
  title: string;
  summary: string;
  prompt: string;
  rules: string;
  detail: string;
  /** Text under the Detail heading but outside the Detail block: part of the Detail for the stale check of an AI result. */
  detailLead?: string;
  thinkingOrigin?: string;
  visualReferences: string;
  newFindings: string;
  preview: string;
  previewSection?: string;
  previewInitialized?: boolean;
  /** `""` = no `preview-auto-hash` key; `"manual"` = the user owns the preview; `"v1:<hex>"` = hash of the last auto-written text. */
  previewAutoHash: string;
  /** Frontmatter `detail-ai-hash` (see core/detail-ai-hash.ts); `""` = none. */
  detailAiHash?: string;
  /** Frontmatter `summary-ai-hash`; `""` = none. */
  summaryAiHash?: string;
  /**
   * Frontmatter `aligned-to`: `"<cardId>:<hash>"` for each researched basis card as this card last saw it (see experiences/visual-map/tree-changes.ts).
   * Absent = the card is not judged (also when the stored value has the wrong shape). In a patch, `[]` removes the key. Never shared, exported or sent to an AI.
   */
  alignedTo?: string[];
  /**
   * Frontmatter `research-overview: true`: the note was written by the brief (overview) research of a newly expanded card; only 全部研究 treats it as not yet researched.
   * Absent = false (an old overview card has no mark and counts as researched). In a patch, `false` removes the key. Never shared, exported or sent to an AI.
   */
  researchOverview?: boolean;
  model: string;
  modelSource: ModelSource;
  /** True when the topic runs on its own model: a manual choice, or one inherited from a manual ancestor (the card shows a tag). */
  modelOverride?: boolean;
  reasoning?: ReasoningLevel;
  researchMode: ResearchMode;
  visualMode: VisualMode;
  detailTemplateId?: string;
  /** Per-topic tone preset id (frontmatter `tone`); absent = use the map default. */
  toneId?: string;
  /** From `note-style` frontmatter (a style ref, `builtin:<id>` or `file:<name>`); absent = none or empty. */
  noteStyle?: string;
  detailFormatIssues: string[];
  /**
   * From `title-suggestion`, `title-suggestion-reason` and `title-suggestion-for` frontmatter (all three non-empty text, else absent):
   * a corrected claim-title the last research proposed. It counts only while `for` equals the title (see core/title-suggestion.ts).
   * In a patch, an explicit `undefined` removes the keys.
   */
  titleSuggestion?: StoredTitleSuggestion;
  /** Why the last AI task on this note failed (frontmatter `last-error`); empty when none. */
  lastError: string;
  status: Status;
  mapId: string;
  topicId: string;
  topicState: TopicState;
  sourcePaths: string[];
  referencePaths?: string[];
  /** From `ai-locked: true` (see readAiLocked): AI may not change this topic or its relations. Absent = unlocked. */
  aiLocked?: true;
  /** From `ai-card: true` (see readAiCard): with a non-empty Prompt the topic is an AI card. Absent = an ordinary card. */
  aiCard?: true;
  /** Read-only Living Node knowledge and attempt diagnostics derived from the authoritative note. */
  livingNode?: {
    summary: string;
    /** The summary with private paths, secrets and embeds taken out: what leaves the app (share file); `summary` stays as the user wrote it. */
    shareSummary?: string;
    /** Readable committed knowledge only, excluding execution metadata and private evidence paths. */
    shareMarkdown?: string;
    /** Snapshot of the saved configuration, not the knowledge or run diagnostics. */
    configRevision?: string;
    knowledgeRevision: string;
    successfulKnowledgeRevision?: string;
    lastAttempt?: string;
    lastSuccessfulCheck?: string;
    lastContentChange?: string;
    outcome: "never" | "ok" | "failed" | "blocked" | "cancelled";
    /** Why the last run did not finish (a short code written with the outcome); cleared by the next success. */
    reason?: string;
    /** The exact rule behind `reason` (a bare code such as "unauthorized-evidence"), shown as the reason's detail. */
    reasonCode?: string;
    damaged: boolean;
    /** Set with `damaged`: whether the managed region itself still decodes (index/metadata can be rebuilt) or not. */
    damageKind?: "rebuildable" | "unrecoverable";
  };
  /** From `ai-run-at` / `ai-run-result` / `ai-run-input` (see readAiRun): what the last "run all" did to this card. Absent = never run. */
  aiRun?: { at: string; result: "ok" | "failed" | "blocked"; input?: string };
  /** From `ai-update-mode: fresh` (see readAiUpdateMode): an AI card that rewrites its note instead of keeping the old text. Absent = keeps it (new on top). */
  aiUpdateMode?: "fresh";
  /** The root topic's `book-*` settings; absent when none is set. */
  bookSettings?: BookSettings;
  /** From root `book-source-check`; set only when "open" (absent = summary). */
  bookSourceCheck?: BookSourceCheck;
  /** From root `book-token-limit` (tokens); absent = automatic (follows the estimate). */
  bookTokenLimit?: number;
  /** From root `book-reading-minutes` (10-600); absent = the book has no reading time (older books: the per-chapter length range). */
  bookReadingMinutes?: number;
  /** From root `book-kind`; set only for "figures" or "atlas" (absent = illustrated, also for any unknown value). */
  bookKind?: Exclude<BookKind, "illustrated">;
  /** From `topic-kind` frontmatter; set only for a hypothesis (absent = ordinary topic). */
  topicKind?: Exclude<TopicKind, "topic">;
  /** From `hypothesis-leaning`; set only for a hypothesis (missing or invalid reads as undecided). */
  hypothesisLeaning?: HypothesisLeaning;
  /** From `hypothesis-strength`; set only for a hypothesis (missing or invalid reads as none; weak when the leaning is supported or refuted and the stored strength is none). */
  hypothesisStrength?: HypothesisStrength;
  /** From `topic-markers` frontmatter, whitelisted ids only; absent when there are none. */
  markers?: TopicMarker[];
  /** From `topic-links` frontmatter, valid http(s) hrefs only; absent when there are none. */
  links?: string[];
  /** From `topic-color` frontmatter, a whitelisted id only; absent when there is none. */
  color?: TopicColor;
  /** From `topic-style` frontmatter, whitelisted tokens only (one text size at most); absent when there are none. */
  style?: TopicStyle[];
  /** Written only: `research-retrieved-at`, when a Standard research last retrieved from the web (ISO, replaced each time). readNote leaves it unset. */
  researchRetrievedAt?: string;
}
export type NotePatch = Partial<Note> & {
  /** Write-only: the AI's longer preview, stored as an auto-written preview (never `manual`). */
  autoPreview?: string;
  /** Write-only: the passages a proofread changed. A preview that holds more than the summary keeps its content and takes the same changes. */
  previewEdits?: ReadonlyArray<{ old: string; new: string }>;
  /**
   * Written only: who wrote this `detail`. `result` (an AI result) records the hash when Detail was pure AI before, else clears it;
   * `rewrite` (a fresh rewrite) always records it; `follow-up` (a program step such as a chart) updates it only when it matched.
   */
  aiDetail?: "result" | "rewrite" | "follow-up";
};
