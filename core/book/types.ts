/**
 * Picture-book engine v2: every shared type and constant (frozen by B0; a change goes back to Primary).
 * Pure: no vault, no UI. Stores:
 *  - Map.md top-level `bookPipeline` ({@link BookRunData}, `v: 2`); `v: 1` unfinished is legacy (notice + abandon), `v: 1` done reads as absent;
 *  - the book folder sidecar `book-data.json` ({@link BookSidecar}: bible + fact sheets), never in Map.md;
 *  - chapter frontmatter ({@link PipelineFields}) and the root topic's seven `book-*` settings ({@link BookSettings});
 *  - the chapter body fingerprint line `<!-- book-body:v2 {...} -->` (v1 is still read for hand-edit detection).
 */
import { createHash } from "node:crypto";

// ── frontmatter (keys unchanged from v1; `pipeline-role` / `pipeline-seam` are neither read into the fields nor written; a legacy `pipeline-role` is only read raw, to tell a hand-set role) ──
export const BOOK_ROLES = ["intro", "body", "gallery", "closing"] as const;
export type BookRole = (typeof BOOK_ROLES)[number];
export type BookRoleBy = "owner" | "ai";
export const PIPELINE_ISSUE_MAX = 200;
export const PIPELINE_STAGES = ["planned", "written", "checked", "needs-review"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export interface PipelineFields {
  pipelineStage?: PipelineStage;
  bookRole?: BookRole;
  bookRoleBy?: BookRoleBy;
  pipelineIssue?: string;
}
export type PipelineFieldsPatch = { [K in keyof PipelineFields]?: PipelineFields[K] | null };

export const BOOK_SETTING_FIELDS = ["reader", "goal", "angle", "tone", "length", "style", "structure"] as const;
export type BookSettingField = (typeof BOOK_SETTING_FIELDS)[number];
export type BookSettings = Partial<Record<BookSettingField, string>>;
export type BookSettingsPatch = Partial<Record<BookSettingField, string | null>>;

// ── limits ──
export const DEFAULT_BUDGET_LIMIT = 300;
export const MIN_BUDGET_LIMIT = 50;
export const MAX_BUDGET_LIMIT = 2000;
/** The per-book AI call limit setting, whole and within [MIN, MAX]; anything that is not a number gives the default. */
export function clampBudgetLimit(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n)
    ? Math.max(MIN_BUDGET_LIMIT, Math.min(MAX_BUDGET_LIMIT, Math.round(n)))
    : DEFAULT_BUDGET_LIMIT;
}
export const BUDGET_STEP = 100;
export const MAX_STEP_ATTEMPTS = 3;
export const MAX_WRITERS = 12;
/** A draft below this share of the target length (or with no body / broken structure) is a stub: retried once at once. */
export const STUB_RATIO = 0.4;
/** A revised chapter under this share of the target length gets one expand retry; the chief editor flags it as too thin. */
export const LENGTH_FLOOR = 0.7;
/** Every AI step may search the web (owner 2026-12-02); timeouts are per call, not a book-wide time gate. */
export const WRITE_TIMEOUT_MS = 360_000;
export const EDITOR_TIMEOUT_MS = 480_000;
export const PROOF_TIMEOUT_MS = 360_000;
export const IMAGE_SLOT_TIMEOUT_MS = 120_000;
export const VOICE_SAMPLE_MAX = 400;
export const VOICE_RULES_MAX = 6;
export const THESIS_MAX = 80;
export const FACT_SUMMARY_MAX = 300;
export const EDITOR_NOTE_MAX = 60;
export const MAX_STRUCTURE_OPS = 6;
export const MAX_STRUCTURE_ADDS = 3;
export const FAILURE_CODE = /^[A-Za-z0-9_.:-]{1,60}$/;

// ── Map.md bookPipeline v2 ──
export const BOOK_PHASES = ["planning", "gate", "drafting", "revising", "editing", "proofing", "done"] as const;
export type BookPhase = (typeof BOOK_PHASES)[number];
export type BookStatus = "running" | "stopped";
export type PauseReason = "budget" | "failed" | "map";
export const CHAPTER_STATES = [
  "planned",
  "researched",
  "drafted",
  "revised",
  "edited",
  "proofed",
  "needs-review",
  "hand-edited",
  "kept",
  "removed"
] as const;
export type ChapterState = (typeof CHAPTER_STATES)[number];

export interface ChapterRun {
  title: string;
  path: string;
  /** Raised by every successful write to this chapter; a result carries the one it started under. */
  rev: number;
  /** Body fingerprint as the program last wrote it (absent before the first write). */
  fp?: string;
  state: ChapterState;
  attempts: number;
  /** `book-role` was written by the program, not the owner; the plan may change it. */
  autoRole?: true;
}

export type StructureOp =
  | {
      id: string;
      reason: string;
      kind: "add";
      title: string;
      summary: string;
      parent: string;
      after?: string;
      ref: string;
    }
  | { id: string; reason: string; kind: "remove"; card: string }
  | { id: string; reason: string; kind: "merge"; card: string; into: string }
  | { id: string; reason: string; kind: "move"; card: string; parent: string; after?: string }
  | { id: string; reason: string; kind: "rename"; card: string; title: string };
export type StructureNode = { id: string; parentId: string | null; title: string };
export type StructureRejectCode =
  | "unknown_card"
  | "root"
  | "locked"
  | "has_children"
  | "chapter_has_sections"
  | "depends_on_rejected"
  | "cycle"
  | "bad_title"
  | "bad_ref";
export type StructureBefore = { parent: string | null; after?: string; title: string; summary?: string };
export type AppliedOp = { id: string; op: StructureOp; before: StructureBefore };
export interface StructureEditState {
  runId: string;
  applied: AppliedOp[];
  rejected: { id: string; code: StructureRejectCode }[];
  overCap?: true;
  undone?: string[];
  /** Removed or merged card id -> Archive path, so an undo can put it back. */
  archived?: Record<string, string>;
  before: { rootId: string; nodes: StructureNode[] };
}

export interface EditorIssue {
  chapterId: string;
  quote: string;
  problem: string;
}
export interface ProofState {
  /** Hash of the chapter body the proof ran on. */
  key: string;
  attempts: number;
  done?: true;
}
export interface EditorState {
  /** Hash of the inputs the pass was sent with (bible rev + chapter fingerprints); a stale result is dropped. */
  key: string;
  attempts: number;
  done?: true;
  open: EditorIssue[];
}

export interface BookRunData {
  v: 2;
  runId: string;
  phase: BookPhase;
  status: BookStatus;
  pauseReason?: PauseReason;
  /** With pauseReason "failed": neutral code ({@link FAILURE_CODE}), never model or owner text. */
  failureCode?: string;
  /** With pauseReason "map": card ids that differ (the bar shows counts only). */
  changed?: { added: string[]; missing: string[] };
  /** Raised by every owner stop; a result carries the one it started under. */
  stopEpoch: number;
  /** Raised on every committed state write. */
  revision: number;
  budget: { used: number; limit: number };
  /** Chapter card ids in reading order. */
  order: string[];
  accepted?: string[];
  ignored?: string[];
  chapters: Record<string, ChapterRun>;
  /** Sidecar bible revision this run planned/wrote under. */
  bibleRev: number;
  /** Hash of the fact sheets set (sidecar); a mismatch means research must re-run for the changed chapters. */
  factsKey: string;
  structureEdit?: StructureEditState;
  editor?: EditorState;
  /** chapterId -> its independent proof pass (after the editor pass). */
  proof?: Record<string, ProofState>;
  /** Gate presses (`<time> <action> <outcome> [wait=<ms>]`; codes and times only). */
  gateTrace?: string[];
  startedAt: string;
  phaseStartedAt: string;
}

export type BookRead =
  { kind: "absent" } | { kind: "usable"; data: BookRunData } | { kind: "legacy" } | { kind: "unusable" };

// ── sidecar book-data.json ──
export interface BibleExample {
  name: string;
  angle: string;
}
export interface BibleChapter {
  id: string;
  title: string;
  role: BookRole;
  /** ≤ {@link THESIS_MAX} characters. */
  thesis: string;
  covers: string[];
  overview: boolean;
  children?: string[];
  /** One example belongs to exactly one chapter (checked by bible.ts). */
  examples: BibleExample[];
  /** How the chapter opens into the next one (the editor's intent, not text to copy). */
  bridge?: string;
}
/** The book's architecture, chosen by the chief editor from the topic, reader and goal (never a copy of the mind map's shape). */
export const BOOK_ARCHITECTURES = [
  "narrative",
  "chronological",
  "portraits",
  "case",
  "investigation",
  "journey",
  "essays",
  "debate",
  "textbook"
] as const;
export type BookArchitecture = (typeof BOOK_ARCHITECTURES)[number];
/** A book-wide thread: a recurring character or question, or a setup paid off later. */
export interface BibleThread {
  name: string;
  kind: "character" | "question" | "setup";
  /** Optional (added after the freeze): the thread's fixed story facts, pinned once by the plan so parallel drafts agree (who, timeline, evidence, deadlines, key lines verbatim). */
  canon?: string;
  /** Chapter that introduces it. */
  plantIn: string;
  /** Chapters that return to or pay it off. */
  payoffIn: string[];
}
export interface BibleTerm {
  canonical: string;
  /** Forbidden spellings. */
  variants: string[];
}
export interface Bible {
  v: 1;
  title: string;
  reader: string;
  goal: string;
  architecture: BookArchitecture;
  /** The through-line of the whole book, ≤ 2 × {@link THESIS_MAX} characters. */
  through: string;
  threads: BibleThread[];
  voice: { sample: string; rules: string[] };
  style: { years: string; numerals: string; quotes?: string };
  terms: BibleTerm[];
  chapters: BibleChapter[];
  /** chapterId -> ≤ {@link FACT_SUMMARY_MAX} characters; filled after research. */
  factSummaries: Record<string, string>;
}
export interface Fact {
  claim: string;
  source: string;
  sure: boolean;
}
export type FigureNeed = "photo" | "artwork" | "diagram";
export interface FactSheet {
  chapterId: string;
  /** Bible revision and hash of this chapter's plan entry the research ran under; a late result with other values is dropped. */
  bibleRev: number;
  planKey: string;
  facts: Fact[];
  details: string;
  figures: { need: FigureNeed; subject: string }[];
  summary: string;
}
export interface BookSidecar {
  v: 1;
  bibleRev: number;
  bible: Bible;
  facts: Record<string, FactSheet>;
  /** Full open issues of the last editor pass (Map.md keeps a truncated copy). */
  open?: EditorIssue[];
  /** Last reader-notes apply per chapter, for "undo". */
  notesUndo?: Record<string, NotesUndoRecord>;
}

// ── chief editor / reader notes / rerun: one replacement schema ──
export const REPLACEMENT_KINDS = [
  "repeat",
  "term",
  "number",
  "transition",
  "opening",
  "ending",
  "overview",
  "contradiction",
  "voice",
  "fact",
  "thread"
] as const;
export type ReplacementKind = (typeof REPLACEMENT_KINDS)[number] | "note";
export interface Replacement {
  chapterId: string;
  /** Must occur exactly once in the chapter body. */
  quote: string;
  replacement: string;
  kind: ReplacementKind;
  /** ≤ {@link EDITOR_NOTE_MAX} characters; feeds the chapter's AI proof box. */
  note: string;
}
/** The chief editor's whole-book pass and each chapter's proof pass return the same shape (proof uses kind "fact"). */
export interface EditorOutput {
  replacements: Replacement[];
  open: EditorIssue[];
}
/** Why a replacement became an open issue instead of being applied. */
export type ApplyRejectCode =
  | "quote_missing"
  | "quote_ambiguous"
  | "fingerprint_changed"
  | "locked_chapter"
  | "touches_figure"
  | "touches_heading"
  | "touches_mermaid"
  | "forbidden_variant"
  | "research_voice"
  | "leftover_marker"
  | "backup_failed";
export interface ApplyResult {
  /** chapterId -> new body (only chapters that changed). */
  bodies: Record<string, string>;
  applied: Replacement[];
  rejected: { replacement: Replacement; code: ApplyRejectCode }[];
  open: EditorIssue[];
}

// ── writing ──
/** Writer marker for a real photo/artwork slot; replaced by a figure block or removed with no trace. */
export const FIG_MARKER = /<!-- vam-fig:(\{[^\n]*?\}) -->/g;
export interface FigSlot {
  subject: string;
  kind: "photo" | "artwork";
  /** Optional: English search words for Commons (proper names in their original language); a Chinese subject alone finds nothing there. */
  query?: string;
}

/** AI step failure codes (steps.ts); never model text. */
export type StepFailure = "timeout" | "cancelled" | "bad_json" | "stub" | "empty" | "provider";

// ── figures (B3 produces, B1 recognises; one format) ──
/**
 * A placed figure in a chapter body, always exactly these lines in this order, blank line before and after:
 *   ![<alt>](<https url or vault link>)
 *   *<caption>*
 *   <!-- vam-figure:{"id":"…","hash":"…"} -->
 * The source goes to the chapter's sources list (one `- [<title>](<page url>) · <licence>` line). Fingerprint v2 ignores these three lines
 * and every {@link FIG_MARKER}, so placing a figure never changes a chapter's fingerprint.
 */
export const FIGURE_RECORD = /^<!-- vam-figure:(\{[^\n]*\}) -->$/;
export interface PlacedFigure {
  /** Stable slot id within the chapter. */
  id: string;
  /** {@link hashText} of the image url; the book-wide duplicate check compares these. */
  hash: string;
  url: string;
  page: string;
  licence: string;
  caption: string;
  subject: string;
  kind: "photo" | "artwork";
}

// ── chapter body fingerprint line (inside the program's hidden callout) ──
/** `<!-- book-body:v2 {...} -->`; v1 lines are read with the old rule (same {@link hashText}). */
export const BODY_RECORD_V2 = /^(?:[ \t]{0,3}>[ \t]?)*<!-- book-body:v2 (\{.*\}) -->$/;
export interface BodyRecordV2 {
  /** Fingerprint of the body as the program wrote it (figures and markers excluded). */
  fp: string;
  /** Fingerprint of the text the reader chose "keep my version" for. */
  kept?: string;
  /** Figures the program placed in this chapter. */
  figures?: PlacedFigure[];
  /** Applied notes of the newest editor pass and proof pass for this chapter (feed the AI proof box). */
  proof?: { pass: number; notes: { kind: ReplacementKind; note: string }[] };
}

// ── reader notes undo ──
export interface NotesUndoRecord {
  path: string;
  /** Fingerprint the chapter had right after the apply; undo needs it unchanged, else reverse-replaces per item. */
  fpAfter: string;
  items: { before: string; after: string }[];
  at: string;
}

// ── ports (implemented by experiences/visual-map/book-run.ts; core/book never imports obsidian) ──
export type BookModelRole = "plan" | "write" | "images" | "proof";
export interface AiCall {
  role: BookModelRole;
  prompt: string;
  web?: boolean;
  /** With `web`: the reply counts only when the model searched or fetched (the fact sheet). `label` names the chapter in the host log. */
  requireWeb?: boolean;
  label?: string;
  /** A picture attached for a look-and-compare check (data URL); never rendered into the prompt. */
  imageDataUrl?: string;
  timeoutMs: number;
  signal: AbortSignal;
}
/** `text` is only the model's final message (no lead-in from earlier turns or tool use). The call must honour `signal`. */
export interface AiPort {
  /** Reserves one budget call before sending; resolves to the model text or a {@link StepFailure}. */
  call(request: AiCall): Promise<{ ok: true; text: string } | { ok: false; code: StepFailure }>;
}
export interface VaultPort {
  read(path: string): Promise<string | null>;
  /** Writes only if the file's current text still equals `expected` (null = must not exist). */
  writeIf(path: string, expected: string | null, next: string): Promise<boolean>;
  backup(path: string, text: string): Promise<boolean>;
}

// ── chat / gate edits of the plan (replaces map-chat PlanEditChange / ChatStructureItem) ──
export type BibleEdit =
  | {
      kind: "chapter";
      chapterId: string;
      thesis?: string;
      covers?: string[];
      examples?: BibleExample[];
      role?: BookRole;
      bridge?: string;
    }
  | {
      kind: "book";
      architecture?: BookArchitecture;
      through?: string;
      threads?: BibleThread[];
      voice?: Bible["voice"];
      style?: Bible["style"];
      terms?: BibleTerm[];
      reader?: string;
      goal?: string;
    }
  | { kind: "structure"; op: StructureOp };
export interface SettingsSuggestion {
  field: BookSettingField;
  value: string;
}

// ── sidecar location ──
/** File name of the sidecar, in the same folder as the book's root note. */
export const SIDECAR_NAME = "book-data.json";
/** Map.md keeps at most this many characters of an open issue's quote; the full list lives in the sidecar. */
export const OPEN_QUOTE_MAX = 120;

// ── timing log keys (codes and ms only) ──
export const TIMING_KEYS = [
  "plan_ms",
  "research_ready",
  "draft_ms",
  "revise_ms",
  "canon_ms",
  "canon_mismatches",
  "editor_ms",
  "proof_ms",
  "images_ms",
  "book_total_ms",
  "editor_applied",
  "editor_rejected",
  "proof_applied",
  "proof_rejected"
] as const;
export type TimingKey = (typeof TIMING_KEYS)[number];

/** A short stable hash of a text (line endings normalized); the same function v1 fingerprints used. */
export function hashText(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n?/g, "\n")).digest("hex").slice(0, 16);
}
