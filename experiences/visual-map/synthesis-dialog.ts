import { type MapSession, type Action } from "./session/map-session";
import { type TopicIntegration } from "./topic-integration";
import { type NoteWriteRecord } from "./note-write-record";
import { type NoteLoading } from "./note-loading";
import { type TopicSelection } from "./topic-selection";
import { type MapQueue } from "./map-queue";
import { type CardTaskContext } from "./card-task-context";
import { type SelectionSynthesisRun } from "./selection-synthesis";
import { type UiParts } from "./ui-parts";
import { type BackgroundHooks, type TaskOptions, type SynthesisObserver, NextStepModal } from "./modals";
import { type MapDocument, type MapNode } from "../../map-model";
import { type History } from "../../map-history";
import { type Note } from "../../repository";
import { t } from "../../i18n";
import { defaultOutputLanguage } from "../../core/content-language";
import { titleProblemText } from "../../ui/modals/title-check";
import { errorNotice } from "./note-style-picker";
import { Notice } from "obsidian";
import { type SelectionSynthesisTask } from "./topic-synthesis";
import { resolveKnowledgeRefs, type RefResolution, referenceTitle } from "./knowledge-refs";
import { synthesisDefaultName, resolveMapTextLanguage } from "./map-text-language";
import type VisualAgentMapPlugin from "../../main";

export interface SynthesisDialogHost {
  session(): MapSession;
  /** The view, as the key the plugin's topic runs know this tab by. */
  owner(): object;
  plugin(): VisualAgentMapPlugin;
  topicIntegration(): TopicIntegration;
  noteRecord(): NoteWriteRecord;
  noteLoading(): NoteLoading;
  selection(): TopicSelection;
  mapQueue(): MapQueue;
  cardContext(): CardTaskContext;
  selectionSynthesis(): SelectionSynthesisRun;
  uiParts(): UiParts;
  /** `step`: for a step of a run, which a map that is slow to draw paces. */
  render(step?: boolean): void;
  backgroundHooks(key: string): BackgroundHooks;
}

/** The synthesis of a topic's subtopics or of the selected topics: the dialog, the run, its retry and its discard. */
export class SynthesisDialog {
  constructor(private readonly host: SynthesisDialogHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get topicIntegration(): TopicIntegration {
    return this.host.topicIntegration();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get selectionSynthesis(): SelectionSynthesisRun {
    return this.host.selectionSynthesis();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private render(): void {
    this.host.render();
  }
  private backgroundHooks(key: string): BackgroundHooks {
    return this.host.backgroundHooks(key);
  }
  private mapStyle(...args: Parameters<CardTaskContext["mapStyle"]>) {
    return this.cardContext.mapStyle(...args);
  }
  private outputLanguageMemory(...args: Parameters<CardTaskContext["outputLanguageMemory"]>) {
    return this.cardContext.outputLanguageMemory(...args);
  }
  private taskSourceSettings(...args: Parameters<CardTaskContext["taskSourceSettings"]>) {
    return this.cardContext.taskSourceSettings(...args);
  }
  selectionTaskKey(): string {
    return `selection:${this.path}`;
  }
  async startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string, stopped?: boolean) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void> {
    if (!this.map) {
      failed(t("ui.no_mind_map_is_available"));
      return;
    }
    await this.plugin.topicRuns.startTopicSynthesis(this.host.owner(), node.path, {
      mapPath: this.path,
      mapId: this.map.id,
      options,
      direction,
      failed,
      accepted,
      observer,
      changed: () => this.host.render(options.batched),
      draft: (runOptions, chosen, drafted, fail, markAccepted) =>
        this.topicIntegration.integrateChildren(node, runOptions, chosen, drafted, fail, markAccepted),
      undoMark: () => this.history.undoEntry,
      // One of several cards of a run: the cards themselves show it.
      written: previous => {
        if (options.batched) return;
        this.noteRecord.markMade(node.id, previous as Action | undefined);
      }
    });
  }
  discardSynthesis(node: MapNode): void {
    if (this.noteLoading.notesLoading()) return;
    if (!this.plugin.topicRuns.synthesis.discardSynthesis(this.host.owner(), node.path)) return;
    this.render();
  }
  retrySynthesis(node: MapNode): void {
    if (this.noteLoading.notesLoading()) return;
    const task = this.plugin.topicRuns.synthesis.syntheses(this.host.owner()).topics.get(node.path);
    if (!task || (task.state !== "failed" && task.state !== "cancelled")) return;
    // Trying again is a new request: it takes the model and level chosen now, unless the failed run's model was picked by hand.
    const picked = task.options.runOnce?.followsCurrent ? undefined : task.options.runOnce;
    void this.plugin.repo.readNote(node.path, this.map ?? undefined).then(note =>
      this.plugin.confirmAiUsage(picked?.model || note.model, async () => {
        await this.startSynthesis(
          node,
          { ...task.options, runOnce: picked },
          task.direction,
          message => new Notice(message),
          () => {}
        );
      })
    );
  }
  /**
   * Integrates the selected topics at once, as the dialog's "skip the suggestions" does with nothing changed in it: their full
   * notes, the map's sources, language and style, under the default name. Its write is marked on the map with its Undo.
   */
  integrateNow(): void {
    if (this.noteLoading.notesLoading() || !this.map) return;
    const { map } = this;
    const nodes = map.nodes.filter(node => this.selection.state.multiSelected.has(node.id));
    const names = nodes.map(node => this.notes.get(node.id)?.title ?? node.path);
    const synthesisTitle = synthesisDefaultName(resolveMapTextLanguage(map, this.plugin.settings.language), names);
    // A name the program cannot use as it is: the dialog asks for one.
    if (titleProblemText(synthesisTitle)) return this.openSelectionSynthesis(null);
    const { mapSources } = this.taskSourceSettings({ cards: nodes.map(node => node.id) });
    const { outputLanguage, mapTitle } = this.outputLanguageMemory();
    const background = this.backgroundHooks(this.selectionTaskKey());
    const controller = new AbortController();
    void this.plugin
      .confirmAiUsage(this.plugin.currentModelChoice().model, async () => {
        background.begin(controller);
        try {
          const referenceGroups = (await mapSources?.(controller.signal)) ?? [];
          if (controller.signal.aborted) return;
          await this.selectionSynthesis.startSelectionSynthesis(
            nodes,
            {
              synthesisContent: "full",
              referenceGroups,
              outputLanguage:
                outputLanguage ??
                defaultOutputLanguage(this.plugin.settings.language, "", undefined, undefined, mapTitle),
              // A synthesis arranges what the topics already hold: Quick policy text, no web (D-2026-10-229).
              researchMode: "local",
              researchDepth: "normal",
              visualMode: "off",
              synthesisTitle,
              signal: controller.signal
            },
            t("ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne"),
            message => new Notice(message),
            () => background.end()
          );
        } finally {
          background.end();
        }
      })
      .catch((error: unknown) => errorNotice(error));
  }
  /** Opens the synthesis dialog for the selected topics, or for the waiting task's topics with its directions. */
  openSelectionSynthesis(pending: SelectionSynthesisTask | null): void {
    if (this.noteLoading.notesLoading()) return;
    if (!this.map) return;
    const nodes =
      pending?.sources ??
      [...this.selection.state.multiSelected]
        .map(id => this.map!.nodes.find(node => node.id === id))
        .filter((node): node is MapNode => !!node);
    const cardNames = nodes.map(node => this.notes.get(node.id)?.title ?? node.path);
    const sources = this.taskSourceSettings({ cards: nodes.map(node => node.id) });
    const settings = this.plugin.settings;
    // The styles are read again first (#38), so the line shows a style file made since the last run.
    this.mapQueue.enqueue(async () => {
      const current = await this.mapStyle(settings.language, { kind: "topic" });
      // The read-only references hanging on the selected cards are synthesized too (P4.6). They are read once here: the
      // dialog names exactly the ones the run sends (an unnamed one is not sent). An original with an empty title is still
      // listed, by its note name, so the set sent matches what the save check reads again.
      const refs = this.selectionSynthesis.recombinedRefs(nodes);
      const found = refs.length
        ? await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO()).catch(
            () => new Map<string, RefResolution>()
          )
        : new Map<string, RefResolution>();
      const listed = new Map<string, RefResolution>();
      const refNames = refs.flatMap(ref => {
        const resolution = found.get(ref.id);
        if (!resolution?.ok) return [];
        const title = referenceTitle(resolution) ?? resolution.notePath.split("/").at(-1)?.replace(/\.md$/, "");
        listed.set(ref.id, resolution);
        return [`${t("ui.knowledge_ref_export_prefix")} ${title}`];
      });
      const names = [...cardNames, ...refNames];
      const dialog = new NextStepModal(
        this.plugin.app,
        this.plugin,
        (options, direction, failed, accepted, observer) =>
          this.selectionSynthesis.startSelectionSynthesis(
            nodes,
            options,
            direction,
            failed,
            accepted,
            observer,
            undefined,
            listed
          ),
        {
          names,
          initialTitle:
            pending?.title ??
            synthesisDefaultName(resolveMapTextLanguage(this.map, this.plugin.settings.language), cardNames),
          defaultDirection: t("ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne"),
          background: this.backgroundHooks(this.selectionTaskKey()),
          fields: {
            sources,
            currentStyle: current.recipe.name,
            ...this.outputLanguageMemory()
          },
          ...(pending
            ? {
                pending: {
                  directions: pending.directions,
                  discard: () => this.selectionSynthesis.discardSelectionSynthesis()
                }
              }
            : {})
        }
      );
      this.uiParts.openMapModal(dialog);
    });
  }
}
