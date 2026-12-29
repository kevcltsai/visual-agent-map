import { withoutEarlierText } from "../../core/earlier-text";
import { pointsUnderTheirs } from "../../core/card-points-reply";
import { summaryLead } from "../../core/deep-summary";
import type { ResearchCharts } from "./research-charts";
import { integratedDepth } from "../../core/card-depth";
import {
  chartGuard,
  notePictures,
  readOriginal,
  readUnsure,
  snapshotRaw,
  type RawSnapshot,
  type WritebackHooks
} from "./research-write";
import type { RunProgressHandle, RunRepository, TopicRunPorts } from "./topic-run-ports";
import { runLog, withoutSettled } from "../../core/conclusion-base";
import { isPureAiDetail, SUMMARY_MANUAL, summaryOwner } from "../../core/detail-ai-hash";
import { dropPlaceholderPictures } from "../../core/placeholder-pictures";
import type { AiNoteWriter, RewriteText } from "./ai-note-write";
import { aiLockedError, isAiLockedError } from "../../core/ai-lock";
import { noteLanguageOf, outputStructure, t, type ContentLanguage, type UiLanguage } from "../../i18n";
import type { AiResult, ReasoningLevel, TaskContext } from "../../ai/types";
import type { UpdateMode } from "../../ai/note-style-recipe";
import type { MapDocument } from "../../map-model";
import { errorMessage } from "../../core/error-message";
import { checkCounts, type DetailTemplate } from "../../ai/detail-templates";
import { steerObserver } from "../../ai/research-observer";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { intakeAiMarkdown } from "../../ai/markdown-intake";
import { imageKeysIn } from "../../core/image-keys";
import { carryForwardSources } from "../../core/steps/task/carry-sources";
import { keepDroppedExamples } from "../../core/steps/task/merge-check";
import { retryForOthers, retryOverloaded } from "../../core/overload-retry";
import { failureReason, type Note, type NotePatch } from "../../repository";
import type { WritebackMode, WritebackRecord } from "../../ai/note-writeback";
import type { RunOnceModel } from "./modals";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import { formatIssuesPatch } from "./note-write-helpers";
import type { IntegrateChildrenStart } from "./topic-run";

const changed = (why = t("ui.the_topic_changed_the_synthesis_draft_was_not_saved")): Error => new TopicChanged(why);

// `item.model` and `item.reasoning` are the settings of the moment, not the note: a change of them is no edit of the card.
const noteSnapshot = (item: Note): string =>
  JSON.stringify([
    item.title,
    item.summary,
    item.detail,
    item.prompt,
    item.rules,
    item.sourcePaths,
    item.referencePaths,
    item.thinkingOrigin,
    item.newFindings
  ]);

/** What an integration run needs from the run registry. */
export interface IntegrateChildrenHost {
  repository(): RunRepository | undefined;
  settings: TopicRunPorts["settings"];
  modelOf(note: Note, runOnce?: RunOnceModel): { model: string; reasoning?: ReasoningLevel };
  charts(): ResearchCharts;
  settleRunning(repo: RunRepository, path: string, patch: Pick<NotePatch, "status" | "lastError">): Promise<void>;
  startProgress(path: string, model: string): RunProgressHandle;
  askModel: TopicRunPorts["askModel"];
  mutate: TopicRunPorts["mutate"];
  writer(): AiNoteWriter;
  composeWriteback(): TopicRunPorts["composeWriteback"];
  /** Registers the write of a kept draft as a run of the topic; undefined: the topic has one. */
  begin(path: string): { signal: AbortSignal; release: () => void } | undefined;
  /** The status stamp stays with the runner. */
  markRunning(repo: RunRepository, path: string): Promise<void>;
  recordFailure: TopicRunPorts["recordFailure"];
}

/** The topic, its subtopics or the view changed while the AI worked: nothing is written over that. */
class TopicChanged extends Error {}

/** The note a result is written over: as the run read it, or, for a kept draft, as it is when the user takes it. */
interface WriteOver {
  note: Note;
  mode: WritebackMode;
  raw: RawSnapshot | null;
  unsure: string | null;
  map?: MapDocument;
  hooks: WritebackHooks;
  signal: AbortSignal;
  /** The run no longer owns the write. */
  stopped: () => boolean;
  /** Whether the findings of the note were in the prompt, so they are in the text. */
  findingsSent: boolean;
  onWritten: IntegrateChildrenStart["onWritten"];
}

/** The answer of an integration whose topic or subtopics changed meanwhile. Nothing of it is written until the user says so. */
export interface IntegrationDraft {
  result: AiResult;
  /** Writes it over the topic as it is then, after a backup of the whole note, with no AI call; the words to say when it could not. */
  use: (target: IntegrationDraftTarget) => Promise<string | undefined>;
}
export type IntegrationDraftTarget = WritebackHooks & Pick<WriteOver, "onWritten"> & { path: string; map: MapDocument };

/** Text the AI did not write alone is replaced after a backup, as a full rewrite does. */
const writeMode = (wanted: UpdateMode, note: Note, hooks: WritebackHooks): WritebackMode =>
  wanted === "merge" && !!hooks.backupNote && !isPureAiDetail(note) ? "fresh" : wanted;

/** Rewrites a topic from its subtopics and writes the draft the reader accepts. */
export class IntegrateChildren {
  /** The runs whose answer would wait as a draft: words the user changes on the card do not end them. */
  private readonly drafting = new Set<string>();
  constructor(private readonly host: IntegrateChildrenHost) {}

  keepsAnswer(path: string): boolean {
    return this.drafting.has(path);
  }

  async integrate(path: string, options: IntegrateChildrenStart, signal: AbortSignal, free: () => void): Promise<void> {
    const fail = (message: string, kept?: boolean): void => {
      if (options.failed) options.failed(message, kept);
      else options.notify?.(message);
    };
    const repo = this.host.repository()!;
    const note = await repo.readNote(path, options.map());
    // AI lock: a locked topic is refused before anything is written or any AI call is made.
    if (note.aiLocked) {
      fail(t("ui.ai_locked_notice"));
      return;
    }
    const used = this.host.modelOf(note, options.runOnce);
    const prepared = await options.prepare(note, signal);
    if (typeof prepared === "string") {
      fail(prepared);
      return;
    }
    const language = this.host.settings().language;
    const outputLanguage = options.outputLanguage ?? language;
    const detailTemplate = prepared.detailTemplate;
    const wanted = prepared.updateMode ?? "merge";
    const mode = writeMode(wanted, note, options);
    const replacesText = mode === "fresh" && !isPureAiDetail(note);
    this.host.charts().abortCharts(path);
    let original: string | null = null;
    let unsure: string | null = null;
    try {
      original = await readOriginal(mode, path, options);
      // A "fresh" write needs the file for its backup: when it cannot be read, stop before any AI call is spent.
      if (mode === "fresh" && original === null) {
        fail(t("ui.writeback_backup_failed"));
        return;
      }
      if (mode !== "fresh") unsure = await readUnsure(note, path, options, mode);
      await this.host.markRunning(repo, path);
      await options.onStarted?.();
    } catch (error) {
      try {
        await this.host.settleRunning(repo, path, { status: note.status });
      } catch {
        /* Keep the startup error; the registered run still must be released. */
      }
      throw error;
    }
    const progress = this.host.startProgress(path, used.model);
    if (options.keep) this.drafting.add(path);
    try {
      const context = await options.buildContext(note);
      const ask = (): Promise<AiResult> =>
        (options.sendAgain ? retryForOthers : retryOverloaded)(signal, () =>
          this.host.askModel(
            context,
            used.model,
            used.reasoning,
            signal,
            undefined,
            options.accepted,
            undefined,
            // No progress entry, no observer: one is not made up for the steer, it would change the stream mode.
            steerObserver(progress.observer, options.steer)
          )
        );
      const result = await (options.around ? options.around(ask, signal) : ask());
      // The answer is final (or about to be dropped): the unsaved preview goes away before anything is written.
      progress.end();
      options.accepted?.();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      await this.host.settleRunning(repo, path, { status: note.status });
      // The status is back; this is the file the write-time check compares with (the backup is `original`).
      const raw = await snapshotRaw(original, path, options);
      const job: IntegrationJob = {
        path,
        repo,
        options,
        context,
        detailTemplate,
        language,
        outputLanguage,
        used,
        result,
        wanted,
        charts: true
      };
      const save = async (summary: string, draft: string): Promise<void> =>
        this.host.mutate()(async () => {
          if (signal.aborted || prepared.viewChanged()) throw changed();
          if (await prepared.sourcesChanged()) throw changed();
          await this.write(job, summary, draft, {
            note,
            mode,
            raw,
            unsure,
            map: options.map(),
            hooks: options,
            signal,
            stopped: () => signal.aborted || prepared.viewChanged(),
            findingsSent: options.findingsSent(),
            onWritten: options.onWritten
          });
          this.drafting.delete(path);
        });
      // The result is written directly (no draft review); a write that fails or finds the topic changed writes
      // nothing and is reported, without marking the parent topic as failed.
      try {
        await options.drafted(result, save, result.summary, result.detail, note);
        if (replacesText) options.onTextReplaced?.();
      } catch (error) {
        if (isAiLockedError(error)) fail(t("ui.ai_locked_notice"));
        else if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          fail(t("ui.research_stopped_existing_content_was_preserved"));
        } else if (error instanceof TopicChanged && options.keep) {
          // The user's change stays, and so does the answer: which of the two is wanted is the user's to say.
          options.keep({ result, use: target => this.useDraft(job, note, target) });
          fail(t("ui.integration_draft_kept"), true);
        } else {
          console.error("VAM synthesis write", error);
          fail(this.host.recordFailure(t("log.child_integration_failed"), error));
        }
      }
    } catch (error) {
      if (signal.aborted || (error as Error | null)?.name === "AbortError") {
        await this.host.settleRunning(repo, path, { status: note.status });
        fail(t("ui.research_stopped_existing_content_was_preserved"));
      } else {
        console.error("Visual Agent Map child integration", error);
        await this.host.settleRunning(repo, path, { status: "error", lastError: failureReason(error) });
        fail(this.host.recordFailure(t("log.child_integration_failed"), error));
      }
    } finally {
      this.drafting.delete(path);
      progress.end();
      free();
      await options.onSettled?.();
    }
  }

  /** Writes the text over the note, inside the mutation queue; throws, with nothing written, when it could not. */
  private async write(job: IntegrationJob, summary: string, draft: string, over: WriteOver): Promise<void> {
    const { path, repo, options, context, detailTemplate, language, outputLanguage, used, result } = job;
    const { note, mode, raw, unsure } = over;
    const noteLanguage = noteLanguageOf(outputLanguage);
    const references = visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language));
    // As in a card's own research: a summary the user wrote stays, and the preview then says what was found.
    // Read from the note before the run: its status says more than "running".
    const owner = summaryOwner(note);
    const own = owner === "user";
    // A draft the user edited is theirs: nothing the reply says of its own text holds for it.
    const said = summary === result.summary && draft === result.detail ? result.summaryChanges : undefined;
    const changes = runLog({ ...result, summaryChanges: said }, noteLanguage, own);
    let issues: AiResult["formatIssues"];
    let record: WritebackRecord | undefined;
    /** The new Detail over the note as it is at the write. */
    const aiDetailOver = (latest: Note): string => {
      if (mode === "top") {
        // New findings only; the old Detail stays as it is. No count check was made, so there is nothing to mark.
        issues = [];
        return intakeAiMarkdown(draft, {
          kind: "task-detail",
          // Appended on top: the old Detail stays, so an image it has is not embedded again.
          seenImages: imageKeysIn(latest.detail),
          pictures: notePictures(repo, path, latest.detail)
        });
      }
      // "AI suggested" later research does not add a sources section to a note that has none (the section list stays).
      const keepsSections =
        (context.aiSections === "follow" || context.aiSections === "general") &&
        !detailTemplate.sections.some(section => section.role === "sources");
      let canonicalOnly = "";
      // New AI text only (a line it starts with an inline tag would stop Obsidian's editor from parsing the note);
      // a full rewrite: only a repeat inside the new Detail is dropped.
      const aiDetail = intakeAiMarkdown(draft, {
        kind: "task-detail",
        pictures: notePictures(repo, path, latest.detail),
        compose: guarded => {
          canonicalOnly = canonicalDetail(guarded, noteLanguage, detailTemplate);
          if (mode === "merge")
            canonicalOnly = keepDroppedExamples({
              oldDetail: withoutSettled(withoutEarlierText(latest.detail), said, own),
              newDetail: canonicalOnly,
              template: detailTemplate,
              language: noteLanguage,
              planned: !!context.planBrief
            });
          // Links the parent's earlier research had and the rewrite dropped are kept (no AI call; part of the saved detail).
          // A note whose section list stays (no sources section) has nowhere to carry them: nothing is carried.
          return keepsSections
            ? canonicalOnly
            : carryForwardSources(
                canonicalOnly,
                [latest.summary, latest.detail, latest.newFindings, latest.visualReferences],
                [summary, canonicalOnly, references],
                outputLanguage,
                detailTemplate,
                // A planned run: the link only; the old sentence would bring its old figure beside the new one.
                { linkOnly: !!context.planBrief }
              );
        }
      });
      // An edited draft is checked again so the topic's format mark matches what is saved.
      issues =
        result.formatIssues && draft !== result.detail
          ? checkCounts(canonicalOnly, detailTemplate)
          : result.formatIssues;
      return aiDetail;
    };
    const textOver = (latest: Note): RewriteText => ({
      aiDetail: aiDetailOver(latest),
      planned: !!context.planBrief,
      summary,
      changes,
      template: detailTemplate,
      language: noteLanguage
    });
    // The AI's preview only goes with the AI's own text: an edited summary or draft carries none.
    const preview =
      (summary === result.summary && draft === result.detail && result.preview) || (own ? summaryLead(summary) : "");
    /** The points go with the AI's own text only, as its preview does. */
    const points = result.cardPoints && summary === result.summary && draft === result.detail;
    const patchOver = (latest: Note, detail: string): NotePatch => ({
      // A sentence the user wrote stays; the points of this text go under it, unless the user wrote those too.
      summary: neutralizeText(own ? (points && pointsUnderTheirs(latest, summary)) || latest.summary : summary),
      ...(own ? { summaryTextHash: SUMMARY_MANUAL } : {}),
      ...(points && (!own || pointsUnderTheirs(latest, summary)) ? { pointsRead: true as const } : {}),
      ...(preview ? { autoPreview: neutralizeText(dropPlaceholderPictures(preview)) } : {}),
      detail: neutralizeText(detail),
      aiDetail: mode === "fresh" ? "rewrite" : "result",
      visualReferences: neutralizeText(references),
      // The findings are cleared only when the model saw them (the rewrite folds them in); unsent ones stay.
      ...(over.findingsSent ? { newFindings: "" } : {}),
      status: "completed",
      // An integrated card is the card's real text, no longer a quick overview.
      researchOverview: false,
      researchDepthMark: integratedDepth(note, !!options.inFullResearch),
      webBasis: options.basisLookedUp?.() ? "cards" : "mixed",
      ...formatIssuesPatch(issues, language)
    });
    const writeOptions = {
      detailTemplate,
      newVisualReferences: true,
      structure: outputStructure(outputLanguage)
    };
    const wrote = await this.host.writer().rewrite({
      path,
      map: over.map,
      inQueue: true,
      // An integration has never ended the undo history of the other windows.
      keepsOtherHistories: true,
      read: note,
      version: item => `${item.status}\n${noteSnapshot(item)}`,
      stopped: over.stopped,
      stopToldLast: true,
      mode,
      signal: over.signal,
      hooks: over.hooks,
      raw,
      unsure,
      compose: this.host.composeWriteback(),
      text: textOver,
      content: (latest, composed) => {
        if (mode === "top") record = composed.record;
        return { patch: patchOver(latest, composed.detail), options: writeOptions };
      },
      written: ({ before, after }) =>
        over.onWritten({ before: { ...before, status: note.status }, after, checkAnswer: result.checkAnswer })
    });
    if (wrote.answer !== "written") {
      if (wrote.answer === "gone") throw wrote.error;
      if (wrote.answer === "locked") throw aiLockedError();
      if (wrote.answer === "edited") throw changed(wrote.message);
      if (wrote.message !== undefined) throw new Error(wrote.message);
      throw wrote.answer === "backup_failed" ? new Error(t("ui.writeback_backup_failed")) : changed();
    }
    const saved = wrote.after;
    // A run over several cards says it once, at its end.
    if (owner === "unknown" && !options.batched) options.notify?.(t("ui.summary_unsure_backed_up_0", 1));
    if (options.charts && job.charts)
      this.host.charts().queue(
        {
          path,
          saved,
          context,
          detail: saved.detail,
          formatIssues: issues,
          model: used.model,
          reasoning: used.reasoning,
          language: outputLanguage,
          template: detailTemplate,
          ...(record ? chartGuard(mode, record) : {})
        },
        options.charts
      );
  }

  /** Writes a kept draft over the topic as it is now. The whole note is backed up first; no charts are made for it. */
  private async useDraft(job: IntegrationJob, read: Note, target: IntegrationDraftTarget): Promise<string | undefined> {
    const { path, map, readRaw } = target;
    const repo = this.host.repository();
    if (!repo || !readRaw || !target.backupNote) return t("ui.draft_not_used");
    const run = this.host.begin(path);
    if (!run) return t("ui.ai_running_ai");
    try {
      await this.host.mutate()(async () => {
        const note = await repo.readNote(path, map);
        const raw = await readRaw(path);
        const mode = writeMode(job.wanted, note, target);
        await this.write({ ...job, path, repo, charts: false }, job.result.summary, job.result.detail, {
          note,
          mode,
          raw: { original: raw, started: raw },
          unsure: mode === "fresh" ? null : raw,
          map,
          hooks: target,
          signal: run.signal,
          stopped: () => run.signal.aborted,
          findingsSent: job.options.findingsSent() && note.newFindings === read.newFindings,
          onWritten: target.onWritten
        });
      });
      return undefined;
    } catch (error) {
      return isAiLockedError(error) ? t("ui.ai_locked_notice") : errorMessage(error);
    } finally {
      run.release();
    }
  }
}

/** What an answer was asked with: what its write needs beside the note it goes over. */
interface IntegrationJob {
  path: string;
  repo: RunRepository;
  options: IntegrateChildrenStart;
  context: TaskContext;
  detailTemplate: DetailTemplate;
  wanted: UpdateMode;
  language: UiLanguage;
  outputLanguage: ContentLanguage;
  used: { model: string; reasoning?: ReasoningLevel };
  result: AiResult;
  charts: boolean;
}
