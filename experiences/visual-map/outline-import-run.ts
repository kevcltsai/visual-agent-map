import { errorMessage } from "../../core/error-message";
import {
  referenceOutline,
  referenceTitle,
  resolveKnowledgeRefs,
  visibleKnowledgeRefs,
  type ReferenceOutline
} from "./knowledge-refs";
import type { ResearchRun } from "./research-run";
import type { CardTaskContext } from "./card-task-context";
import type { MapLayout } from "./map-layout";
import type { MapWrite } from "./map-write";
import type { RunAvailability } from "./run-availability";
import type { TopicSelection } from "./topic-selection";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { Notice, TFile } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { outlineSourceMaterial } from "../../core/outline-sources";
import type { OutlineGenerateRequest } from "../../core/outline-generation-service";
import type { Action, MapSession } from "./session/map-session";
import { clone, History, inheritModel, type MapDocument, type MapNode } from "../../map-model";
import { arrangeNewTree, layoutOf } from "../../map-layout";
import { isManagedMapPath, type Note } from "../../repository";
import { errorNotice } from "./note-style-picker";
import { addOutlineToMap } from "./outline-import";
import {
  type OutlineDraftInputs,
  type OutlineImportRequest,
  type OutlineImportTarget,
  type OutlinePlacement
} from "./outline-import-modal";

/** What adding an outline to the open map needs from the map view. */
export interface OutlineImportRunHost {
  session(): MapSession;
  plugin: VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  selection(): TopicSelection;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  researchRun(): ResearchRun;
  captureSession(): () => boolean;
  render(): void;
  focusNode(node: MapNode, center?: boolean): void;
  imagePurposeAbove(node: MapNode): Note | undefined;
}

/** An outline and the open map: where it may go, what goes with the request, and the write itself as one undo step. */
export class OutlineImportRun {
  constructor(private readonly host: OutlineImportRunHost) {}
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
    return this.host.plugin;
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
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
  private get noteStyles(): CardTaskContext["noteStyles"] {
    return this.cardContext.noteStyles;
  }
  /** The reference lines an outline export adds, titles read now; nothing is written back to the map. */
  async referenceOutlineOf(map: MapDocument): Promise<ReferenceOutline> {
    const refs = visibleKnowledgeRefs(map);
    const titles = new Map<string, string | null>();
    if (refs.length) {
      try {
        const found = await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO());
        for (const ref of refs) titles.set(ref.id, referenceTitle(found.get(ref.id)));
      } catch {
        // Unreadable: every reference is written as unavailable.
      }
    }
    return referenceOutline(map, titles, {
      prefix: t("ui.knowledge_ref_export_prefix"),
      unavailable: t("ui.knowledge_ref_export_unavailable")
    });
  }
  /** Whether the open map can take an imported outline, and the selected topic for "under the selected topic". */
  outlineImportTarget(): OutlineImportTarget {
    if (!this.map || !isManagedMapPath(this.plugin.settings, this.path)) return { map: "none" };
    const node = this.map.nodes.find(item => item.id === this.selection.state.selected);
    if (!node) return { map: "editable" };
    return { map: "editable", selected: { id: node.id, title: this.notes.get(node.id)?.title ?? node.path } };
  }
  /** Adds the outline to the open map, as a new top-level tree or under the selected topic; existing nodes stay put. */
  async importOutlineIntoMap(
    request: OutlineImportRequest,
    placement: Exclude<OutlinePlacement, { kind: "new" }>
  ): Promise<void> {
    const settings = this.plugin.settings;
    const repo = this.plugin.repo;
    // One operation, one Notice: the shallow research that follows shares this gate.
    const noticeGate = { shown: false };
    const session = this.host.captureSession();
    // Checked against the map as it is when the work runs; a rejection keeps the import window open.
    const target = (): { map: MapDocument; path: string; parent: MapNode | null } => {
      const where = this.outlineImportTarget();
      if (!session() || !this.map || where.map !== "editable") throw new Error(t("ui.outline_import_placement_no_map"));
      if (placement.kind === "tree") return { map: this.map, path: this.path, parent: null };
      const parent = this.map.nodes.find(node => node.id === placement.parentId);
      if (!parent) throw new Error(t("ui.outline_import_selected_missing"));
      return { map: this.map, path: this.path, parent };
    };
    target();
    // Filled inside the queued work (an object, so the compiler does not narrow it away).
    const state: {
      rejection?: Error;
      result?: Awaited<ReturnType<typeof addOutlineToMap>>;
      saveFailed?: boolean;
    } = {};
    const currentModel = this.plugin.currentModelChoice().model;
    let model = currentModel;
    let written = true;
    try {
      await this.plugin.mutate(async () => {
        let current;
        try {
          current = target();
          request.guard?.();
        } catch (error) {
          state.rejection = error instanceof Error ? error : new Error(String(error));
          return;
        }
        const { map, path, parent } = current;
        // AI lock: an outline from the AI may not add children under a locked topic; a user outline is the user's edit.
        if (
          request.aiGenerated &&
          parent &&
          this.runAvailability.aiLockReason(
            "addChild",
            [parent.id],
            new Map([[parent.id, await repo.readNote(parent.path, map)]])
          )
        ) {
          const skippedCount = request.nodes.length;
          new Notice(t("ui.ai_locked_outline_skipped_0", skippedCount));
          state.rejection = new Error(t("ui.ai_locked_outline_skipped_0", skippedCount));
          return;
        }
        // A model chosen for the shallow research becomes the new topics' model; otherwise they inherit like new children.
        const baseModel = parent
          ? inheritModel((await repo.readNote(parent.path, map)).model, currentModel)
          : currentModel;
        model = (request.shallowResearch && request.model) || baseModel;
        // A style chosen here shapes the root note's sections and the research for this import only: it is not recorded on
        // a new topic and an import never changes this map's default (#44).
        await this.noteStyles.refresh();
        const template = (
          await this.cardContext.mapStyle(settings.language, {
            style: request.noteStyle,
            notify: true,
            gate: noticeGate
          })
        ).template;
        if (!session()) {
          state.rejection = new Error(t("ui.outline_import_placement_no_map"));
          return;
        }
        const result = await addOutlineToMap(
          repo,
          map,
          path,
          model,
          request.nodes,
          request.source,
          parent?.id ?? null,
          template,
          undefined,
          Boolean(request.shallowResearch && request.model && request.model !== baseModel)
        );
        state.result = result;
        const created = result.created;
        if (!created.length && !result.failure) return;
        for (const node of created) {
          try {
            this.notes.set(node.id, await repo.readNote(node.path, { ...map, nodes: [...map.nodes, ...created] }));
          } catch {
            // The note exists; the view reloads it on the next hydrate.
          }
        }
        // The notes were made outside the transaction (D-2026-10-319, D-2026-10-320): any failure puts the vault back as it was.
        // A note the saved Map.md still holds is kept (the map must not point at a missing file); the rest go to the trash.
        const rollBack = async (error: unknown): Promise<void> => {
          const cause = error instanceof Error ? error : new Error(String(error));
          let referenced: Set<string> | null = null;
          if (created.length) {
            try {
              referenced = new Set((await repo.readMap(path)).nodes.map(node => node.id));
            } catch {
              // Map.md cannot be read: nothing is trashed.
            }
          }
          const kept: string[] = [];
          for (const node of [...created].reverse()) {
            const file = repo.app.vault.getAbstractFileByPath(node.path);
            if (!referenced || referenced.has(node.id)) {
              kept.unshift(node.path);
              continue;
            }
            if (!(file instanceof TFile)) {
              this.notes.delete(node.id);
              continue;
            }
            try {
              await repo.app.fileManager.trashFile(file);
              this.notes.delete(node.id);
            } catch {
              kept.unshift(node.path);
            }
          }
          this.host.render();
          if (!kept.length) {
            state.rejection = cause;
            return;
          }
          // Notes remain: the window closes so a retry cannot create a second set.
          state.saveFailed = true;
          new Notice(t("ui.outline_import_map_save_failed", `${errorMessage(cause)} (${kept.join(", ")})`));
        };
        if (result.failure) return rollBack(new Error(result.failure));
        const top = created[0];
        const ids = new Set(created.map(node => node.id));
        // Created notes, the Map.md edit and the derived data are one transaction; undo parks the notes in Unassigned.
        const tx = this.mapWrite.beginMapTransaction();
        for (const node of created) tx.create(node.path, repo.topicFolder(path, "Unassigned"), map.id);
        const viewport = clone(map.viewport);
        const opened = this.map;
        let after!: MapDocument;
        try {
          const entry = await tx
            .editMap(path, next => {
              // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
              next.viewport = clone(viewport);
              next.nodes.push(...created);
              // The map may have been swapped for the file version by the conflict window: without the parent there,
              // the outline becomes a new tree rather than a node pointing at a missing parent.
              const owner = parent ? next.nodes.find(node => node.id === parent.id && !ids.has(node.id)) : undefined;
              const outlineTop = next.nodes.find(node => node.id === top.id)!;
              if (owner) {
                owner.collapsed = false;
                this.mapLayout.arrangeBranch(next, owner.id, ids, undefined);
              } else {
                outlineTop.parentId = null;
                next.nodes = arrangeNewTree(next.nodes, top.id, ids, this.mapLayout.cardHeightOf, layoutOf(next));
              }
              after = clone(next);
            })
            .commit();
          this.history.push(entry);
          // A conflict window replaces this.map: the viewport on screen wins over the one in the file version.
          if (this.map && (this.map !== opened || JSON.stringify(after.viewport) !== JSON.stringify(viewport)))
            this.map.viewport = clone(after.viewport);
        } catch (error) {
          await rollBack(error);
          return;
        }
        const placed = this.map?.nodes.find(node => node.id === top.id);
        if (placed) {
          this.selection.setSelected(placed.id);
          this.host.render();
          this.host.focusNode(placed, false);
        }
      });
    } catch {
      written = false; // mutate() has already shown the Notice.
    }
    if (state.rejection) throw state.rejection;
    const outcome = state.result;
    if (!outcome) return;
    // The result notice says where the topics went and how many there are.
    if (!state.saveFailed && written && outcome.created.length) {
      const where =
        placement.kind === "tree"
          ? t("ui.outline_import_placement_tree")
          : this.notes.get(placement.parentId)?.title
            ? t("ui.outline_import_placement_under_named", this.notes.get(placement.parentId)?.title ?? "")
            : t("ui.outline_import_placement_under");
      new Notice(t("ui.outline_import_done_0_1", outcome.created.length, where));
    }
    if (state.saveFailed || !written || !request.shallowResearch || !outcome.created.length) return;
    // An outline with several top headings, or one without a root of its own (quick explore drops the topic's root),
    // is researched under the parent.
    const owner = placement.kind === "under" ? placement.parentId : null;
    const several =
      owner !== null && (!!request.researchEveryTopic || request.nodes.filter(node => node.parent === null).length > 1);
    const top = this.map?.nodes.find(node => node.id === (several ? owner : outcome.created[0].id));
    if (!top) return;
    // Every other created topic descends from the outline's top topic; the top topic and an "under" parent are not researched.
    const ids = new Set((several ? outcome.created : outcome.created.slice(1)).map(node => node.id));
    const children = (this.map?.nodes ?? []).filter(node => ids.has(node.id));
    if (!children.length) return;
    // The import window closes once the topics exist; the research runs in the background (Stop is on the batch badge).
    void this.plugin
      .confirmAiUsage(model, () =>
        this.researchRun.startShallowResearch(
          top,
          children,
          {
            ...this.runAvailability.modeOptions(),
            referenceGroups: [],
            ...request.researchOptions,
            ...(request.noteStyle ? { noteStyle: request.noteStyle } : {})
          },
          noticeGate
        )
      )
      .catch(error => errorNotice(error));
  }
  /**
   * What the outline window's default model entry means at a position: new topics under a topic with a manual upper
   * topic follow that model, everything else follows the current model.
   */
  async outlineModelLabel(parentId: string | null): Promise<string> {
    const parent = parentId ? this.map?.nodes.find(node => node.id === parentId) : undefined;
    const tree = this.plugin.treeModelChoice();
    const resolved = parent
      ? await this.plugin.repo.resolveTopicModel(parent.path, this.map ?? undefined, undefined, tree)
      : { ...tree, origin: "current" as const };
    return t(
      resolved.origin === "override" ? "ui.follow_parent_topic_0" : "ui.follow_current_model_0",
      this.plugin.modelLabel(resolved.model)
    );
  }
  /** The import target a reopened window keeps: its selected topic while that topic is still on the map. */
  reopenedImportTarget(inputs: OutlineDraftInputs): OutlineImportTarget {
    const current = this.outlineImportTarget();
    const selected = inputs.target.selected;
    if (current.map !== "editable" || !selected) return current;
    const node = this.map?.nodes.find(item => item.id === selected.id);
    return node
      ? { map: "editable", selected: { id: node.id, title: this.notes.get(node.id)?.title ?? node.path } }
      : { map: "editable" };
  }
  /** Where the card sits, for an expansion: the titles above it, the titles beside it and the map's final question (none of them when empty). */
  outlinePlace(node: MapNode): { path?: string[]; siblings?: string[]; finalQuestion?: string } {
    const nodes = this.map?.nodes ?? [];
    const titleOf = (item: MapNode): string => this.notes.get(item.id)?.title ?? "";
    const path = this.cardContext.ancestorChain(node).map(titleOf).filter(Boolean);
    const siblings = nodes
      .filter(item => item.parentId === node.parentId && item.id !== node.id)
      .map(titleOf)
      .filter(Boolean);
    const asked =
      this.map?.bookPipeline === undefined
        ? nodes.find(
            item => item.parentId === null && item.id !== node.id && this.cardContext.isFinalQuestionId(item.id)
          )
        : undefined;
    const note = asked
      ? this.notes.get(asked.id)
      : this.map?.bookPipeline === undefined
        ? this.host.imagePurposeAbove(node)
        : undefined;
    return {
      ...(path.length ? { path } : {}),
      ...(siblings.length ? { siblings } : {}),
      ...(note ? { finalQuestion: `${note.title}: ${note.prompt}` } : {})
    };
  }
  /**
   * The outline request with the map's data sources in its own untrusted block. The sources go in as they are when the whole
   * request fits the outline budget, else condensed once; still too big refuses before any request. A stop is rethrown; a
   * failed read gives no sources and the request continues as it was.
   */
  async withOutlineSources(
    request: OutlineGenerateRequest,
    signal: AbortSignal,
    /** Sent beside the map's sources (a chat turn's attachments), in the same untrusted block. */
    extraGroups: ReferenceGroup[] = []
  ): Promise<OutlineGenerateRequest> {
    const session = this.host.captureSession();
    const check = (): void => {
      if (!session() || signal.aborted) throw new DOMException("Aborted", "AbortError");
    };
    const groups = [...(await this.cardContext.readMapSourceGroups(signal)), ...extraGroups];
    check();
    const sourceMaterial = await outlineSourceMaterial(request, groups, () => {
      check();
      return this.plugin.aiTasks.condenseReferences(
        {
          title: this.map?.title ?? "",
          summary: "",
          rules: "",
          detail: "",
          task: "",
          ancestors: "",
          referenceGroups: groups,
          mode: "task",
          researchMode: "local",
          researchDepth: "fast",
          visualMode: "off",
          ...this.cardContext.usageMapField()
        },
        request.model,
        request.reasoning,
        signal
      );
    });
    check();
    return sourceMaterial ? { ...request, sourceMaterial } : request;
  }
}
