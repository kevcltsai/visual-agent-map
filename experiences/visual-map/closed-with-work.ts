import { errorNotice } from "./note-style-picker";
import { t } from "../../i18n";
import { backgroundResultNotice } from "../../ui/background-run";
import type { VisualAgentMapView } from "./view";

/** Work only this view holds beside the chat's turn: it cannot go on without the view, as the research of one card can. */
export const worksOnlyHere = (view: VisualAgentMapView): boolean =>
  view.chatTurns.searchesPictures ||
  view.plugin.topicRuns.synthesis.anyRunning(view) ||
  view.cardRuns.hasStarting() ||
  view.mergeFlow.mergeDrafts.isRunning() ||
  !!view.outlineAi.task;

/**
 * Closing a map's tab ends that, a run over the trees, the chat's answer and the picture book. Obsidian asks no view before it closes
 * one, so the user hears it as it happens, with a button that brings the map back.
 */
export function tellWhatStops(view: VisualAgentMapView): void {
  const { plugin, path, map } = view;
  if (view.closed || !map || plugin.repo.isDisposed()) return;
  const stops =
    view.chatTurns.answering ||
    worksOnlyHere(view) ||
    [view.researchAllRuns, view.treeProof.proofRuns].some(run => run.anyRunning) ||
    (!!path && !!plugin.bookPipelineRuns?.isRunning(path));
  if (!stops) return;
  const open = (): void => void plugin.openMapInNewTab(path).catch(error => errorNotice(error));
  const again = { label: t("ui.closed_with_work_reopen"), open };
  backgroundResultNotice(t("ui.closed_with_work_0", map.title), again, 15000);
}
