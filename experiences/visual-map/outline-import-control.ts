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
import { type ResearchRun } from "./research-run";
import { type RunAvailability } from "./run-availability";
import { type MapQueue } from "./map-queue";
import { type MapSession } from "./session/map-session";
import { type UiParts } from "./ui-parts";
import type { App } from "obsidian";

/** A view that shows an imported map: this one, or the tab the import opened. */
interface ImportTarget {
  closed: boolean;
  path: string;
  mapCamera: { fit(): void };
  researchRun: ResearchRun;
}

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
  researchRun(): ResearchRun;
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
    // A model chosen for the shallow research becomes the new topics' model, so later work on them uses it too.
    const currentModel = this.plugin.currentModelChoice().model;
    const model = (request.shallowResearch && request.model) || currentModel;
    await this.cardContext.noteStyles.refresh();
    const importStyle = this.cardContext.noteStyles.runStyle({
      choice: { style: request.noteStyle },
      kind: "topic",
      outputLanguage: this.plugin.settings.language
    });
    // One operation, one Notice: the shallow research that follows shares this gate.
    const noticeGate = { shown: false };
    this.cardContext.noticeBlockIssues(importStyle.issues, noticeGate);
    const { template } = importStyle;
    let result: Awaited<ReturnType<typeof createOutlineMap>>;
    try {
      result = await createOutlineMap(
        this.plugin.repo,
        model,
        request.nodes,
        request.source,
        undefined,
        template,
        Boolean(request.shallowResearch && request.model && request.model !== currentModel)
      );
    } catch (error) {
      // Once the map folder exists the import window must close, so a retry cannot create a second map.
      if (!(error as { mapCreated?: unknown } | null)?.mapCreated) throw error;
      errorNotice(error);
      return;
    }
    // From here on the map exists: failures only notify and never reject, so the import window closes.
    let opened = true;
    // The view that shows the new map: this one when it had no map, else a new tab (the shallow research below runs there).
    let newTabView: ImportTarget | null = null;
    try {
      let inNewTab = false as boolean;
      await this.plugin.mutate(async () => {
        // A style chosen in the window shaped the root note and the research only: nothing is written to the map (#44).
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
        if (!view || view.path !== result.mapPath) opened = false;
        else {
          newTabView = view;
          if (!view.closed && view.path === result.mapPath) view.mapCamera.fit();
        }
      }
    } catch {
      opened = false; // mutate() has already shown the Notice.
    }
    if (result.failure) new Notice(t("ui.outline_import_partial", result.created, result.total, result.failure));
    if (result.failure || !opened || !request.shallowResearch || result.nodes.length < 2) return;
    const root = result.nodes.find(node => node.parentId === null);
    if (!root) return;
    const children = result.nodes.filter(node => node.parentId !== null);
    // The import window closes once the topics exist: the research runs in the background (Stop is on the batch badge)
    // and an error becomes a Notice instead of keeping the window waiting.
    void this.plugin
      .confirmAiUsage(model, () =>
        (newTabView ?? { researchRun: this.host.researchRun() }).researchRun.startShallowResearch(
          root,
          children,
          {
            ...this.runAvailability.modeOptions(),
            referenceGroups: [],
            // The style no longer becomes the new map's default (#44), so the research carries it.
            ...(request.noteStyle ? { noteStyle: request.noteStyle } : {})
          },
          noticeGate
        )
      )
      .catch(error => errorNotice(error));
  }
}
