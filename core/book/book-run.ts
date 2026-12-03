/**
 * Picture-book engine v2, the run scheduler (B4a). Phases: planning -> gate (owner starts) -> drafting (parallel) -> revising (parallel, every
 * chapter sees all drafts and its fact sheet) -> editing (one whole-book pass) -> proofing (one pass per chapter) -> done. Research runs ahead
 * per chapter (also while the owner reads the plan); pictures run beside the text and never block it. It never imports `obsidian`: the model
 * is an {@link AiPort}, files a {@link VaultPort}, everything else a {@link BookHost}.
 *
 * Writes: one queue per chapter (draft, revise, figure, editor/proof/notes apply, rerun) and one for the sidecar (every write re-reads, merges
 * only its own part, `writeIf`, up to 3 tries). A result may be used only under the run, stop epoch and (text results) chapter `rev` it was sent
 * with; a chapter's text is re-read right before a write and a hand-edited, kept or unknown-fingerprint chapter is never overwritten.
 * Timing is recorded (TIMING_KEYS), never used as a gate. The run is its own budget meter: it takes one call per model request.
 */
import type { ContentLanguage } from "../../i18n";
import { applyReplacements, commitApplied } from "./apply";
import { applyBibleEdit, checkBible, diffBible, planKey, readSidecar, sidecarText, type BibleProblem } from "./bible";
import {
  assembleChapter,
  bodyStateRaw,
  detailBlockOf,
  figureBlock,
  fillMarker,
  integrityFp,
  integrityFpRaw,
  integrityText,
  isKeptRaw,
  keepDetail,
  mayRewriteRaw,
  programStamp,
  readBodyRecord,
  stampDetail,
  readMarkers,
  withDetail,
  withoutHiddenCallouts,
  writeChapter
} from "./chapter-file";
import {
  composeFigure,
  coverFolderName,
  downloadCover,
  figureHash,
  findForSlot,
  imageKey,
  readCoverRecord,
  refind,
  type CommonsFetch,
  type CoverDownload,
  type CoverFetch,
  type CoverRecord,
  type ImageEnv
} from "./images";
import { checkNoteReplacements, markSkipped, undoNotes, undoRecord } from "./notes";
import {
  planBook,
  planRejection,
  researchChapter,
  draftChapter,
  reviseChapter,
  editBook,
  checkCanon,
  type CanonMismatch,
  proofChapter,
  applyReaderNotes,
  type ChapterText,
  type MapCard,
  type StepEnv,
  type StepResult
} from "./steps";
import { effectiveOrder, fenceHolds, mapDifference, readBookRun, reserveBudget, stoppedOnLoad } from "./state";
import { inverseOps, planRestore, undoClosure, type InverseOp } from "./structure";
import {
  BUDGET_STEP,
  clampBudgetLimit,
  MAX_STEP_ATTEMPTS,
  MAX_WRITERS,
  OPEN_QUOTE_MAX,
  hashText,
  type AiPort,
  type AppliedOp,
  type Bible,
  type BibleChapter,
  type BibleEdit,
  type BookPhase,
  type BookRead,
  type BookRunData,
  type BookSettings,
  type BookSidecar,
  type ChapterRun,
  type ChapterState,
  type EditorIssue,
  type EditorOutput,
  type PauseReason,
  type PipelineFieldsPatch,
  type PlacedFigure,
  type Replacement,
  type StepFailure,
  type StructureEditState,
  type StructureOp,
  type TimingKey,
  type VaultPort
} from "./types";

// ── what the host (the plugin side, 4b) supplies ──
export interface MapView {
  rootId: string;
  title: string;
  summary: string;
  /** Every card of the map (chapters and sections) as the plan prompt sees them. */
  cards: MapCard[];
  settings: BookSettings;
  language: ContentLanguage;
  /** Vault path of `book-data.json` (same folder as the root note). */
  sidecarPath: string;
  /** Card id -> note path. */
  paths: Record<string, string>;
  /** Cards whose `book-role` the owner set (the plan never overwrites those). */
  ownerRoles: string[];
  /** The cover image key, so a chapter never repeats the cover. */
  coverKey?: string;
}
export interface StructureResult {
  /** Which ops applied or were turned down (the host simulates and writes the map; `before` is the tree before these ops). */
  edit: Omit<StructureEditState, "runId">;
  /** The book's chapters after the ops, in reading order. */
  chapters: { id: string; title: string; path: string }[];
}
export interface BookHost {
  ai: AiPort;
  vault: VaultPort;
  fetch: CommonsFetch;
  download: CoverFetch;
  readMap(): Promise<MapView>;
  /** Map.md `bookPipeline` as stored (any shape), and its writer (`undefined` removes the key). The run serializes every call. */
  loadRun(): Promise<unknown>;
  saveRun(next: BookRunData | undefined): Promise<void>;
  /** Applies structure ops to the map (and moves removed notes to Archive); never throws for a turned-down op. */
  applyStructure(ops: StructureOp[]): Promise<StructureResult>;
  /**
   * Undoes structure ops (inverse ops, last first) and moves the parked notes of `archived` (card -> Archive path) back; only `chapters` of
   * the result is used. The run has already checked that no target is occupied.
   */
  undoStructure(ops: InverseOp[], archived: Record<string, string>): Promise<StructureResult>;
  setFields(path: string, patch: PipelineFieldsPatch): Promise<void>;
  /** Saves a downloaded cover as a new file in `folder` (an existing file of the same name is reused, never overwritten); `file` is the vault path. */
  saveCover(
    folder: string,
    title: string,
    url: string,
    download: Extract<CoverDownload, { ok: true }>
  ): Promise<{ ok: true; file: string } | { ok: false }>;
  /** Writes the chapter note's `book-cover` frontmatter (see `coverFrontmatterValue`); the text is not touched. */
  setCover(path: string, record: Omit<CoverRecord, "block">): Promise<void>;
  /** The run state or the set of chapters being worked on changed (the UI redraws from `state()`). Never called after `dispose()`. */
  changed?(): void;
  /** The AI call limit a NEW book starts with (the owner's setting); absent = the default. Books already started keep their stored limit. */
  budgetLimit?(): number;
  now(): string;
  newId(): string;
  /** One line, codes and numbers only. */
  log(line: string): void;
  /** Tests only. */
  images?: { slotMs?: number; spacingMs?: number };
}

export type WorkStep = "plan" | "write" | "images" | "proof";
export type Outcome = { ok: true } | { ok: false; code: string };
export interface BookView {
  kind: BookRead["kind"];
  data?: BookRunData;
  bible?: Bible;
  /** Full open issues of the editor and proof passes. */
  open?: EditorIssue[];
  /** A drive (the phases) is going. */
  running: boolean;
  /** A drive or an owner side operation (notes, rerun, figure, plan edit, ...) is going: a new owner action would be refused as busy. */
  busy: boolean;
  /** What each chapter is being worked on right now (the newest step when there are several). */
  working: Record<string, { step: WorkStep; startedAt: number; rerun?: true }>;
  timing: Partial<Record<TimingKey, number>>;
}

interface Cx {
  runId: string;
  epoch: number;
  /** A reader-notes / rerun operation: not part of the drive, so it does not need `status: running`. */
  side: boolean;
  signal: AbortSignal;
}
interface Applied {
  applied: Replacement[];
  open: EditorIssue[];
  rejected: number;
  /** The chapter's Detail after the write. */
  detail?: string;
}
interface Snap {
  id: string;
  title: string;
  text: string;
  readOnly: boolean;
  sentFp: string;
}

/** At most `max` jobs at once; a finished job hands its place straight to the next waiting one. */
class Pool {
  private n = 0;
  private waiting: (() => void)[] = [];
  constructor(private readonly max: number) {}
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.n >= this.max) await new Promise<void>(resolve => this.waiting.push(resolve));
    else this.n++;
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.n--;
    }
  }
}

/** Default chapter length when the owner set none: the old engine had no default and left it to the model (about 3,200 字 per long chapter, see bookLengthRule); this keeps that order of size. */
export const DEFAULT_TARGET_HAN = 3000;
export const DEFAULT_TARGET_WORDS = 1800;
const SPLIT_LANGUAGES = /^(zh|ja|ko)/;
/** The target length of one chapter from the owner's `length` setting (a number or a range; anything else: a default). */
export function chapterTarget(settings: BookSettings, language: string): number {
  const numbers = (settings.length ?? "").match(/\d[\d,]*/g)?.map(n => Number(n.replace(/,/g, ""))) ?? [];
  if (numbers.length >= 2) return Math.round((numbers[0] + numbers[1]) / 2);
  return numbers[0] || (SPLIT_LANGUAGES.test(language) ? DEFAULT_TARGET_HAN : DEFAULT_TARGET_WORDS);
}
const visible = (detail: string): string =>
  withoutHiddenCallouts(detail.replace(/\r\n/g, "\n").split("\n")).join("\n").trim();
/**
 * The sidecar also keeps `proofOpen`, the proofreader's part of `open`, so a new whole-book editor pass can replace the editor's issues and keep
 * the proof issues of chapters that are not proofread again. Not in the frozen type; an older file without it simply has none.
 */
type ProofTagged = BookSidecar & { proofOpen?: EditorIssue[] };
const proofOpenOf = (side: ProofTagged | undefined): EditorIssue[] => side?.proofOpen ?? [];
const withProofOpen = (side: BookSidecar, proofOpen: EditorIssue[]): BookSidecar => {
  const tagged: ProofTagged = { ...side, proofOpen };
  return tagged;
};
const clip = (issue: EditorIssue): EditorIssue => ({ ...issue, quote: issue.quote.slice(0, OPEN_QUOTE_MAX) });
const factsKeyOf = (facts: BookSidecar["facts"]): string =>
  hashText(
    JSON.stringify(
      Object.keys(facts)
        .sort()
        .map(id => [id, facts[id].planKey])
    )
  );
const problemKeys = (bible: Bible): Set<string> => new Set(checkBible(bible).map(p => JSON.stringify(p)));
const grew = (before: Bible, after: Bible): boolean => {
  const old = problemKeys(before);
  return checkBible(after).some((p: BibleProblem) => !old.has(JSON.stringify(p)));
};
/** The bible after the map changed shape: chapters follow the map's list and titles, new ones start empty, threads lose gone chapters. */
function reconcile(bible: Bible, chapters: { id: string; title: string }[]): Bible {
  const byId = new Map(bible.chapters.map(c => [c.id, c]));
  const ids = new Set(chapters.map(c => c.id));
  const fresh = (c: { id: string }): BibleChapter => ({
    id: c.id,
    title: "",
    role: "body",
    thesis: "",
    covers: [],
    overview: false,
    examples: []
  });
  const list = chapters.map(c => ({ ...(byId.get(c.id) ?? fresh(c)), title: c.title }));
  return {
    ...bible,
    chapters: list.map(c => (c.children ? { ...c, children: c.children.filter(id => ids.has(id)) } : c)),
    threads: bible.threads
      .filter(t => ids.has(t.plantIn))
      .map(t => ({ ...t, payoffIn: t.payoffIn.filter(id => ids.has(id)) }))
  };
}
/** The place a parked note came from: `Archive/<name>` (or `<name> (2)`) back to the folder above. */
const originalPath = (archive: string): string =>
  archive.replace(
    /(^|\/)Archive\/(.+?)(?: \(\d+\))?(\.[^./]+)?$/,
    (_m, dir: string, base: string, ext = "") => `${dir}${base}${ext}`
  );
/** `detail` with the picture `from` replaced by `to` (block, record and sources line); undefined when the block is no longer there as placed. */
function swapFigure(detail: string, from: PlacedFigure, to: PlacedFigure, heading: string): string | undefined {
  const block = figureBlock(from);
  const at = detail.indexOf(block);
  if (at < 0) return undefined;
  const figures = (readBodyRecord(detail)?.figures ?? []).map(f => (f.hash === from.hash ? to : f));
  let next = `${detail.slice(0, at)}${figureBlock(to)}${detail.slice(at + block.length)}`;
  const [was, now] = [composeFigure(from)?.source, composeFigure(to)?.source];
  if (now) next = was && next.includes(was) ? next.replace(was, () => now) : addSource(next, now, heading);
  return stampDetail(next, { figures });
}
/** The Detail with one sources line added under the sources heading (made if missing), before the hidden record callout. */
function addSource(detail: string, line: string, heading: string): string {
  const lines = detail.split("\n");
  const at = lines.findIndex(l =>
    /^#{1,6}[ \t]+(?:圖片來源|图片来源|來源|来源|Image sources|Sources)[ \t]*$/i.test(l.trim())
  );
  if (at >= 0) {
    let end = at + 1;
    while (end < lines.length && (!lines[end].trim() || /^\s*[-*+]\s/.test(lines[end]))) end++;
    while (end > at + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, line);
    return lines.join("\n");
  }
  const hidden = lines.findIndex(l => /^[ \t]{0,3}>[ \t]?\[!vam-book\]/i.test(l));
  const block = ["", `## ${heading}`, "", line, ""];
  if (hidden < 0) return `${detail.replace(/\s+$/, "")}\n${block.join("\n")}`;
  lines.splice(hidden, 0, ...block.slice(1));
  return lines.join("\n");
}

export class BookRun {
  private kind: BookRead["kind"] = "absent";
  private data?: BookRunData;
  private side?: BookSidecar;
  private map?: MapView;
  private ctl = new AbortController();
  private sideCtls = new Set<AbortController>();
  private driving?: Promise<void>;
  private queues = new Map<string, Promise<unknown>>();
  private saves: Promise<void> = Promise.resolve();
  private research = new Map<string, Promise<void>>();
  private imageJobs = new Map<string, Promise<void>>();
  private researchPool = new Pool(MAX_WRITERS);
  private writers = new Pool(MAX_WRITERS);
  private used = new Set<string>();
  private imageRun = { waited: 0 };
  private imageStart?: number;
  private runStart = Date.now();
  private timing: Partial<Record<TimingKey, number>> = {};
  private busy = new Set<string>();
  private disposed = false;
  private work = new Map<string, { id: string; step: WorkStep; startedAt: number; rerun?: true }>();
  /** The host's vault, but nothing is written once the run is disposed. */
  private readonly vault: VaultPort;

  constructor(private readonly host: BookHost) {
    const v = host.vault;
    this.vault = {
      read: p => v.read(p),
      writeIf: (p, expected, next) => (this.disposed ? Promise.resolve(false) : v.writeIf(p, expected, next)),
      backup: (p, text) => (this.disposed ? Promise.resolve(false) : v.backup(p, text))
    };
  }

  // ── reading ──
  state(): BookView {
    return {
      kind: this.kind,
      data: this.data,
      bible: this.side?.bible,
      open: this.side?.open,
      running: !!this.driving || this.starting,
      busy: !!this.driving || this.busy.size > 0 || this.sideCtls.size > 0,
      working: this.workingNow(),
      timing: { ...this.timing }
    };
  }
  private workingNow(): BookView["working"] {
    const out: BookView["working"] = {};
    for (const w of this.work.values())
      if (!out[w.id] || w.startedAt >= out[w.id].startedAt)
        out[w.id] = { step: w.step, startedAt: w.startedAt, ...(w.rerun ? { rerun: true as const } : {}) };
    return out;
  }
  /** Runs `job` with the chapter shown as being worked on (`step`) for the UI. */
  private async working<T>(id: string, step: WorkStep, rerun: boolean, job: () => Promise<T>): Promise<T> {
    const key = `${id}|${step}`;
    this.work.set(key, { id, step, startedAt: Date.now(), ...(rerun ? { rerun: true as const } : {}) });
    this.notify();
    try {
      return await job();
    } finally {
      this.work.delete(key);
      this.notify();
    }
  }
  private notify(): void {
    if (!this.disposed) this.host.changed?.();
  }
  /** The view is gone: every call is aborted and nothing is written or reported from now on (a run that was going comes back stopped on the next load). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ctl.abort();
    for (const c of this.sideCtls) c.abort();
    this.research.clear();
  }
  /** Resolves when no drive, research, picture job or write is pending (tests, and the UI before it re-reads). */
  async whenIdle(): Promise<void> {
    for (;;) {
      const pending = [
        this.driving,
        ...this.research.values(),
        ...this.imageJobs.values(),
        this.saves,
        ...this.queues.values()
      ];
      await Promise.all(pending.flatMap(p => (p ? [p.catch(() => undefined)] : [])));
      if (!this.driving && !this.research.size && !this.imageJobs.size) return;
    }
  }

  /** Reads Map.md and the sidecar. A run that was "running" when the app closed comes back stopped. */
  load(): Promise<BookView> {
    // One read at a time: a read that overlapped another would find the state cleared and stop a waiting gate.
    return this.enqueue("load", () => this.read());
  }
  private async read(): Promise<BookView> {
    const read = readBookRun({ bookPipeline: await this.host.loadRun() });
    // Read again in the same session (Map.md changed under the waiting plan): the gate is still waiting, nothing "was running" before.
    const stayAtGate =
      this.data?.phase === "gate" &&
      this.data.status === "running" &&
      read.kind === "usable" &&
      read.data.runId === this.data.runId;
    this.kind = read.kind;
    this.data = undefined;
    this.side = undefined;
    this.map = await this.host.readMap();
    if (read.kind === "usable") {
      this.data = stayAtGate ? read.data : stoppedOnLoad(read.data);
      if (this.data !== read.data) {
        this.host.log(`book-stopped-on-load phase=${this.data.phase}`);
        this.commit(d => d);
      }
      if (this.data.phase !== "planning") {
        this.side = readSidecar(await this.vault.read(this.map.sidecarPath)) ?? undefined;
        if (!this.side)
          this.commit(d => ({ ...d, status: "stopped", pauseReason: "failed", failureCode: "sidecar_missing" }));
        else this.checkMap();
      }
    }
    return this.state();
  }

  // ── owner actions ──
  /** Plans a new book and stops at the gate (resolves then). Refused while a book that is not done exists. */
  async start(): Promise<Outcome> {
    if (this.driving || this.busy.size) return { ok: false, code: "busy" };
    if (this.kind === "legacy" || this.kind === "unusable") return { ok: false, code: this.kind };
    if (this.kind === "usable" && this.data?.phase !== "done") return { ok: false, code: "exists" };
    this.map = await this.host.readMap();
    // A root alone has no chapter to write: refused before any call.
    if (!this.map.cards.length) return { ok: false, code: "empty" };
    const now = this.host.now();
    this.side = undefined;
    this.timing = {};
    this.kind = "usable";
    this.data = {
      v: 2,
      runId: this.host.newId(),
      phase: "planning",
      status: "running",
      stopEpoch: 0,
      revision: 0,
      budget: { used: 0, limit: clampBudgetLimit(this.host.budgetLimit?.()) },
      order: [],
      chapters: {},
      bibleRev: 0,
      factsKey: "",
      startedAt: now,
      phaseStartedAt: now
    };
    this.commit(d => d);
    await this.launch();
    return { ok: true };
  }
  /** Gate: the owner starts the writing. Resolves when the drive ends (done, paused or stopped). */
  async approve(): Promise<Outcome> {
    const d = this.data;
    if (!d || d.phase !== "gate" || !this.side) return { ok: false, code: "wrong_phase" };
    if (this.driving || this.busy.size) return { ok: false, code: "busy" };
    if (d.pauseReason === "map") return { ok: false, code: "map" };
    this.map = await this.host.readMap();
    if (this.checkMap()) return { ok: false, code: "map" };
    this.starting = true;
    this.commit(x => ({
      ...this.running(x),
      phase: "drafting",
      phaseStartedAt: this.host.now(),
      accepted: [...effectiveOrder(x)],
      gateTrace: [...(x.gateTrace ?? []), `${this.host.now()} approve ok`].slice(-20)
    }));
    await this.launch();
    return { ok: true };
  }
  /** Stops everything at once: results still in flight are dropped (stop epoch), calls are aborted. */
  async stop(by = "unknown"): Promise<void> {
    this.host.log(`book-stop by=${by} phase=${this.data?.phase ?? "-"} status=${this.data?.status ?? "-"}`);
    this.halt();
    await this.driving?.catch(() => undefined);
    await this.saves;
  }
  /** Continues a stopped or paused run where it was (a budget pause gets `addBudget`, default one step more). */
  async resume(options: { addBudget?: number } = {}): Promise<Outcome> {
    const d = this.data;
    if (!d || this.kind !== "usable" || d.phase === "done") return { ok: false, code: "wrong_phase" };
    if (d.pauseReason === "map") return { ok: false, code: "map" };
    await this.driving?.catch(() => undefined);
    if (this.busy.size) return { ok: false, code: "busy" };
    this.map = await this.host.readMap();
    if (this.checkMap()) return { ok: false, code: "map" };
    const extra = options.addBudget ?? (d.pauseReason === "budget" ? BUDGET_STEP : 0);
    this.starting = true;
    this.commit(x => ({ ...this.running(x), budget: { used: x.budget.used, limit: x.budget.limit + extra } }));
    await this.launch();
    return { ok: true };
  }
  /** "Try again" after a failure: every chapter that gave up and the editor/proof passes get fresh attempts, then it continues. */
  async retry(): Promise<Outcome> {
    const d = this.data;
    if (!d || this.kind !== "usable") return { ok: false, code: "wrong_phase" };
    await this.driving?.catch(() => undefined);
    if (this.busy.size) return { ok: false, code: "busy" };
    const fixed: Record<string, ChapterRun> = {};
    let phase: BookPhase = d.phase;
    for (const [id, ch] of Object.entries(d.chapters)) {
      if (ch.state !== "needs-review") continue;
      const hasText = !!(await this.readChapter(id))?.detail.trim();
      const state: ChapterState = !this.side?.facts[id]
        ? "planned"
        : !hasText
          ? "researched"
          : phase === "revising" || phase === "drafting"
            ? "drafted"
            : phase === "editing"
              ? "revised"
              : "edited";
      fixed[id] = { ...ch, state, attempts: 0 };
    }
    const states = Object.values(fixed).map(c => c.state);
    if (d.phase === "done" && states.length)
      phase = states.some(s => s === "planned" || s === "researched")
        ? "drafting"
        : states.includes("drafted")
          ? "revising"
          : "proofing";
    this.commit(x => ({
      ...this.running(x),
      phase,
      chapters: { ...x.chapters, ...fixed },
      editor: x.editor && !x.editor.done ? { ...x.editor, attempts: 0 } : x.editor,
      proof:
        x.proof &&
        Object.fromEntries(Object.entries(x.proof).map(([id, p]) => [id, p.done ? p : { ...p, attempts: 0 }]))
    }));
    await this.launch();
    return { ok: true };
  }
  /** Gives up the book: removes `bookPipeline` (only for a legacy run or one that is not running). */
  async abandon(): Promise<Outcome> {
    if (this.driving || this.busy.size) return { ok: false, code: "busy" };
    if (this.kind === "unusable") return { ok: false, code: "unusable" };
    this.data = undefined;
    this.side = undefined;
    this.kind = "absent";
    this.saves = this.saves
      .then(() => (this.disposed ? undefined : this.host.saveRun(undefined)))
      .catch(() => this.host.log("book-save-failed"));
    this.notify();
    await this.saves;
    return { ok: true };
  }

  /** At the gate: plan edits (what the planning chat or the owner's changes to the plan callouts ask for). A thread to a chapter that is not there is turned down; structure edits go to the map. */
  async editPlan(edits: BibleEdit[]): Promise<Outcome & { applied?: number; skipped?: number }> {
    const d = this.data;
    if (!d || d.phase !== "gate" || !this.side) return { ok: false, code: "wrong_phase" };
    if (this.driving || this.busy.has("chat")) return { ok: false, code: "busy" };
    this.busy.add("chat");
    try {
      return await this.withSide(cx => this.applyEdits(cx, edits));
    } finally {
      this.busy.delete("chat");
    }
  }
  private async applyEdits(cx: Cx, edits: BibleEdit[]): Promise<Outcome & { applied?: number; skipped?: number }> {
    const ops = edits.flatMap(e => (e.kind === "structure" ? [e.op] : []));
    let res: StructureResult | undefined;
    if (ops.length) {
      const done = await this.structured(() => this.host.applyStructure(ops));
      if (!done.ok) return { ok: false, code: done.code };
      res = done.value;
    }
    const plain = edits.filter((e): e is Exclude<BibleEdit, { kind: "structure" }> => e.kind !== "structure");
    const r = await this.reshape({
      list: res?.chapters,
      edits: plain,
      edit: x =>
        res && x.structureEdit
          ? this.mergeEdit(x.structureEdit, res.edit)
          : res
            ? { runId: x.runId, ...res.edit }
            : x.structureEdit
    });
    if (!r.ok) return r;
    this.afterReshape(cx, r);
    return { ok: true, applied: plain.length - r.skipped + ops.length, skipped: r.skipped };
  }
  private afterReshape(cx: Cx, r: { research: string[]; removed: string[] }): void {
    for (const id of [...r.research, ...r.removed]) this.research.delete(id);
    this.kickResearch(cx);
  }
  /**
   * The shared tail of every change of the plan or the chapter list: the bible follows the list (`reconcile`) and takes the edits (one that makes
   * the bible worse is skipped), changed chapters lose their fact sheet and are researched again, the run's chapters follow the list.
   */
  private async reshape(change: {
    list?: { id: string; title: string; path: string }[];
    edits?: Exclude<BibleEdit, { kind: "structure" }>[];
    /** Chapters to research again whatever the diff says (merge targets of an undo). */
    extra?: string[];
    edit?: (x: BookRunData) => StructureEditState | undefined;
  }): Promise<{ ok: false; code: string } | { ok: true; skipped: number; research: string[]; removed: string[] }> {
    if (!this.data || !this.side) return { ok: false, code: "wrong_phase" };
    const before = this.side.bible;
    let skipped = 0;
    let research: string[] = [];
    let removed: string[] = [];
    const ok = await this.mergeSidecar(cur => {
      skipped = 0;
      let bible = change.list ? reconcile(cur.bible, change.list) : cur.bible;
      for (const edit of change.edits ?? []) {
        const next = applyBibleEdit(bible, edit);
        if (grew(bible, next)) skipped++;
        else bible = next;
      }
      const diff = diffBible(before, bible);
      research = [
        ...new Set([...diff.research, ...(change.extra ?? []).filter(id => bible.chapters.some(c => c.id === id))])
      ];
      removed = diff.removed;
      if (!research.length && !removed.length) return { ...cur, bible };
      const gone = new Set([...research, ...removed]);
      const bibleRev = cur.bibleRev + 1;
      const facts = Object.fromEntries(
        Object.entries(cur.facts)
          .filter(([id]) => !gone.has(id))
          .map(([id, s]) => [id, { ...s, bibleRev }])
      );
      const factSummaries = Object.fromEntries(Object.entries(bible.factSummaries).filter(([id]) => !gone.has(id)));
      return { ...cur, bibleRev, facts, bible: { ...bible, factSummaries } };
    });
    if (!ok) return { ok: false, code: "sidecar" };
    const parts = change.list ? await this.chaptersFrom(change.list, this.data.chapters) : undefined;
    this.commit(x => {
      const chapters = { ...(parts?.chapters ?? x.chapters) };
      for (const id of research)
        if (chapters[id] && !["hand-edited", "kept", "removed"].includes(chapters[id].state))
          chapters[id] = { ...chapters[id], state: "planned", attempts: 0 };
      const edit = change.edit?.(x);
      return {
        ...x,
        chapters,
        order: parts?.order ?? x.order,
        bibleRev: this.side!.bibleRev,
        factsKey: factsKeyOf(this.side!.facts),
        ...(edit ? { structureEdit: edit } : {})
      };
    });
    return { ok: true, skipped, research, removed };
  }
  /**
   * At the gate: takes back structure edits (`"all"`, or the chosen ones plus every later one that leans on them). Refused whole (`blocked`: the
   * cards) when a parked note cannot go back because its place is taken or its Archive file is gone.
   */
  async undoStructure(opIds: string[] | "all"): Promise<Outcome & { blocked?: string[] }> {
    const d = this.data;
    const edit = d?.structureEdit;
    if (!d || d.phase !== "gate" || !this.side) return { ok: false, code: "wrong_phase" };
    if (this.driving || this.busy.has("chat")) return { ok: false, code: "busy" };
    const undone = new Set(edit?.undone ?? []);
    const live = (edit?.applied ?? []).filter(a => !undone.has(a.id));
    const want = opIds === "all" ? live.map(a => a.id) : opIds.filter(id => live.some(a => a.id === id));
    if (!edit || !want.length) return { ok: false, code: "nothing" };
    this.busy.add("chat");
    try {
      return await this.withSide(async cx => {
        const ids = undoClosure(live, want, edit.before.rootId);
        const ops = inverseOps(live, ids);
        const archived = edit.archived ?? {};
        const cards = ops.flatMap(o => (o.kind === "restore" ? [o.card] : []));
        const originals = Object.fromEntries(
          cards.filter(c => archived[c] !== undefined).map(c => [c, originalPath(archived[c])])
        );
        const present = new Set<string>();
        for (const path of [...Object.values(archived), ...Object.values(originals)])
          if ((await this.vault.read(path)) !== null) present.add(path);
        const plan = planRestore(archived, cards, originals, p => present.has(p));
        if (plan.blocked.length) return { ok: false, code: "blocked", blocked: plan.blocked.map(b => b.card) };
        const undone = await this.structured(() => this.host.undoStructure(ops, archived));
        if (!undone.ok) return { ok: false, code: undone.code };
        const res = undone.value;
        const now = this.data;
        if (!now || now.runId !== d.runId || now.phase !== "gate" || this.disposed) return { ok: false, code: "stale" };
        const back = new Set(plan.moves.map(m => m.card));
        const r = await this.reshape({
          list: res.chapters,
          extra: live.flatMap(a => (ids.has(a.id) && a.op.kind === "merge" ? [a.op.into] : [])),
          edit: x =>
            x.structureEdit && {
              ...x.structureEdit,
              undone: [...(x.structureEdit.undone ?? []), ...ids],
              archived: Object.fromEntries(Object.entries(x.structureEdit.archived ?? {}).filter(([c]) => !back.has(c)))
            }
        });
        if (!r.ok) return r;
        this.afterReshape(cx, r);
        return { ok: true };
      });
    } finally {
      this.busy.delete("chat");
    }
  }
  /** Map changed under a paused run: "go on with the map as it is now" (chapters follow the map, new ones are researched, then the run continues). */
  async keepMap(): Promise<Outcome> {
    const d = this.data;
    if (!d || d.pauseReason !== "map" || !this.side) return { ok: false, code: "wrong_phase" };
    await this.driving?.catch(() => undefined);
    if (this.busy.size) return { ok: false, code: "busy" };
    this.busy.add("map");
    try {
      this.map = await this.host.readMap();
      const list = this.mapChapters();
      const ids = list.map(c => c.id);
      const added = mapDifference(d, ids).added;
      const r = await this.reshape({ list });
      if (!r.ok) return r;
      this.commit(x => {
        const { pauseReason: _p, changed: _c, ...rest } = x;
        const later = added.length > 0 && ["revising", "editing", "proofing"].includes(x.phase);
        return {
          ...rest,
          accepted: ids,
          ...(later ? { phase: "drafting" as const, editor: undefined } : {})
        };
      });
    } finally {
      this.busy.delete("map");
    }
    return this.resume();
  }
  /** After the run is done: the chief editor reads the whole book once more; only chapters whose text changed since are proofread again. */
  async editAgain(): Promise<Outcome> {
    const d = this.data;
    if (!d || this.kind !== "usable" || d.phase !== "done" || !this.side) return { ok: false, code: "wrong_phase" };
    if (this.driving || this.busy.size) return { ok: false, code: "busy" };
    this.commit(x => ({
      ...this.running(x),
      phase: "editing",
      phaseStartedAt: this.host.now(),
      editor: { key: "", attempts: 0, open: x.editor?.open ?? [] }
    }));
    await this.launch();
    return { ok: true };
  }
  /** "Find another picture" for one placed figure; `previous` is what to hand to {@link restoreFigure} for "put the old one back". Only pictures the program recorded (v2). */
  async refindFigure(chapterId: string, hash: string): Promise<Outcome & { previous?: PlacedFigure }> {
    const guard = this.sideGuard(chapterId);
    if (guard) return guard;
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        const file = await this.readChapter(chapterId);
        if (!file) return { ok: false, code: "missing" };
        const rec = readBodyRecord(file.detail);
        if (rec?.v !== 2) return { ok: false, code: "legacy_figure" };
        const old = rec.figures?.find(f => f.hash === hash);
        if (!old) return { ok: false, code: "no_figure" };
        if (!mayRewriteRaw(file.raw)) return { ok: false, code: "locked" };
        this.used = await this.usedHashes();
        const r = await this.working(chapterId, "images", true, () =>
          refind(old, this.imageEnv(cx, this.data!.chapters[chapterId].title))
        );
        if (!r.ok) return { ok: false, code: r.code };
        if (!this.holds(cx)) return { ok: false, code: "stale" };
        if (!composeFigure(r.figure)) return { ok: false, code: "no_picture" };
        const code = await this.swapIn(cx, chapterId, old, r.figure);
        return code === "ok" ? { ok: true, previous: old } : { ok: false, code };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }
  /** Puts `previous` (from {@link refindFigure}) back in place of the picture with `currentHash`. */
  async restoreFigure(chapterId: string, previous: PlacedFigure, currentHash: string): Promise<Outcome> {
    const guard = this.sideGuard(chapterId);
    if (guard) return guard;
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        const file = await this.readChapter(chapterId);
        const rec = file && readBodyRecord(file.detail);
        if (!file || rec?.v !== 2) return { ok: false, code: file ? "legacy_figure" : "missing" };
        const current = rec.figures?.find(f => f.hash === currentHash);
        if (!current) return { ok: false, code: "no_figure" };
        const code = await this.swapIn(cx, chapterId, current, previous);
        return code === "ok" ? { ok: true } : { ok: false, code };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }
  private async swapIn(cx: Cx, id: string, from: PlacedFigure, to: PlacedFigure): Promise<string> {
    let swapped = false;
    const heading = SPLIT_LANGUAGES.test(this.map!.language) ? "圖片來源" : "Image sources";
    const code = await this.rewriteDetail(cx, id, detail => {
      const next = swapFigure(detail, from, to, heading);
      swapped = next !== undefined;
      return next ?? detail;
    });
    return code !== "ok" ? code : swapped ? "ok" : "missing_figure";
  }
  /** "Keep my version" of a hand-edited chapter: the program stops asking and leaves it alone. */
  async keepChapter(chapterId: string): Promise<Outcome> {
    const guard = this.sideGuard(chapterId);
    if (guard) return guard;
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        const code = await this.rewriteDetail(cx, chapterId, keepDetail);
        if (code !== "ok") return { ok: false, code };
        const file = await this.readChapter(chapterId);
        if (!file) return { ok: false, code: "missing" };
        this.patch(chapterId, {
          state: "kept",
          rev: this.data!.chapters[chapterId].rev + 1,
          fp: integrityFp(file.detail)
        });
        return { ok: true };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }

  /** Reader notes on one chapter (any chapter, hand-edited ones too): one call, the same apply rules, undo kept in the sidecar. Refused while the drive runs. */
  async applyNotes(chapterId: string, notes: string): Promise<Outcome & { applied?: number; skipped?: number }> {
    const guard = this.sideGuard(chapterId);
    if (guard) return guard;
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        const ch = this.data!.chapters[chapterId];
        const file = await this.readChapter(chapterId);
        if (!file) return { ok: false, code: "missing" };
        const sentFp = integrityFp(file.detail);
        const r = await applyReaderNotes(
          this.env(cx),
          this.side!.bible,
          { id: chapterId, title: ch.title, text: visible(file.detail) },
          notes
        );
        if (!r.ok) return { ok: false, code: r.code };
        const { ok, refused } = checkNoteReplacements(r.value);
        const done = await this.applyOne(cx, chapterId, ok, sentFp, { pass: 2, locked: false });
        if (done.applied.length && done.detail !== undefined) {
          const rec = undoRecord(ch.path, done.detail, done.applied, this.host.now());
          await this.mergeSidecar(cur => ({ ...cur, notesUndo: { ...cur.notesUndo, [chapterId]: rec } }));
        }
        const skippedQuotes = [...refused.map(x => x.replacement.quote), ...done.open.map(i => i.quote)];
        if (skippedQuotes.length) await this.rewriteDetail(cx, chapterId, d => markSkipped(d, skippedQuotes));
        return { ok: true, applied: done.applied.length, skipped: skippedQuotes.length };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }
  /** Undoes the last reader-notes apply of a chapter (whole when the chapter is unchanged since, else paragraph by paragraph). */
  async undoNotes(chapterId: string): Promise<Outcome & { restored?: number; skipped?: number }> {
    const guard = this.sideGuard(chapterId);
    const rec = this.side?.notesUndo?.[chapterId];
    if (guard) return guard;
    if (!rec) return { ok: false, code: "nothing" };
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        let counts = { restored: 0, skipped: 0 };
        const code = await this.rewriteDetail(cx, chapterId, detail => {
          const r = undoNotes(detail, rec);
          counts = { restored: r.restored, skipped: r.skipped };
          return r.restored ? programStamp(detail, r.text) : detail;
        });
        if (code !== "ok") return { ok: false, code };
        const { [chapterId]: _gone, ...rest } = this.side?.notesUndo ?? {};
        await this.mergeSidecar(cur => ({ ...cur, notesUndo: rest }));
        return { ok: true, ...counts };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }
  /** "Rewrite this chapter with AI": draft, revise, an editor pass that may touch only this chapter, proof, pictures. Replaces the owner's text only for the text as it is now. */
  async rerunChapter(chapterId: string): Promise<Outcome> {
    const guard = this.sideGuard(chapterId);
    if (guard) return guard;
    this.busy.add(chapterId);
    try {
      return await this.withSide(async cx => {
        const first = await this.readChapter(chapterId);
        const sheet = this.side!.facts[chapterId];
        if (!first || !sheet)
          return { ok: false, code: !first && (await this.bodyless(chapterId)) ? "no_body" : "no_facts" };
        const permit = integrityFpRaw(first.raw);
        const target = chapterTarget(this.map!.settings, this.map!.language);
        const tries = async <T>(call: () => Promise<StepResult<T>>): Promise<StepResult<T>> => {
          let last: StepResult<T> = { ok: false, code: "provider" };
          for (let n = 0; n < MAX_STEP_ATTEMPTS && this.alive(cx); n++) {
            last = await call();
            if (last.ok || last.code === "cancelled") break;
          }
          return last;
        };
        const rev = () => this.data!.chapters[chapterId].rev;
        const rewrite = async (): Promise<{ ok: false; code: string } | undefined> => {
          const drafted = await tries(() => draftChapter(this.env(cx), this.side!.bible, chapterId, sheet, target));
          if (!drafted.ok) return { ok: false, code: drafted.code };
          if ((await this.writeText(cx, chapterId, rev(), drafted.value, "drafted", { rerun: true, permit })) !== "ok")
            return { ok: false, code: "write" };
          const drafts = await this.snapshotTexts();
          const revised = await tries(() =>
            reviseChapter(this.env(cx), this.side!.bible, chapterId, drafts, sheet, target)
          );
          if (!revised.ok) return { ok: false, code: revised.code };
          const now = await this.readChapter(chapterId);
          if (
            !now ||
            (await this.writeText(cx, chapterId, rev(), revised.value, "revised", {
              rerun: true,
              permit: integrityFpRaw(now.raw)
            })) !== "ok"
          )
            return { ok: false, code: "write" };
          return undefined;
        };
        const failed = await this.working(chapterId, "write", true, rewrite);
        if (failed) return failed;
        this.used = await this.usedHashes();
        await this.imageJob(cx, chapterId);
        await this.editorPass(cx, chapterId);
        await this.proofOne(cx, chapterId);
        return { ok: true };
      });
    } finally {
      this.busy.delete(chapterId);
    }
  }

  // ── plumbing ──
  /** The book's chapters on the map now (the root's direct children). */
  private mapChapters(): { id: string; title: string; path: string }[] {
    const map = this.map!;
    return map.cards.flatMap(c =>
      c.parent === map.rootId && map.paths[c.id] !== undefined
        ? [{ id: c.id, title: c.title, path: map.paths[c.id] }]
        : []
    );
  }
  /** The map's chapters no longer match what the run accepted: the run pauses (`map`) with the differing ids. True when it paused. */
  private checkMap(): boolean {
    const d = this.data;
    if (!d || !this.map || d.phase === "planning" || d.phase === "done") return false;
    const diff = mapDifference(
      d,
      this.mapChapters().map(c => c.id)
    );
    if (!diff.added.length && !diff.missing.length) return false;
    if (d.status === "running") this.halt({ reason: "map" });
    else this.commit(x => ({ ...x, pauseReason: "map" }));
    this.commit(x => ({ ...x, changed: diff }));
    return true;
  }
  private sideGuard(chapterId: string): { ok: false; code: string } | undefined {
    if (!this.data || !this.side || !this.data.chapters[chapterId]) return { ok: false, code: "no_chapter" };
    if (this.driving || (this.data.status === "running" && this.data.phase !== "gate" && this.data.phase !== "done"))
      return { ok: false, code: "busy" };
    return this.busy.has(chapterId) || this.busy.has("chat") ? { ok: false, code: "busy" } : undefined;
  }
  /** The host throws `structure_failed:<code>` when the map turns a structure change down; that is an outcome, not a crash. */
  private async structured<T>(call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; code: string }> {
    try {
      return { ok: true, value: await call() };
    } catch (error) {
      const message = (error as { message?: unknown } | null)?.message;
      const m = typeof message === "string" ? /^structure_failed:(\w+)/.exec(message) : null;
      if (!m) throw error;
      return { ok: false, code: `structure_${m[1]}` };
    }
  }
  private async withSide<T>(fn: (cx: Cx) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    this.sideCtls.add(ctl);
    try {
      return await fn({ runId: this.data!.runId, epoch: this.data!.stopEpoch, side: true, signal: ctl.signal });
    } finally {
      this.sideCtls.delete(ctl);
    }
  }
  private running(d: BookRunData): BookRunData {
    const { pauseReason: _p, failureCode: _f, changed: _c, ...rest } = d;
    return { ...rest, status: "running" };
  }
  private mergeEdit(old: StructureEditState, add: Omit<StructureEditState, "runId">): StructureEditState {
    return {
      ...old,
      applied: [...old.applied, ...add.applied] as AppliedOp[],
      rejected: [...old.rejected, ...add.rejected],
      ...(add.overCap ? { overCap: true as const } : {}),
      archived: { ...old.archived, ...add.archived }
    };
  }
  /** Commits a change of the run state (in memory at once, to Map.md through one queue). */
  private commit(change: (d: BookRunData) => BookRunData): void {
    if (this.disposed) return;
    const next = { ...change(this.data!), revision: this.data!.revision + 1 };
    this.data = next;
    this.saves = this.saves
      .then(() => (this.disposed ? undefined : this.host.saveRun(next)))
      .catch(() => this.host.log("book-save-failed"));
    this.notify();
  }
  private patch(id: string, change: Partial<ChapterRun>): void {
    this.commit(d => ({ ...d, chapters: { ...d.chapters, [id]: { ...d.chapters[id], ...change } } }));
  }
  private enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(job);
    this.queues.set(
      key,
      next.catch(() => undefined)
    );
    return next;
  }
  private alive(cx: Cx): boolean {
    const d = this.data;
    return (
      !this.disposed &&
      !!d &&
      d.runId === cx.runId &&
      d.stopEpoch === cx.epoch &&
      (cx.side || d.status === "running") &&
      !cx.signal.aborted
    );
  }
  /** The result's run, stop epoch and (with `rev`) chapter rev are all still current. */
  private holds(cx: Cx, chapterId?: string, rev?: number): boolean {
    const d = this.data;
    if (!d || !this.alive(cx)) return false;
    return fenceHolds({ ...d, status: "running" }, { runId: cx.runId, stopEpoch: cx.epoch, chapterId, rev });
  }
  private halt(pause?: { reason: PauseReason; code?: string }): void {
    const d = this.data;
    if (!d) return;
    const active = d.status === "running" || this.sideCtls.size > 0;
    if (!active) return;
    if (pause)
      this.host.log(`book-halt reason=${pause.reason}${pause.code ? ` code=${pause.code}` : ""} phase=${d.phase}`);
    this.commit(x => {
      const { pauseReason: _p, failureCode: _f, ...rest } = x;
      return {
        ...rest,
        status: "stopped",
        stopEpoch: x.stopEpoch + 1,
        ...(pause ? { pauseReason: pause.reason, ...(pause.code ? { failureCode: pause.code } : {}) } : {})
      };
    });
    this.ctl.abort();
    for (const c of this.sideCtls) c.abort();
    this.research.clear();
  }
  private env(cx: Cx): StepEnv {
    const language = this.map!.language;
    return {
      ai: this.ai,
      language,
      signal: cx.signal,
      lengthUnit: SPLIT_LANGUAGES.test(language) ? "characters" : "words"
    };
  }
  /** The model port every step gets: takes one call from the budget first; none left pauses the run. */
  private ai: AiPort = {
    call: async request => {
      const d = this.data;
      if (request.signal.aborted || !d) return { ok: false, code: "cancelled" };
      const budget = reserveBudget(d.budget);
      if (!budget) {
        this.halt({ reason: "budget" });
        return { ok: false, code: "cancelled" };
      }
      this.commit(x => ({ ...x, budget }));
      return this.host.ai.call(request);
    }
  };
  private mark(key: TimingKey, value: number): void {
    this.timing[key] = (this.timing[key] ?? 0) + value;
    this.host.log(`book-timing ${key}=${value}`);
  }
  /** Between the commit that says "running" and the drive that starts: the bar must not read this gap as an interrupted run (it flashed "stopped" after the gate's approval). */
  private starting = false;
  private launch(): Promise<void> {
    if (this.driving) {
      this.starting = false;
      return this.driving;
    }
    this.ctl = new AbortController();
    this.runStart = Date.now();
    const cx: Cx = { runId: this.data!.runId, epoch: this.data!.stopEpoch, side: false, signal: this.ctl.signal };
    const run = this.drive(cx)
      .catch(error => {
        this.host.log(`book-internal ${error instanceof Error ? error.name : "error"}`);
        this.halt({ reason: "failed", code: "internal" });
      })
      .then(async () => {
        await this.saves;
        this.driving = undefined;
      });
    this.driving = run;
    this.starting = false;
    return run;
  }

  // ── sidecar ──
  /** Re-reads the sidecar, applies `change` to what is there now and writes it with `writeIf`; a lost race re-reads, at most 3 tries. null from `change` drops the write. */
  private mergeSidecar(change: (cur: BookSidecar) => BookSidecar | null, base?: BookSidecar): Promise<boolean> {
    return this.enqueue("sidecar", async () => {
      const path = this.map!.sidecarPath;
      for (let n = 0; n < 3; n++) {
        const text = await this.vault.read(path);
        const found = readSidecar(text);
        const cur = base ?? found ?? this.side;
        if (!cur) return false;
        const next = change(cur);
        if (!next) return false;
        if (text !== null && (base || !found) && !(await this.vault.backup(path, text))) return false;
        if (await this.vault.writeIf(path, text, sidecarText(next))) {
          this.side = next;
          return true;
        }
      }
      this.halt({ reason: "failed", code: "sidecar_conflict" });
      return false;
    });
  }

  // ── chapters on disk ──
  private async readChapter(id: string): Promise<{ raw: string; detail: string; path: string } | undefined> {
    const path = this.data?.chapters[id]?.path;
    const raw = path === undefined ? null : await this.vault.read(path);
    const detail = raw === null ? undefined : detailBlockOf(raw);
    return raw === null || detail === undefined || path === undefined ? undefined : { raw, detail, path };
  }
  /** The chapter note is there but has no Detail block (its markers were removed): nothing the program could write into. */
  private async bodyless(id: string): Promise<boolean> {
    const path = this.data?.chapters[id]?.path;
    const raw = path === undefined ? null : await this.vault.read(path);
    return raw !== null && detailBlockOf(raw) === undefined;
  }
  /** Changes one chapter's Detail in its queue (backup first, `writeIf`, a lost race re-reads, 3 tries). */
  private rewriteDetail(cx: Cx, id: string, change: (detail: string) => string): Promise<string> {
    return this.enqueue(`c:${id}`, async () => {
      for (let n = 0; n < 3; n++) {
        if (!this.holds(cx)) return "stale";
        const file = await this.readChapter(id);
        if (!file) return "missing";
        const next = change(file.detail);
        if (next === file.detail) return "ok";
        const code = await writeChapter(this.vault, file.path, file.raw, withDetail(file.raw, next));
        if (code === "ok") return "ok";
        if (code === "backup_failed") return code;
      }
      return "conflict";
    });
  }
  private async classify(path: string): Promise<ChapterState> {
    const raw = await this.vault.read(path);
    if (raw === null) return "planned";
    return isKeptRaw(raw) ? "kept" : ["clean", "empty"].includes(bodyStateRaw(raw)) ? "planned" : "hand-edited";
  }
  /** The run's chapters after the map's chapter list changed: known ones stay, new ones are classified from their file, gone ones are marked removed. */
  private async chaptersFrom(
    list: { id: string; title: string; path: string }[],
    old: Record<string, ChapterRun>
  ): Promise<{ order: string[]; chapters: Record<string, ChapterRun> }> {
    const chapters: Record<string, ChapterRun> = { ...old };
    for (const id of Object.keys(old))
      if (!list.some(c => c.id === id)) chapters[id] = { ...old[id], state: "removed" };
    for (const c of list) {
      chapters[c.id] = old[c.id]
        ? {
            ...old[c.id],
            title: c.title,
            path: c.path,
            ...(old[c.id].state === "removed" ? { state: "planned" as const } : {})
          }
        : { title: c.title, path: c.path, rev: 0, state: await this.classify(c.path), attempts: 0 };
    }
    return { order: list.map(c => c.id), chapters };
  }
  private async usedHashes(): Promise<Set<string>> {
    const used = new Set<string>();
    if (this.map?.coverKey) used.add(figureHash(this.map.coverKey));
    for (const id of effectiveOrder(this.data!)) {
      const file = await this.readChapter(id);
      for (const f of (file && readBodyRecord(file.detail)?.figures) ?? []) used.add(f.hash);
      const cover = file && readCoverRecord(file.raw);
      if (cover?.key) used.add(figureHash(cover.key));
    }
    return used;
  }
  /** Every chapter with text, as the model reads it (markers and figures included; locked ones read-only). */
  private async snapshotTexts(): Promise<ChapterText[]> {
    const out: ChapterText[] = [];
    for (const id of effectiveOrder(this.data!)) {
      const file = await this.readChapter(id);
      const text = file ? visible(file.detail) : "";
      if (file && text)
        out.push({ id, title: this.data!.chapters[id].title, text, readOnly: !mayRewriteRaw(file.raw) });
    }
    return out;
  }
  private async snapshotEditable(): Promise<Snap[]> {
    const out: Snap[] = [];
    for (const id of effectiveOrder(this.data!)) {
      const file = await this.readChapter(id);
      const text = file ? integrityText(file.detail) : "";
      if (file && text)
        out.push({
          id,
          title: this.data!.chapters[id].title,
          text,
          readOnly: !mayRewriteRaw(file.raw),
          sentFp: integrityFp(file.detail)
        });
    }
    return out;
  }
  private fields(id: string, patch: PipelineFieldsPatch): void {
    const path = this.data?.chapters[id]?.path;
    if (path && !this.disposed) void this.host.setFields(path, patch).catch(() => this.host.log("book-fields-failed"));
  }
  private needsReview(id: string, code: string): void {
    this.patch(id, { state: "needs-review" });
    this.fields(id, { pipelineStage: "needs-review", pipelineIssue: code });
  }
  /** Writes a chapter's new text (draft, revise, rerun) if its run, epoch and rev still hold and a program may touch it; else says why not. */
  private writeText(
    cx: Cx,
    id: string,
    rev: number,
    text: string,
    state: ChapterState,
    allow: { rerun?: boolean; permit?: string } = {}
  ): Promise<"ok" | "stale" | "locked" | "failed" | "no_body"> {
    return this.enqueue(`c:${id}`, async () => {
      for (let n = 0; n < 3; n++) {
        if (!this.holds(cx, id, rev)) return "stale";
        const file = await this.readChapter(id);
        if (!file) return (await this.bodyless(id)) ? "no_body" : "failed";
        if (!mayRewriteRaw(file.raw, allow)) {
          this.patch(id, { state: isKeptRaw(file.raw) ? "kept" : "hand-edited" });
          return "locked";
        }
        const next = withDetail(file.raw, assembleChapter(text));
        const code = await writeChapter(this.vault, file.path, file.raw, next);
        if (code === "backup_failed") return "failed";
        if (code === "conflict") continue;
        const ch = this.data!.chapters[id];
        this.patch(id, { rev: ch.rev + 1, fp: integrityFp(detailBlockOf(next) ?? ""), state, attempts: 0 });
        this.fields(id, { pipelineStage: "written", pipelineIssue: null });
        return "ok";
      }
      return "failed";
    });
  }
  /** Applies replacements to one chapter in its queue: re-reads, locates the quotes in what is there now, backs up, writes; a lost race re-reads. */
  private applyOne(
    cx: Cx,
    id: string,
    reps: Replacement[],
    sentFp: string,
    o: { pass: number; locked?: boolean }
  ): Promise<Applied> {
    return this.enqueue(`c:${id}`, async () => {
      const none: Applied = { applied: [], open: [], rejected: 0 };
      if (!reps.length) return none;
      for (let n = 0; n < 3; n++) {
        const ch = this.data?.chapters[id];
        if (!this.holds(cx) || !ch) return none;
        const file = await this.readChapter(id);
        if (!file)
          return {
            ...none,
            rejected: reps.length,
            open: reps.map(r => ({ chapterId: id, quote: r.quote, problem: "quote_missing" }))
          };
        const res = applyReplacements(
          { [id]: { body: file.detail, sentFp, locked: o.locked ?? !mayRewriteRaw(file.raw) } },
          { replacements: reps, open: [] },
          this.side!.bible,
          SPLIT_LANGUAGES.test(this.map!.language)
        );
        if (!res.applied.length) return { ...none, open: res.open, rejected: res.rejected.length };
        const done = await commitApplied(this.vault, { [id]: { path: file.path, raw: file.raw } }, res, o.pass);
        const lost = done.applied.length < res.applied.length && done.rejected.every(x => x.code !== "backup_failed");
        if (lost && n < 2) continue;
        const after = done.applied.length ? detailBlockOf((await this.vault.read(file.path)) ?? "") : undefined;
        if (after !== undefined) this.patch(id, { rev: this.data!.chapters[id].rev + 1, fp: integrityFp(after) });
        return { applied: done.applied, open: done.open, rejected: done.rejected.length, detail: after };
      }
      return none;
    });
  }

  // ── drive ──
  private async drive(cx: Cx): Promise<void> {
    this.map = await this.host.readMap();
    this.used = await this.usedHashes();
    while (this.alive(cx)) {
      const phase = this.data!.phase;
      if (phase === "gate" || phase === "done") break;
      if (phase !== "planning") this.kickResearch(cx);
      if (phase === "revising" || phase === "editing" || phase === "proofing") this.kickImages(cx);
      if (phase === "planning") await this.planning(cx);
      else if (phase === "drafting") await this.drafting(cx);
      else if (phase === "revising") await this.revising(cx);
      else if (phase === "editing") await this.editing(cx);
      else await this.proofing(cx);
    }
    if (this.alive(cx) && this.data!.phase === "gate") this.kickResearch(cx);
  }
  private advance(cx: Cx, phase: BookPhase): void {
    if (this.alive(cx)) this.commit(d => ({ ...d, phase, phaseStartedAt: this.host.now() }));
  }
  /** One model step for a chapter with the chapter's persisted attempts; undefined when stopped, else the result (a failure means attempts are used up). */
  private async chapterStep<T>(
    cx: Cx,
    id: string,
    call: () => Promise<StepResult<T>>
  ): Promise<StepResult<T> | undefined> {
    let last: StepFailure = "provider";
    while (this.alive(cx) && this.data!.chapters[id].attempts < MAX_STEP_ATTEMPTS) {
      const r = await call();
      if (r.ok) return r;
      if (r.code === "cancelled" || !this.alive(cx)) return undefined;
      last = r.code;
      this.patch(id, { attempts: this.data!.chapters[id].attempts + 1 });
    }
    return this.alive(cx) ? { ok: false, code: last } : undefined;
  }

  private async planning(cx: Cx): Promise<void> {
    const t0 = Date.now();
    const map = this.map!;
    let last: StepFailure = "provider";
    let rejected: string | undefined;
    for (let n = 0; n < MAX_STEP_ATTEMPTS && this.alive(cx); n++) {
      const r = await planBook(this.env(cx), {
        rejected,
        title: map.title,
        summary: map.summary,
        rootId: map.rootId,
        cards: map.cards,
        settings: map.settings
      });
      if (!this.alive(cx)) return;
      if (!r.ok) {
        if (r.code === "cancelled") return;
        last = r.code;
        rejected = r.reason ?? rejected;
        continue;
      }
      const problems = checkBible(r.value.bible);
      if (problems.length) {
        last = "bad_json";
        rejected = planRejection(problems);
        continue;
      }
      const applied = await this.structured(() => this.host.applyStructure(r.value.ops));
      if (!this.alive(cx)) return;
      if (!applied.ok) {
        this.halt({ reason: "failed", code: applied.code });
        return;
      }
      const res = applied.value;
      const bible = reconcile(r.value.bible, res.chapters);
      const side: BookSidecar = { v: 1, bibleRev: 1, bible, facts: {} };
      if (!(await this.mergeSidecar(() => side, side))) return;
      const parts = await this.chaptersFrom(res.chapters, {});
      for (const c of bible.chapters) {
        const path = parts.chapters[c.id]?.path;
        if (path && !map.ownerRoles.includes(c.id)) {
          parts.chapters[c.id] = { ...parts.chapters[c.id], autoRole: true };
          void this.host.setFields(path, { bookRole: c.role, bookRoleBy: "ai" }).catch(() => undefined);
        }
      }
      this.commit(d => ({
        ...d,
        ...parts,
        bibleRev: 1,
        factsKey: factsKeyOf({}),
        structureEdit: { runId: d.runId, ...res.edit },
        phase: "gate",
        phaseStartedAt: this.host.now()
      }));
      this.mark("plan_ms", Date.now() - t0);
      return;
    }
    if (this.alive(cx)) this.halt({ reason: "failed", code: `plan_${last}` });
  }

  // research runs ahead, per chapter, from the plan on
  private kickResearch(cx: Cx): void {
    const d = this.data;
    if (!d || !this.side) return;
    for (const id of effectiveOrder(d)) {
      const sheet = this.side.facts[id];
      const chapter = this.side.bible.chapters.find(c => c.id === id);
      if (d.chapters[id].state !== "planned" || this.research.has(id) || !chapter) continue;
      if (sheet && sheet.planKey === planKey(chapter)) {
        this.patch(id, { state: "researched" });
        continue;
      }
      const job: Promise<void> = this.researchPool
        .run(() => this.working(id, "plan", cx.side, () => this.researchOne(cx, id)))
        .catch(() => this.host.log("book-research-failed"))
        .finally(() => {
          if (this.research.get(id) === job) this.research.delete(id);
        });
      this.research.set(id, job);
    }
  }
  private async researchOne(cx: Cx, id: string): Promise<void> {
    if (!this.alive(cx)) return;
    let sent: { bibleRev: number; planKey: string } | undefined;
    const r = await this.chapterStep(cx, id, () => {
      const bible = this.side!.bible;
      const chapter = bible.chapters.find(c => c.id === id);
      if (!chapter) return Promise.resolve<StepResult<never>>({ ok: false, code: "empty" });
      sent = { bibleRev: this.side!.bibleRev, planKey: planKey(chapter) };
      return researchChapter(this.env(cx), bible, id, sent);
    });
    if (!r) return;
    if (!r.ok) return this.needsReview(id, `research_${r.code}`);
    // a plan edit may have changed this chapter while the call was out: the sheet counts only for the plan entry it was made for
    let kept = false;
    await this.mergeSidecar(cur => {
      const chapter = cur.bible.chapters.find(c => c.id === id);
      kept = !!chapter && planKey(chapter) === r.value.planKey && this.holds(cx);
      if (!kept) return null;
      return {
        ...cur,
        facts: { ...cur.facts, [id]: { ...r.value, bibleRev: cur.bibleRev } },
        bible: { ...cur.bible, factSummaries: { ...cur.bible.factSummaries, [id]: r.value.summary } }
      };
    });
    if (!kept || !this.alive(cx)) return;
    if (this.data!.chapters[id].state === "planned") this.patch(id, { state: "researched", attempts: 0 });
    this.commit(d => ({ ...d, factsKey: factsKeyOf(this.side!.facts) }));
  }

  private async drafting(cx: Cx): Promise<void> {
    const t0 = Date.now();
    while (this.research.size && this.alive(cx)) await Promise.all([...this.research.values()]);
    if (!this.alive(cx)) return;
    this.mark("research_ready", Date.now() - this.runStart);
    const target = chapterTarget(this.map!.settings, this.map!.language);
    const todo = effectiveOrder(this.data!).filter(id => this.data!.chapters[id].state === "researched");
    await Promise.all(
      todo.map(id =>
        this.writers.run(() =>
          this.write(cx, id, "drafted", () =>
            draftChapter(this.env(cx), this.side!.bible, id, this.side!.facts[id], target)
          )
        )
      )
    );
    if (!this.alive(cx)) return;
    this.mark("draft_ms", Date.now() - t0);
    if (await this.nothingWritten()) return;
    this.advance(cx, "revising");
  }
  /** After the drafts every chapter needs review (none has text to go on): the book stops failed instead of finishing empty; `no_body` when a note has no body section. */
  private async nothingWritten(): Promise<boolean> {
    const order = effectiveOrder(this.data!);
    if (!order.length || order.some(id => this.data!.chapters[id].state !== "needs-review")) return false;
    const bodyless = await Promise.all(order.map(id => this.bodyless(id)));
    this.halt({ reason: "failed", code: bodyless.some(Boolean) ? "no_body" : "nothing_written" });
    return true;
  }
  /** Draft or revise of one chapter: the call, then the write; out of attempts or an unwritable chapter ends in "needs-review" (a locked one in its own state). */
  private write(cx: Cx, id: string, state: ChapterState, call: () => Promise<StepResult<string>>): Promise<void> {
    return this.working(id, "write", cx.side, () => this.writeStep(cx, id, state, call));
  }
  private async writeStep(
    cx: Cx,
    id: string,
    state: ChapterState,
    call: () => Promise<StepResult<string>>
  ): Promise<void> {
    if (!this.alive(cx)) return;
    if (await this.bodyless(id)) return this.needsReview(id, "write_no_body");
    const rev = this.data!.chapters[id].rev;
    const r = await this.chapterStep(cx, id, call);
    if (!r) return;
    if (!r.ok) return this.needsReview(id, `${state === "drafted" ? "draft" : "revise"}_${r.code}`);
    const done = await this.writeText(cx, id, rev, r.value, state);
    if (done === "failed" || done === "no_body") this.needsReview(id, `write_${done}`);
    else if (done === "ok" && state === "revised") this.kickImages(cx);
  }
  private async revising(cx: Cx): Promise<void> {
    const t0 = Date.now();
    const drafts = await this.snapshotTexts();
    const target = chapterTarget(this.map!.settings, this.map!.language);
    const todo = effectiveOrder(this.data!).filter(id => this.data!.chapters[id].state === "drafted");
    await Promise.all(
      todo.map(id =>
        this.writers.run(() =>
          this.write(cx, id, "revised", () =>
            reviseChapter(this.env(cx), this.side!.bible, id, drafts, this.side!.facts[id], target)
          )
        )
      )
    );
    if (!this.alive(cx)) return;
    this.mark("revise_ms", Date.now() - t0);
    this.advance(cx, "editing");
  }

  // the chief editor: one pass over the whole book
  private async editing(cx: Cx): Promise<void> {
    if (this.data!.editor?.done) return this.advance(cx, "proofing");
    const t0 = Date.now();
    const snap = await this.snapshotEditable();
    if (!snap.some(s => !s.readOnly)) {
      this.commit(d => ({ ...d, editor: { key: "", attempts: 0, done: true, open: [] } }));
      return this.advance(cx, "proofing");
    }
    const key = hashText(JSON.stringify([this.side!.bibleRev, snap.map(s => [s.id, s.sentFp])]));
    this.commit(d => ({ ...d, editor: { key, attempts: d.editor?.attempts ?? 0, open: d.editor?.open ?? [] } }));
    const mismatches = await this.canonCheck(cx, snap);
    let last: StepFailure = "provider";
    while (this.alive(cx) && this.data!.editor!.attempts < MAX_STEP_ATTEMPTS) {
      const r = await editBook(
        this.env(cx),
        this.side!.bible,
        snap,
        chapterTarget(this.map!.settings, this.map!.language),
        mismatches
      );
      if (!this.alive(cx)) return;
      if (r.ok) {
        if (this.data!.editor?.key !== key) return;
        await this.finishEditor(cx, key, snap, r.value);
        this.mark("editor_ms", Date.now() - t0);
        return this.advance(cx, "proofing");
      }
      if (r.code === "cancelled") return;
      last = r.code;
      this.commit(d => ({ ...d, editor: { ...d.editor!, attempts: d.editor!.attempts + 1 } }));
    }
    if (this.alive(cx)) this.halt({ reason: "failed", code: `editor_${last}` });
  }
  /** The canon check before the editor; a failed check only loses its list (the editor still reads the whole book). */
  private async canonCheck(cx: Cx, snap: Snap[]): Promise<CanonMismatch[]> {
    const t0 = Date.now();
    const r = await checkCanon(
      this.env(cx),
      this.side!.bible,
      snap.filter(s => !s.readOnly)
    );
    this.mark("canon_ms", Date.now() - t0);
    if (r.ok) {
      this.mark("canon_mismatches", r.value.length);
      return r.value;
    }
    if (r.code !== "cancelled") this.host.log(`book-canon-failed code=${r.code}`);
    return [];
  }
  /** Applies one editor output chapter by chapter (each in its queue, on the text as it is now) and records counts and open issues. */
  private async finishEditor(cx: Cx, key: string, snap: Snap[], out: EditorOutput, only?: string): Promise<void> {
    const sent = new Map(snap.map(s => [s.id, s.sentFp]));
    const mine = out.replacements.filter(r => !only || r.chapterId === only);
    const results = await Promise.all(
      [...sent.keys()]
        .filter(id => !only || id === only)
        .map(id =>
          this.applyOne(
            cx,
            id,
            mine.filter(r => r.chapterId === id),
            sent.get(id)!,
            { pass: 1 }
          )
        )
    );
    const unknown = mine
      .filter(r => !sent.has(r.chapterId))
      .map(r => ({ chapterId: r.chapterId, quote: r.quote, problem: "quote_missing" }));
    const open = [...out.open.filter(i => !only || i.chapterId === only), ...unknown, ...results.flatMap(r => r.open)];
    const applied = results.reduce((n, r) => n + r.applied.length, 0);
    this.mark("editor_applied", applied);
    this.mark("editor_rejected", results.reduce((n, r) => n + r.rejected, 0) + unknown.length);
    if (!this.alive(cx)) return;
    await this.addOpen(open, only);
    this.commit(d => ({
      ...d,
      editor: {
        key,
        attempts: d.editor?.attempts ?? 0,
        done: true,
        open: [
          ...(only ? (d.editor?.open ?? []).filter(i => i.chapterId !== only) : proofOpenOf(this.side).map(clip)),
          ...open.map(clip)
        ]
      },
      chapters: Object.fromEntries(
        Object.entries(d.chapters).map(([id, c]) => [
          id,
          sent.has(id) && c.state === "revised" && (!only || id === only) ? { ...c, state: "edited" as const } : c
        ])
      )
    }));
    for (const id of new Set(open.map(i => i.chapterId)))
      if (sent.has(id))
        this.fields(id, { pipelineStage: "needs-review", pipelineIssue: open.find(i => i.chapterId === id)!.problem });
  }
  private addOpen(open: EditorIssue[], only?: string): Promise<boolean> {
    return this.mergeSidecar(cur => {
      const kept = proofOpenOf(cur).filter(i => !only || i.chapterId !== only);
      return withProofOpen(
        {
          ...cur,
          // a whole-book pass replaces the editor's issues and keeps the proof ones; a one-chapter pass also drops that chapter's proof issues (it is proofread again)
          open: [...(only ? (cur.open ?? []).filter(i => i.chapterId !== only) : kept), ...open]
        },
        kept
      );
    });
  }
  /** The editor pass of a rerun: the whole book is read, only this chapter may change. */
  private async editorPass(cx: Cx, id: string): Promise<void> {
    const snap = await this.snapshotEditable();
    const key = hashText(JSON.stringify([this.side!.bibleRev, id, snap.map(s => s.sentFp)]));
    if (!snap.some(s => s.id === id && !s.readOnly)) return;
    const r = await editBook(
      this.env(cx),
      this.side!.bible,
      snap.map(s => (s.id === id ? s : { ...s, readOnly: true })),
      chapterTarget(this.map!.settings, this.map!.language)
    );
    if (r.ok && this.alive(cx)) await this.finishEditor(cx, key, snap, r.value, id);
  }

  // the proofreader: one independent pass per chapter
  private async proofing(cx: Cx): Promise<void> {
    const t0 = Date.now();
    const todo: string[] = [];
    for (const id of effectiveOrder(this.data!)) {
      const p = this.data!.proof?.[id];
      if (!p?.done) {
        if ((p?.attempts ?? 0) < MAX_STEP_ATTEMPTS) todo.push(id);
        continue;
      }
      // a finished chapter is read again only when its text changed since its pass (the editor again, notes, a rerun)
      const file = p.key ? await this.readChapter(id) : undefined;
      if (file && integrityFp(file.detail) !== p.key) todo.push(id);
    }
    await Promise.all(todo.map(id => this.writers.run(() => this.proofOne(cx, id))));
    if (!this.alive(cx)) return;
    this.mark("proof_ms", Date.now() - t0);
    for (let n = 0; n < 2; n++) {
      this.kickImages(cx);
      await Promise.all([...this.imageJobs.values()]);
    }
    if (!this.alive(cx)) return;
    if (this.imageStart !== undefined) this.mark("images_ms", Date.now() - this.imageStart);
    this.mark("book_total_ms", Date.now() - this.runStart);
    this.commit(d => ({ ...this.running(d), status: "stopped", phase: "done", phaseStartedAt: this.host.now() }));
  }
  private proofOne(cx: Cx, id: string): Promise<void> {
    return this.working(id, "proof", cx.side, () => this.proofStep(cx, id));
  }
  private async proofStep(cx: Cx, id: string): Promise<void> {
    if (!this.alive(cx)) return;
    const ch = this.data!.chapters[id];
    const file = await this.readChapter(id);
    const text = file ? integrityText(file.detail) : "";
    if (!file || !text || !mayRewriteRaw(file.raw) || (ch.state === "needs-review" && !this.side!.facts[id])) {
      this.commit(d => ({ ...d, proof: { ...d.proof, [id]: { key: "", attempts: 0, done: true } } }));
      return;
    }
    const key = integrityFp(file.detail);
    let attempts = this.data!.proof?.[id]?.attempts ?? 0;
    let last: StepFailure = "provider";
    while (this.alive(cx) && attempts < MAX_STEP_ATTEMPTS) {
      const r = await proofChapter(this.env(cx), this.side!.bible, { id, title: ch.title, text });
      if (!this.alive(cx)) return;
      if (r.ok) {
        const done = await this.applyOne(cx, id, r.value.replacements, key, { pass: 1 });
        const open = [...r.value.open, ...done.open];
        this.mark("proof_applied", done.applied.length);
        this.mark("proof_rejected", done.rejected);
        if (!this.alive(cx)) return;
        const before = proofOpenOf(this.side).filter(i => i.chapterId === id);
        const stale = (i: EditorIssue): boolean =>
          before.some(o => clip(o).quote === clip(i).quote && o.problem === i.problem);
        await this.mergeSidecar(cur =>
          withProofOpen(
            {
              ...cur,
              open: [...(cur.open ?? []).filter(i => i.chapterId !== id || !stale(i)), ...open]
            },
            [...proofOpenOf(cur).filter(i => i.chapterId !== id), ...open]
          )
        );
        this.commit(d => ({
          ...d,
          proof: {
            ...d.proof,
            [id]: { key: done.detail !== undefined ? integrityFp(done.detail) : key, attempts, done: true }
          },
          editor: d.editor && {
            ...d.editor,
            open: [...d.editor.open.filter(i => i.chapterId !== id || !stale(clip(i))), ...open.map(clip)]
          },
          chapters: {
            ...d.chapters,
            [id]: { ...d.chapters[id], state: d.chapters[id].state === "needs-review" ? "needs-review" : "proofed" }
          }
        }));
        this.fields(
          id,
          open.length
            ? { pipelineStage: "needs-review", pipelineIssue: open[0].problem }
            : { pipelineStage: "checked", pipelineIssue: null }
        );
        return;
      }
      if (r.code === "cancelled") return;
      last = r.code;
      attempts++;
      this.commit(d => ({ ...d, proof: { ...d.proof, [id]: { key, attempts } } }));
    }
    if (this.alive(cx)) this.needsReview(id, `proof_${last}`);
  }

  // ── pictures: beside the text, never in front of it ──
  private kickImages(cx: Cx): void {
    const d = this.data;
    if (!d) return;
    for (const id of effectiveOrder(d)) {
      if (!["revised", "edited", "proofed", "needs-review"].includes(d.chapters[id].state) || this.imageJobs.has(id))
        continue;
      this.imageStart ??= Date.now();
      const job: Promise<void> = this.imageJob(cx, id)
        .catch(() => this.host.log("book-images-failed"))
        .finally(() => {
          if (this.imageJobs.get(id) === job) this.imageJobs.delete(id);
        });
      this.imageJobs.set(id, job);
    }
  }
  private imageEnv(cx: Cx, chapter: string): ImageEnv {
    return {
      ai: this.ai,
      fetch: this.host.fetch,
      download: this.host.download,
      signal: cx.signal,
      chapter,
      language: this.map!.language,
      used: new Set(this.used),
      run: this.imageRun,
      ...this.host.images
    };
  }
  /** Fills every `vam-fig` marker of a chapter, one after the other: a found picture is placed, a failed slot is removed without a trace. */
  private imageJob(cx: Cx, id: string): Promise<void> {
    return this.working(id, "images", cx.side, () => this.imageSlots(cx, id));
  }
  private async imageSlots(cx: Cx, id: string): Promise<void> {
    await this.bodyFigures(cx, id);
    if (this.holds(cx)) await this.coverFor(cx, id);
  }
  /** The chapter's cover (card frontmatter `book-cover`, file in the book's cover folder): found once, not again when the note already records one (a missing one too). */
  private async coverFor(cx: Cx, id: string): Promise<void> {
    const file = await this.readChapter(id);
    if (!file || !mayRewriteRaw(file.raw) || readCoverRecord(file.raw)) return;
    const title = this.data!.chapters[id].title;
    const thesis = this.side?.bible.chapters.find(c => c.id === id)?.thesis;
    const subject = [title, thesis].filter(Boolean).join(": ").slice(0, 200);
    const record = (r: Omit<CoverRecord, "block">): Promise<void> =>
      this.enqueue(`c:${id}`, async () => {
        if (this.holds(cx)) await this.host.setCover(file.path, r);
      }).catch(() => this.host.log("book-cover-failed"));
    let found: Extract<Awaited<ReturnType<typeof findForSlot>>, { ok: true }> | undefined;
    let last: string | undefined;
    for (let tries = 0; tries < 2 && !found; tries++) {
      const r = await findForSlot({ id: "cover", subject, kind: "photo" }, this.imageEnv(cx, title));
      if (!this.holds(cx) || (!r.ok && r.code === "cancelled")) return;
      if (!r.ok) {
        last = r.code;
        break;
      }
      if (!this.used.has(r.figure.hash)) {
        found = r;
        this.used.add(r.figure.hash);
      }
    }
    if (!found) {
      if (last && ["no_result", "licence", "duplicate", "mismatch", "no_picture"].includes(last))
        await record({ missing: true, off: false });
      return;
    }
    const { figure } = found;
    const dir = this.map!.sidecarPath.split("/").slice(0, -1);
    const saved = await (async () => {
      const download = await downloadCover(figure.url, this.host.download, { signal: cx.signal });
      if (!download.ok || !this.holds(cx)) return undefined;
      return this.host.saveCover([...dir, coverFolderName(this.map!.language)].join("/"), title, figure.url, download);
    })().catch(() => undefined);
    if (!saved?.ok || !this.holds(cx)) {
      this.used.delete(figure.hash);
      return;
    }
    await record({
      file: saved.file,
      key: imageKey(figure.url),
      caption: figure.caption,
      source: figure.page,
      missing: false,
      off: found.off
    });
  }
  private async bodyFigures(cx: Cx, id: string): Promise<void> {
    const heading = SPLIT_LANGUAGES.test(this.map!.language) ? "圖片來源" : "Image sources";
    for (let guard = 0; guard < 24 && this.holds(cx); guard++) {
      const file = await this.readChapter(id);
      if (!file || !mayRewriteRaw(file.raw)) return;
      const marker = readMarkers(file.detail)[0];
      if (!marker) return;
      let figure: PlacedFigure | undefined;
      for (let tries = 0; tries < 2 && !figure; tries++) {
        const { query, ...rest } = marker;
        const slot = {
          id: `f${hashText(`${marker.subject}${guard}`).slice(0, 6)}`,
          ...rest,
          ...(query ? { terms: [query] } : {})
        };
        const r = await findForSlot(slot, this.imageEnv(cx, this.data!.chapters[id].title));
        if (!this.holds(cx) || (!r.ok && r.code === "cancelled")) return;
        if (!r.ok) break;
        // another chapter may have taken this picture while we looked: ask again with the new set
        if (!this.used.has(r.figure.hash)) {
          figure = r.figure;
          this.used.add(figure.hash);
        }
      }
      const composed = figure && composeFigure(figure);
      const code = await this.rewriteDetail(cx, id, detail => {
        const next = fillMarker(detail, marker.subject, composed ? figure! : null);
        return composed && next !== detail ? addSource(next, composed.source, heading) : next;
      });
      if (code !== "ok" && figure) this.used.delete(figure.hash);
      if (code !== "ok") return;
    }
  }
}
