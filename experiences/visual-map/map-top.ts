import { movedPaths } from "../../core/moved-paths";
import { setIcon } from "obsidian";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { t } from "../../i18n";
import { runBox, runToggle } from "./run-box";
import type VisualAgentMapPlugin from "../../main";
import { type MapDocument } from "../../map-model";
import { type CardRuns } from "./card-runs";
import { type CardTextEdit } from "./card-text-edit";
import { type MapFile } from "./session/map-file";
import { type MapQueue } from "./map-queue";
import { errorNotice } from "./note-style-picker";
import { type MapFiles } from "./map-files";
import { type NoteWriteRecord } from "./note-write-record";
import { type ResearchStageClock } from "./research-stage-clock";
import { type SelectionSynthesisRun } from "./selection-synthesis";
import { type SynthesisDialog } from "./synthesis-dialog";
import { type UiParts } from "./ui-parts";

export interface MapSwitcherParts {
  map: MapDocument | null;
  edit: CardTextEdit;
  queue: MapQueue;
  file: MapFile;
  render: () => void;
  files: MapFiles;
}
/** The title ▾ opens the map menu (switch, rename, duplicate, delete); a rename edits the title in place. */
export function mapSwitcher(toolbar: HTMLElement, { map, edit, files, queue, file, render }: MapSwitcherParts): void {
  const switcher = toolbar.createDiv({ cls: "vam-map-switcher" });
  const pending = file.pending && file.pending.mapId === map?.id ? file.pending.name : null;
  const mapName = pending ?? map?.title ?? "Visual Agent Map";
  if (map && edit.inlineName?.target === "map") {
    // A second rename while the first is still writing starts from the name on screen.
    if (edit.inlineName.fresh && pending) edit.inlineName.draft = pending;
    const field = edit.createInlineNameInput(switcher, "vam-map-title-input", t("ui.rename_mind_map"), value => {
      const name = sanitizeGeneratedTitle(value ?? "").trim();
      if (!name || name === mapName) edit.renderAfterRelease();
      else {
        // The new name at once, the notes behind it: on a big map writing them takes seconds. A failure draws the old one.
        const asked = (file.pending = { mapId: map.id, name });
        field.remove();
        titleButton(switcher, map, name, files);
        queue.enqueue(async () => {
          try {
            await file.rename(name);
            if (file.pending === asked) file.pending = null;
          } catch (error) {
            if (file.pending === asked) file.pending = null;
            errorNotice(error);
            render();
          }
        });
      }
    });
    field.setAttr("size", String(Math.max(8, Math.min(40, [...field.value].length + 2))));
  } else titleButton(switcher, map, mapName, files);
}

/** The title ▾ is the one place to switch, rename, duplicate and delete maps. */
function titleButton(switcher: HTMLElement, map: MapDocument | null, mapName: string, files: MapFiles): void {
  const title = switcher.createEl("button", { cls: "vam-map-title-button" });
  title.setAttr("aria-label", map ? t("ui.map_menu") : t("ui.switch_mind_map"));
  title.setAttr("aria-haspopup", map ? "menu" : "dialog");
  title.createSpan({ text: mapName, cls: "vam-map-title", attr: { dir: "auto" } });
  setIcon(title.createSpan("vam-map-switcher-icon"), "chevron-down");
  title.addEventListener("click", event => {
    event.stopPropagation();
    if (map) files.openMapTitleMenu(event);
    else files.openMapSwitcher();
  });
}

/** What the line of a synthesis asks of the map's view. */
type SynthesisHost = Parameters<VisualAgentMapPlugin["topicRuns"]["synthesis"]["syntheses"]>[0] & {
  path: string;
  plugin: VisualAgentMapPlugin;
  uiParts: UiParts;
  cardRuns: CardRuns;
  synthesisDialog: SynthesisDialog;
  researchStageClock: ResearchStageClock;
};
/** The line of a synthesis under the header: it runs, waits for a choice, or failed. */
export function synthesisLine(
  top: HTMLElement,
  view: SynthesisHost,
  record: NoteWriteRecord,
  selection: SelectionSynthesisRun
): void {
  const { path, plugin, uiParts: parts, cardRuns: runs, synthesisDialog: dialog } = view;
  const { researchStageClock: clock } = view;
  const startingSelection = runs.startingTasks.get(dialog.selectionTaskKey());
  const selectionTask = plugin.topicRuns.synthesis.syntheses(view).selection;
  if (startingSelection && !(movedPaths.same(selectionTask?.mapPath, path) && selectionTask?.state === "running")) {
    // The dialog hid itself and the run has not produced its task yet: the bar still shows it and offers Stop.
    const state = runBox(top, "synthesis", "runs").createDiv("vam-integration-progress vam-run-row");
    state.setAttr("aria-live", "polite");
    state.createSpan({ cls: "vam-run-dot", attr: { "aria-hidden": "true" } });
    state.createSpan({ text: t("ui.integration_running") });
    parts.button(state, t("ui.stop_research"), () => runs.startingTasks.get(dialog.selectionTaskKey())?.abort());
  }
  if (
    selectionTask &&
    movedPaths.same(selectionTask.mapPath, path) &&
    !(startingSelection && selectionTask.state !== "running")
  ) {
    const task = selectionTask,
      box = runBox(
        top,
        "synthesis",
        task.state === "directions" || task.state === "failed" ? "waits" : task.state === "cancelled" ? "rests" : "runs"
      ),
      state = box.createDiv("vam-integration-progress vam-run-row");
    state.setAttr("aria-live", "polite");
    state.createSpan({ cls: "vam-run-dot", attr: { "aria-hidden": "true" } });
    state.createSpan({
      text:
        task.state === "running"
          ? task.progress || t("ui.integration_running")
          : task.state === "applying"
            ? t("ui.integration_running")
            : task.state === "directions"
              ? t("ui.background_synthesis_directions_ready")
              : task.state === "failed"
                ? task.progress || t("ui.integration_failed")
                : t("ui.research_stopped_existing_content_was_preserved")
    });
    if (task.state === "running")
      clock.renderTaskProgress(
        state,
        box.createDiv("vam-run-details"),
        record.taskProgressKey("integration", task.mapPath)
      );
    if (task.state === "running")
      parts.button(state, t("ui.stop_research"), () => plugin.topicRuns.synthesis.stopSelection(view));
    if (task.state === "running") runToggle(state);
    if (task.state === "directions")
      parts
        .button(state, t("ui.choose_synthesis_direction"), () => dialog.openSelectionSynthesis(task))
        .addClass("vam-badge-new");
    if (task.state === "failed" || task.state === "cancelled") {
      parts.button(state, t("ui.try_again"), () => selection.retrySelectionSynthesis(task));
      parts.button(state, t("ui.discard_synthesis"), () => selection.discardSelectionSynthesis());
    }
  }
}

/** Undo and redo while no map is open (the map was deleted): the header has no others then. */
export function undoWithoutMap(
  toolbar: HTMLElement,
  parts: UiParts,
  history: { canUndo: boolean; canRedo: boolean },
  travel: (redo: boolean) => void
): void {
  parts.button(toolbar, t("ui.undo"), () => travel(false), !history.canUndo).dataset.history = "undo";
  parts.button(toolbar, t("ui.redo"), () => travel(true), !history.canRedo).dataset.history = "redo";
}
