import type { ResearchDepthMark } from "./card-depth";
import type { NoteLanguage } from "../i18n";
import type { TagNames } from "./note-tags";
import type { ReasoningLevel, ResearchMode, VisualMode } from "../ai/types";
import type { BookKind, BookSettings, BookSourceCheck, PipelineFields } from "./book-pipeline/model";
import type { HypothesisStrength, HypothesisLeaning, TopicKind } from "../note-values";
import type { TopicColor, TopicStyle } from "../topic-colors";
import type { TopicMarker } from "../topic-markers";
import type { StoredTitleSuggestion } from "./title-suggestion";

export type Status = "idea" | "running" | "completed" | "error";
export type ModelSource = "workspace" | "inherited";
export type TopicState = "active" | "unassigned" | "archived" | "inbox";
export type TopicCollection = "Notes" | "Unassigned" | "Archive";
export interface Note extends PipelineFields {
  /** The note's stored `content-language` frontmatter, when present. */
  contentLanguage?: NoteLanguage;
  /** The language of the note's headings and labels when read (an undo puts it back). */
  headingLanguage?: NoteLanguage;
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
  /** `preview-initialized` is still the `false` a new note starts with: every summary VAM or the AI writes turns it on. Read only. */
  summaryNeverWritten?: boolean;
  /** `""` = no `preview-auto-hash` key; `"manual"` = the user owns the preview; `"v1:<hex>"` = hash of the last auto-written text. */
  previewAutoHash: string;
  /** Frontmatter `detail-ai-hash` (see core/detail-ai-hash.ts); `""` = none. */
  detailAiHash?: string;
  /** Read only: which sentences of the Detail the AI wrote (core/user-words-store.ts, not in the note); absent when nobody knows. */
  detailWords?: string;
  /** The text the card had when it was last held against its pages (core/checked-texts.ts); absent: never, or not known here. */
  checkedText?: { summary: string; detail: string };
  /** Frontmatter `summary-ai-hash`; `""` = none. */
  summaryAiHash?: string;
  /** Frontmatter `summary-text-hash` (see core/detail-ai-hash.ts); `""` = none. */
  summaryTextHash?: string;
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
  /**
   * Frontmatter `researched-as` (see core/card-depth.ts): whether a quick or a full research wrote the text. Absent on older notes.
   * In a patch, `null` removes the key. The record is never shared, exported or sent to an AI.
   */
  researchDepthMark?: ResearchDepthMark | null;
  /**
   * Frontmatter `research-outline: true`: the summary is a sentence of 全部研究大綱 and the card is not researched yet. Kept as internal state; no card shows it.
   * Absent = false. Any later write of the summary removes the key. Never shared, exported or sent to an AI.
   */
  researchOutline?: boolean;
  /**
   * Frontmatter `points-from` (see core/points-from.ts): the points of the Summary were written from the text of this card. Absent: they were
   * not. The record is never shared, exported or sent to an AI.
   */
  pointsFrom?: string;
  /**
   * Frontmatter `research-unsourced` (see core/research-unsourced.ts): for each recent proofread that found claims no source confirms,
   * how many (0: none of the cited sources opened) and the hash of the prose it judged. The record is never shared, exported or sent to an AI.
   */
  researchUnsourced?: { count: number; hash: string }[];
  /**
   * Frontmatter `research-checked` (see core/research-checked.ts): the prose hashes of full researches whose proofread found every number
   * matched to a page. Shows as 可信度 3 while the prose is one of them. The record is never shared, exported or sent to an AI.
   */
  researchChecked?: string[];
  /**
   * Frontmatter `web-basis` (see core/web-basis.ts): what a text with no web look-up of its own was made from, with the hash of its
   * text. A research that used the web removes it. In a patch: a kind (stamped by the repository), a whole stored value, or `null`
   * to remove it. The record is never shared, exported or sent to an AI.
   */
  webBasis?: string | null;
  /** The tags of the file. In a patch: those of the notes the text comes from; it is not stored. Absent when there are none. */
  tagNames?: TagNames;
  /** The settings' content model (with `reasoning`), never a value stored in the note. */
  model: string;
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
  /** Set when `book-kind` is on the card but is not a kind this version knows: the kind reads as illustrated, and this says it was a guess. */
  bookKindUnreadable?: true;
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
  /** `research-retrieved-at`, when a research last retrieved from the web (ISO, replaced each time); absent on a card that never did, or did before 0.37. In a patch, `null` removes it. */
  researchRetrievedAt?: string | null;
}
export type NotePatch = Partial<
  Omit<Note, "model" | "reasoning" | "researchUnsourced" | "researchChecked" | "detailWords" | "checkedText">
> & {
  /** Write-only: a proofread's mark, stamped with the saved prose by the repository; `null` removes every mark. */
  researchUnsourced?: { count: number } | null;
  /** Write-only: `true` records that this saved prose was found all matched, "part" that it was compared but not all found; "own" and "own-part" the same of a 核對, which compared the user's sentences too (stamped by the repository). `null` removes every record. */
  researchChecked?: true | "part" | "own" | "own-part" | "same" | null;
  /** Write-only: the AI's longer preview, stored as an auto-written preview (never `manual`). */
  autoPreview?: string;
  /** Write-only: the points of `summary` were written from `detail` of this same write; the repository marks them (`pointsFrom`) on the saved texts. */
  pointsRead?: true;
  /** Write-only: the passages a proofread changed. A preview that holds more than the summary keeps its content and takes the same changes. */
  previewEdits?: ReadonlyArray<{ old: string; new: string }>;
  /**
   * Written only: who wrote this `detail`. `result` (an AI result) records the hash when Detail was pure AI before, else clears it;
   * `rewrite` (a fresh rewrite) always records it; `follow-up` (a program step such as a chart) updates it only when it matched.
   */
  aiDetail?: "result" | "rewrite" | "follow-up";
  /** Written only, with `aiDetail`: the user's own message this write answers. It says which of their sentences they want changed. */
  userSaid?: string;
  /** Written only, with `userSaid`: it answers the reader's notes in the text, so what they stand on may change. */
  userNoted?: true;
  /** Written only, with `aiDetail`: the user pressed the button that lets the sentences go this write leaves out. In a "follow-up", `previewEdits` then says which words became which, so a changed sentence stays whose it was. */
  letGo?: true;
  /** Written only: the cards this Detail was put together from. What the user wrote in them is kept as what they wrote in this one. */
  madeFrom?: readonly Pick<Note, "title" | "summary" | "detail" | "detailAiHash" | "detailWords" | "summaryTextHash">[];
};
