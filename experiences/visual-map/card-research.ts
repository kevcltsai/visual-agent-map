/**
 * The research of one card, from its start to its last write: the request, the call, the write, the proofread, the picture and the
 * charts, and the undo step of each. Whoever starts one (a batch, the chats, a picture book) hears the stages and gets one outcome.
 * It imports neither obsidian nor the view.
 */
import { movedPaths, PathSet } from "../../core/moved-paths";
import { asBeforePoints, askForPoints, summaryOfReply } from "../../core/card-points-reply";
import { summaryLead } from "../../core/deep-summary";
import { hasUncheckedPoints } from "../../core/unchecked-points";
import { userWordsOf } from "../../core/user-words-write";
import { withoutEarlierText } from "../../core/earlier-text";
import {
  chartGuard,
  readOriginal,
  snapshotRaw,
  type WritebackHooks,
  type RawSnapshot,
  notePictures,
  readUnsure,
  keepOldContent
} from "./research-write";
import type {
  RunExchanges,
  RunProgressHandle,
  RunRepository,
  StagePorts,
  StagedResearch,
  TopicRunHandle,
  TopicRunPorts
} from "./topic-run-ports";
import type { AiNoteWriter, AiWriteRefused, Composed } from "./ai-note-write";
import type { ExactBytes } from "./note-undo";
import { researchVersion } from "./research-guard";
import type { ResearchProof } from "./research-proof";
import type { ResearchImage } from "./research-image";
import type { ChartTarget, ResearchCharts } from "./research-charts";
import type { RunFailures } from "./run-failures";
import type { TopicWaits } from "./topic-waits";
import { placeChosenPictures, placeCitedPictures, withPagePictures } from "./page-picture-run";
import {
  noteLanguageOf,
  outputStructure,
  t,
  type ContentLanguage,
  instructionLanguageOf,
  type UiLanguage
} from "../../i18n";
import {
  checksAfterWriting,
  type AiResult,
  type ReasoningLevel,
  type TaskContext,
  type TreeProposalDraft
} from "../../ai/types";
import { standardTemplate } from "../../ai/detail-templates";
import { writesWhileSearching } from "../../ai/task-policy";
import { steerObserver, type ResearchObserver, type ResearchSteer } from "../../ai/research-observer";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { intakeAiMarkdown } from "../../ai/markdown-intake";
import { imageKeysIn } from "../../core/image-keys";
import { retryForOthers, retryOverloaded } from "../../core/overload-retry";
import { failureReason, type Note, type NotePatch } from "../../repository";
import { KIND_DEFAULT_RECIPE } from "../../ai/note-style-recipe";
import type { WritebackMode, WritebackRecord } from "../../ai/note-writeback";
import type { MapDocument } from "../../map-model";
import { briefWriter, mediaModelFor } from "./model-choices";
import type { RunOnceModel, TaskOptions } from "./modals";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import { dropPlaceholderPictures } from "../../core/placeholder-pictures";
import { formatIssuesPatch, summaryForPrompt } from "./note-write-helpers";
import { isBudgetExhausted } from "../../core/admission";
import { runLog } from "../../core/conclusion-base";
import { plannedUpdateMode, SUMMARY_MANUAL, summaryOwner } from "../../core/detail-ai-hash";
import { keptWebBasis } from "../../core/web-basis";
import { isLookupOverBudget } from "../../ai/context-builder";
import { lookThenWrite, lookupRequest } from "./card-lookup";
import type { LookupResult } from "../../core/research-stages";
import { KeptLookups } from "./kept-lookups";
import type { RunStyle } from "../../ai/note-style-store";
import { runStyleLabelText } from "../../ai/note-style-label";
import { needsNewStyle } from "../../ai/note-style-handwriting";
import { withThinkingOrigin } from "./thinking-origin";
import type { CardTree } from "./subtree-plan";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { titleSuggestionToStore } from "../../core/title-suggestion";
import { planSteps, type ResearchSteps } from "./research-progress";

/** One write of a run to its card: what an undo step takes back. */
export interface CardWrite {
  kind: "text" | "proof" | "picture" | "charts";
  path: string;
  before: Note;
  after: Note;
  /** The file before and after the write, byte for byte. */
  bytes?: ExactBytes["bytes"];
}

/** The steps of a card's research, in this order; each comes at most once, except `corrected`. */
export type ResearchStage =
  /** The AI took the request. */
  | { step: "accepted" }
  /** The note is written; the card goes on with its proofread and picture. */
  | { step: "written"; after: Note }
  /** The answer had proposals to improve the map; `refs`: the cards of the tree the prompt showed. */
  | { step: "proposals"; drafts: TreeProposalDraft[]; refs: Record<string, string> }
  /** The proofread wrote the note. */
  | { step: "corrected"; after: Note }
  /** The text is saved and proofread; only the picture search is left. */
  | { step: "textFinal"; result: AiResult }
  /** The picture is in the note. */
  | { step: "pictured"; after: Note };

/** How a card's research came out. */
export type ResearchOutcome =
  /** The note was written, also when a stop came during its proofread. */
  | { kind: "written"; result: AiResult }
  | {
      /** `not_started`: the AI never took a request. `stopped`: by the user or the batch. */
      kind: "not_started" | "stopped" | "failed";
      /** Why, in the user's words; absent: nothing to tell. */
      message?: string;
      /** `budget`: the picture book's calls are used up. `outdated`: the answer came, but the note had changed. */
      why?: "budget" | "outdated";
    };

/** Where a kept draft is written: what the view it is used from gives. */
export type DraftTarget = Pick<ResearchStart, "readRaw" | "backupNote" | "record" | "map" | "origin"> & {
  path: string;
};
/**
 * The answer of a research whose card the user changed meanwhile. Nothing of it is written until the user says so: `use` writes it over
 * the card as it is then, after a backup of the whole note, with no AI call.
 */
export interface ResearchDraft {
  result: AiResult;
  use(target: DraftTarget): Promise<ResearchOutcome>;
}

const notStarted = (message: string): ResearchOutcome => ({ kind: "not_started", message });

/** What the research of one card needs from the entry that starts it; every function is optional where the run can go on without it. */
export interface ResearchStart extends WritebackHooks {
  superseded?: TaskOptions["superseded"];
  /** The caller's identity: the view that started the run keeps its undo, every other view clears its history. */
  origin?: unknown;
  map?: MapDocument;
  /** The map file the run's token usage is counted under. */
  usageMapPath?: string;
  request?: Partial<TaskContext> & { runStyle?: RunStyle };
  runOnce?: RunOnceModel;
  /** Shows what the user should know about a run that goes on (a summary that was backed up). */
  notify?: (message: string) => void;
  /** The rewrite left so many old numbers and links out; they stand in the note's box of the earlier version. Heard before the note is written. */
  putBack?: (count: number) => void;
  /** Hears each step as it is reached, in the order of {@link ResearchStage}. */
  onStage?: (stage: ResearchStage) => void;
  /** Resolves the note style when `request.runStyle` is not given (the view's version also writes choices and shows notices). */
  resolveStyle?: (language: ContentLanguage) => Promise<RunStyle>;
  ancestors?: (language: ContentLanguage) => Promise<string>;
  /** The root and path titles of `ancestors` (the part the context builder never cuts). */
  ancestorPath?: () => Promise<string>;
  /** The map tree with this card marked, in the output language's instruction language; null for a one-card map. Never read for a picture-book run (`pipeline`). */
  mapTree?: (instruction: "zh" | "en") => CardTree | null;
  userTexts?: () => string;
  /** The anchors of annotated images that relate to this topic, as a read-only block; "" adds nothing (annotated-image P5b). */
  anchorContext?: (language: ContentLanguage) => string;
  /** Runs after the status was set to running (the view reloads and redraws). */
  onStarted?: () => Promise<void>;
  /** Takes the answer the changed card was not overwritten with. Absent: it is lost. */
  keep?: (draft: ResearchDraft) => void;
  /** Keeps one write as one undo step: the text, then each fix of the proofread, then the picture. */
  record?: (write: CardWrite) => void;
  /** Where the charts of the written note go; absent: none are asked for. */
  charts?: ChartTarget;
  /** Takes user additions while the main call runs (the topic chat window). Absent: the run is exactly as before. */
  steer?: ResearchSteer;
  /** A card of a batch: see `retryForOthers`. */
  sendAgain?: boolean;
  /** A card of the fast multi-card research. Absent: the run is exactly as before. */
  staged?: StagedResearch;
  /**
   * The picture-book pipeline's author step only; absent: the run is exactly as before. `authorize` is checked inside the
   * write itself (with the file text the run started from), so a stopped or replaced pipeline run, or a note the owner
   * changed after the last read, writes nothing. When the call budget refuses, the topic gets its old status back and no error
   * is recorded (`why: "budget"`).
   */
  pipeline?: {
    authorize: (current?: string) => boolean;
    /** Runs on the file text inside the write itself; null refuses the write (the author's body is never saved unchecked). */
    finalize: (content: string) => string | null;
    /** Why `finalize` refused (a rule code), added to the exchange log line. */
    refusal?: () => string;
    /** The write leaves the note's Summary as it is (a chapter expansion: the answer only describes what it added). */
    keepSummary?: boolean;
    /** A failed call leaves the note's status as it was (an in-place fix of a chapter that keeps its text is never an error card; live v6). */
    keepStatusOnFailure?: boolean;
  };
}

interface ResearchPrelude {
  note: Note;
  used: { model: string; reasoning?: ReasoningLevel; chosen?: boolean };
  context: TaskContext;
  styleLabel: string | undefined;
  /** The tree refs (n1 → card id) of the map tree the prompt carries; absent when it carries none. */
  treeRefs?: Record<string, string>;
}

/** A research run between its start and its end: what the start settled and the later steps read. */
interface ResearchJob {
  readonly path: string;
  readonly options: ResearchStart;
  /** How the card looks up before it writes; absent: one call (web off, a book chapter). */
  readonly staged?: StagedResearch;
  readonly repo: RunRepository;
  readonly note: Note;
  readonly used: { model: string; reasoning?: ReasoningLevel; chosen?: boolean };
  readonly treeRefs?: Record<string, string>;
  readonly controller: AbortController;
  /** The request as it stands: the fast flow adds what it settled, and the later steps read it. */
  context: TaskContext;
  /** The interface language when the run started. */
  readonly language: UiLanguage;
  readonly raw: RawSnapshot | null;
  /** The note file before the run, when nobody knows who wrote its summary: backed up before that summary is replaced. */
  readonly unsure: string | null;
  /** A kept draft the user chose: the card as it is now, which it is written over. */
  readonly over?: Note;
  /** The bytes of the file before the run, for the undo of the text it writes. */
  readonly bytes: Promise<string | undefined> | undefined;
  readonly progress: RunProgressHandle;
  readonly observer: ResearchObserver;
  /** The exchange of the run's latest call; "" before it has one. */
  exchangeId: string;
  /** The AI accepted a request. */
  accepted: boolean;
  readonly markAccepted: () => void;
  /** Frees the topic and its Stop controller. */
  readonly release: () => void;
  /** How the run came out, once it is known. */
  outcome?: ResearchOutcome;
}

/** What the write left for the steps after it. */
interface Written {
  saved: Note;
  writeContext: TaskContext;
  mode: WritebackMode;
  composed: { record: WritebackRecord };
}

/** What the research of a card shares with the other runs of the plugin (topic-run.ts). */
export interface CardResearchHost {
  ports(): TopicRunPorts;
  disposed(): boolean;
  /** Registers the run on the note; null when the note has one. */
  begin(path: string): { handle: TopicRunHandle; controller: AbortController } | null;
  startProgress(path: string, model: string, style?: string, steps?: ResearchSteps): RunProgressHandle;
  failures(): RunFailures;
  writer(): AiNoteWriter;
  proof(): ResearchProof;
  image(): ResearchImage;
  charts(): ResearchCharts;
  waits(): TopicWaits;
}

export class CardResearchRun {
  /** The runs whose answer is not written yet and would wait as a draft: words the user changes on the card do not end them. */
  private readonly drafting = new PathSet();
  private readonly lookups = new KeptLookups<LookupResult>(undefined, found => !!found?.text.trim());
  constructor(private readonly host: CardResearchHost) {}
  private get ports(): TopicRunPorts {
    return this.host.ports();
  }

  /**
   * Researches one card from its start to its last write: write, proofread, picture search, charts. Resolves when the run is over
   * with how it came out; the charts go on in the background. It rejects only when the note could not be read or marked at the start.
   */
  async run(path: string, options: ResearchStart): Promise<ResearchOutcome> {
    const drafts = !!options.keep && !options.pipeline && !this.ports.running().has(path);
    if (drafts) this.drafting.add(path);
    try {
      return await this.runOnce(path, options);
    } finally {
      if (drafts) this.drafting.delete(path);
    }
  }
  /** Whether the user's own words on the card may change now without ending its run. */
  keepsAnswer(path: string): boolean {
    return this.drafting.has(path);
  }
  private async runOnce(path: string, options: ResearchStart): Promise<ResearchOutcome> {
    const job = await this.open(path, options);
    if ("kind" in job) return job;
    try {
      try {
        const result = await this.call(job);
        let after: (() => Promise<void>) | undefined;
        await this.ports.mutate()(async () => {
          after = await this.save(job, result);
          this.drafting.delete(path);
        });
        await after?.();
      } catch (error) {
        await this.ports.mutate()(() => this.fail(job, error));
      } finally {
        job.progress.end();
        job.release();
        this.ports.refreshViews();
      }
    } catch {
      // Not even the end of the run could be written: the entry hears what is known.
    }
    return job.outcome ?? { kind: job.accepted ? "failed" : "not_started" };
  }

  /** Nothing was written, or the run broke off after it. A request the AI never accepted did not start. */
  private failed(job: ResearchJob, message?: string, why?: "budget" | "outdated"): undefined {
    job.outcome = {
      kind: !job.accepted ? "not_started" : job.controller.signal.aborted ? "stopped" : "failed",
      ...(message === undefined ? {} : { message }),
      ...(why ? { why } : {})
    };
    return undefined;
  }

  /** The request log, when the setting keeps one. */
  private exchanges(): RunExchanges | null | undefined {
    return this.ports.settings().aiExchangeLoggingEnabled ? this.ports.exchanges() : undefined;
  }

  /**
   * Start: registers the run, builds the request, refuses what may not be researched and marks the topic running. An
   * outcome when the run does not start.
   */
  private async open(path: string, options: ResearchStart): Promise<ResearchJob | ResearchOutcome> {
    if (this.host.disposed()) return { kind: "not_started" };
    const { runStyle: givenStyle, ...overrides } = options.request ?? {};
    if (this.ports.running().has(path)) return notStarted(t("ui.ai_running_ai"));
    // The file as the run finds it: undo puts these bytes back.
    const bytes = options.record && Promise.resolve(options.readRaw?.(path)).catch(() => undefined);
    // Registered before the first await: a second click on the topic is refused while the note is still being read.
    const run = this.host.begin(path);
    if (!run) return { kind: "not_started" };
    const { handle, controller } = run;
    let prelude: ResearchPrelude | null;
    const repo = this.ports.repository()!;
    try {
      prelude = await this.prelude(path, options, givenStyle, overrides);
    } catch (error) {
      handle.release();
      throw error;
    }
    if (!prelude) {
      handle.release();
      return notStarted(t("ui.enter_a_question_or_task_for_ai_first"));
    }
    const { note, used, styleLabel, treeRefs } = prelude;
    let context = prelude.context;
    // AI lock: a locked topic is refused before anything is written or any AI call is made.
    if (note.aiLocked || (await repo.lockedAbove?.(path))) {
      handle.release();
      return notStarted(t("ui.ai_locked_notice"));
    }
    const language = this.ports.settings().language;
    // A diagram job still running for the previous result of this note must not land on the new run.
    this.host.charts().abortCharts(path);
    const activeTasks = this.ports.activeTasks();
    const abortFromTaskModal = (): void => controller.abort();
    if (overrides.signal?.aborted) controller.abort();
    else overrides.signal?.addEventListener("abort", abortFromTaskModal, { once: true });
    activeTasks.set(path, controller);
    // Research replaces any previous progress; other requests leave an existing chart entry alone.
    // Every research that may use the web looks up first, on the look-up model; the writing model never goes online. The book
    // counts its calls and has its own retries.
    const online =
      context.researchMode !== "local" && (context.switches?.web ?? this.ports.settings().webResearch) !== false;
    const staged =
      !options.pipeline && this.ports.stages?.()
        ? (options.staged ?? (online ? lookThenWrite(context, this.ports.settings().language) : undefined))
        : undefined;
    const looksUp = staged && online;
    const firstModel = looksUp ? mediaModelFor("research", used) : used.model;
    const progress = this.host.startProgress(
      path,
      firstModel,
      styleLabel,
      planSteps(context, online, options, this.ports)
    );
    const observer = progress.observer ?? {};
    const releaseRun = (): void => {
      overrides.signal?.removeEventListener("abort", abortFromTaskModal);
      if (activeTasks.get(path) === controller) activeTasks.delete(path);
      handle.release();
    };
    const releaseStartup = (): void => {
      progress.end();
      releaseRun();
    };
    let startupStatusAttempted = false;
    let raw: RawSnapshot | null = null;
    let unsure: string | null = null;
    try {
      startupStatusAttempted = true;
      const original = await readOriginal(context.updateMode ?? "merge", path, options);
      // A "fresh" write needs the file for its backup: when it cannot be read, stop before any AI call is spent.
      if ((context.updateMode ?? "merge") === "fresh" && original === null) {
        releaseStartup();
        return notStarted(t("ui.writeback_backup_failed"));
      }
      if (!options.pipeline && (context.updateMode ?? "merge") !== "fresh")
        unsure = await readUnsure(note, path, options, context.updateMode ?? "merge");
      await repo.updateNote(path, { status: "running" }, { keepUpdated: true });
      await options.onStarted?.();
      raw = await snapshotRaw(original, path, options);
      if (controller.signal.aborted) {
        try {
          await this.host.failures().settle(repo, path, { status: note.status });
        } finally {
          releaseStartup();
        }
        return { kind: "not_started" };
      }
    } catch (error) {
      try {
        if (startupStatusAttempted) await this.host.failures().settle(repo, path, { status: note.status });
      } catch {
        /* Keep the startup error; the registered task still must be released. */
      } finally {
        releaseStartup();
      }
      if (!controller.signal.aborted) {
        this.host.failures().keep(path, error);
        this.ports.recordFailure(t("log.ai_task_failed"), error);
      }
      throw error;
    }
    // Leave the mutation queue immediately: independent branches can run concurrently.
    const job: ResearchJob = {
      path,
      options,
      staged,
      repo,
      note,
      used,
      treeRefs,
      controller,
      context,
      language,
      raw,
      unsure,
      bytes,
      progress,
      observer,
      exchangeId: "",
      accepted: false,
      markAccepted: () => {
        if (job.accepted) return;
        job.accepted = true;
        options.onStage?.({ step: "accepted" });
      },
      release: releaseRun
    };
    return job;
  }

  /**
   * Model call: one writing call with its overload retry, or the fast flow's look-up and writing calls. `job.context` ends as
   * the request without the looked-up material.
   */
  private call(job: ResearchJob): Promise<AiResult> {
    const { options, used, controller, observer } = job;
    const ask = (request = job.context): Promise<AiResult> =>
      this.ports.askModel(
        request,
        used.model,
        used.reasoning,
        controller.signal,
        id => {
          job.exchangeId = id;
        },
        job.markAccepted,
        undefined,
        steerObserver(observer, options.steer)
      );
    const again = options.sendAgain ? retryForOthers : retryOverloaded;
    // 淺研究 in one call, on the look-up model; a flow that settled this card's figures keeps its own steps.
    if (!options.pipeline && !options.staged && job.staged && writesWhileSearching(job.context)) {
      job.progress.setModel?.(mediaModelFor("research", used));
      return again(controller.signal, () => ask()).then(result =>
        placeCitedPictures(
          result,
          job.context,
          { proof: this.ports.proof?.(), pictures: this.ports.image?.() },
          controller.signal
        )
      );
    }
    // The fast flow: each of its calls has its own overload retry, so a busy server never repeats a look-up that is done.
    const askStaged = async (staged: StagedResearch, ports: StagePorts): Promise<AiResult> => {
      const { signal } = controller;
      const lookupModel = mediaModelFor("research", used);
      const web = job.context.switches?.web !== false;
      const write = async (parts: Partial<TaskContext>): Promise<AiResult> => {
        // What follows the write (proofread, charts) reads the request without the looked-up material.
        job.context = { ...job.context, ...parts, lookup: undefined };
        const lookup = web ? parts.lookup : undefined;
        // Without looked-up material the call goes online itself, on the look-up model (see AiCallsOptions.webModel).
        job.progress.setModel?.(web && !lookup ? lookupModel : used.model);
        const result = await again(signal, () => ask({ ...job.context, lookup }));
        return placeChosenPictures(result, lookup?.pagePictures, job.context, this.ports.image?.(), signal);
      };
      // Web switched off: nothing is looked up; the figures are still settled and the cards written at the same time.
      const settled = await staged.look(async (about, lookSignal) => {
        if (!web) return { text: "", webEvents: [] };
        const { language } = this.ports.settings();
        // What the cards around it say meanwhile makes it no other question.
        const asked = lookupRequest({ ...job.context, nearCards: undefined }, { ...about, known: "" }, language);
        return this.lookups.of(job.path, asked, async () => {
          const found = await retryOverloaded(lookSignal, () =>
            ports.lookUp(
              lookupRequest(job.context, about, language),
              lookupModel,
              used.reasoning,
              lookSignal,
              job.markAccepted,
              observer
            )
          );
          return withPagePictures(found, job.context, language, this.ports.proof?.(), lookSignal);
        });
      }, signal);
      if (settled) {
        let draft: AiResult | undefined;
        try {
          draft = await write(settled);
        } catch (error) {
          // Too much was found for one writing request: this card goes the present way, nothing is cut.
          if (!isLookupOverBudget(error)) throw error;
        }
        let save = false;
        try {
          save = !!draft && (await staged.maySave(signal));
        } finally {
          if (draft && !save && job.exchangeId)
            this.exchanges()?.failed(
              job.exchangeId,
              t(signal.aborted ? "log.stopped_result_not_written" : "log.stale_result_not_written")
            );
        }
        if (draft && save) return draft;
      }
      return write(await staged.present(signal));
    };
    return options.pipeline
      ? ask()
      : job.staged
        ? askStaged(job.staged, this.ports.stages!()!)
        : again(controller.signal, () => ask());
  }

  /**
   * Write, inside the mutation queue: checks the note against what the run started from and saves the answer. Returns the
   * steps that follow a written note; nothing when nothing was written.
   */
  private async save(job: ResearchJob, result: AiResult): Promise<(() => Promise<void>) | undefined> {
    const { path, options, repo, note, over, treeRefs, controller, context, language, raw, progress } = job;
    // The answer is final (or dropped, as after a stop, when the card was taken off the map): the unsaved preview goes away first.
    progress.end();
    if (repo.hasNote?.(path) === false)
      return this.failed(job, t("ui.research_stopped_existing_content_was_preserved"));
    // "AI suggested" first research: the sections the AI wrote are the template of everything written below (the
    // canonical detail, the note update, the chart job). Without the flag this is the run's own context.
    const effective = result.decidedTemplate ?? context.detailTemplate;
    const writeContext: TaskContext =
      context.aiSections === "decide" ? { ...context, detailTemplate: effective, aiSections: undefined } : context;
    const mode: WritebackMode = writeContext.updateMode ?? "merge";
    const writeLanguage = noteLanguageOf(context.outputLanguage ?? this.ports.settings().language);
    // top gets the raw reply (new findings only); merge and fresh get the canonical Detail.
    // Images: "top" keeps the old Detail, so its images count as seen; a full rewrite only drops repeats inside itself.
    // A summary the user wrote stays; the preview then says what was found. Read from the note before the run: its status says more than "running".
    const owner = options.pipeline ? "ai" : summaryOwner(note);
    const own = owner === "user";
    /** The text to write; `latest` is the note at the write, whose Detail equals the one the run started with. */
    const aiDetailOver = (latest: Note): string =>
      intakeAiMarkdown(result.detail, {
        kind: "task-detail",
        seenImages: mode === "top" ? imageKeysIn(latest.detail) : undefined,
        pictures: options.pipeline ? false : notePictures(repo, path, latest.detail),
        compose: fresh => {
          const composed = mode === "top" ? fresh : canonicalDetail(fresh, writeLanguage, writeContext.detailTemplate);
          // What a later research dropped from the Detail this run started from is put back; the write is never refused for it.
          return mode === "merge" && latest.detail.trim() && !options.pipeline
            ? keepOldContent({
                oldDetail: withoutEarlierText(latest.detail),
                newDetail: composed,
                superseded: options.superseded ?? [],
                own,
                result,
                context,
                language: writeLanguage,
                references: visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language)),
                quoted: count => options.putBack?.(count)
              })
            : composed;
        }
      });
    // Model text never makes a hidden callout (the stylesheet hides that type vault-wide); the pipeline writes its own after this.
    const quick = context.researchDepth === "fast" && !options.pipeline;
    const preview = result.preview || (own ? (quick ? summaryLead(result.summary) : result.summary) : "");
    const summaryOver = (latest: Note): Partial<NotePatch> => {
      const summary = neutralizeText(result.summary);
      if (quick) return summaryOfReply(latest, { summary, cardPoints: result.cardPoints === true }, own);
      return {
        ...(options.pipeline?.keepSummary ? {} : { summary: own ? latest.summary : summary }),
        ...(own ? { summaryTextHash: SUMMARY_MANUAL } : {})
      };
    };
    const patchOver = (latest: Note, detail: string): NotePatch => ({
      ...summaryOver(latest),
      ...(preview && !options.pipeline ? { autoPreview: neutralizeText(dropPlaceholderPictures(preview)) } : {}),
      detail: neutralizeText(detail),
      aiDetail: mode === "fresh" ? "rewrite" : "result",
      visualReferences: neutralizeText(visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language))),
      newFindings: "",
      status: "completed",
      // The topic remembers the mode of its latest research (Quick is stored as local).
      ...(context.researchMode ? { researchMode: context.researchMode } : {}),
      // A brief (overview) research marks its note; a standard one removes the mark, in this same write.
      researchOverview: context.researchDepth === "fast",
      // A picture book's own writing is no research of the card.
      ...(options.pipeline ? {} : { researchDepthMark: context.researchDepth === "fast" ? "quick" : "full" }),
      // A Standard research that retrieved from the web records when (only that key; the URLs are not stored).
      ...(result.retrievals ? { researchRetrievedAt: new Date().toISOString() } : {}),
      // Nothing was found on the web: an older time stamp, or an address the AI wrote, says nothing about this text. (A fix inside the
      // picture-book's run keeps a text that was looked up before.)
      ...(result.retrievals === 0
        ? options.pipeline
          ? keptWebBasis(latest)
          : { webBasis: "memory" }
        : { webBasis: null }),
      ...(mode === "top" ? { detailFormatIssues: [] } : formatIssuesPatch(result.formatIssues, language)),
      // A title-check run replaces the old suggestion, or removes it when this run has none; the title is the one just read
      // (the write is guarded, so a title edited meanwhile means nothing is written at all).
      ...(context.titleCheck ? { titleSuggestion: titleSuggestionToStore(result.titleSuggestion, latest.title) } : {})
    });
    const structure = outputStructure(writeContext.outputLanguage);
    const writeOptions = { detailTemplate: writeContext.detailTemplate, newVisualReferences: true, structure };
    const guard = options.pipeline;
    let composed: Composed | undefined;
    const wrote = await this.host.writer().rewrite({
      path,
      map: options.map,
      origin: options.origin,
      inQueue: true,
      read: over ?? { ...note, status: "running" },
      version: item => researchVersion(item, item.status),
      stopped: () => controller.signal.aborted,
      stopToldLast: true,
      mode,
      signal: controller.signal,
      hooks: options,
      raw,
      unsure: job.unsure,
      compose: this.ports.composeWriteback,
      text: latest => {
        if (result.aiSectionsFallback) options.notify?.(t("ui.note_style_ai_sections_invalid"));
        return {
          aiDetail: aiDetailOver(latest),
          planned: !!writeContext.planBrief,
          summary: result.summary,
          changes: options.pipeline ? "" : runLog(result, writeLanguage, own),
          template: writeContext.detailTemplate ?? standardTemplate(writeLanguage),
          language: writeLanguage
        };
      },
      content: (latest, made) => {
        composed = made;
        if (!guard && controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
        return { patch: patchOver(latest, made.detail), options: writeOptions };
      },
      // The pipeline's write: its run must still be current, and the text is cleaned inside the write.
      ...(guard ? { allows: current => guard.authorize(current), finalize: guard.finalize } : {}),
      written: ({ before, after }) => {
        // First: the cross proofread that hears `written` must not be given a figure this note does not hold.
        const absent = options.staged?.saved(after) ?? [];
        if (absent.length) result.figures = result.figures?.filter(figure => !absent.includes(figure.name.trim()));
        options.record?.({
          kind: "text",
          path,
          before: { ...before, status: (over ?? note).status },
          after,
          // The step is kept at once (the batch waits for it); the bytes join it when they are read.
          bytes: Promise.all([job.bytes, Promise.resolve(options.readRaw?.(path)).catch(() => undefined)]).then(
            ([from, to]) => (from && to ? { before: from, after: to } : undefined)
          )
        });
        options.onStage?.({ step: "written", after });
      }
    });
    if (wrote.answer !== "written") return this.notWritten(job, wrote, result);
    this.lookups.drop(path);
    const saved = wrote.after;
    // Only a result that was really written leaves proposals; a failure to keep them never fails the research.
    if (treeRefs && result.treeProposals?.length)
      try {
        options.onStage?.({ step: "proposals", drafts: result.treeProposals, refs: treeRefs });
      } catch (error) {
        console.error("Visual Agent Map tree proposals", error);
      }
    if (job.exchangeId) this.exchanges()?.completed(job.exchangeId);
    // A batch says it once, at its end.
    if (owner === "unknown" && !options.sendAgain) options.notify?.(t("ui.summary_unsure_backed_up_0", 1));
    // Read later for the share of a map's cards that went this deep.
    if (!options.pipeline && options.map) {
      const card = options.map.nodes.find(node => movedPaths.same(node.path, path))?.id ?? "-";
      this.ports.log?.(
        `research-level map=${options.map.id} level=${context.researchDepth === "fast" ? 3 : 4} card=${card} cards=${options.map.nodes.length}`
      );
    }
    // What follows the written note runs outside the mutation queue: the proofread's calls are long.
    return () => this.finish(job, result, { saved, writeContext, mode, composed: composed! });
  }

  /** Nothing was written: the note gets its status back, the request log and the user hear why. */
  private async notWritten(job: ResearchJob, refused: AiWriteRefused, result: AiResult): Promise<undefined> {
    const { path, options, repo, note } = job;
    const { message, late } = refused;
    if (refused.answer === "gone") throw refused.error;
    const { pipeline } = options;
    if (!job.over) await this.host.failures().settle(repo, path, { status: note.status });
    const log = (reason: string): void => {
      if (job.exchangeId) this.exchanges()?.failed(job.exchangeId, reason);
    };
    // What the pipeline's own write turned down is an outdated result to it, also after a stop.
    const answer = pipeline && late && refused.answer === "stopped" ? "edited" : refused.answer;
    if (answer === "backup_failed" && message === undefined) return this.failed(job, t("ui.writeback_backup_failed"));
    if (answer === "refused" && late) {
      // Refused by the pipeline's own `finalize` (no chapter text, unsafe body): no stale topic, so it is logged as what it is.
      const rule = pipeline?.refusal?.();
      log(t("log.result_refused_not_written") + (rule ? ` (${rule})` : ""));
    } else log(message ?? t(answer === "edited" ? "log.stale_result_not_written" : "log.stopped_result_not_written"));
    // The user's change stays, and so does the answer: which of the two is wanted is the user's to say.
    if (answer === "edited" && !pipeline && !job.over && options.keep && !job.controller.signal.aborted) {
      options.keep({ result, use: target => this.useDraft(job, result, target) });
      return this.failed(job, t("ui.research_draft_kept"), "outdated");
    }
    this.failed(
      job,
      message ??
        t(
          answer === "locked"
            ? "ui.ai_locked_notice"
            : answer === "stopped"
              ? "ui.research_stopped_existing_content_was_preserved"
              : "ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"
        ),
      answer === "edited" || (answer === "refused" && late) ? "outdated" : undefined
    );
  }

  /** Writes a kept draft over the card as it is now. The whole note is backed up first; nothing is proofread, looked for or drawn after it. */
  private async useDraft(job: ResearchJob, result: AiResult, target: DraftTarget): Promise<ResearchOutcome> {
    const { path, readRaw, map } = target;
    if (this.host.disposed() || !readRaw || !target.backupNote) return { kind: "not_started" };
    const run = this.host.begin(path);
    if (!run) return notStarted(t("ui.ai_running_ai"));
    try {
      let outcome: ResearchOutcome = { kind: "failed" };
      await this.ports.mutate()(async () => {
        const over = await job.repo.readNote(path, map);
        const raw = await readRaw(path);
        const again: ResearchJob = {
          ...job,
          path,
          over,
          options: { ...target, superseded: job.options.superseded },
          controller: run.controller,
          raw: { original: raw, started: raw },
          unsure: job.context.updateMode === "fresh" ? null : raw,
          bytes: Promise.resolve(raw),
          progress: { end: () => {} },
          exchangeId: "",
          accepted: true,
          outcome: undefined
        };
        outcome = (await this.save(again, result)) ? { kind: "written", result } : (again.outcome ?? outcome);
      });
      return outcome;
    } finally {
      run.handle.release();
      this.ports.refreshViews();
    }
  }

  /** Finish, outside the mutation queue: the proofread's calls are long. The picture is searched for meanwhile; the charts come last. */
  private async finish(job: ResearchJob, result: AiResult, after: Written): Promise<void> {
    const { path, options, used, controller, context } = job;
    const { saved, writeContext, mode, composed } = after;
    let written = saved;
    const follow = { map: options.map, origin: options.origin, usageMapPath: options.usageMapPath };
    // Its own undo step, after the ones before it.
    const told = (kind: "proof" | "picture", change: { before: Note; after: Note }): void => {
      options.record?.({ kind, path, ...change });
      options.onStage?.({ step: kind === "proof" ? "corrected" : "pictured", after: change.after });
    };
    // One picture search, never for the book, while the text is proofread: setting on, and picture slots or no working picture.
    const imagePorts = this.ports.image?.();
    const imageModel = mediaModelFor("image", used);
    let textDone = (): void => {};
    const textOver = new Promise<void>(resolve => (textDone = resolve));
    const image =
      !options.pipeline &&
      imagePorts &&
      context.visualMode === "on" &&
      // The chat's "with pictures" does not turn the web on.
      (context.switches?.web ?? this.ports.settings().webResearch) !== false &&
      (result.pictureSlots?.length || !this.host.image().picturesIn(written.detail, path).local)
        ? this.host.image().findImage({
            path,
            saved: written,
            model: imageModel,
            template: writeContext.detailTemplate,
            options: { ...follow, onImageWritten: change => told("picture", change) },
            controller,
            ports: imagePorts,
            admission: context.admission,
            slots: result.pictureSlots,
            beforeWrite: signal => textOver.then(() => this.host.waits().whenUnread(path, signal)).then(() => written),
            written: after => void (written = after)
          })
        : undefined;
    // The book (`pipeline`), any research but a quick one with 「寫完自動核對」, and a host without the port run no proofread.
    const proofPorts = this.ports.proof?.();
    if (!options.pipeline && proofPorts && context.mode === "task" && checksAfterWriting(context)) {
      // 校對中: the note is already written and readable; the entry ends with the proofread, on success, failure and Stop.
      const proofId = this.host.proof().progressIds.next("proof");
      const shown = this.ports.progress();
      shown?.begin(path, proofId, Date.now(), used.model, undefined, "proof");
      shown?.stage(path, proofId, "proof", Date.now());
      try {
        result.proof = await this.host.proof().proofread({
          path,
          saved,
          result,
          context: context,
          model: used.model,
          reasoning: used.reasoning ?? "low",
          language: context.outputLanguage ?? this.ports.settings().language,
          template: writeContext.detailTemplate,
          record: mode === "top" ? composed.record : undefined,
          options: { ...follow, onProofWritten: change => told("proof", change) },
          controller,
          ports: proofPorts,
          written: after => {
            written = after;
          }
        });
      } finally {
        shown?.end(path, proofId);
      }
    }
    // Not compared with its pages: the page's own sentence still goes under the source of a number, a date or quoted words.
    else if (!options.pipeline && proofPorts && context.mode === "task")
      await this.host.proof().addPassages({
        path,
        saved,
        result,
        context,
        language: context.outputLanguage ?? this.ports.settings().language,
        template: writeContext.detailTemplate,
        record: mode === "top" ? composed.record : undefined,
        options: { ...follow, onPassages: change => told("proof", change) },
        controller,
        ports: proofPorts,
        written: after => void (written = after)
      });
    // The text is final: whoever waits for this topic's content may read it now, and the picture waits for them.
    if (!controller.signal.aborted) options.onStage?.({ step: "textFinal", result });
    if (image) {
      this.host.waits().picturesOnly(path);
      const imageId = this.host.proof().progressIds.next("image");
      const shown = this.ports.progress();
      shown?.begin(path, imageId, Date.now(), imageModel, undefined, "image");
      shown?.stage(path, imageId, "image", Date.now());
      textDone();
      try {
        result.image = await image;
      } finally {
        shown?.end(path, imageId);
      }
    }
    // Stop during the proofread or the picture search ends this card's AI work: no chart call starts after it.
    if (!controller.signal.aborted && options.charts)
      this.host.charts().queue(
        {
          path,
          saved: written,
          context: writeContext,
          detail: written.detail,
          formatIssues: mode === "top" ? [] : result.formatIssues,
          model: used.model,
          reasoning: used.reasoning,
          language: context.outputLanguage ?? this.ports.settings().language,
          template: writeContext.detailTemplate,
          ...(mode === "top" ? chartGuard(mode, composed.record) : {})
        },
        options.charts
      );
    job.outcome = { kind: "written", result };
  }

  /** A run that ended in an error, inside the mutation queue: the note gets its status back and the entry hears why. */
  private async fail(job: ResearchJob, error: unknown): Promise<void> {
    const { path, options, repo, note, controller, progress } = job;
    progress.end();
    if (options.pipeline && isBudgetExhausted(error)) {
      // Not a failure of the note: it keeps its old status and gets no error text.
      await this.host.failures().settle(repo, path, { status: note.status });
      return this.failed(job, undefined, "budget");
    }
    if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      if (controller.signal.aborted) this.lookups.drop(path);
      await this.host.failures().settle(repo, path, { status: note.status });
      return this.failed(job, t("ui.research_stopped_existing_content_was_preserved"));
    }
    console.error("Visual Agent Map AI task", error);
    if (
      job.exchangeId &&
      this.exchanges()
        ?.getEntries()
        .find(item => item.id === job.exchangeId)?.status === "parsed"
    )
      this.exchanges()?.failed(
        job.exchangeId,
        t("log.topic_write_failed_0", error instanceof Error ? error.message : String(error))
      );
    await this.host.failures().settle(repo, path, {
      status: options.pipeline?.keepStatusOnFailure || options.superseded ? note.status : "error",
      lastError: failureReason(error)
    });
    this.failed(job, this.ports.recordFailure(t("log.ai_task_failed"), error));
  }

  /** Reads the note, resolves the model and style and builds the request; null when the topic has no task. */
  private async prelude(
    path: string,
    options: ResearchStart,
    givenStyle: RunStyle | undefined,
    overrides: Partial<TaskContext>
  ): Promise<ResearchPrelude | null> {
    const repo = this.ports.repository()!;
    const note = await repo.readNote(path, options.map);
    const chosen = options.runOnce?.model.trim()
      ? {
          ...this.ports.resolveModel(options.runOnce),
          chosen: options.runOnce.followsCurrent !== true
        }
      : { model: note.model, reasoning: note.reasoning, chosen: false };
    const used = options.pipeline ? chosen : briefWriter(chosen, overrides);
    if (!(overrides.task ?? note.prompt)) return null;
    const outputLanguage = overrides.outputLanguage ?? this.ports.settings().language;
    let runStyle =
      givenStyle ??
      (options.resolveStyle
        ? await options.resolveStyle(outputLanguage)
        : this.ports.runStyle({ note, outputLanguage }));
    // The note's sections decide an "AI suggested" run, and the Detail can change between the caller's resolution and
    // here: resolve again from the Detail this run sends. A whole rewrite ("fresh") is not held to the note's sections.
    const rewrite = overrides.updateMode === "fresh";
    if (needsNewStyle(runStyle, note, rewrite))
      runStyle = this.ports.runStyle({ note, outputLanguage, ...(rewrite ? { rewrite } : {}) });
    const detailTemplate = runStyle.template;
    const anchorText = options.anchorContext?.(outputLanguage) || undefined;
    const mapTree = options.pipeline ? null : options.mapTree?.(instructionLanguageOf(outputLanguage));
    const ownWords = userWordsOf(note);
    // Only 淺研究. 深度研究 stays as it was in 0.41.0 for now (the owner, 2026-12-30: 「深度研究先不要修」).
    const writesPoints = !options.pipeline && overrides.researchDepth === "fast";
    const context: TaskContext = withThinkingOrigin(
      {
        title: note.title,
        ...(writesPoints
          ? askForPoints(note, summaryForPrompt(note.summary, outputLanguage))
          : {
              summary: summaryForPrompt(asBeforePoints(note).summary, outputLanguage),
              ...(hasUncheckedPoints(asBeforePoints(note)) ? { uncheckedPoints: true as const } : {})
            }),
        rules: "",
        detail: withoutEarlierText(note.detail),
        task: note.prompt,
        ancestors: (await options.ancestors?.(outputLanguage)) ?? "",
        ...(options.ancestorPath ? { ancestorPath: await options.ancestorPath() } : {}),
        userTexts: options.userTexts?.() ?? "",
        ...(ownWords ? { ownWords } : {}),
        // Only when there is text: a topic without anchors keeps the exact request it had before.
        ...(anchorText ? { anchorContext: anchorText } : {}),
        ...(mapTree ? { mapTree: mapTree.text } : {}),
        ...(mapTree?.near ? { nearCards: mapTree.near } : {}),
        ...(overrides.followSummary && mapTree?.concepts ? { conceptCards: mapTree.concepts } : {}),
        workingFindings: note.newFindings,
        sourceContext: "",
        mode: "task",
        researchMode: note.researchMode,
        researchDepth: "normal",
        visualMode: note.visualMode,
        ...(runStyle.toneText ? { toneText: runStyle.toneText } : {}),
        ...(options.usageMapPath ? { usageMapPath: options.usageMapPath } : {}),
        // Only a normal research asks for the preview: the picture-book pipeline writes its own text.
        ...(options.pipeline ? {} : { notePreview: true as const }),
        ...overrides,
        detailTemplate,
        ...runStyle.contextFields,
        // A run that asks for its own update mode (a whole rewrite from the map chat) wins over the style's.
        updateMode: plannedUpdateMode(overrides.updateMode ?? runStyle.updateMode, !options.pipeline, note),
        addCharts: overrides.addCharts ?? true,
        // A plain research run may report that the card's claim-title does not hold (never the picture-book pipeline).
        ...(options.pipeline || (options.map && readBookPipeline(options.map).kind !== "absent")
          ? {}
          : { titleCheck: true as const })
      },
      note
    );
    const styleLabel =
      runStyle.recipe.source !== "kind" || runStyle.recipe.ref !== KIND_DEFAULT_RECIPE.topic
        ? runStyleLabelText(runStyle.label, this.ports.settings().language)
        : undefined;
    return { note, used, context, styleLabel, ...(mapTree ? { treeRefs: mapTree.refs } : {}) };
  }
}
