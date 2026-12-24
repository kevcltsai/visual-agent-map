import { integratedDepth } from "../../core/card-depth";
import {
  backupUnsure,
  chartGuard,
  composeWrite,
  notePictures,
  readOriginal,
  readUnsure,
  snapshotRaw
} from "./research-write";
import type { RunProgressHandle, RunRepository, TopicRunPorts } from "./topic-run-ports";
import { runLog, withoutSettled } from "../../core/conclusion-base";
import { isPureAiDetail, SUMMARY_MANUAL, summaryOwner } from "../../core/detail-ai-hash";
import { dropPlaceholderPictures } from "../../core/placeholder-pictures";
import { noteIdentity } from "./research-guard";
import { aiLockedError, isAiLockedError } from "../../core/ai-lock";
import { aiWriteGate } from "../../core/ai-write-gate";
import { noteLanguageOf, outputStructure, t } from "../../i18n";
import type { AiResult, ReasoningLevel } from "../../ai/types";
import { checkCounts } from "../../ai/detail-templates";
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

/** What an integration run needs from the run registry. */
export interface IntegrateChildrenHost {
  repository(): RunRepository | undefined;
  settings: TopicRunPorts["settings"];
  modelOf(note: Note, runOnce?: RunOnceModel): { model: string; reasoning?: ReasoningLevel };
  abortCharts(path: string): void;
  settleRunning(repo: RunRepository, path: string, patch: Pick<NotePatch, "status" | "lastError">): Promise<void>;
  startProgress(path: string, model: string): RunProgressHandle;
  askModel: TopicRunPorts["askModel"];
  mutate: TopicRunPorts["mutate"];
  composeWriteback(): TopicRunPorts["composeWriteback"];
  /** The status stamp stays with the runner. */
  markRunning(repo: RunRepository, path: string): Promise<void>;
  recordFailure: TopicRunPorts["recordFailure"];
}

/** Rewrites a topic from its subtopics and writes the draft the reader accepts. */
export class IntegrateChildren {
  constructor(private readonly host: IntegrateChildrenHost) {}

  async integrate(path: string, options: IntegrateChildrenStart, signal: AbortSignal, free: () => void): Promise<void> {
    const fail = (message: string): void => {
      if (options.failed) options.failed(message);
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
    const snapshot = noteSnapshot(note);
    const prepared = await options.prepare(note, signal);
    if (typeof prepared === "string") {
      fail(prepared);
      return;
    }
    const language = this.host.settings().language;
    const outputLanguage = options.outputLanguage ?? language;
    const detailTemplate = prepared.detailTemplate;
    // The answer takes the place of the whole text. Text the AI did not write alone is backed up first, as a full rewrite does.
    const own = !isPureAiDetail(note),
      wanted = prepared.updateMode ?? "merge";
    const mode: WritebackMode = wanted === "merge" && !!options.backupNote && own ? "fresh" : wanted;
    const replacesText = mode === "fresh" && own;
    this.host.abortCharts(path);
    let original: string | null = null;
    let unsure: string | null = null;
    try {
      original = await readOriginal(mode, path, options);
      // A "fresh" write needs the file for its backup: when it cannot be read, stop before any AI call is spent.
      if (mode === "fresh" && original === null) {
        fail(t("ui.writeback_backup_failed"));
        return;
      }
      if (mode !== "fresh") unsure = await readUnsure(note, path, options);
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
    const changed = (): Error => new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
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
      const save = async (summary: string, draft: string): Promise<void> =>
        this.host.mutate()(async () => {
          if (signal.aborted || prepared.viewChanged()) throw changed();
          if (await prepared.sourcesChanged()) throw changed();
          const { note: latest, content: expectedContent } = repo.readNoteSnapshot
            ? await repo.readNoteSnapshot(path, options.map())
            : { note: await repo.readNote(path, options.map()), content: undefined };
          // The late-result fence (the shared AI write gate): a topic locked while the AI ran gets nothing (its status is
          // already back); a Living Node card is read-only here; another note at the path or a changed topic is stale.
          const blocked = aiWriteGate({
            owned: true,
            aiLocked: latest.aiLocked === true,
            identity: { read: noteIdentity(note), now: noteIdentity(latest) },
            version: { read: `${note.status}\n${snapshot}`, now: `${latest.status}\n${noteSnapshot(latest)}` }
          });
          if (blocked.includes("ai_locked")) throw aiLockedError();
          if (blocked.length) throw changed();
          const noteLanguage = noteLanguageOf(outputLanguage);
          const references = visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language));
          // As in a card's own research: a summary the user wrote stays, and the preview then says what was found.
          // Read from the note before the run: its status says more than "running".
          const owner = summaryOwner(note);
          const own = owner === "user";
          // A draft the user edited is theirs: nothing the reply says of its own text holds for it.
          const said = summary === result.summary && draft === result.detail ? result.summaryChanges : undefined;
          const changes = runLog({ ...result, summaryChanges: said }, noteLanguage, own);
          let written: string;
          let issues: AiResult["formatIssues"];
          let record: WritebackRecord | undefined;
          if (mode === "top") {
            // New findings only; the old Detail stays as it is. No count check was made, so there is nothing to mark.
            issues = [];
            const composed = await composeWrite({
              compose: this.host.composeWriteback(),
              mode,
              path,
              oldDetail: latest.detail,
              // Appended on top: the old Detail stays, so an image it has is not embedded again.
              aiDetail: intakeAiMarkdown(draft, {
                kind: "task-detail",
                seenImages: imageKeysIn(latest.detail),
                pictures: notePictures(repo, path, latest.detail)
              }),
              planned: !!context.planBrief,
              summary,
              changes,
              template: detailTemplate,
              language: noteLanguage,
              signal,
              hooks: options,
              raw
            });
            if (!composed.ok) throw new Error(composed.message);
            written = composed.detail;
            record = composed.record;
          } else {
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
                    oldDetail: withoutSettled(latest.detail, said, own),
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
            const composed = await composeWrite({
              compose: this.host.composeWriteback(),
              mode,
              path,
              oldDetail: latest.detail,
              aiDetail,
              planned: !!context.planBrief,
              summary,
              changes,
              template: detailTemplate,
              language: noteLanguage,
              signal,
              hooks: options,
              raw
            });
            if (!composed.ok) throw new Error(composed.message);
            written = composed.detail;
            record = composed.record;
          }
          if (!(await backupUnsure(unsure, path, options))) throw new Error(t("ui.writeback_backup_failed"));
          // The AI's preview only goes with the AI's own text: an edited summary or draft carries none.
          const preview =
            (summary === result.summary && draft === result.detail && result.preview) || (own ? summary : "");
          const patch: NotePatch = {
            summary: own ? latest.summary : neutralizeText(summary),
            ...(own ? { summaryTextHash: SUMMARY_MANUAL } : {}),
            ...(preview ? { autoPreview: neutralizeText(dropPlaceholderPictures(preview)) } : {}),
            detail: neutralizeText(written),
            aiDetail: mode === "fresh" ? "rewrite" : "result",
            visualReferences: neutralizeText(references),
            // The findings are cleared only when the model saw them (the rewrite folds them in); unsent ones stay.
            ...(options.findingsSent() ? { newFindings: "" } : {}),
            status: "completed",
            // An integrated card is the card's real text, no longer a quick overview.
            researchOverview: false,
            researchDepthMark: integratedDepth(note, !!options.inFullResearch),
            webBasis: options.basisLookedUp?.() ? "cards" : "mixed",
            ...formatIssuesPatch(issues, language)
          };
          const writeOptions = {
            detailTemplate,
            newVisualReferences: true,
            structure: outputStructure(outputLanguage)
          };
          if (signal.aborted || prepared.viewChanged()) throw changed();
          if (repo.updateNoteGuarded) {
            const outcome = await repo.updateNoteGuarded(path, patch, {
              ...writeOptions,
              expectedContent: raw?.started ?? expectedContent,
              authorize: () => !signal.aborted && !prepared.viewChanged(),
              rejectAiCard: true
            });
            if (outcome === "discarded") throw changed();
          } else await repo.updateNote(path, patch, { ...writeOptions, rejectAiCard: true });
          const saved = await repo.readNote(path, options.map());
          await options.onWritten({
            before: { ...latest, status: note.status },
            after: saved,
            checkAnswer: result.checkAnswer
          });
          // A run over several cards says it once, at its end.
          if (owner === "unknown" && !options.batched) options.notify?.(t("ui.summary_unsure_backed_up_0", 1));
          options.queueCharts?.({
            path,
            saved,
            context,
            detail: saved.detail,
            formatIssues: issues,
            model: used.model,
            reasoning: used.reasoning,
            language: outputLanguage,
            template: detailTemplate,
            ...(mode === "top" && record ? chartGuard(mode, record) : {})
          });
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
      progress.end();
      free();
      await options.onSettled?.();
    }
  }
}
