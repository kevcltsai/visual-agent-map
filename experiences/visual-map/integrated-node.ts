import { summaryWhoseTagsStay } from "../../core/detail-ai-hash";
import { movedPaths } from "../../core/moved-paths";
import { clearOfTexts } from "../../map-layout-text";
import { noteLanguageOf, outputStructure, t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { documentsSnapshot } from "../../ai/reference-materials";
import { webBasisOf } from "../../core/card-trust";
import { sanitizeModelTitle } from "../../core/title-safety";
import { type MapNode, relationAllowed, setTopicRelations } from "../../map-model";
import { arrangeNewTree, layoutOf } from "../../map-layout";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import { dedupeImageEmbeds } from "../../core/image-keys";
import { dropPlaceholderPictures } from "../../core/placeholder-pictures";
import { type SelectionSynthesisTask } from "./topic-synthesis";
import { formatIssuesPatch } from "./note-write-helpers";
import type { AiResult, TaskContext } from "../../ai/types";
import type VisualAgentMapPlugin from "../../main";
import { type CardTaskContext } from "./card-task-context";
import { type MapLayout } from "./map-layout";
import { type MapWrite } from "./map-write";
import { type NoteWriteRecord } from "./note-write-record";
import { type SelectionSynthesisRun } from "./selection-synthesis";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { notePictures } from "./research-write";

/** What saving a synthesis as a new topic needs from the map view. */
export interface IntegratedNodeHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  selection(): TopicSelection;
  selectionSynthesis(): SelectionSynthesisRun;
  cardContext(): CardTaskContext;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  noteRecord(): NoteWriteRecord;
  /** The view as the key of its own synthesis in the plugin's topic runs. */
  owner(): object;
  closed(): boolean;
  render(): void;
  /** The new card comes into view; a card being read stays open. */
  showMade(target: MapNode): void;
}

/** The write of a synthesis draft: the new topic, its links to the sources and its place on the map. */
export class IntegratedNode {
  constructor(private readonly host: IntegratedNodeHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get map(): MapSession["map"] {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get history(): MapSession["history"] {
    return this.session.history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get selectionSynthesis(): SelectionSynthesisRun {
    return this.host.selectionSynthesis();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  async saveIntegratedNode(
    title: string,
    sources: MapNode[],
    goal: string,
    model: string,
    result: AiResult,
    language: ContentLanguage,
    task: SelectionSynthesisTask,
    context: TaskContext
  ): Promise<void> {
    if (
      !this.map ||
      this.plugin.topicRuns.synthesis.syntheses(this.host.owner()).selection !== task ||
      this.closed ||
      task.controller.signal.aborted ||
      !movedPaths.same(this.path, task.mapPath) ||
      this.map.id !== task.mapId ||
      task.state !== "applying"
    )
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    // The references are taken again: one added or removed since the run started changes the sources, so nothing is saved.
    const latest = await this.selectionSynthesis.recombinationGroup(
      sources,
      this.selectionSynthesis.recombinedRefs(sources),
      task.options.synthesisContent === "summary" ? "summary" : "strong",
      task.options.outputLanguage
    );
    if (
      documentsSnapshot(latest.documents) !== task.sourceContent ||
      sources.some(
        source => !this.map?.nodes.some(node => node.id === source.id && movedPaths.same(node.path, source.path))
      )
    )
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    const concluded = this.host.cardContext().relationsEnabled();
    const detailTemplate = (
      await this.host.cardContext().mapStyle(language, { style: task.options.noteStyle, kind: "topic" })
    ).template;
    const read = new Set(latest.documents.map(document => document.path));
    // The cards and the cards they refer to: both went in.
    const wentIn = await Promise.all(
      this.map.nodes
        .filter(node => sources.some(source => source.id === node.id) || read.has(node.path))
        .map(node => this.plugin.repo.readNote(node.path, this.map ?? undefined))
    );
    const webBasis = webBasisOf(wentIn);
    // One write with the finished content: a crash can never leave an empty shell for startup adoption to list (F06-z).
    const integrated = await this.plugin.repo.createNote(
      sanitizeModelTitle(title),
      model,
      this.map,
      this.path,
      "workspace",
      {
        // A synthesis is a conclusion drawn from its sources (ordinary maps only; AIM has its own kinds).
        ...(concluded ? { topicKind: "conclusion" as const } : {}),
        complete: {
          patch: {
            summary: result.summary,
            ...(result.cardPoints ? { pointsRead: true as const } : {}),
            ...(result.preview ? { autoPreview: dropPlaceholderPictures(result.preview) } : {}),
            detail: dedupeImageEmbeds(
              canonicalDetail(
                dropPlaceholderPictures(
                  guardInlineHtmlLinks(result.detail),
                  notePictures(
                    this.plugin.repo,
                    sources[0].path,
                    latest.documents.map(document => document.content).join("\n\n")
                  )
                ),
                noteLanguageOf(language),
                detailTemplate
              )
            ),
            aiDetail: "result",
            visualReferences: visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language)),
            prompt: goal,
            // Every note it was read from, the references' originals included.
            sourcePaths: latest.documents.map(document => document.path),
            status: "completed",
            webBasis,
            ...formatIssuesPatch(result.formatIssues, this.plugin.settings.language)
          },
          options: {
            detailTemplate,
            newVisualReferences: true,
            structure: outputStructure(language),
            stood: wentIn.map(note => `${summaryWhoseTagsStay(note) ?? ""}\n\n${note.detail}`).join("\n\n")
          }
        }
      }
    );
    try {
      integrated.parentId = null;
      const previousEntry = this.history.undoEntry;
      try {
        await this.mapWrite.mapChangeSnapshots(
          map => {
            map.nodes.push(integrated);
            // The new conclusion links back to every source it was drawn from ("derived from").
            if (concluded)
              for (const source of sources) {
                const link = { kind: "derives_from" as const, from: integrated.id, to: source.id };
                if (relationAllowed(map.topicRelations ?? [], link))
                  setTopicRelations(map, [...(map.topicRelations ?? []), link]);
              }
            // Placed like any new top-level card (P1.4): clear of every card and text block, and no existing card moves.
            const mine = new Set([integrated.id]),
              { cardHeightOf, textWidthOf } = this.mapLayout;
            const nodes = arrangeNewTree(map.nodes, integrated.id, mine, cardHeightOf, layoutOf(map));
            map.nodes = clearOfTexts({ nodes, items: map.canvasItems ?? [] }, mine, cardHeightOf, textWidthOf).nodes;
          },
          true,
          [integrated.path]
        );
      } finally {
        // Also when the rebuild failed after the entry was pushed: the entry keeps its label.
        const pushed = this.history.undoEntry;
        if (pushed && pushed !== previousEntry) pushed.label = t("ui.confirm_new_synthesis_topic");
      }
      this.plugin.topicRuns.synthesis.clearSelection(this.host.owner());
      this.selection.afterSynthesis(integrated.id);
      // The layout replaced the card object, so the camera is aimed at the placed one.
      Object.assign(
        integrated,
        this.map.nodes.find(node => node.id === integrated.id)
      );
      await this.mapWrite.hydrate();
      this.host.render();
      this.host.showMade(integrated);
      this.noteRecord.markMade(integrated.id, previousEntry);
      try {
        // Best effort: a note that was written is never put at risk by the diagram step.
        const savedNote = await this.plugin.repo.readNote(integrated.path, this.map ?? undefined);
        this.plugin.topicRuns.charts.queue(
          {
            path: integrated.path,
            saved: savedNote,
            context,
            detail: savedNote.detail,
            formatIssues: result.formatIssues,
            model,
            reasoning: task.reasoning,
            language,
            template: detailTemplate
          },
          this.noteRecord.charts()
        );
      } catch (error) {
        console.warn("Visual Agent Map chart step", error);
      }
    } catch (error) {
      const disk = await this.plugin.repo.readMap(this.path).catch(() => {
        throw error; // The map cannot say whether the card is on it, so the note stays; what failed first is what is told.
      });
      if (!disk.nodes.some(node => node.id === integrated.id)) {
        const parked = await this.plugin.repo.moveUnique(
          integrated.path,
          this.plugin.repo.topicFolder(this.path, "Unassigned")
        );
        await this.plugin.repo.setLifecycle(parked, disk.id, "", "unassigned");
        await this.plugin.rebuildDerivedData([parked]);
      } else {
        this.plugin.topicRuns.synthesis.clearSelection(this.host.owner());
        this.session.adopt(disk);
        Object.assign(
          integrated,
          disk.nodes.find(node => node.id === integrated.id)
        );
        this.selection.afterSynthesis(integrated.id);
        try {
          await this.plugin.rebuildDerivedData({ roots: [], mapIds: [disk.id] });
          await this.mapWrite.hydrate();
          this.host.render();
          this.host.showMade(integrated);
        } catch {
          this.host.render();
          new Notice(t("ui.synthesis_saved_refresh_failed"));
        }
        return;
      }
      throw error;
    }
  }
}
