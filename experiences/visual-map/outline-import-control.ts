import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { type CardTaskContext } from "./card-task-context";
import { applyOutlineSummaries, createOutlineMap } from "./outline-import";
import { OutlineImportModal } from "./outline-import-modal";
import { type OutlineAiDraft } from "./outline-ai-draft";
import { type OutlineImportRun } from "./outline-import-run";
import { type OutlineDraftPrefill, type OutlineImportRequest } from "./outline-import-modal";
import { errorNotice } from "./note-style-picker";
import { type RunAvailability } from "./run-availability";
import { type MapQueue } from "./map-queue";
import { type MapSession } from "./session/map-session";
import { type UiParts } from "./ui-parts";
import type { App } from "obsidian";

/** What importing an outline needs from the map view. */
export interface OutlineImportHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  uiParts(): UiParts;
  mapQueue(): MapQueue;
  outlineImportRun(): OutlineImportRun;
  runAvailability(): RunAvailability;
  outlineAi(): OutlineAiDraft;
  cardContext(): CardTaskContext;
  openMapInMutation(path: string): Promise<void>;
  closed(): boolean;
  fit(): void;
}

/** Adding an outline to the open map, or creating a new map from one (the import window and the AI outline both end here). */
export class OutlineImport {
  constructor(private readonly host: OutlineImportHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get map() {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get app(): App {
    return this.host.app();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get outlineImportRun(): OutlineImportRun {
    return this.host.outlineImportRun();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get outlineAi(): OutlineAiDraft {
    return this.host.outlineAi();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }

  /** Adds an outline to the open map: under the selected topic, else as a new tree. A new map starts from + New mind map. */
  openOutlineImport(prefill?: OutlineDraftPrefill, summaries?: ReadonlyMap<string, string[]>): void {
    const target = prefill
      ? this.outlineImportRun.reopenedImportTarget(prefill.inputs)
      : this.outlineImportRun.outlineImportTarget();
    if (target.map !== "editable") {
      new Notice(t("ui.outline_import_placement_no_map"));
      return;
    }
    const placement = prefill ? prefill.inputs.placement : target.selected ? "under" : "tree";
    const session = this.mapQueue.captureBackgroundSession();
    this.uiParts.openMapModal(
      new OutlineImportModal(
        this.app,
        request => {
          if (!session()) return Promise.reject(new Error(t("ui.outline_import_placement_no_map")));
          return this.importOutline(
            summaries?.size ? { ...request, nodes: applyOutlineSummaries(request.nodes, summaries) } : request
          );
        },
        this.runAvailability.modelChoices(),
        target,
        placement,
        this.outlineAi.outlineGenerator(prefill ? prefill.inputs.topic : target.selected?.title, prefill),
        this.uiParts.fieldLinks(),
        parentId => this.outlineImportRun.outlineModelLabel(parentId),
        this.plugin.settings.autoShortResearch === true
      )
    );
  }
  async importOutline(request: OutlineImportRequest): Promise<void> {
    const placement = request.placement ?? { kind: "new" };
    if (placement.kind !== "new") return this.outlineImportRun.importOutlineIntoMap(request, placement);
    const model = this.plugin.currentModelChoice().model;
    await this.cardContext.noteStyles.refresh();
    const importStyle = this.cardContext.noteStyles.runStyle({
      choice: { style: request.noteStyle },
      kind: "topic",
      outputLanguage: this.plugin.settings.language
    });
    this.cardContext.noticeBlockIssues(importStyle.issues);
    const { template } = importStyle;
    let result: Awaited<ReturnType<typeof createOutlineMap>>;
    try {
      result = await createOutlineMap(this.plugin.repo, model, request.nodes, request.source, undefined, template);
    } catch (error) {
      // Once the map folder exists the import window must close, so a retry cannot create a second map.
      if (!(error as { mapCreated?: unknown } | null)?.mapCreated) throw error;
      errorNotice(error);
      return;
    }
    // From here on the map exists: failures only notify and never reject, so the import window closes.
    try {
      let inNewTab = false as boolean;
      await this.plugin.mutate(async () => {
        // A style chosen for the import shaped the root note only: nothing is written to the map (#44).
        // Notes and Map.md were written directly; derive their Reference Links (map, parent, children) like any map change.
        await this.plugin.rebuildDerivedData();
        if (this.map) {
          inNewTab = true;
          return;
        }
        await this.host.openMapInMutation(result.mapPath);
        if (!this.closed && this.path === result.mapPath) this.host.fit();
      });
      if (inNewTab) {
        const view = await this.plugin.openMapInNewTab(result.mapPath);
        if (view && !view.closed && view.path === result.mapPath) view.mapCamera.fit();
      }
    } catch {
      // mutate() has already shown the Notice.
    }
    if (result.failure) new Notice(t("ui.outline_import_partial", result.created, result.total, result.failure));
  }
}
