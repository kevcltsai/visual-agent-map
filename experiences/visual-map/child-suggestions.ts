import { TopicChatWindows } from "./topic-chat-window";
import { ResearchRun } from "./research-run";
import { CardTaskContext } from "./card-task-context";
import { MapLayout } from "./map-layout";
import { MapWrite } from "./map-write";
import { RunAvailability } from "./run-availability";
import { withThinkingOrigin } from "./thinking-origin";
import { originBaseline, summaryForPrompt } from "./note-write-helpers";
import { noteLanguageOf, t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { MapSession } from "./session/map-session";
import { type MapNode } from "../../map-model";
import { inLanguage, NONE } from "../../core/steps/_shared/fragments";
import { expansionTask, noSummaryYet } from "./steps/fragments";
import { type Note } from "../../repository";
import { canonicalDetail } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import { dedupeImageEmbeds } from "../../core/image-keys";
import type { Suggestion } from "../../ai/types";
import { cleanOutlineSummary } from "./outline-import";
import { TaskOptions, PartialChildBatchError, armDiscard, renderProposalList } from "./modals";
import type VisualAgentMapPlugin from "../../main";

/** What the child suggestions need from the map view. */
export interface ChildSuggestionsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  researchRun(): ResearchRun;
  topicChatWindows(): TopicChatWindows;
  render(): void;
  openChildSuggestions(parent: MapNode, suggestions: Suggestion[]): void;
  anchorContextField(nodeId: string, language: ContentLanguage): { anchorContext?: string };
  whenEditing(action: () => void): void;
  addNode(parent: MapNode, title: string, rebuildDerivedData: boolean, focus: boolean): Promise<void>;
  frameBranch(ids: string[]): void;
  updateHistoryButtons(): void;
}

/** A topic's suggested subtopics: asking for them, the panel that reviews them, and creating the chosen ones. */
export class ChildSuggestions {
  constructor(private readonly host: ChildSuggestionsHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get researchRun(): ResearchRun {
    return this.host.researchRun();
  }
  private get topicChatWindows(): TopicChatWindows {
    return this.host.topicChatWindows();
  }
  private render(): void {
    this.host.render();
  }
  private openChildSuggestions(parent: MapNode, suggestions: Suggestion[]): void {
    this.host.openChildSuggestions(parent, suggestions);
  }
  private anchorContextField(nodeId: string, language: ContentLanguage): { anchorContext?: string } {
    return this.host.anchorContextField(nodeId, language);
  }
  private whenEditing(action: () => void): void {
    this.host.whenEditing(action);
  }
  private addNode(parent: MapNode, title: string, rebuildDerivedData: boolean, focus: boolean): Promise<void> {
    return this.host.addNode(parent, title, rebuildDerivedData, focus);
  }
  private frameBranch(ids: string[]): void {
    this.host.frameBranch(ids);
  }
  private updateHistoryButtons(): void {
    this.host.updateHistoryButtons();
  }
  renderPendingProposals(panel: HTMLElement, node: MapNode, note: Note, close?: () => void, host?: HTMLElement): void {
    const suggestions = this.plugin.topicRuns.pending(node.path);
    if (!suggestions?.length) {
      // Nothing to review (yet, or any more): say so, and offer the step that makes suggestions instead of an empty panel.
      const empty = panel.createDiv("vam-inspector-proposals is-empty");
      empty.createEl("p", { cls: "vam-hint", text: t("ui.expansion_suggestions_none") });
      const actions = (host ?? empty).createDiv("vam-next-actions");
      actions.createEl("button", { text: t("ui.close") }).addEventListener("click", () => close?.());
      const explore = actions.createEl("button", { text: t("ui.ai_explore"), cls: "mod-cta" });
      explore.addEventListener("click", () => {
        close?.();
        this.whenEditing(() => this.topicChatWindows.openTopicChat(node, explore));
      });
      return;
    }
    const section = panel.createDiv("vam-inspector-proposals");
    section.createEl("p", { text: t("ui.select_and_edit_suggestions_subtopics_are_created_only_after") });
    let showCount = (_count: number): void => {};
    // Same list as the explore dialog; suggestions that name this topic as parent are first-level.
    const list = renderProposalList(section, suggestions, count => showCount(count), { rootTitle: note.title });
    const researchLabel = section.createEl("label", { cls: "vam-field vam-next-toggle" });
    const shallow = researchLabel.createEl("input", { type: "checkbox" });
    shallow.checked = this.plugin.settings.autoShortResearch === true;
    researchLabel.createSpan({ text: t("ui.run_shallow_research_on_each_created_subtopic") });
    const actions = (host ?? section).createDiv("vam-next-actions");
    const discard = actions.createEl("button", { text: t("ui.discard_these_suggestions"), cls: "vam-discard" });
    const status = actions.createSpan({
      cls: "vam-next-actions-note vam-next-status",
      attr: { "aria-live": "polite" }
    });
    actions.createEl("button", { text: t("ui.close") }).addEventListener("click", () => close?.());
    const create = actions.createEl("button", { text: t("ui.create_0_subtopics", list.count()), cls: "mod-cta" });
    showCount = count => {
      create.setText(t("ui.create_0_subtopics", count));
      create.disabled = count === 0;
      status.setText("");
    };
    create.addEventListener("click", () => {
      void (async () => {
        if (this.plugin.expansionCoordinator.isRunning(node.path)) {
          status.setText(t("ui.ai_running_ai"));
          return;
        }
        const items = list.selected();
        if (typeof items === "string") {
          status.setText(items);
          return;
        }
        // Disabled before the lock check awaits, so a second click cannot start a second create; a locked topic re-enables it below.
        create.disabled = true;
        // AI lock: a locked topic gets no subtopics. The reason and the next step go in the status line, and the button keeps the focus.
        if (
          this.runAvailability.aiLockReason("addChild", [node.id], await this.runAvailability.freshNotesOf([node.id]))
        ) {
          create.disabled = false;
          create.focus();
          status.setText(t("ui.ai_locked_create_next_step"));
          return;
        }
        status.setText(t("ui.creating_subtopics"));
        try {
          let createdNodes: MapNode[] = [];
          const researchOptions: TaskOptions | undefined = shallow.checked
            ? {
                ...(this.plugin.pendingResearchOptions.get(node.path) ?? {
                  ...this.runAvailability.modeOptions(),
                  referenceGroups: []
                }),
                shallowResearch: true
              }
            : undefined;
          await this.plugin.mutate(async () => {
            const current = this.session.map?.nodes.find(item => item.id === node.id && item.path === node.path);
            if (!current) throw new Error(t("ui.the_topic_changed_select_it_again"));
            if (this.plugin.topicRuns.pending(node.path) !== suggestions)
              throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
            await this.assertSuggestionOrigin(current, suggestions);
            try {
              createdNodes = await this.createChildBatch(current, items, researchOptions);
            } catch (error) {
              if (error instanceof PartialChildBatchError) await this.clearPartialSuggestions(node.path, error);
              throw error;
            }
            this.plugin.topicRuns.dropPending(node.path);
            this.plugin.pendingResearchOptions.delete(node.path);
            await this.plugin.topicRuns.flushPending();
          });
          if (researchOptions && createdNodes.length)
            await this.researchRun.startShallowResearch(node, createdNodes, researchOptions);
          close?.();
          this.render();
        } catch (error) {
          create.disabled = false;
          // Disabling the button dropped the focus; it goes back so Tab keeps its place.
          create.focus();
          status.setText(error instanceof Error ? error.message : String(error));
        }
      })();
    });
    armDiscard(
      discard,
      status,
      () =>
        void (async () => {
          try {
            await this.plugin.mutate(async () => {
              if (this.plugin.topicRuns.pending(node.path) !== suggestions)
                throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
              this.plugin.topicRuns.dropPending(node.path);
              this.plugin.pendingResearchOptions.delete(node.path);
              await this.plugin.topicRuns.flushPending();
            });
            close?.();
            this.render();
          } catch (error) {
            status.setText(error instanceof Error ? error.message : String(error));
          }
        })()
    );
  }
  /** No production caller since the topic chat (expand there goes through `chatExpand`); kept public for the proposal engine's tests and prompt snapshots. */
  async proposeChildren(
    parent: MapNode,
    options?: TaskOptions,
    direction = "",
    found?: (items: Suggestion[], create: (items: Suggestion[]) => Promise<void>) => void,
    failed?: (message: string, retryable?: boolean) => void,
    acceptedCallback?: () => void
  ): Promise<void> {
    if (this.plugin.expansionCoordinator.isRunning(parent.path)) {
      failed?.(t("ui.ai_running_ai"));
      return;
    }
    const previousBatch = this.plugin.expansionBatches.get(parent.path);
    const pending = this.plugin.topicRuns.pending(parent.path);
    const present = (items: Suggestion[]): void => {
      const version = this.plugin.topicRuns.pending(parent.path);
      const names = items.filter(item => !item.parentTitle).map(item => item.title);
      if (new Set(names).size !== names.length) {
        this.plugin.topicRuns.dropPending(parent.path);
        this.plugin.pendingResearchOptions.delete(parent.path);
        const message = t("ui.ai_proposed_duplicate_first_level_names_generate_the_proposa");
        if (failed) failed(message);
        else new Notice(message);
        return;
      }
      if (!found) {
        this.openChildSuggestions(parent, items);
        return;
      }
      found(items, async selected => {
        if (this.plugin.expansionCoordinator.isRunning(parent.path)) throw new Error(t("ui.ai_running_ai"));
        let createdNodes: MapNode[] = [];
        const savedOptions = this.plugin.pendingResearchOptions.get(parent.path);
        const researchOptions = savedOptions
          ? { ...savedOptions, signal: options?.signal, onProgress: options?.onProgress }
          : undefined;
        await this.plugin.mutate(async () => {
          if (!version || this.plugin.topicRuns.pending(parent.path) !== version)
            throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
          await this.assertSuggestionOrigin(parent, version);
          try {
            createdNodes = await this.createChildBatch(
              parent,
              selected,
              researchOptions,
              undefined,
              options?.noteStyle ?? researchOptions?.noteStyle
            );
          } catch (error) {
            if (error instanceof PartialChildBatchError) await this.clearPartialSuggestions(parent.path, error);
            throw error;
          }
          this.plugin.topicRuns.dropPending(parent.path);
          this.plugin.pendingResearchOptions.delete(parent.path);
          await this.plugin.topicRuns.flushPending();
          this.render();
        });
        if (researchOptions?.shallowResearch && createdNodes.length)
          await this.researchRun.startShallowResearch(parent, createdNodes, researchOptions);
      });
    };
    if (pending?.length) {
      if (options) {
        if (options.shallowResearch)
          this.plugin.pendingResearchOptions.set(parent.path, this.runAvailability.researchChoices(options));
        else this.plugin.pendingResearchOptions.delete(parent.path);
      }
      present(pending);
      return;
    }
    if (this.plugin.topicRuns.isBusy(parent.path)) {
      failed?.(t("ui.ai_running_ai"));
      return;
    }
    try {
      await this.plugin.topicRuns.start(parent.path, "proposeChildren", {
        map: this.session.map ?? undefined,
        runOnce: options?.runOnce,
        signal: options?.signal,
        outputLanguage: options?.outputLanguage,
        accepted: acceptedCallback,
        failed,
        notify: message => new Notice(message),
        onStarted: () => {
          this.plugin.quickExpandPending.add(parent.path);
          this.render();
        },
        onReleased: () => {
          if (!this.plugin.expansionCoordinator.isRunning(parent.path))
            this.plugin.quickExpandPending.delete(parent.path);
        },
        buildContext: async (note, language) => {
          const existing =
            this.session.map?.nodes
              .filter(item => item.parentId === parent.id)
              .map(item => {
                const child = this.session.notes.get(item.id);
                return `- ${child?.title || item.path}: ${summaryForPrompt(child?.summary || noSummaryYet(language), language)}`;
              })
              .join("\n") || inLanguage(NONE, language);
          const task = expansionTask(language, existing, direction);
          return withThinkingOrigin(
            {
              title: note.title,
              summary: summaryForPrompt(note.summary, language),
              rules: "",
              detail: note.detail,
              task: [task, options?.requirements].filter(Boolean).join("\n\n"),
              ancestors: await this.cardContext.ancestorContext(parent, language),
              ancestorPath: await this.cardContext.ancestorPathContext(parent),
              ...this.anchorContextField(parent.id, language),
              referenceGroups: options?.referenceGroups,
              outputLanguage: options?.outputLanguage,
              ...(await this.cardContext.proposalTone(note, options)),
              mode: "decompose",
              ...this.cardContext.usageMapField(),
              researchMode: options?.researchMode ?? "research",
              researchDepth: options?.researchDepth ?? "normal",
              visualMode: "off"
            },
            note
          );
        },
        classifyError: error => {
          if (error instanceof PartialChildBatchError) return "partial";
          const currentBatch = this.plugin.expansionBatches.get(parent.path);
          return currentBatch !== previousBatch && currentBatch?.status === "stopped" ? "stopped" : undefined;
        },
        onStored: () => {
          if (options?.shallowResearch)
            this.plugin.pendingResearchOptions.set(parent.path, this.runAvailability.researchChoices(options));
          else this.plugin.pendingResearchOptions?.delete(parent.path);
        },
        offer: items => present(items)
      });
    } finally {
      await this.mapWrite.hydrate();
      this.render();
    }
  }
  async assertSuggestionOrigin(parent: MapNode, suggestions: Suggestion[]): Promise<void> {
    const origin = (await this.plugin.repo.readNote(parent.path, this.session.map ?? undefined)).thinkingOrigin ?? "";
    if (
      suggestions.every(
        item =>
          item.thinkingOriginBaseline === originBaseline(origin) ||
          (item.thinkingOriginBaseline === undefined && !origin)
      )
    )
      return;
    this.plugin.topicRuns.dropPending(parent.path);
    this.plugin.pendingResearchOptions.delete(parent.path);
    await this.plugin.topicRuns.flushPending();
    throw new Error(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
  }
  /** `noteStyle` is the dialog's style choice: it shapes the contributions for this batch only; no child records it (Q18, #44). */
  async createChildBatch(
    parent: MapNode,
    items: Suggestion[],
    researchOptions?: TaskOptions,
    signal?: AbortSignal,
    noteStyle = researchOptions?.noteStyle
  ): Promise<MapNode[]> {
    if (this.plugin.expansionCoordinator.isRunning(parent.path)) throw new Error(t("ui.ai_running_ai"));
    if (!this.session.map?.nodes.some(node => node.id === parent.id && node.path === parent.path))
      throw new Error(t("ui.the_map_or_parent_topic_changed_while_ai_was_running_no_subt"));
    if (!items.length) throw new Error(t("ui.select_at_least_one_subtopic"));
    const rootTitles = new Set(items.filter(item => !item.parentTitle).map(item => item.title));
    if (rootTitles.size !== items.filter(item => !item.parentTitle).length)
      throw new Error(t("ui.first_level_topic_names_must_be_unique"));
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.title)) throw new Error(t("ui.subtopic_names_must_be_unique"));
      if (item.parentTitle && !seen.has(item.parentTitle))
        throw new Error(t("ui.select_the_parent_topic_before_its_child"));
      seen.add(item.title);
    }
    let created = 0;
    // Every history entry the batch pushes (each child, its settings, the final layout) becomes one undo step.
    const historyMark = this.session.history.mark();
    const createdByTitle = new Map<string, MapNode>(),
      newNodes: MapNode[] = [];
    await this.cardContext.noteStyles.refresh();
    const contributionTemplate = (
      await this.cardContext.mapStyle(this.plugin.settings.language, {
        style: noteStyle,
        kind: "topic"
      })
    ).template;
    // AI lock: the parent is read again from disk before each child is added under it.
    const parentLocked = async (): Promise<boolean> =>
      (await this.plugin.repo.readNote(parent.path, this.session.map ?? undefined)).aiLocked === true;
    try {
      for (const item of items) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const owner = item.parentTitle ? createdByTitle.get(item.parentTitle) : parent;
        if (!owner) throw new Error(t("ui.select_the_parent_topic_before_its_child"));
        if (owner === parent && (await parentLocked())) throw new Error(t("ui.ai_locked_notice"));
        await this.addNode(owner, item.title, false, false);
        created++;
        const child = this.session.map.nodes.at(-1)!;
        newNodes.push(child);
        createdByTitle.set(item.title, child);
        await this.mapWrite.noteChange(child, {
          prompt: item.task,
          // A suggestion's contribution is the card's summary (the task when there is none); empty only when both are.
          ...(cleanOutlineSummary(item.contribution) || cleanOutlineSummary(item.task)
            ? { summary: cleanOutlineSummary(item.contribution) || cleanOutlineSummary(item.task) }
            : {}),
          detail: researchOptions
            ? ""
            : item.contribution
              ? dedupeImageEmbeds(
                  canonicalDetail(
                    guardInlineHtmlLinks(item.contribution),
                    noteLanguageOf(this.plugin.settings.language),
                    contributionTemplate
                  )
                )
              : "",
          ...(researchOptions
            ? {
                researchMode: "research" as const,
                visualMode: researchOptions.visualMode
              }
            : {})
        });
      }
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (newNodes.length)
        await this.mapWrite.mapChange(map => {
          this.mapLayout.arrangeBranch(map, parent.id, new Set(newNodes.map(node => node.id)), undefined);
        }, false);
      if (newNodes.length) this.frameBranch([parent.id, ...newNodes.map(node => node.id)]);
      if (created) await this.plugin.rebuildDerivedData();
      this.session.history.collapseSince(historyMark);
      this.updateHistoryButtons();
      return newNodes;
    } catch (error) {
      if (created) {
        this.session.history.collapseSince(historyMark);
        this.updateHistoryButtons();
        await this.plugin.rebuildDerivedData();
        throw new PartialChildBatchError(
          t("ui.some_subtopics_were_created_reopen_this_window_and_check_the") +
            ` ${error instanceof Error ? error.message : String(error)}`
        );
      }
      throw error;
    }
  }
  private async clearPendingSuggestions(path: string): Promise<void> {
    this.plugin.topicRuns.dropPending(path);
    this.plugin.pendingResearchOptions.delete(path);
    try {
      await this.plugin.topicRuns.flushPending();
    } catch (error) {
      throw new Error(this.plugin.recordFailure(t("ui.expansion_suggestions_changed_open_them_again"), error));
    }
  }
  async clearPartialSuggestions(path: string, partial: PartialChildBatchError): Promise<void> {
    try {
      await this.clearPendingSuggestions(path);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new PartialChildBatchError(`${partial.message} ${detail}`);
    }
  }
}
