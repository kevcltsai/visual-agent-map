import { cardOutputLanguage } from "../../../core/content-language";
import { isTransactionError } from "../map-transaction";
import { randomUUID } from "node:crypto";
import { t } from "../../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../../ai/reference-materials";
import { LivingBusyError, type LivingRun, type LivingRunEvent } from "../living-node-coordinator";
import { addLivingCharts } from "../living-node-charts";
import { livingCoordinator, runLivingRound } from "../living-node-runtime";
import { livingRestoreSnapshot, livingWithoutFence } from "../living-node-markdown";
import { livingRoundStats } from "../living-node-state";
import type { LivingSettlement } from "../living-node-execution";
import { resolveMapSources } from "../map-sources";
import { externalScrubRoots, loadExternalSources, scrubExternalPaths } from "../external-sources";
import { scrubReferenceGroups } from "../../../core/source-gateway";
import {
  clone,
  descendants,
  type MapDocument,
  type MapNode,
  relationAllowed,
  setTopicRelations,
  type TopicRelation
} from "../../../map-model";
import { arrangeNewTree, layoutOf } from "../../../map-layout";
import { type Repository } from "../../../repository";
import type { TaskContext } from "../../../ai/types";
import { type ClipboardPayload } from "../clipboard";
import { type ClipRecord } from "../clipboard-session";
import { type PromptBatchState, type PromptOutcome } from "../prompt-run";
import { livingRunSummary } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** Living Node work started from the map view: batch runs, moves across maps, removal notices, commit records. Moved out of view.ts (PR #276). */
export class LivingNodeViewController {
  constructor(private readonly view: VisualAgentMapView) {}

  noticeLivingRemoval(consumers: readonly string[]): void {
    if (!consumers.length) return;
    const names = consumers
      .slice(0, 5)
      .map(id => this.view.notes.get(id)?.title ?? id)
      .join(", ");
    const remaining = consumers.length > 5 ? ` (+${consumers.length - 5})` : "";
    new Notice(t("ui.living_node_removed_source_0", names + remaining));
  }
  /** Move original notes as one cross-map transaction, so Undo/Redo can restore
   * the exact stable node IDs and content rather than a duplicated snapshot. */
  async moveLivingAcrossMaps(
    source: { branch: MapNode[]; roots: MapNode[] },
    target: MapNode | null,
    payload: ClipboardPayload,
    record: ClipRecord
  ): Promise<MapNode[]> {
    if (!this.view.map || !this.view.synthesisCtl.mergeUnlocked(target ? [target.id] : [])) return [];
    const destination = clone(this.view.map);
    const graph = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]));
    const ids = new Set(source.branch.map(node => node.id));
    const roots = new Set(source.roots.map(node => node.id));
    const cross = this.view.crossCutOf(payload, record, source.branch, destination.id, target?.id);
    await cross.snapshot();
    const tx = cross.begin();
    cross.join(tx);
    const tops: MapNode[] = [];
    try {
      const entry = await tx
        .editMap(this.view.path, (map, resolve) => {
          if (
            map.id !== destination.id ||
            graph(map) !== graph(destination) ||
            map.nodes.some(node => ids.has(node.id))
          )
            throw new Error("ambiguous-card-identity");
          const parent = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !parent) throw new Error(t("ui.outline_import_selected_missing"));
          const moved = source.branch.map(original => {
            const node = { ...clone(original), path: resolve(original.path) };
            if (roots.has(node.id)) node.parentId = parent?.id ?? null;
            delete node.afterTextId;
            return node;
          });
          tops.splice(0, tops.length, ...moved.filter(node => roots.has(node.id)));
          map.nodes.push(...moved);
          for (const relation of payload.relations) {
            const from = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.from)];
            const to = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.to)];
            if (!ids.has(from) || !ids.has(to)) continue;
            const link: TopicRelation = {
              kind: relation.kind,
              from,
              to,
              ...(relation.description !== undefined ? { description: relation.description } : {})
            };
            if (relationAllowed(map.topicRelations ?? [], link))
              setTopicRelations(map, [...(map.topicRelations ?? []), link]);
          }
          if (parent) {
            parent.collapsed = false;
            this.view.arrangeBranch(map, parent.id, ids, undefined);
          } else {
            for (const top of tops)
              map.nodes = arrangeNewTree(
                map.nodes,
                top.id,
                new Set([top.id, ...descendants(moved, top.id)]),
                this.view.cardHeightOf,
                layoutOf(map)
              );
          }
        })
        .commit();
      await cross.finish(entry);
    } catch (error) {
      if (!isTransactionError(error, "rollback-failed")) await cross.restore().catch(() => {});
      throw error;
    }
    this.view.selection.afterPaste();
    await this.view.refreshAfterSavedChange();
    return tops;
  }
  /** Same authorization and scrubbing as the existing task-source exit, with
   * optional failures retained for Living Node rather than hidden from users. */
  async readLivingMapSourceReport(
    signal: AbortSignal,
    mapPath = this.view.path,
    mapId = this.view.map?.id
  ): Promise<{ groups: ReferenceGroup[]; unavailable: number }> {
    const sources = await this.view.plugin.repo.readMapSources(mapPath);
    const external = { sources: loadExternalSources(this.view.app, mapId), scope: this.view.externalScope() };
    if (!sources.length && !external.sources.length) return { groups: [], unavailable: 0 };
    const { groups, unreadable, externalUnreadable } = await resolveMapSources(
      { app: this.view.app, readMap: path => this.view.plugin.repo.readMap(path), external },
      sources,
      mapPath,
      signal
    );
    const roots = await externalScrubRoots(external.sources);
    return {
      groups: roots.length ? scrubReferenceGroups(groups, text => scrubExternalPaths(text, roots)) : groups,
      unavailable: unreadable.length + externalUnreadable.length
    };
  }
  async runLivingBatch(requested?: readonly string[], stop?: AbortSignal): Promise<PromptBatchState["outcome"]> {
    const map = this.view.map;
    if (!map || !this.view.path || stop?.aborted || (!requested && this.view.promptRunning())) return undefined;
    const mapPath = this.view.path;
    // This view may open another map while the round goes on for the others; the round keeps its own map.
    const mapId = map.id;
    const busyKey = `multi-research:${mapPath}`;
    const coordinator = livingCoordinator(this.view.plugin);
    // A card being tried out is an execution boundary: it cannot be run on its own.
    if (requested?.some(id => coordinator.trialBusy(this.view.mapNodeById(id)?.path ?? ""))) {
      new Notice(t("ui.living_node_trial_run_refused"));
      return undefined;
    }
    const session = this.view.captureMapSession();
    // Run All follows a round already going on the map. Run Card follows the round that holds one of its cards, and
    // otherwise starts its own round beside the others (a round that needs a held card finds out while planning, below).
    const runs = coordinator.runsOf(mapPath);
    const existing = requested
      ? coordinator.runHolding(requested.map(id => this.view.mapNodeById(id)?.path ?? ""))
      : runs[runs.length - 1];
    const follows = (target: LivingRun): boolean =>
      [...this.view.livingBatches].some(([other, entry]) => !other.outcome && entry.run === target);
    if (existing && follows(existing)) {
      new Notice(t("ui.prompt_run_already"));
      return undefined;
    }
    const run = existing ?? coordinator.beginRun(mapPath);
    if (!run) return undefined;
    if (existing) new Notice(t("ui.living_node_run_joined"));
    let followed = run;
    const stopRound = (): void => run.cancel();
    stop?.addEventListener("abort", stopRound, { once: true });
    const state: PromptBatchState = {
      mapPath,
      controller: run.controller,
      total: 0,
      finished: 0,
      ...(requested ? {} : { all: true })
    };
    const previous = this.view.promptBatch;
    const cards = new Set<string>();
    this.view.promptBatch = state;
    this.view.livingBatches.set(state, { run, cards });
    const failureReasons = new Map<string, string>();
    const trialSkipped = new Set<string>();
    let trialNoticed = false;
    // Every card's result this round, for the last count; `excluded` settle at once and are not progress.
    const results = new Map<string, LivingSettlement>();
    let excluded = new Set<string>();
    const outcomeOf = (stopped: boolean): PromptOutcome => {
      // Whether a not-run card counts as cancelled was decided when it settled (same as its face), not by the round's end.
      const { success, ...rest } = livingRoundStats(results.values());
      return { done: success, ...rest, stopped };
    };
    let warnedOptionalSources = false;
    const viewCurrent = (): boolean => session() && !this.view.plugin.repo.isDisposed();
    const current = (): boolean => viewCurrent() && !followed.signal.aborted;
    let finish!: (outcome: PromptBatchState["outcome"]) => void;
    const ended = new Promise<PromptBatchState["outcome"]>(resolve => (finish = resolve));
    const onEvent = (event: LivingRunEvent): void => {
      switch (event.kind) {
        case "start": {
          state.total = event.total;
          state.planned = true;
          excluded = new Set(event.excluded);
          for (const id of [...event.excluded, ...event.queued]) cards.add(id);
          // Another round of this view still going keeps its cards' states; the rest of an earlier round's are cleared.
          const kept = new Set<string>();
          for (const [other, entry] of this.view.livingBatches)
            if (other !== state && !other.outcome && other.mapPath === mapPath)
              for (const id of entry.cards) kept.add(id);
          const entries = this.view.promptRuns.get(mapPath);
          if (entries) for (const id of [...entries.keys()]) if (!kept.has(id)) entries.delete(id);
          // A card of this round not reached yet waits, whatever an earlier round left on it.
          for (const id of event.queued) this.view.setPromptStatus(mapPath, id, "waiting");
          for (const id of trialSkipped) this.view.setPromptStatus(mapPath, id, "idle", failureReasons.get(id));
          if (current()) this.view.render();
          break;
        }
        case "running":
          cards.add(event.id);
          state.current = this.view.notes.get(event.id)?.title ?? event.id;
          this.view.setPromptStatus(mapPath, event.id, "running");
          break;
        case "failure":
          failureReasons.set(event.id, event.reason);
          break;
        case "trial":
          for (const id of event.skipped) {
            failureReasons.set(id, t("ui.living_node_trial_skipped"));
            trialSkipped.add(id);
            this.view.setPromptStatus(mapPath, id, "idle", failureReasons.get(id));
          }
          for (const id of event.blocked) failureReasons.set(id, t("ui.living_node_upstream_trial"));
          if (event.skipped.length && viewCurrent() && !trialNoticed) {
            trialNoticed = true;
            new Notice(t("ui.living_node_trial_boundary"));
          }
          break;
        case "settled": {
          const result = event.result as LivingSettlement;
          results.set(event.id, result === "not-run" && followed.signal.aborted ? "cancelled" : result);
          if (!excluded.has(event.id)) state.finished = Math.min(state.total, state.finished + 1);
          const usable = result === "changed" || result === "no-change" || result === "reused";
          this.view.setPromptStatus(
            mapPath,
            event.id,
            usable ? "done" : result === "failed" || result === "blocked" ? "blocked" : "idle",
            failureReasons.get(event.id),
            { settlement: result, aborted: followed.signal.aborted }
          );
          break;
        }
        case "done":
          // The skip line belongs to the batch only; the trial card is not stamped, so nothing else clears it.
          for (const id of trialSkipped) this.view.promptRuns.get(mapPath)?.delete(id);
          state.outcome = outcomeOf(followed.signal.aborted || event.error === true);
          if (session()) {
            // Stopped before any card ran (while planning or confirming): still say the run stopped.
            const summary =
              livingRunSummary(state.outcome) ||
              (followed.signal.aborted ? t("ui.ai_run_summary_stopped_0", t("ui.ai_run_summary_none")) : "");
            if (summary) new Notice(summary);
          }
          finish(state.outcome);
          break;
      }
    };
    let unsubscribe = run.subscribe(onEvent);
    // Leaving only unsubscribes (the last view to leave cancels the run); this view's own batch then ends.
    state.leave = () => {
      unsubscribe();
      for (const id of trialSkipped) this.view.promptRuns.get(mapPath)?.delete(id);
      state.outcome ??= outcomeOf(true);
      finish(state.outcome);
    };
    if (existing) {
      stop?.removeEventListener("abort", stopRound);
      // A caller that only follows the round stops following; the round itself goes on for the other views.
      if (stop?.aborted) state.leave();
      else stop?.addEventListener("abort", state.leave, { once: true });
    } else {
      let error = false;
      let holder: LivingRun | undefined;
      try {
        await runLivingRound(
          {
            app: this.view.app,
            repo: this.view.plugin.repo,
            calls: this.view.plugin.aiCalls,
            coordinator,
            run,
            mapPath,
            viewSession: randomUUID(),
            signal: run.signal,
            current: () => !run.signal.aborted && !this.view.plugin.repo.isDisposed(),
            busy: path =>
              this.view.plugin.expansionCoordinator.isRunning(busyKey) ||
              this.view.plugin.topicRuns.isBusy(path) ||
              this.view.plugin.quickExpandPending.has(path) ||
              this.view.plugin.topicRuns.hasTask(path),
            language: (live, note) => cardOutputLanguage(live, this.view.plugin.settings.language, note.title),
            mapSources: signal => this.readLivingMapSourceReport(signal, mapPath, mapId),
            onOptionalSourcesUnavailable: () => {
              if (!current() || warnedOptionalSources) return;
              warnedOptionalSources = true;
              new Notice(t("ui.living_node_optional_source_unavailable"));
            },
            onOmittedEditsSkipped: () => {
              if (current()) new Notice(t("ui.living_node_omitted_edits_skipped"));
            },
            log: (level, message) => this.view.plugin.logs.appendLog(level, message),
            onSuppressedDropped: (_id, count) => {
              if (current()) new Notice(t("ui.living_node_suppressed_dropped_0", count));
            },
            onAiLatestDropped: (_id, reason) => {
              if (current())
                new Notice(
                  t(
                    reason === "ai-latest-deleted"
                      ? "ui.living_node_ai_latest_deleted"
                      : "ui.living_node_ai_latest_user_edited"
                  )
                );
            },
            confirm: (model, work) => this.view.plugin.confirmAiUsage(model, work),
            onStart: (total, excluded, queued) => run.emit({ kind: "start", total, excluded, queued }),
            onTrialBoundary: boundary => run.emit({ kind: "trial", ...boundary }),
            onRunning: id => run.emit({ kind: "running", id }),
            onSettled: (id, result) => run.emit({ kind: "settled", id, result }),
            onFailure: (id, cause) =>
              run.emit({ kind: "failure", id, reason: this.view.plugin.recordFailure(t("ui.ai_card"), cause) }),
            onCommit: (path, before, after) => {
              if (this.view.path === mapPath) this.recordLivingCommit(path, before, after);
            },
            onCharts: job => {
              const context: TaskContext = {
                title: job.title,
                summary: "",
                rules: "",
                detail: "",
                task: "",
                ancestors: "",
                mode: "task",
                addCharts: true,
                outputLanguage: cardOutputLanguage(map, this.view.plugin.settings.language, job.title),
                usageMapPath: mapPath
              };
              void addLivingCharts(
                {
                  coordinator,
                  mapId,
                  viewSession: randomUUID(),
                  repo: this.view.plugin.repo,
                  signal: run.signal,
                  current: () => session() && !this.view.plugin.repo.isDisposed(),
                  busy: path =>
                    this.view.plugin.topicRuns.isBusy(path) ||
                    this.view.plugin.quickExpandPending.has(path) ||
                    this.view.plugin.topicRuns.hasTask(path),
                  eligible: () => this.view.plugin.aiTasks.chartEligible(context),
                  chart: (detail, signal, onExchange) =>
                    this.view.plugin.aiTasks.chartDetail({
                      input: context,
                      detail,
                      model: job.model,
                      signal,
                      onExchange
                    }),
                  failExchange: (id, reason) => this.view.plugin.aiTasks.failExchange(id, reason),
                  onCommit: (path, before, after) => {
                    if (this.view.path === mapPath)
                      this.recordLivingCommit(path, before, after, t("ui.add_charts_history"));
                  }
                },
                job
              );
            }
          },
          requested
        );
      } catch (cause) {
        // Planning found a card another round holds: this Run Card follows that round instead (unless stopped meanwhile).
        // Run All does not shrink to that round: it ends as busy, so the cards it did not run are not reported as finished.
        holder = requested && cause instanceof LivingBusyError && !run.signal.aborted ? cause.holder : undefined;
        if (!holder) {
          error = true;
          if (current())
            new Notice(
              cause instanceof LivingBusyError
                ? t("ui.prompt_run_busy")
                : this.view.plugin.recordFailure(t("ui.ai_card"), cause)
            );
        }
      } finally {
        stop?.removeEventListener("abort", stopRound);
        if (holder) {
          // The own round never started: it ends without a word, and this batch follows the holder.
          unsubscribe();
          run.emit({ kind: "done" });
        } else {
          run.emit({ kind: "done", error });
          state.leave();
        }
      }
      if (holder && follows(holder)) {
        // This view already follows that round: nothing new, as when the card was already held at the click.
        this.view.livingBatches.delete(state);
        if (this.view.promptBatch === state) this.view.promptBatch = previous;
        new Notice(t("ui.prompt_run_already"));
        return undefined;
      }
      if (holder) {
        if (session()) new Notice(t("ui.living_node_run_joined"));
        followed = holder;
        state.controller = holder.controller;
        this.view.livingBatches.set(state, { run: holder, cards });
        unsubscribe = holder.subscribe(onEvent);
        if (stop?.aborted) state.leave();
        else stop?.addEventListener("abort", state.leave, { once: true });
      }
    }
    const outcome = await ended;
    stop?.removeEventListener("abort", state.leave);
    this.view.livingBatches.delete(state);
    if (session()) {
      await this.view.hydrate();
      this.view.render();
    }
    return outcome;
  }
  recordLivingCommit(path: string, before: string, after: string, label = t("ui.living_node_run_card")): void {
    if (before === after || this.view.closed) return;
    // Each restore moves the replay fence, so the guard compares the note with the fence keys removed: any other edit refuses.
    const restore = async (expected: string, replacement: string, scope?: Repository): Promise<void> => {
      const repo = scope ?? this.view.plugin.repo;
      let written = false;
      const result = await repo.updateNoteRawGuarded(
        path,
        current => {
          if (livingWithoutFence(current) !== livingWithoutFence(expected)) return current;
          written = true;
          return livingRestoreSnapshot(current, replacement);
        },
        { authorize: () => !repo.isDisposed() && !livingCoordinator(this.view.plugin).busy(path) }
      );
      if (result !== "written" || !written)
        throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    };
    this.view.history.push({
      label,
      undo: scope => restore(after, before, scope),
      redo: scope => restore(before, after, scope)
    });
    this.view.updateHistoryButtons();
  }
}
